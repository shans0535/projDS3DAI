import { useEffect, useMemo, useState, type RefObject } from "react";
import * as THREE from "three";
import { PencilRuler } from "lucide-react";
import { useEditorStore } from "./store";
import {
  planWallEdit,
  wallTools,
  type WallTool,
  type WallEdit,
} from "./wall-edit";
import { parseTypedMeasurement } from "./snapping";
import type { Project, Wall } from "./model";
import { clearAndDispose } from "./viewport-helpers";
import "./wall-editor.css";

type Props = {
  project: Project;
  wall: Wall;
  reference?: string;
  overlay: THREE.Group;
  needsFrame: RefObject<boolean>;
};
const settings: Partial<Record<WallTool, string>> = {
  offset: "Offset",
  split: "Distance from endpoint",
  stretch: "New length",
  linear: "Spacing",
  chamfer: "Equal setback",
  fillet: "Radius",
  radial: "Angle per copy",
};
const wallLength = (wall: Wall) =>
  Math.hypot(wall.end[0] - wall.start[0], wall.end[2] - wall.start[2]);

export function WallEditor(props: Props) {
  const [open, setOpen] = useState(false);
  return open ? (
    <EditForm {...props} close={() => setOpen(false)} />
  ) : (
    <button className="wall-launch" onClick={() => setOpen(true)}>
      <PencilRuler size={14} /> Edit wall
    </button>
  );
}

function EditForm({
  project,
  wall,
  reference,
  overlay,
  needsFrame,
  close,
}: Props & { close: () => void }) {
  const [tool, setTool] = useState<WallTool>(reference ? "trim" : "offset");
  const [chosen, setChosen] = useState("");
  const [amount, setAmount] = useState("1 m");
  const [start, setStart] = useState(false);
  const [reverse, setReverse] = useState(false);
  const [count, setCount] = useState("3");
  const [error, setError] = useState("");
  const isArray = tool === "linear" || tool === "radial";
  const showCount = isArray || tool === "fillet";
  const boundary = ["trim", "extend", "mirror"].includes(tool);
  const pair = boundary || ["chamfer", "fillet", "join"].includes(tool);
  const endpoint = ["trim", "extend", "stretch", "split", "radial"].includes(
    tool,
  );
  const choices = useMemo(
    () =>
      pair
        ? [...project.walls, ...(boundary ? project.grids : [])].filter(
            (w) => w.levelId === wall.levelId && w.id !== wall.id,
          )
        : [],
    [project, wall, pair, boundary],
  );
  const target = chosen || reference;
  const label = settings[tool];
  const result = useMemo(() => {
    try {
      const measurement = parseTypedMeasurement(
        amount,
        tool === "radial" ? "angle" : "length",
      );
      const edit: WallEdit = {
        source: wall.id,
        tool,
        reference: target,
        fromStart: start,
        reverse,
        count: showCount ? Number(count) : 1,
        distance:
          measurement && "meters" in measurement ? measurement.meters : 0,
        angle:
          measurement && "radians" in measurement ? measurement.radians : 0,
      };
      return { edit, ...planWallEdit(project, edit) };
    } catch (reason) {
      return {
        error: (reason as Error).message,
        edit: undefined,
        preview: undefined,
      };
    }
  }, [project, wall, tool, amount, count, start, reverse, showCount, target]);

  useEffect(() => {
    const cancel = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        close();
      }
    };
    window.addEventListener("keydown", cancel, true);
    return () => window.removeEventListener("keydown", cancel, true);
  }, [close]);

  useEffect(() => {
    if (!result.preview) return;
    const elevation = project.level.elevation + 0.08;
    const vertices: THREE.Vector3[] = [];
    const lines = new THREE.LineBasicMaterial({
      color: 0x00e5ff,
      depthTest: false,
      depthWrite: false,
      transparent: true,
      toneMapped: false,
    });
    const dots = new THREE.PointsMaterial({
      size: 8,
      sizeAttenuation: false,
      color: 0x0082a8,
      depthTest: false,
      depthWrite: false,
      transparent: true,
      toneMapped: false,
    });
    for (const { start, end } of result.preview) {
      for (const p of [start, end])
        vertices.push(new THREE.Vector3(p[0], elevation, p[2]));
    }
    const edges = new THREE.LineSegments(
      new THREE.BufferGeometry().setFromPoints(vertices),
      lines,
    );
    const ends = new THREE.Points(
      new THREE.BufferGeometry().setFromPoints(vertices),
      dots,
    );
    edges.renderOrder = 1000;
    ends.renderOrder = 1001;
    overlay.add(edges, ends);
    needsFrame.current = true;
    return () => {
      clearAndDispose(overlay);
      needsFrame.current = true;
    };
  }, [result, project, overlay, needsFrame]);
  return (
    <form
      className="wall-edit"
      aria-label="Wall edit"
      onKeyDown={(e) => e.stopPropagation()}
      onChange={() => setError("")}
      onSubmit={(event) => {
        event.preventDefault();
        if (!result.edit) return;
        try {
          useEditorStore.getState().editWall(project, result.edit);
          close();
        } catch (reason) {
          setError((reason as Error).message);
        }
      }}
    >
      <strong>
        {wall.name} · {wallLength(wall).toFixed(3)} m
      </strong>
      <label>
        Operation
        <select
          value={tool}
          onChange={(e) => {
            const next = e.target.value as WallTool;
            setTool(next);
            setChosen("");
            setStart(next === "split");
            setReverse(false);
            setAmount(
              next === "radial"
                ? "30°"
                : next === "split"
                  ? (wallLength(wall) / 2).toFixed(3)
                  : "1 m",
            );
          }}
        >
          {Object.entries(wallTools).map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </label>
      {pair && (
        <label>
          {boundary ? "Reference wall or grid" : "Second wall"}
          <select
            value={choices.some((w) => w.id === target) ? target : ""}
            onChange={(e) => setChosen(e.target.value)}
          >
            <option value="" disabled>
              Choose a reference
            </option>
            {choices.map((w) => (
              <option value={w.id} key={w.id}>
                {w.name} · {w.start[0].toFixed(2)}, {w.start[2].toFixed(2)}
              </option>
            ))}
          </select>
        </label>
      )}
      {endpoint && (
        <label>
          {tool === "split"
            ? "Measure from"
            : tool === "radial"
              ? "Pivot"
              : "Moving end"}
          <select
            value={start ? "start" : "end"}
            onChange={(e) => setStart(e.target.value === "start")}
          >
            {(["start", "end"] as const).map((k) => (
              <option key={k} value={k}>
                {k} · {wall[k][0].toFixed(2)}, {wall[k][2].toFixed(2)} m
              </option>
            ))}
          </select>
        </label>
      )}
      {label && (
        <label>
          {label}
          <input
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            onFocus={(e) => e.target.select()}
            placeholder={tool === "radial" ? "30°" : "m, cm, mm, ft, in"}
          />
        </label>
      )}
      {showCount && (
        <label>
          {tool === "fillet" ? "Straight segments" : "Additional copies"}
          <input
            type="number"
            min={tool === "fillet" ? 2 : 1}
            max={32}
            value={count}
            onChange={(e) => setCount(e.target.value)}
          />
        </label>
      )}
      {(isArray || tool === "offset") && (
        <label className="wall-reverse">
          <input
            type="checkbox"
            checked={reverse}
            onChange={(e) => setReverse(e.target.checked)}
          />{" "}
          Reverse direction
        </label>
      )}
      {(isArray || tool === "offset" || tool === "mirror") && (
        <small>Copies exclude doors and windows.</small>
      )}
      <output aria-live="polite">
        {error ||
          result.error ||
          "Preview · " +
            result.preview?.length +
            (result.preview?.length === 1 ? " wall · " : " walls · ") +
            result.preview
              ?.reduce((sum, w) => sum + wallLength(w), 0)
              .toFixed(3) +
            " m"}
      </output>
      <footer>
        <button type="button" onClick={close}>
          Cancel
        </button>
        <button type="submit" disabled={!result.edit}>
          Apply
        </button>
      </footer>
    </form>
  );
}
