import { useRef } from "react";
import * as THREE from "three";
import { runEdit } from "./commit-edit";
import { copyRepeater } from "./copy-repeat";
import type { Vec3 } from "./model";
import {
  canMoveVertically,
  isMovable,
  MOVE_AXES,
  moveDeltaFromRay,
  moveDeltaWithLength,
  movingIds,
  objectMoveDelta,
  type MoveAxis,
} from "./move-tool";
import { SNAP_LABELS, type SceneSnap } from "./scene-snap";
import { copyIds, moveIds, useEditorStore } from "./store";
import {
  ACCENT,
  ARROW_AXES,
  DRAG_PIXELS,
  signedLength,
  travelled,
  tuple,
  useEntry,
  useTool,
  vector,
  type Pointer,
  type ToolContext,
} from "./tool-kit";
import { TOOL_HINTS } from "./tool-hints";

type Session = {
  anchor: THREE.Vector3;
  downAt: Pointer;
  pointer: Pointer;
  axis: MoveAxis | null;
  copy: boolean;
  delta: Vec3;
  moving: Set<string>;
  snap: SceneSnap | null;
  guide: MoveAxis | null;
};

export function MoveTool({ context }: { context: ToolContext }) {
  const { setHint, step, viewMode } = context;
  const finish = useRef<(length?: number) => void>(() => undefined);
  const repeat = useRef<ReturnType<typeof copyRepeater> | null>(null);
  const { node, api } = useEntry({
    label: "Move distance with optional unit",
    units: "m, cm, mm, ft or in",
    submit: (text) => {
      if (repeat.current?.open()) return repeat.current.submit(text);
      if (text === null) return finish.current();
      const size = signedLength(text);
      if (size !== null) finish.current(size);
      else setHint("Enter a distance such as 1.5, 1500mm or 4ft");
    },
  });

  useTool(context, (scene) => {
    let session: Session | null = null;
    const repeater = (repeat.current = copyRepeater(api, setHint));
    const plane = viewMode === "section" ? "section" : "ground";
    const end = (hint: string) => {
      scene.restore();
      scene.clear();
      session = null;
      api.hide();
      setHint(hint);
    };
    const draw = () => {
      if (!session) return;
      const { project } = useEditorStore.getState();
      const { delta, copy, moving, axis, anchor, snap, guide } = session;
      scene.restore();
      for (const id of moving) {
        const shift = new THREE.Matrix4().makeTranslation(
          ...objectMoveDelta(project, moving, id, delta),
        );
        if (copy) continue;
        scene.preview(new Set([id]), shift);
      }
      if (copy)
        scene.ghost(moving, new THREE.Matrix4().makeTranslation(...delta));
      scene.clear();
      const target = anchor.clone().add(vector(delta));
      const along = axis ?? guide;
      if (along) scene.axisLine(anchor, along);
      const length = Math.hypot(...delta);
      if (length > 0.0001)
        scene.line([anchor, target], along ? MOVE_AXES[along].color : ACCENT);
      scene.cue(snap);
      api.show(length.toFixed(3));
      setHint(
        `${copy ? "Copy" : "Move"} · ${length.toFixed(2)} m${axis ? ` · locked to ${MOVE_AXES[axis].label}` : guide ? ` · on ${MOVE_AXES[guide].label}` : ""}${snap ? ` · ${SNAP_LABELS[snap.kind]}` : ""} · type a distance and press Enter`,
      );
    };
    const track = () => {
      if (!session) return;
      const { anchor, axis, moving, pointer } = session;
      const { project } = useEditorStore.getState();
      const vertical = canMoveVertically(project, moving);
      const found = scene.snap(pointer, { accept: (id) => !moving.has(id) });
      session.snap = found && found.kind !== "face" ? found : null;
      session.guide = null;
      if (session.snap) {
        const to = tuple(session.snap.point.clone().sub(anchor));
        if (axis) {
          const { direction } = MOVE_AXES[axis];
          session.delta = to.map((value, at) => value * direction[at]) as Vec3;
        } else session.delta = vertical ? to : [to[0], 0, to[2]];
        draw();
        return;
      }
      if (!axis) {
        const guide = scene.axis(
          pointer,
          anchor,
          plane === "section" ? ["y", "z"] : ["x", "z"],
        );
        session.guide = guide?.axis ?? null;
      }
      const ray = scene.ray(pointer);
      const delta = moveDeltaFromRay({
        origin: tuple(ray.origin),
        direction: tuple(ray.direction),
        anchor: tuple(anchor),
        axis: axis ?? session.guide,
        plane,
        step,
      });
      if (delta) session.delta = delta;
      draw();
    };
    const commit = (length?: number) => {
      if (!session) return;
      const delta =
        length === undefined
          ? session.delta
          : moveDeltaWithLength(
              session.delta,
              session.axis ?? session.guide,
              length,
            );
      if (!delta) {
        setHint("Move the pointer or press an arrow key to set a direction");
        return;
      }
      const { copy } = session;
      const moves = Math.hypot(...delta) >= 0.0005;
      end(TOOL_HINTS.move);
      if (!moves) return;
      const ids = new Set(useEditorStore.getState().selectedIds);
      void runEdit(
        (project) => {
          if (!copy) return { project: moveIds(project, ids, delta) };
          const placed = copyIds(project, ids, delta);
          return placed.created.length
            ? { project: placed.project, selectedIds: placed.created }
            : null;
        },
        setHint,
        copy ? "Copy placed" : "Moved",
      ).then((applied) => {
        if (applied && copy)
          repeater.remember(
            (project, share) =>
              copyIds(
                project,
                ids,
                delta.map((value) => value * share) as Vec3,
              ),
            ids.size,
          );
      });
    };
    finish.current = commit;

    return {
      down: (pointer, event) => {
        if (session) {
          session.pointer = pointer;
          if (!api.typed()) track();
          commit();
          return true;
        }
        repeater.forget();
        const { project, selectedIds, select } = useEditorStore.getState();
        const reach = scene.reach();
        const accept = (id: string) => isMovable(project, id) && reach(id);
        const hit = scene.hits(pointer, accept)[0];
        // A highlighted corner can be grabbed from just outside the object.
        const near = hit ?? scene.snap(pointer, { accept });
        if (!near?.id) return false;
        if (!selectedIds.includes(near.id)) select(near.id);
        const moving = movingIds(
          project,
          useEditorStore.getState().selectedIds,
        );
        const grip = scene.snap(pointer, { accept: (id) => moving.has(id) });
        session = {
          anchor: (grip?.point ?? near.point).clone(),
          downAt: pointer,
          pointer,
          axis: null,
          copy: event.ctrlKey || event.metaKey,
          delta: [0, 0, 0],
          moving,
          snap: null,
          guide: null,
        };
        draw();
        return true;
      },
      move: (pointer) => {
        if (!session) {
          const { project } = useEditorStore.getState();
          const reach = scene.reach();
          scene.clear();
          scene.cue(
            scene.snap(pointer, {
              accept: (id) => isMovable(project, id) && reach(id),
            }),
          );
          return;
        }
        session.pointer = pointer;
        api.focus();
        track();
      },
      up: (pointer) => {
        // A drag places on release; a click waits for a second click.
        if (session && travelled(pointer, session.downAt) > DRAG_PIXELS)
          commit();
      },
      active: () => session !== null,
      key: (event) => {
        if (!session) return repeater.key(event);
        if (event.key === "Escape") {
          end(TOOL_HINTS.move);
          return true;
        }
        if (event.key === "Control" || event.key === "Meta") {
          if (event.repeat) return false;
          session.copy = !session.copy;
          draw();
          return false;
        }
        if (event.key === "ArrowDown") {
          session.axis = null;
          track();
          return true;
        }
        const axis = ARROW_AXES[event.key];
        if (axis) {
          const { project } = useEditorStore.getState();
          if (axis === "y" && !canMoveVertically(project, session.moving)) {
            setHint("Walls, slabs, stairs and notes stay on their level");
            return true;
          }
          session.axis = session.axis === axis ? null : axis;
          session.delta = [0, 0, 0];
          track();
          return true;
        }
        return false;
      },
      stop: () => api.hide(),
    };
  });
  return node;
}
