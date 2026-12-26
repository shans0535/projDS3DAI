import type { DirectSolid, Project, Vec3 } from "./model";
import {
  applyPoint,
  bake,
  compose,
  rotationAbout,
  scaleAbout,
  translation,
  withRecipe,
  type Affine,
} from "./solid-ops";

export type RotateAxis = "x" | "y" | "z";
const AXES: Record<RotateAxis, Vec3> = {
  x: [1, 0, 0],
  y: [0, 1, 0],
  z: [0, 0, 1],
};

const has = (items: { id: string }[], ids: ReadonlySet<string>) =>
  items.some((item) => ids.has(item.id));

/** Slabs, roofs and columns are stored square to the grid. */
export const turnsInQuarters = (project: Project, ids: ReadonlySet<string>) =>
  has(project.slabs, ids) ||
  has(project.roofs, ids) ||
  has(project.columns, ids);

/** Only free-form solids can lean; everything else stays upright. */
export const canTilt = (project: Project, ids: ReadonlySet<string>) =>
  ids.size > 0 &&
  [...ids].every((id) => project.directSolids.some((item) => item.id === id));

const levelLocal = (project: Project, levelId: string, matrix: Affine) => {
  const elevation =
    project.levels.find((level) => level.id === levelId)?.elevation ?? 0;
  return compose(
    translation([0, -elevation, 0]),
    compose(matrix, translation([0, elevation, 0])),
  );
};
const transformSolid = (solid: DirectSolid, matrix: Affine): DirectSolid =>
  withRecipe(solid, bake(solid.geometry.recipe, matrix));

const box = (a: Vec3, b: Vec3): { start: Vec3; end: Vec3 } => ({
  start: [Math.min(a[0], b[0]), a[1], Math.min(a[2], b[2])],
  end: [Math.max(a[0], b[0]), b[1], Math.max(a[2], b[2])],
});

/** `center` is a world point; the angle is in radians, right-handed. */
export function rotateIds(
  project: Project,
  ids: ReadonlySet<string>,
  center: Vec3,
  axis: RotateAxis,
  angle: number,
): Project {
  if (axis !== "y" && !canTilt(project, ids))
    throw new Error("Only free-form solids can be tilted");
  const quarter = angle / (Math.PI / 2);
  if (
    turnsInQuarters(project, ids) &&
    Math.abs(quarter - Math.round(quarter)) > 1e-6
  )
    throw new Error("Slabs, roofs and columns turn in steps of 90°");
  const odd = Math.abs(Math.round(quarter)) % 2 === 1;
  const matrix = rotationAbout(center, AXES[axis], angle);
  const turn = (point: Vec3): Vec3 => {
    const [x, , z] = applyPoint(matrix, point);
    return [
      Math.round(x * 1e9) / 1e9 + 0,
      point[1],
      Math.round(z * 1e9) / 1e9 + 0,
    ];
  };
  const line = <T extends { id: string; start: Vec3; end: Vec3 }>(items: T[]) =>
    items.map((item) =>
      ids.has(item.id)
        ? { ...item, start: turn(item.start), end: turn(item.end) }
        : item,
    );
  const point = <T extends { id: string; position: Vec3 }>(items: T[]) =>
    items.map((item) =>
      ids.has(item.id) ? { ...item, position: turn(item.position) } : item,
    );
  return {
    ...project,
    walls: line(project.walls),
    stairs: line(project.stairs),
    grids: line(project.grids),
    beams: line(project.beams),
    dimensions: line(project.dimensions),
    sectionCallouts: line(project.sectionCallouts),
    annotations: point(project.annotations),
    roomTags: point(project.roomTags),
    slabs: project.slabs.map((item) =>
      ids.has(item.id)
        ? { ...item, ...box(turn(item.start), turn(item.end)) }
        : item,
    ),
    roofs: project.roofs.map((item) =>
      ids.has(item.id)
        ? {
            ...item,
            ...box(turn(item.start), turn(item.end)),
            gableAxis: odd
              ? item.gableAxis === "x"
                ? "z"
                : "x"
              : item.gableAxis,
          }
        : item,
    ),
    columns: point(project.columns).map((item) =>
      ids.has(item.id) && odd
        ? { ...item, width: item.depth, depth: item.width }
        : item,
    ),
    componentInstances: point(project.componentInstances).map((item) =>
      ids.has(item.id) ? { ...item, rotation: item.rotation + angle } : item,
    ),
    directSolids: project.directSolids.map((item) =>
      ids.has(item.id)
        ? transformSolid(item, levelLocal(project, item.levelId, matrix))
        : item,
    ),
  };
}

const MIN_SIZE = 0.01;

/** Scales about a world point, along axes turned by `yaw` radians. */
export function scaleIds(
  project: Project,
  ids: ReadonlySet<string>,
  center: Vec3,
  factors: Vec3,
  yaw = 0,
): Project {
  if (factors.some((factor) => !Number.isFinite(factor) || factor < 0.001))
    throw new Error("Scale needs a size above zero");
  const matrix = scaleAbout(center, factors, yaw);
  const [fx, fy, fz] = factors;
  const flat = (point: Vec3): Vec3 => {
    const [x, , z] = applyPoint(matrix, point);
    return [x, point[1], z];
  };
  const elevation = (levelId: string) =>
    project.levels.find((level) => level.id === levelId)?.elevation ?? 0;
  const lift = (value: number, levelId: string) => {
    const base = elevation(levelId);
    return center[1] + (value + base - center[1]) * fy - base;
  };
  const size = (value: number) => Math.max(MIN_SIZE, value);
  const line = <T extends { id: string; start: Vec3; end: Vec3 }>(items: T[]) =>
    items.map((item) =>
      ids.has(item.id)
        ? { ...item, start: flat(item.start), end: flat(item.end) }
        : item,
    );
  const walls = line(project.walls).map((item) =>
    ids.has(item.id) ? { ...item, height: size(item.height * fy) } : item,
  );
  const span = (wall: { start: Vec3; end: Vec3 }) =>
    Math.hypot(wall.end[0] - wall.start[0], wall.end[2] - wall.start[2]);
  const instances = project.componentInstances.map((item) => {
    if (!ids.has(item.id)) return item;
    const relative = (item.rotation - yaw) / (Math.PI / 2);
    const aligned = Math.abs(relative - Math.round(relative)) < 1e-6;
    if (!aligned && Math.abs(fx - fz) > 1e-6)
      throw new Error(
        "Turned components stretch one at a time; select just one",
      );
    const swapped = aligned && Math.abs(Math.round(relative)) % 2 === 1;
    const base = elevation(item.levelId);
    const world = applyPoint(matrix, [
      item.position[0],
      item.position[1] + base,
      item.position[2],
    ]);
    return {
      ...item,
      position: [world[0], world[1] - base, world[2]] as Vec3,
      scale: [
        item.scale[0] * (swapped ? fz : fx),
        item.scale[1] * fy,
        item.scale[2] * (swapped ? fx : fz),
      ] as Vec3,
    };
  });
  return {
    ...project,
    walls,
    // Doors and windows keep their real size and slide with the wall.
    openings: project.openings.map((item) => {
      const before = project.walls.find((wall) => wall.id === item.hostWallId);
      const after = walls.find((wall) => wall.id === item.hostWallId);
      if (!before || !after || !ids.has(before.id)) return item;
      return { ...item, offset: (item.offset * span(after)) / span(before) };
    }),
    stairs: line(project.stairs),
    grids: line(project.grids),
    dimensions: line(project.dimensions),
    sectionCallouts: line(project.sectionCallouts),
    slabs: line(project.slabs),
    roofs: line(project.roofs).map((item) =>
      ids.has(item.id)
        ? {
            ...item,
            baseElevation: lift(item.baseElevation, item.levelId),
            rise: item.rise * fy,
          }
        : item,
    ),
    beams: line(project.beams).map((item) =>
      ids.has(item.id)
        ? {
            ...item,
            elevation: lift(item.elevation, item.levelId),
            depth: size(item.depth * fy),
          }
        : item,
    ),
    columns: project.columns.map((item) =>
      ids.has(item.id)
        ? {
            ...item,
            position: [
              flat(item.position)[0],
              lift(item.position[1], item.levelId),
              flat(item.position)[2],
            ] as Vec3,
            width: size(item.width * fx),
            depth: size(item.depth * fz),
            height: size(item.height * fy),
          }
        : item,
    ),
    componentInstances: instances,
    directSolids: project.directSolids.map((item) =>
      ids.has(item.id)
        ? transformSolid(item, levelLocal(project, item.levelId, matrix))
        : item,
    ),
  };
}
