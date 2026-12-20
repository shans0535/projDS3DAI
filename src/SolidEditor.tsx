import { useState, useEffect, type RefObject } from "react";
import * as THREE from "three";
import { isTauriRuntime } from "./geometry-client";
import type { Project, DirectSolid, EdgeTreatmentRecipe } from "./model";
import { parseTypedMeasurement } from "./snapping";
import { previewEdge, type EdgePreview } from "./solid-edit";
import { useEditorStore } from "./store";
import { geometryFromOcct, clearAndDispose } from "./viewport-helpers";

export function SolidEditor({
  project,
  solid,
  overlay,
  needsFrame,
}: {
  project: Project;
  solid: DirectSolid;
  overlay: THREE.Group;
  needsFrame: RefObject<boolean>;
}) {
  const recipe = solid.geometry.recipe;
  const previous = recipe.kind === "edgeTreatment" ? recipe : null;
  const [open, setOpen] = useState(false);
  const [operation, setOperation] = useState<
    EdgeTreatmentRecipe["operation"] | "remove"
  >(previous?.operation ?? "fillet");
  const [corner, setCorner] = useState(previous?.corner ?? -1);
  const [amount, setAmount] = useState((previous?.distance ?? 0.1) + " m");
  const [preview, setPreview] = useState<EdgePreview>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!preview) return;
    const mesh = new THREE.Mesh(
      geometryFromOcct(preview.mesh),
      new THREE.MeshBasicMaterial({
        color: 0x36e4da,
        wireframe: true,
        transparent: true,
        opacity: 0.7,
        depthTest: false,
        depthWrite: false,
      }),
    );
    mesh.position.y = project.level.elevation;
    mesh.renderOrder = 1000;
    overlay.add(mesh);
    needsFrame.current = true;
    return () => {
      clearAndDispose(overlay);
      needsFrame.current = true;
    };
  }, [preview, overlay, needsFrame, project]);
  if (!previous && recipe.kind !== "extrusion") return null;
  if (!open)
    return (
      <button className="wall-launch" onClick={() => setOpen(true)}>
        Edit solid
      </button>
    );
  const reset = () => {
    setPreview(undefined);
    setError("");
  };
  const close = () => {
    reset();
    setOpen(false);
  };
  async function submit() {
    try {
      if (preview) {
        useEditorStore.getState().editSolid(project, preview);
        close();
        return;
      }
      const parsed = parseTypedMeasurement(amount, "length");
      if (
        operation !== "remove" &&
        (!parsed || !("meters" in parsed) || parsed.meters <= 0)
      )
        throw Error("Enter a positive length.");
      setBusy(true);
      setError("");
      setPreview(
        await previewEdge(
          solid,
          operation === "remove"
            ? null
            : {
                operation,
                corner,
                distance: parsed && "meters" in parsed ? parsed.meters : 0,
              },
        ),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form
      className="wall-edit"
      aria-label="Solid edit"
      onChange={reset}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape" && !busy) close();
      }}
      onSubmit={(e) => {
        e.preventDefault();
        if (!busy) void submit();
      }}
    >
      <strong>{solid.name} · Vertical edges</strong>
      {!isTauriRuntime() ? (
        <small>Open the desktop app to edit exact solids with OCCT.</small>
      ) : (
        <>
          <label>
            Operation
            <select
              disabled={busy}
              value={operation}
              onChange={(e) => setOperation(e.target.value as typeof operation)}
            >
              <option value="fillet">Fillet</option>
              <option value="chamfer">Chamfer</option>
              {previous && <option value="remove">Restore extrusion</option>}
            </select>
          </label>
          {operation !== "remove" && (
            <>
              <label>
                Exterior corner
                <select
                  value={corner}
                  disabled={busy}
                  onChange={(e) => setCorner(Number(e.target.value))}
                >
                  <option value={-1}>All exterior corners</option>
                  {(previous?.source.profile ?? solid.profile).map(
                    ([x, , z], i) => (
                      <option key={i} value={i}>
                        {i + 1} · X {x.toFixed(3)}, Z {z.toFixed(3)}
                      </option>
                    ),
                  )}
                </select>
              </label>
              <label>
                {operation === "fillet" ? "Radius" : "Setback"}
                <input
                  disabled={busy}
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                />
              </label>
            </>
          )}
          {preview && (
            <output>
              OCCT · {preview.mesh.massProperties.volume.toPrecision(6)} m³
            </output>
          )}
          {error && <small role="alert">{error}</small>}
        </>
      )}
      <footer>
        <button type="button" disabled={busy} onClick={close}>
          Cancel
        </button>
        {isTauriRuntime() && (
          <button type="submit" disabled={busy}>
            {busy ? "Computing…" : preview ? "Apply" : "Preview"}
          </button>
        )}
      </footer>
    </form>
  );
}
