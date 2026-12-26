import { useRef } from "react";
import * as THREE from "three";
import type { Project, Vec3 } from "./model";
import { MOVE_AXES, type MoveAxis } from "./move-tool";
import type { SectionPlane } from "./section-planes";
import { dot, planeAxes, unit } from "./solid-ops";
import { useEditorStore } from "./store";
import {
  ARROW_AXES,
  DRAG_PIXELS,
  roundTo,
  signedLength,
  travelled,
  tuple,
  useEntry,
  useTool,
  type Pointer,
  type ToolContext,
} from "./tool-kit";
import { TOOL_HINTS } from "./tool-hints";

const LIMIT = 32;
export const changePlanes = (
  change: (planes: SectionPlane[]) => SectionPlane[],
) =>
  useEditorStore.getState().applyEdit((project: Project) => ({
    project: {
      ...project,
      authoring: {
        ...project.authoring,
        sectionPlanes: change(project.authoring.sectionPlanes),
      },
    },
  }));

type Session = {
  normal: Vec3;
  /** A point on the plane the pointer started from. */
  from: THREE.Vector3;
  start: number;
  offset: number;
  downAt: Pointer;
};

export function SectionPlaneTool({ context }: { context: ToolContext }) {
  const { setHint, previewCuts, step } = context;
  const finish = useRef<(text: string | null) => void>(() => undefined);
  const { node, api } = useEntry({
    label: "Cut depth from the chosen face",
    units: "m, cm, mm, ft or in",
    submit: (text) => finish.current(text),
  });
  useTool(context, (scene) => {
    let session: Session | null = null;
    let axis: MoveAxis | null = null;
    let last: Pointer | null = null;
    let size = 5;
    const others = () =>
      useEditorStore
        .getState()
        .project.authoring.sectionPlanes.filter((plane) => plane.active);
    const everything = () => {
      const bounds = scene.bounds(
        new Set(scene.meshes().map((mesh) => mesh.userData.elementId)),
      );
      return bounds.isEmpty()
        ? new THREE.Box3(
            new THREE.Vector3(-5, 0, -5),
            new THREE.Vector3(5, 3, 5),
          )
        : bounds;
    };
    const frame = (normal: Vec3, through: THREE.Vector3) => {
      const { u, v } = planeAxes(normal);
      const n = new THREE.Vector3(...normal);
      const corner = (x: number, y: number) =>
        through
          .clone()
          .addScaledVector(new THREE.Vector3(...u), x * size)
          .addScaledVector(new THREE.Vector3(...v), y * size)
          // Just inside the kept side, or the cut would hide its own frame.
          .addScaledVector(n, -0.004);
      const ring = [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)];
      scene.fill(ring.map(tuple), [], 0xf0a24b, 0.1);
      scene.line(ring, undefined, true);
      scene.line([
        through.clone().addScaledVector(n, -0.004),
        through.clone().addScaledVector(n, -size * 0.2),
      ]);
    };
    const pick = (pointer: Pointer) => {
      if (axis) {
        const point =
          scene.snap(pointer)?.point ??
          everything().getCenter(new THREE.Vector3());
        const towards = new THREE.Vector3(...MOVE_AXES[axis].direction);
        // Remove the half that is nearer to the viewer.
        const eye = context.camera.current!.position.clone().sub(point);
        if (eye.dot(towards) < 0) towards.negate();
        return { normal: tuple(towards), point };
      }
      const picked = scene.face(pointer);
      return (
        picked && { normal: unit(picked.face.normal), point: picked.point }
      );
    };
    const end = (hint: string) => {
      session = null;
      previewCuts(null);
      scene.clear();
      api.hide();
      setHint(hint);
    };
    const show = () => {
      if (!session) return;
      const { normal, from, offset, start } = session;
      previewCuts([
        ...others(),
        { id: "preview", name: "", normal, offset, active: true },
      ]);
      scene.clear();
      frame(
        normal,
        from
          .clone()
          .addScaledVector(new THREE.Vector3(...normal), offset - start),
      );
      const depth = start - offset;
      api.show(depth.toFixed(3));
      setHint(
        `Section plane · ${depth.toFixed(2)} m in · click to finish, or type a depth`,
      );
    };
    const track = (pointer: Pointer) => {
      if (!session) return;
      const along = scene.along(
        pointer,
        session.from,
        new THREE.Vector3(...session.normal),
      );
      if (along === null) return;
      session.offset = session.start + roundTo(along, Math.min(step, 0.05));
      show();
    };
    const commit = (depth?: number) => {
      if (!session) return;
      const { normal, start } = session;
      const offset = depth === undefined ? session.offset : start - depth;
      const count =
        useEditorStore.getState().project.authoring.sectionPlanes.length;
      end("Cut added · adjust it in the Section cuts panel");
      if (count >= LIMIT) {
        setHint(`A project can hold ${LIMIT} section cuts; delete one first`);
        return;
      }
      changePlanes((planes) => [
        ...planes,
        {
          id: crypto.randomUUID(),
          name: `Cut ${planes.length + 1}`,
          normal,
          offset,
          active: true,
        },
      ]);
    };
    finish.current = (text) => {
      if (text === null) return commit();
      const depth = signedLength(text);
      if (depth === null) setHint("Enter a depth such as 1.2 or 300mm");
      else commit(depth);
    };
    const hover = () => {
      scene.clear();
      const found = last && pick(last);
      if (found) frame(found.normal, found.point);
    };

    return {
      down: (pointer) => {
        if (session) {
          if (!api.typed()) track(pointer);
          commit();
          return true;
        }
        const found = pick(pointer);
        if (!found) return false;
        const start = dot(tuple(found.point), found.normal);
        size = everything().getSize(new THREE.Vector3()).length() * 0.3 || size;
        session = {
          normal: found.normal,
          from: found.point.clone(),
          start,
          offset: start,
          downAt: pointer,
        };
        show();
        return true;
      },
      move: (pointer) => {
        last = pointer;
        if (!session) return hover();
        api.focus();
        track(pointer);
      },
      up: (pointer) => {
        if (session && travelled(pointer, session.downAt) > DRAG_PIXELS)
          commit();
      },
      active: () => session !== null,
      key: (event) => {
        if (event.key === "Escape" && session) {
          end(TOOL_HINTS.sectionPlane);
          return true;
        }
        if (!session && (ARROW_AXES[event.key] || event.key === "ArrowDown")) {
          const next = ARROW_AXES[event.key] ?? null;
          axis = next === axis ? null : next;
          setHint(
            axis
              ? `Section plane · across the ${axis === "y" ? "vertical" : MOVE_AXES[axis].label} · click where to cut`
              : TOOL_HINTS.sectionPlane,
          );
          hover();
          return true;
        }
        return false;
      },
      stop: () => {
        previewCuts(null);
        api.hide();
      },
    };
  });
  return node;
}

const DEGREE = Math.PI / 180;
/** Turn is the compass direction of the cut; lean is its slope. */
export const planeAngles = ([x, y, z]: Vec3) => ({
  turn: Math.round((Math.atan2(x, z) / DEGREE) * 10) / 10,
  lean:
    Math.round((Math.asin(Math.max(-1, Math.min(1, y))) / DEGREE) * 10) / 10,
});
export const planeNormal = (turn: number, lean: number): Vec3 =>
  unit([
    Math.sin(turn * DEGREE) * Math.cos(lean * DEGREE),
    Math.sin(lean * DEGREE),
    Math.cos(turn * DEGREE) * Math.cos(lean * DEGREE),
  ]);

/** Lists the cuts, with exact angle and position for each. */
export function SectionCutsPanel({
  center,
  faceCut,
}: {
  /** The model's center, which a cut turns around. */
  center: () => Vec3;
  faceCut: (plane: SectionPlane) => void;
}) {
  const planes = useEditorStore(
    (state) => state.project.authoring.sectionPlanes,
  );
  if (!planes.length) return null;
  const update = (id: string, patch: Partial<SectionPlane>) =>
    changePlanes((all) =>
      all.map((plane) => (plane.id === id ? { ...plane, ...patch } : plane)),
    );
  const turnTo = (plane: SectionPlane, turn: number, lean: number) => {
    if (!Number.isFinite(turn) || !Number.isFinite(lean)) return;
    const pivot = center();
    const gap = plane.offset - dot(plane.normal, pivot);
    const normal = planeNormal(turn, Math.max(-90, Math.min(90, lean)));
    update(plane.id, { normal, offset: dot(normal, pivot) + gap });
  };
  return (
    <div className="section-cuts" role="group" aria-label="Section cuts">
      <strong>Section cuts</strong>
      {planes.map((plane) => {
        const { turn, lean } = planeAngles(plane.normal);
        return (
          <div className="section-cut" key={plane.id}>
            <label>
              <input
                type="checkbox"
                checked={plane.active}
                onChange={(event) =>
                  update(plane.id, { active: event.target.checked })
                }
              />
              {plane.name}
            </label>
            <span className="section-cut-fields">
              {(
                [
                  ["Turn°", turn, 5, (v: number) => turnTo(plane, v, lean)],
                  ["Lean°", lean, 5, (v: number) => turnTo(plane, turn, v)],
                  [
                    "Position",
                    Number(plane.offset.toFixed(3)),
                    0.1,
                    (v: number) =>
                      Number.isFinite(v) && update(plane.id, { offset: v }),
                  ],
                ] as const
              ).map(([label, value, stepBy, change]) => (
                <label key={label}>
                  {label}
                  <input
                    type="number"
                    step={stepBy}
                    value={value}
                    onChange={(event) => change(event.target.valueAsNumber)}
                  />
                </label>
              ))}
            </span>
            <span className="section-cut-actions">
              <button type="button" onClick={() => faceCut(plane)}>
                Look at cut
              </button>
              <button
                type="button"
                onClick={() =>
                  update(plane.id, {
                    normal: plane.normal.map((value) => -value + 0) as Vec3,
                    offset: -plane.offset,
                  })
                }
              >
                Flip
              </button>
              <button
                type="button"
                onClick={() =>
                  changePlanes((all) =>
                    all.filter((item) => item.id !== plane.id),
                  )
                }
              >
                Delete
              </button>
            </span>
          </div>
        );
      })}
    </div>
  );
}
