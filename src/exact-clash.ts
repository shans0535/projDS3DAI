import type { ModelClash } from "./clash-detection";
import { evaluateGeometry, type GeometryMesh } from "./geometry-client";
import {
  hashGeometryRecipe,
  type GeometryRecipe,
  type Project,
  type Vec3,
} from "./model";

export type ExactClashResult = {
  candidateId: string;
  status: "confirmed" | "clear" | "error";
  intersectionVolume: number;
  kernel: string;
  message?: string;
};

type GeometryEvaluator = (
  bodyId: string,
  recipeHash: string,
  recipe: GeometryRecipe,
) => Promise<Pick<GeometryMesh, "massProperties">>;

const rectangle = (
  start: Vec3,
  end: Vec3,
  halfWidth: number,
  elevation: number,
): Vec3[] => {
  const dx = end[0] - start[0];
  const dz = end[2] - start[2];
  const length = Math.hypot(dx, dz);
  if (length <= 1e-7) throw new Error("Linear element has no length");
  const offsetX = (-dz / length) * halfWidth;
  const offsetZ = (dx / length) * halfWidth;
  return [
    [start[0] + offsetX, elevation, start[2] + offsetZ],
    [end[0] + offsetX, elevation, end[2] + offsetZ],
    [end[0] - offsetX, elevation, end[2] - offsetZ],
    [start[0] - offsetX, elevation, start[2] - offsetZ],
  ];
};

const levelElevation = (project: Project, levelId: string) =>
  project.levels.find(({ id }) => id === levelId)?.elevation ?? 0;

export function clashElementRecipe(
  project: Project,
  id: string,
): GeometryRecipe | null {
  const wall = project.walls.find((item) => item.id === id);
  if (wall) {
    const elevation = levelElevation(project, wall.levelId);
    return {
      kind: "extrusion",
      profile: rectangle(wall.start, wall.end, wall.thickness / 2, elevation),
      holes: [],
      height: wall.height,
    };
  }
  const slab = project.slabs.find((item) => item.id === id);
  if (slab) {
    const elevation = levelElevation(project, slab.levelId);
    const minX = Math.min(slab.start[0], slab.end[0]);
    const maxX = Math.max(slab.start[0], slab.end[0]);
    const minZ = Math.min(slab.start[2], slab.end[2]);
    const maxZ = Math.max(slab.start[2], slab.end[2]);
    return {
      kind: "extrusion",
      profile: [
        [minX, elevation, minZ],
        [maxX, elevation, minZ],
        [maxX, elevation, maxZ],
        [minX, elevation, maxZ],
      ],
      holes: [],
      height: -slab.thickness,
    };
  }
  const column = project.columns.find((item) => item.id === id);
  if (column) {
    const elevation =
      levelElevation(project, column.levelId) + column.position[1];
    const halfX = column.width / 2;
    const halfZ = column.depth / 2;
    return {
      kind: "extrusion",
      profile: [
        [column.position[0] - halfX, elevation, column.position[2] - halfZ],
        [column.position[0] + halfX, elevation, column.position[2] - halfZ],
        [column.position[0] + halfX, elevation, column.position[2] + halfZ],
        [column.position[0] - halfX, elevation, column.position[2] + halfZ],
      ],
      holes: [],
      height: column.height,
    };
  }
  const beam = project.beams.find((item) => item.id === id);
  if (beam) {
    const center = levelElevation(project, beam.levelId) + beam.elevation;
    return {
      kind: "extrusion",
      profile: rectangle(
        beam.start,
        beam.end,
        beam.width / 2,
        center - beam.depth / 2,
      ),
      holes: [],
      height: beam.depth,
    };
  }
  return null;
}

export async function qualifyClashesExactly(
  project: Project,
  candidates: ModelClash[],
  evaluator: GeometryEvaluator = evaluateGeometry,
  tolerance = 1e-9,
): Promise<ExactClashResult[]> {
  return Promise.all(
    candidates.map(async (candidate) => {
      const left = clashElementRecipe(project, candidate.first.id);
      const right = clashElementRecipe(project, candidate.second.id);
      if (!left || !right)
        return {
          candidateId: candidate.id,
          status: "error" as const,
          intersectionVolume: 0,
          kernel: "OCCT",
          message: "Exact geometry is unavailable for one or more elements",
        };
      const recipe: GeometryRecipe = {
        kind: "boolean",
        operation: "intersect",
        left,
        right,
      };
      try {
        const result = await evaluator(
          `clash-${candidate.id}`,
          hashGeometryRecipe(recipe),
          recipe,
        );
        const volume = result.massProperties.volume;
        if (!Number.isFinite(volume) || volume < 0)
          throw new Error("Geometry kernel returned an invalid volume");
        return {
          candidateId: candidate.id,
          status:
            volume > tolerance ? ("confirmed" as const) : ("clear" as const),
          intersectionVolume: volume,
          kernel: "OCCT",
        };
      } catch (error) {
        return {
          candidateId: candidate.id,
          status: "error" as const,
          intersectionVolume: 0,
          kernel: "OCCT",
          message: String(error),
        };
      }
    }),
  );
}
