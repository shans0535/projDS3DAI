import { useState } from "react";
import * as THREE from "three";
import {
  boxBetween,
  inBox,
  lineTouchesBox,
  triangleTouchesBox,
  type ScreenBox,
  type ScreenPoint,
} from "./box-select";
import { elementIdOf } from "./scene-snap";
import { useEditorStore } from "./store";
import {
  DRAG_PIXELS,
  travelled,
  useTool,
  type Pointer,
  type ToolContext,
  type ToolScene,
} from "./tool-kit";
import { TOOL_HINTS } from "./tool-hints";

/** Objects inside the box, or touched by it when `touching` is set. */
function objectsInBox(
  scene: ToolScene,
  model: THREE.Group,
  box: ScreenBox,
  touching: boolean,
) {
  const { project } = useEditorStore.getState();
  const reach = scene.reach();
  const touched = new Set<string>();
  const outside = new Set<string>();
  model.traverse((object) => {
    if (!(object instanceof THREE.Mesh || object instanceof THREE.Line)) return;
    const id = elementIdOf(object);
    const { userData } = object;
    if (
      !id ||
      userData.selectionOverlay ||
      userData.profileHandle ||
      userData.roomFill ||
      userData.materialFaded ||
      !reach(id) ||
      (touching ? touched : outside).has(id)
    )
      return;
    const position = object.geometry.getAttribute("position");
    const corner = new THREE.Vector3();
    const points: (ScreenPoint | null)[] = [];
    for (let at = 0; at < position.count; at += 1) {
      corner.fromBufferAttribute(position, at).applyMatrix4(object.matrixWorld);
      const flat = scene.screen(corner);
      points.push(flat && [flat.x, flat.y]);
    }
    const within = points.map((point) => point !== null && inBox(point, box));
    if (!touching) {
      if (within.every(Boolean)) touched.add(id);
      else outside.add(id);
      return;
    }
    if (within.some(Boolean)) {
      touched.add(id);
      return;
    }
    if (object instanceof THREE.Line) {
      if (
        points.some((point, at) => {
          const next = points[at + 1];
          return point && next && lineTouchesBox(point, next, box);
        })
      )
        touched.add(id);
      return;
    }
    const index = object.geometry.index?.array;
    const count = index?.length ?? points.length;
    for (let at = 0; at < count; at += 3) {
      const [a, b, c] = [0, 1, 2].map(
        (step) => points[index ? index[at + step] : at + step],
      );
      if (a && b && c && triangleTouchesBox(a, b, c, box)) {
        touched.add(id);
        return;
      }
    }
  });
  const found = [...touched].filter((id) => !outside.has(id));
  const chosen = new Set(found);
  // A wall brings its doors and windows along.
  return found.filter(
    (id) =>
      !project.openings.some(
        (item) => item.id === id && chosen.has(item.hostWallId),
      ),
  );
}

/**
 * Draws a box to select with. With the Select tool it needs Shift, because a
 * plain drag turns the view there.
 */
export function BoxSelectTool({
  context,
  shiftOnly,
}: {
  context: ToolContext;
  shiftOnly: boolean;
}) {
  const [box, setBox] = useState<{ box: ScreenBox; touching: boolean } | null>(
    null,
  );
  useTool(context, (scene) => {
    let start: Pointer | null = null;
    let adding = false;
    const local = (pointer: Pointer): ScreenPoint => {
      const rect = context.host.current!.getBoundingClientRect();
      return [pointer[0] - rect.left, pointer[1] - rect.top];
    };
    const drawn = (pointer: Pointer) =>
      start && travelled(pointer, start) > DRAG_PIXELS
        ? {
            box: boxBetween(local(start), local(pointer)),
            touching: pointer[0] < start[0],
          }
        : null;
    return {
      down: (pointer, event) => {
        if (shiftOnly && !event.shiftKey) return false;
        start = pointer;
        adding = event.shiftKey || event.ctrlKey || event.metaKey;
        return true;
      },
      move: (pointer) => {
        if (!start) return;
        const next = drawn(pointer);
        setBox(next);
        if (next)
          context.setHint(
            next.touching
              ? "Selects everything the box touches"
              : "Selects what is fully inside · drag left to select what it touches",
          );
      },
      up: (pointer) => {
        if (!start) return;
        const store = useEditorStore.getState();
        const next = drawn(pointer);
        start = null;
        setBox(null);
        if (!next) {
          const id = scene.element(pointer, () => true);
          if (id || !adding) store.select(id, adding);
          // As with Select, a click outside an open group or component ends it.
          if (id || adding) return;
          if (store.component) store.closeComponent();
          else if (store.openGroup) {
            store.setOpenGroup(null);
            store.select(scene.element(pointer, () => true));
          }
          return;
        }
        const ids = objectsInBox(
          scene,
          context.model.current,
          next.box,
          next.touching,
        );
        store.selectMany(ids, adding);
        const { length } = useEditorStore.getState().selectedIds;
        context.setHint(
          length
            ? `${length} ${length === 1 ? "object" : "objects"} selected`
            : TOOL_HINTS.boxSelect,
        );
      },
      active: () => start !== null,
      key: (event) => {
        if (!start || event.key !== "Escape") return false;
        start = null;
        setBox(null);
        return true;
      },
      stop: () => setBox(null),
    };
  });
  return (
    box && (
      <div
        className={`selection-box ${box.touching ? "touching" : ""}`}
        style={{
          left: box.box.left,
          top: box.box.top,
          width: box.box.right - box.box.left,
          height: box.box.bottom - box.box.top,
        }}
      />
    )
  );
}
