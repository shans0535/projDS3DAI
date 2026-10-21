import type { MaterialId } from "./materials";
import { MATERIAL_CATALOG } from "./materials";
import type { Project } from "./model";

export type QuantityRow = {
  levelId: string;
  levelName: string;
  category:
    "Walls" | "Slabs" | "Roofs" | "Openings" | "Rooms" | "Columns" | "Beams";
  material?: MaterialId;
  count: number;
  lengthM: number;
  areaM2: number;
  volumeM3: number;
  massKg: number;
};

type QuantityAccumulator = Omit<QuantityRow, "levelName" | "massKg">;
const length = (
  start: [number, number, number],
  end: [number, number, number],
) => Math.hypot(end[0] - start[0], end[2] - start[2]);
const rectangleArea = (
  start: [number, number, number],
  end: [number, number, number],
) => Math.abs(end[0] - start[0]) * Math.abs(end[2] - start[2]);
const round = (value: number) => Math.round(value * 1000) / 1000;

export function createQuantitySchedule(project: Project): QuantityRow[] {
  const rows = new Map<string, QuantityAccumulator>();
  const add = (row: QuantityAccumulator) => {
    const key = `${row.levelId}:${row.category}:${row.material ?? "none"}`;
    const current = rows.get(key);
    rows.set(
      key,
      current
        ? {
            ...current,
            count: current.count + row.count,
            lengthM: current.lengthM + row.lengthM,
            areaM2: current.areaM2 + row.areaM2,
            volumeM3: current.volumeM3 + row.volumeM3,
          }
        : row,
    );
  };
  for (const wall of project.walls) {
    const run = length(wall.start, wall.end);
    const grossArea = run * wall.height;
    const openingArea = project.openings
      .filter((opening) => opening.hostWallId === wall.id)
      .reduce((sum, opening) => sum + opening.width * opening.height, 0);
    const areaM2 = Math.max(0, grossArea - openingArea);
    add({
      levelId: wall.levelId,
      category: "Walls",
      material: wall.material,
      count: 1,
      lengthM: run,
      areaM2,
      volumeM3: areaM2 * wall.thickness,
    });
  }
  for (const slab of project.slabs) {
    const areaM2 = rectangleArea(slab.start, slab.end);
    add({
      levelId: slab.levelId,
      category: "Slabs",
      material: slab.material,
      count: 1,
      lengthM: 0,
      areaM2,
      volumeM3: areaM2 * slab.thickness,
    });
  }
  for (const roof of project.roofs) {
    const width = Math.abs(roof.end[0] - roof.start[0]);
    const depth = Math.abs(roof.end[2] - roof.start[2]);
    const span = roof.gableAxis === "x" ? depth : width;
    const ridgeLength = roof.gableAxis === "x" ? width : depth;
    const areaM2 = ridgeLength * 2 * Math.hypot(span / 2, roof.rise);
    add({
      levelId: roof.levelId,
      category: "Roofs",
      material: roof.material,
      count: 1,
      lengthM: ridgeLength,
      areaM2,
      volumeM3: areaM2 * roof.thickness,
    });
  }
  for (const opening of project.openings)
    add({
      levelId: opening.levelId,
      category: "Openings",
      count: 1,
      lengthM: 0,
      areaM2: opening.width * opening.height,
      volumeM3: 0,
    });
  for (const room of project.rooms)
    add({
      levelId: room.levelId,
      category: "Rooms",
      material: room.finish,
      count: 1,
      lengthM: room.perimeter,
      areaM2: room.area,
      volumeM3: 0,
    });
  for (const column of project.columns) {
    const volumeM3 = column.width * column.depth * column.height;
    add({
      levelId: column.levelId,
      category: "Columns",
      material: column.material,
      count: 1,
      lengthM: column.height,
      areaM2: 0,
      volumeM3,
    });
  }
  for (const beam of project.beams) {
    const run = length(beam.start, beam.end);
    add({
      levelId: beam.levelId,
      category: "Beams",
      material: beam.material,
      count: 1,
      lengthM: run,
      areaM2: 0,
      volumeM3: run * beam.width * beam.depth,
    });
  }
  const levelOrder = new Map(
    project.levels
      .slice()
      .sort((a, b) => a.elevation - b.elevation)
      .map((level, index) => [level.id, index]),
  );
  return [...rows.values()]
    .map((row) => ({
      ...row,
      levelName:
        project.levels.find((level) => level.id === row.levelId)?.name ??
        "Unknown level",
      lengthM: round(row.lengthM),
      areaM2: round(row.areaM2),
      volumeM3: round(row.volumeM3),
      massKg: round(
        row.volumeM3 *
          (row.material ? MATERIAL_CATALOG[row.material].densityKgM3 : 0),
      ),
    }))
    .sort(
      (left, right) =>
        (levelOrder.get(left.levelId) ?? 999) -
          (levelOrder.get(right.levelId) ?? 999) ||
        left.category.localeCompare(right.category) ||
        (left.material ?? "").localeCompare(right.material ?? ""),
    );
}
