import type {
  DirectSolid,
  HostedOpening,
  Material,
  Project,
  Vec3,
} from "./model";
import {
  add,
  dot,
  prismRecipe,
  pushPullRecipe,
  shapeOnFaceRecipe,
  sub,
  times,
  unit,
  withRecipe,
  type FaceLoop,
} from "./solid-ops";
import { groupIds } from "./organise";
import { arcPoints } from "./shape-outlines";
import { newWall, useEditorStore, type ProjectEdit } from "./store";

const elevationOf = (project: Project, levelId: string) =>
  project.levels.find((level) => level.id === levelId)?.elevation ?? 0;
const MIN = 0.02;
const grown = (value: number, change: number) => {
  if (value + change < MIN) throw new Error("That would leave nothing behind");
  return value + change;
};
const across = (start: Vec3, end: Vec3) =>
  unit([end[0] - start[0], 0, end[2] - start[2]]);

/** Moves one flat face of any object; positive distances add material. */
export function pushFace(
  project: Project,
  id: string,
  face: FaceLoop,
  distance: number,
): Project {
  const { normal } = face;
  const up = normal[1] > 0.99;
  const down = normal[1] < -0.99;
  const replace = <T extends { id: string }>(items: T[], patch: Partial<T>) =>
    items.map((item) => (item.id === id ? { ...item, ...patch } : item));
  const solid = project.directSolids.find((item) => item.id === id);
  if (solid) {
    const lower = (ring: Vec3[]) =>
      ring.map((point) =>
        add(point, [0, -elevationOf(project, solid.levelId), 0]),
      );
    return {
      ...project,
      directSolids: project.directSolids.map((item) =>
        item.id === id
          ? withRecipe(
              item,
              pushPullRecipe(
                item.geometry.recipe,
                {
                  normal,
                  origin: lower([face.origin])[0],
                  outer: lower(face.outer),
                  holes: face.holes.map(lower),
                },
                distance,
              ),
            )
          : item,
      ),
    };
  }
  const push = times(normal, distance);
  const wall = project.walls.find((item) => item.id === id);
  if (wall) {
    if (up)
      return {
        ...project,
        walls: replace(project.walls, { height: grown(wall.height, distance) }),
      };
    const along = dot(across(wall.start, wall.end), normal);
    if (Math.abs(along) > 0.99) {
      grown(Math.hypot(...sub(wall.end, wall.start)), distance);
      return along > 0
        ? {
            ...project,
            walls: replace(project.walls, { end: add(wall.end, push) }),
          }
        : {
            ...project,
            walls: replace(project.walls, { start: add(wall.start, push) }),
            openings: project.openings.map((item) =>
              item.hostWallId === id
                ? { ...item, offset: item.offset + distance }
                : item,
            ),
          };
    }
    if (Math.abs(along) < 0.01 && !down)
      return {
        ...project,
        // Both sides move, so corners keep meeting on the centre line.
        walls: replace(project.walls, {
          thickness: grown(wall.thickness, distance * 2),
        }),
      };
    throw new Error("Walls stand on their level; push another face");
  }
  const slab = project.slabs.find((item) => item.id === id);
  if (slab) {
    if (up)
      throw new Error("The top of a slab is its level; push another face");
    if (down)
      return {
        ...project,
        slabs: replace(project.slabs, {
          thickness: grown(slab.thickness, distance),
        }),
      };
    const at = Math.abs(normal[0]) > Math.abs(normal[2]) ? 0 : 2;
    const outward = Math.sign(normal[at]);
    const far = slab.end[at] > slab.start[at] === outward > 0 ? "end" : "start";
    grown(Math.abs(slab.end[at] - slab.start[at]), distance);
    return {
      ...project,
      slabs: replace(project.slabs, { [far]: add(slab[far], push) }),
    };
  }
  const column = project.columns.find((item) => item.id === id);
  if (column) {
    const size =
      up || down
        ? { height: grown(column.height, distance) }
        : Math.abs(normal[0]) > 0.99
          ? { width: grown(column.width, distance) }
          : { depth: grown(column.depth, distance) };
    const shift = up ? 0 : down ? 1 : 0.5;
    return {
      ...project,
      columns: replace(project.columns, {
        ...size,
        position: add(column.position, push, shift),
      }),
    };
  }
  const beam = project.beams.find((item) => item.id === id);
  if (beam) {
    const along = dot(across(beam.start, beam.end), normal);
    const patch =
      up || down
        ? {
            depth: grown(beam.depth, distance),
            elevation: beam.elevation + (up ? distance : 0),
          }
        : along > 0.99
          ? { end: add(beam.end, push) }
          : along < -0.99
            ? { start: add(beam.start, push) }
            : { width: grown(beam.width, distance * 2) };
    return { ...project, beams: replace(project.beams, patch) };
  }
  if (project.componentInstances.some((item) => item.id === id))
    throw new Error("Double-click the component to edit inside it");
  throw new Error("This object is changed in the inspector instead");
}

/** Raises a drawn outline from a face, or cuts it in. */
export function extrudeOnFace(
  project: Project,
  id: string,
  outline: Vec3[],
  normal: Vec3,
  depth: number,
  holes: Vec3[][] = [],
): ProjectEdit {
  const host = project.directSolids.find((item) => item.id === id);
  if (host) {
    const drop = -elevationOf(project, host.levelId);
    return {
      project: {
        ...project,
        directSolids: project.directSolids.map((item) =>
          item.id === id
            ? withRecipe(
                item,
                shapeOnFaceRecipe(
                  item.geometry.recipe,
                  outline.map((point) => add(point, [0, drop, 0])),
                  normal,
                  depth,
                  holes.map((ring) =>
                    ring.map((point) => add(point, [0, drop, 0])),
                  ),
                ),
              )
            : item,
        ),
      },
      selectedIds: [id],
    };
  }
  if (depth < 0) {
    if (holes.length)
      throw new Error("Only free-form solids can have a border cut in");
    return cutOpening(project, id, outline, normal);
  }
  const owner = [
    project.walls,
    project.slabs,
    project.roofs,
    project.stairs,
    project.columns,
    project.beams,
    project.componentInstances,
  ]
    .flat()
    .find((item) => item.id === id);
  const levelId = owner?.levelId ?? project.activeLevelId;
  const drop = -elevationOf(project, levelId);
  const solid = newSolid(
    `Solid ${project.directSolids.length + 1}`,
    prismRecipe({
      profile: outline.map((point) => add(point, [0, drop, 0])),
      holes: holes.map((ring) => ring.map((point) => add(point, [0, drop, 0]))),
      vector: times(normal, depth),
    }),
    levelId,
    owner && "material" in owner && owner.material !== "steel"
      ? (owner.material as Material)
      : "concrete",
  );
  return {
    project: { ...project, directSolids: [...project.directSolids, solid] },
    selectedIds: [solid.id],
  };
}

export const newSolid = (
  name: string,
  recipe: DirectSolid["geometry"]["recipe"],
  levelId: string,
  material: Material,
): DirectSolid =>
  withRecipe(
    {
      id: crypto.randomUUID(),
      name,
      profile: [],
      holes: [],
      height: 1,
      material,
      levelId,
      geometry: undefined as never,
    },
    recipe,
  );

/** A rectangle pushed into a wall becomes a real window or door. */
function cutOpening(
  project: Project,
  id: string,
  outline: Vec3[],
  normal: Vec3,
): ProjectEdit {
  const wall = project.walls.find((item) => item.id === id);
  if (!wall) throw new Error("Shapes can only be pushed into solids and walls");
  const along = across(wall.start, wall.end);
  if (outline.length !== 4 || Math.abs(dot(along, normal)) > 0.01 || normal[1])
    throw new Error("Draw a rectangle on the side of a wall to cut it");
  const base = elevationOf(project, wall.levelId);
  const spans = outline.map((point) => dot(sub(point, wall.start), along));
  const heights = outline.map((point) => point[1] - base);
  const width = Math.max(...spans) - Math.min(...spans);
  const sill = Math.max(0, Math.min(...heights));
  if (width < 0.2 || Math.max(...heights) - sill < 0.2)
    throw new Error("Openings need to be at least 0.2 m wide and high");
  const type = sill < 0.05 ? "door" : "window";
  const opening: HostedOpening = {
    id: crypto.randomUUID(),
    name: `${type === "door" ? "Door" : "Window"} ${project.openings.filter((item) => item.type === type).length + 1}`,
    type,
    hostWallId: id,
    offset: (Math.max(...spans) + Math.min(...spans)) / 2,
    width,
    height: Math.max(...heights) - sill,
    sillHeight: type === "door" ? 0 : sill,
    levelId: wall.levelId,
  };
  const clash = project.openings.some(
    (item) =>
      item.hostWallId === id &&
      Math.abs(item.offset - opening.offset) <
        (item.width + opening.width) / 2 + 0.1,
  );
  if (clash) throw new Error("That overlaps another door or window");
  return {
    project: { ...project, openings: [...project.openings, opening] },
    selectedIds: [opening.id],
  };
}

/** A run of short walls along an arc, grouped so they move as one. */
export function curvedWall(
  project: Project,
  start: Vec3,
  end: Vec3,
  bulge: number,
): ProjectEdit {
  const flat = ([x, , z]: Vec3): Vec3 => [x, 0, z];
  const points = arcPoints(
    flat(start),
    flat(end),
    bulge,
    [0, 1, 0],
    (angle, radius) =>
      // Pieces turn about 10° each but stay long enough to be walls.
      Math.max(
        2,
        Math.min(Math.ceil(angle / 0.18), Math.floor((angle * radius) / 0.3)),
      ),
  );
  const walls = points.slice(1).map((point, at) => ({
    ...newWall(project, points[at], point),
    name: `Curved wall ${project.walls.length + 1} · ${at + 1}`,
  }));
  if (
    walls.some(
      ({ start: [x, , z], end: [toX, , toZ] }) =>
        Math.hypot(toX - x, toZ - z) < 0.25,
    )
  )
    throw new Error("That curve is too small for walls");
  const selectedIds = walls.map(({ id }) => id);
  const placed = { ...project, walls: [...project.walls, ...walls] };
  return {
    project:
      groupIds(placed, selectedIds, useEditorStore.getState().openGroup) ??
      placed,
    selectedIds,
  };
}
