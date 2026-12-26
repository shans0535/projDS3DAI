import type { Project, Vec3 } from "./model";

export type MoveAxis = "x" | "y" | "z";

export const MOVE_AXES: Record<
  MoveAxis,
  { direction: Vec3; label: string; color: number }
> = {
  x: { direction: [1, 0, 0], label: "red axis", color: 0xe0564b },
  y: { direction: [0, 1, 0], label: "vertical", color: 0x4f8fe6 },
  z: { direction: [0, 0, 1], label: "green axis", color: 0x58b368 },
};

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const subtract = (a: Vec3, b: Vec3): Vec3 => [
  a[0] - b[0],
  a[1] - b[1],
  a[2] - b[2],
];
const scaled = (a: Vec3, value: number): Vec3 => [
  a[0] * value,
  a[1] * value,
  a[2] * value,
];
const snapped = (value: number, step: number) =>
  step > 0 ? Number((Math.round(value / step) * step).toFixed(6)) : value;

/** Pointer ray to movement, or null when the view cannot express it. */
export function moveDeltaFromRay(input: {
  origin: Vec3;
  direction: Vec3;
  anchor: Vec3;
  axis: MoveAxis | null;
  plane: "ground" | "section";
  step: number;
}): Vec3 | null {
  const { origin, direction, anchor, axis, plane, step } = input;
  const toAnchor = subtract(anchor, origin);
  if (axis) {
    const along = MOVE_AXES[axis].direction;
    const alignment = dot(direction, along);
    const spread = 1 - alignment * alignment;
    // Looking straight down the axis, so the pointer says nothing about it.
    if (spread < 0.0005) return null;
    const distance =
      (alignment * dot(direction, toAnchor) - dot(along, toAnchor)) / spread;
    return scaled(along, snapped(distance, step));
  }
  const normal: Vec3 = plane === "ground" ? [0, 1, 0] : [1, 0, 0];
  const facing = dot(direction, normal);
  if (Math.abs(facing) < 0.02) return null;
  const travel = dot(toAnchor, normal) / facing;
  if (travel <= 0) return null;
  const hit = subtract(scaled(direction, travel), toAnchor);
  return hit.map((value, index) =>
    normal[index] ? 0 : snapped(value, step),
  ) as Vec3;
}

/** Keeps the current direction but uses an exact distance. */
export function moveDeltaWithLength(
  delta: Vec3,
  axis: MoveAxis | null,
  length: number,
): Vec3 | null {
  const current = Math.hypot(...delta);
  if (current > 0.0001) return scaled(delta, length / current);
  return axis ? scaled(MOVE_AXES[axis].direction, length) : null;
}

const freeStanding = (project: Project, id: string) =>
  [
    project.directSolids,
    project.componentInstances,
    project.columns,
    project.beams,
    project.roofs,
  ].some((items: { id: string }[]) => items.some((item) => item.id === id));

/** True when at least one object can leave its level. */
export const canMoveVertically = (project: Project, ids: Iterable<string>) =>
  [...ids].some((id) => freeStanding(project, id));

export const isMovable = (project: Project, id: string) =>
  freeStanding(project, id) ||
  [
    project.walls,
    project.slabs,
    project.stairs,
    project.openings,
    project.grids,
    project.dimensions,
    project.annotations,
    project.roomTags,
    project.sectionCallouts,
  ].some((items: { id: string }[]) => items.some((item) => item.id === id));

/** Selected objects plus the doors and windows carried by selected walls. */
export const movingIds = (project: Project, ids: Iterable<string>) => {
  const selected = new Set(ids);
  return new Set([
    ...selected,
    ...project.openings
      .filter((opening) => selected.has(opening.hostWallId))
      .map((opening) => opening.id),
  ]);
};

/** Distance an opening slides along its host wall for a world movement. */
export function openingSlide(
  project: Project,
  openingId: string,
  delta: Vec3,
): { distance: number; direction: Vec3 } {
  const opening = project.openings.find((item) => item.id === openingId);
  const wall = project.walls.find((item) => item.id === opening?.hostWallId);
  if (!wall) return { distance: 0, direction: [0, 0, 0] };
  const length = Math.hypot(
    wall.end[0] - wall.start[0],
    wall.end[2] - wall.start[2],
  );
  if (length < 0.0001) return { distance: 0, direction: [0, 0, 0] };
  const direction: Vec3 = [
    (wall.end[0] - wall.start[0]) / length,
    0,
    (wall.end[2] - wall.start[2]) / length,
  ];
  return { distance: dot(direction, delta), direction };
}

/** Movement one object really makes: some objects stay on a level or a wall. */
export function objectMoveDelta(
  project: Project,
  moving: ReadonlySet<string>,
  id: string,
  delta: Vec3,
): Vec3 {
  if (freeStanding(project, id)) return delta;
  const opening = project.openings.find((item) => item.id === id);
  if (opening && !moving.has(opening.hostWallId)) {
    const slide = openingSlide(project, id, delta);
    return scaled(slide.direction, slide.distance);
  }
  return [delta[0], 0, delta[2]];
}
