import type { Vec3 } from "./model";
import type { SceneSnap } from "./scene-snap";
import { add, dot, sub, times } from "./solid-ops";
import {
  roundTo,
  signedLength,
  tuple,
  vector,
  type Pointer,
  type ToolScene,
} from "./tool-kit";

/** How far the pointer raises an outline from its face, or pushes it in. */
export function depthAt(
  scene: ToolScene,
  pointer: Pointer,
  outline: Vec3[],
  normal: Vec3,
  step: number,
): { depth: number; snap: SceneSnap | null } | null {
  const middle = times(
    outline.reduce((sum, point) => add(sum, point), [0, 0, 0] as Vec3),
    1 / outline.length,
  );
  const snap = scene.snap(pointer);
  if (snap && (snap.kind === "endpoint" || snap.kind === "midpoint")) {
    const level = dot(sub(tuple(snap.point), middle), normal);
    if (Math.abs(level) > 0.005) return { depth: level, snap };
  }
  const along = scene.along(pointer, vector(middle), vector(normal));
  return along === null
    ? null
    : { depth: roundTo(along, Math.min(step, 0.05)), snap: null };
}

/** A typed depth keeps the side that is showing unless it has a minus. */
export function typedDepth(text: string | null, depth: number) {
  if (text === null) return depth;
  const typed = signedLength(text);
  return typed !== null && depth < 0 && !text.trim().startsWith("-")
    ? -typed
    : typed;
}

export const depthHint = (depth: number) =>
  `Depth · ${depth.toFixed(2)} m${depth < 0 ? " cut in" : " raised"} · click to finish, or type a depth`;
