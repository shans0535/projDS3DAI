import type { Material, Project, Vec3 } from "./model";
import { cross, dot, sub, unit } from "./solid-ops";

/** The part of an object that was clicked. */
export type PaintSpot = { normal?: Vec3; solidId?: string };

const slabTop = (slab: Project["slabs"][number]): Material =>
  slab.finishMaterial ??
  (slab.material === "timber" ? "timber" : ("stone-tile" as Material));

/** The material showing at a spot, or null for things that have none. */
export function materialAt(
  project: Project,
  id: string,
  { normal, solidId }: PaintSpot = {},
): string | null {
  const wall = project.walls.find((item) => item.id === id);
  if (wall)
    return normal && isInside(wall, normal)
      ? (wall.interiorMaterial ?? "plaster")
      : wall.material;
  const slab = project.slabs.find((item) => item.id === id);
  if (slab) return normal && normal[1] > 0.5 ? slabTop(slab) : slab.material;
  const instance = project.componentInstances.find((item) => item.id === id);
  if (instance)
    return (
      project.componentDefinitions
        .find((item) => item.id === instance.definitionId)
        ?.solids.find((item) => item.id === solidId)?.material ?? null
    );
  return (
    [
      project.roofs,
      project.stairs,
      project.columns,
      project.beams,
      project.directSolids,
    ]
      .flat()
      .find((item) => item.id === id)?.material ?? null
  );
}

// The second face of a wall lies to the left of the direction it was drawn.
const isInside = (wall: Project["walls"][number], normal: Vec3) =>
  dot(cross(unit(sub(wall.end, wall.start)), [0, 1, 0]), normal) > 0.5;

/** False for doors, notes and anything whose type sets its materials. */
export function canPaint(project: Project, id: string, material: string) {
  try {
    paintObject(project, id, material);
    return true;
  } catch {
    return false;
  }
}

/** Paints one object. Walls and slabs take a material on each side. */
export function paintObject(
  project: Project,
  id: string,
  painted: string,
  spot: PaintSpot = {},
): Project {
  const material = painted as Material;
  const { normal, solidId } = spot;
  const paint = <T extends { id: string }>(items: T[], patch: Partial<T>) =>
    items.map((item) => (item.id === id ? { ...item, ...patch } : item));
  const layered = (typeId?: string) =>
    project.bimTypes.find((type) => type.id === typeId)?.layers?.length;
  const wall = project.walls.find((item) => item.id === id);
  if (wall) {
    if (layered(wall.typeId))
      throw new Error("The type of this wall sets its materials");
    return {
      ...project,
      walls: paint(
        project.walls,
        normal && isInside(wall, normal)
          ? { interiorMaterial: material }
          : { material },
      ),
    };
  }
  const slab = project.slabs.find((item) => item.id === id);
  if (slab)
    return {
      ...project,
      slabs: paint(
        project.slabs,
        !normal
          ? { material, finishMaterial: material }
          : normal[1] > 0.5
            ? { finishMaterial: material }
            : { material, finishMaterial: slabTop(slab) },
      ),
    };
  const instance = project.componentInstances.find((item) => item.id === id);
  if (instance)
    return {
      ...project,
      componentDefinitions: project.componentDefinitions.map((definition) =>
        definition.id === instance.definitionId
          ? {
              ...definition,
              solids: definition.solids.map((solid) =>
                solidId === undefined || solid.id === solidId
                  ? { ...solid, material }
                  : solid,
              ),
            }
          : definition,
      ),
    };
  if (materialAt(project, id) === null)
    throw new Error("Doors, windows and notes keep their own finish");
  const structural = material as Project["columns"][number]["material"];
  return {
    ...project,
    roofs: paint(project.roofs, { material }),
    stairs: paint(project.stairs, { material }),
    columns: paint(project.columns, { material: structural }),
    beams: paint(project.beams, { material: structural }),
    directSolids: paint(project.directSolids, { material }),
  };
}
