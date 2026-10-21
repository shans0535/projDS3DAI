import { MATERIAL_CATALOG } from "./materials";
import type { Project, Vec3, Wall } from "./model";

export type RenderPrimitive = {
  id: string;
  kind: "box";
  size: Vec3;
  position: Vec3;
  rotationY: number;
  material: string;
};

export type RenderScene = {
  schemaVersion: 1;
  projectId: string;
  projectRevision: string;
  quality: "preview" | "final";
  width: number;
  height: number;
  camera: { position: Vec3; target: Vec3; fieldOfView: number };
  environment: {
    sunDirection: Vec3;
    sunIntensity: number;
    skyIntensity: number;
  };
  materials: typeof MATERIAL_CATALOG;
  primitives: RenderPrimitive[];
};

const elevationFor = (project: Project, levelId: string) =>
  project.levels.find((level) => level.id === levelId)?.elevation ?? 0;

const wallPrimitives = (project: Project, wall: Wall): RenderPrimitive[] => {
  const dx = wall.end[0] - wall.start[0];
  const dz = wall.end[2] - wall.start[2];
  const length = Math.hypot(dx, dz);
  if (length < 0.01) return [];
  const ux = dx / length;
  const uz = dz / length;
  const rotationY = -Math.atan2(dz, dx);
  const elevation = elevationFor(project, wall.levelId);
  const openings = project.openings
    .filter((opening) => opening.hostWallId === wall.id)
    .sort((left, right) => left.offset - right.offset);
  const result: RenderPrimitive[] = [];
  let cursor = 0;
  const add = (
    from: number,
    to: number,
    bottom: number,
    height: number,
    suffix: string,
  ) => {
    if (to - from <= 0.01 || height <= 0.01) return;
    const center = (from + to) / 2;
    result.push({
      id: `${wall.id}-${suffix}`,
      kind: "box",
      size: [to - from, height, wall.thickness],
      position: [
        wall.start[0] + ux * center,
        elevation + bottom + height / 2,
        wall.start[2] + uz * center,
      ],
      rotationY,
      material: wall.material,
    });
  };
  openings.forEach((opening, index) => {
    const left = Math.max(cursor, opening.offset - opening.width / 2);
    const right = Math.min(length, opening.offset + opening.width / 2);
    add(cursor, left, 0, wall.height, `${index}-left`);
    add(left, right, 0, opening.sillHeight, `${index}-sill`);
    const top = wall.height - opening.sillHeight - opening.height;
    add(left, right, opening.sillHeight + opening.height, top, `${index}-head`);
    cursor = right;
  });
  add(cursor, length, 0, wall.height, "end");
  return result;
};

export function createRenderScene(
  project: Project,
  quality: "preview" | "final" = "preview",
): RenderScene {
  const primitives: RenderPrimitive[] = project.walls.flatMap((wall) =>
    wallPrimitives(project, wall),
  );
  for (const slab of project.slabs) {
    const width = Math.abs(slab.end[0] - slab.start[0]);
    const depth = Math.abs(slab.end[2] - slab.start[2]);
    if (width < 0.01 || depth < 0.01) continue;
    primitives.push({
      id: slab.id,
      kind: "box",
      size: [width, slab.thickness, depth],
      position: [
        (slab.start[0] + slab.end[0]) / 2,
        elevationFor(project, slab.levelId) - slab.thickness / 2,
        (slab.start[2] + slab.end[2]) / 2,
      ],
      rotationY: 0,
      material: slab.material,
    });
  }
  for (const column of project.columns) {
    primitives.push({
      id: column.id,
      kind: "box",
      size: [column.width, column.height, column.depth],
      position: [
        column.position[0],
        elevationFor(project, column.levelId) + column.height / 2,
        column.position[2],
      ],
      rotationY: 0,
      material: column.material,
    });
  }
  for (const beam of project.beams) {
    const dx = beam.end[0] - beam.start[0];
    const dz = beam.end[2] - beam.start[2];
    const length = Math.hypot(dx, dz);
    if (length < 0.01) continue;
    primitives.push({
      id: beam.id,
      kind: "box",
      size: [length, beam.depth, beam.width],
      position: [
        (beam.start[0] + beam.end[0]) / 2,
        elevationFor(project, beam.levelId) + beam.elevation - beam.depth / 2,
        (beam.start[2] + beam.end[2]) / 2,
      ],
      rotationY: -Math.atan2(dz, dx),
      material: beam.material,
    });
  }
  return {
    schemaVersion: 1,
    projectId: project.id,
    projectRevision: project.updatedAt,
    quality,
    width: quality === "preview" ? 960 : 1920,
    height: quality === "preview" ? 540 : 1080,
    camera: { position: [11, 8, 11], target: [0, 1.4, 0], fieldOfView: 48 },
    environment: {
      sunDirection: [-0.45, -0.8, -0.3],
      sunIntensity: 3,
      skyIntensity: 0.75,
    },
    materials: MATERIAL_CATALOG,
    primitives,
  };
}
