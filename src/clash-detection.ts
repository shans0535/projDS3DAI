import type { Beam, Column, Project, Slab, Vec3, Wall } from "./model";

export type ClashDiscipline = "architecture" | "structure";
export type ClashElement = {
  id: string;
  name: string;
  kind: "wall" | "slab" | "column" | "beam";
  discipline: ClashDiscipline;
  levelId: string;
  bounds: { minimum: Vec3; maximum: Vec3 };
};
export type ModelClash = {
  id: string;
  title: string;
  description: string;
  severity: "error" | "warning";
  status: "open";
  levelId: string;
  first: ClashElement;
  second: ClashElement;
  overlap: Vec3;
};

const levelElevation = (project: Project, levelId: string) =>
  project.levels.find(({ id }) => id === levelId)?.elevation ?? 0;
const ordered = (first: number, second: number) =>
  [Math.min(first, second), Math.max(first, second)] as const;
const wallElement = (project: Project, wall: Wall): ClashElement => {
  const elevation = levelElevation(project, wall.levelId);
  const [minimumX, maximumX] = ordered(wall.start[0], wall.end[0]);
  const [minimumZ, maximumZ] = ordered(wall.start[2], wall.end[2]);
  return {
    id: wall.id,
    name: wall.name,
    kind: "wall",
    discipline: "architecture",
    levelId: wall.levelId,
    bounds: {
      minimum: [
        minimumX - wall.thickness / 2,
        elevation,
        minimumZ - wall.thickness / 2,
      ],
      maximum: [
        maximumX + wall.thickness / 2,
        elevation + wall.height,
        maximumZ + wall.thickness / 2,
      ],
    },
  };
};
const slabElement = (project: Project, slab: Slab): ClashElement => {
  const elevation = levelElevation(project, slab.levelId);
  const [minimumX, maximumX] = ordered(slab.start[0], slab.end[0]);
  const [minimumZ, maximumZ] = ordered(slab.start[2], slab.end[2]);
  return {
    id: slab.id,
    name: slab.name,
    kind: "slab",
    discipline: "architecture",
    levelId: slab.levelId,
    bounds: {
      minimum: [minimumX, elevation - slab.thickness, minimumZ],
      maximum: [maximumX, elevation, maximumZ],
    },
  };
};
const columnElement = (project: Project, column: Column): ClashElement => {
  const elevation =
    levelElevation(project, column.levelId) + column.position[1];
  return {
    id: column.id,
    name: column.name,
    kind: "column",
    discipline: "structure",
    levelId: column.levelId,
    bounds: {
      minimum: [
        column.position[0] - column.width / 2,
        elevation,
        column.position[2] - column.depth / 2,
      ],
      maximum: [
        column.position[0] + column.width / 2,
        elevation + column.height,
        column.position[2] + column.depth / 2,
      ],
    },
  };
};
const beamElement = (project: Project, beam: Beam): ClashElement => {
  const centerY = levelElevation(project, beam.levelId) + beam.elevation;
  const [minimumX, maximumX] = ordered(beam.start[0], beam.end[0]);
  const [minimumZ, maximumZ] = ordered(beam.start[2], beam.end[2]);
  return {
    id: beam.id,
    name: beam.name,
    kind: "beam",
    discipline: "structure",
    levelId: beam.levelId,
    bounds: {
      minimum: [
        minimumX - beam.width / 2,
        centerY - beam.depth / 2,
        minimumZ - beam.width / 2,
      ],
      maximum: [
        maximumX + beam.width / 2,
        centerY + beam.depth / 2,
        maximumZ + beam.width / 2,
      ],
    },
  };
};

const intersection = (
  first: ClashElement,
  second: ClashElement,
): Vec3 | null => {
  const overlap: Vec3 = [0, 1, 2].map(
    (axis) =>
      Math.min(first.bounds.maximum[axis], second.bounds.maximum[axis]) -
      Math.max(first.bounds.minimum[axis], second.bounds.minimum[axis]),
  ) as Vec3;
  return overlap.every((value) => value > 0.001) ? overlap : null;
};

export const detectModelClashes = (project: Project): ModelClash[] => {
  const architecture = [
    ...project.walls.map((item) => wallElement(project, item)),
    ...project.slabs.map((item) => slabElement(project, item)),
  ];
  const structure = [
    ...project.columns.map((item) => columnElement(project, item)),
    ...project.beams.map((item) => beamElement(project, item)),
  ];
  const clashes: ModelClash[] = [];
  for (const first of architecture)
    for (const second of structure) {
      const overlap = intersection(first, second);
      if (!overlap) continue;
      const ids = [first.id, second.id].sort();
      clashes.push({
        id: `clash-${ids[0]}-${ids[1]}`,
        title: `${first.name} conflicts with ${second.name}`,
        description: `${first.kind} and ${second.kind} overlap by ${overlap.map((value) => `${value.toFixed(3)} m`).join(" × ")}.`,
        severity:
          overlap[0] * overlap[1] * overlap[2] > 0.01 ? "error" : "warning",
        status: "open",
        levelId: first.levelId,
        first,
        second,
        overlap,
      });
    }
  return clashes.sort((first, second) => first.id.localeCompare(second.id));
};
