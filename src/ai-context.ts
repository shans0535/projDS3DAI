import type { Project } from "./model";

export type AiProjectContext = {
  schemaVersion: 1;
  project: {
    id: string;
    revision: string;
    units: "metric";
    activeLevelId: string;
    levels: Array<{ id: string; name: string; elevation: number }>;
    walls: Array<{
      id: string;
      name: string;
      start: [number, number, number];
      end: [number, number, number];
      height: number;
      thickness: number;
      material: string;
      levelId: string;
    }>;
    openings: Array<{
      id: string;
      type: "door" | "window";
      hostWallId: string;
      offset: number;
      width: number;
      height: number;
      sillHeight: number;
    }>;
    rooms: Array<{ id: string; name: string; area: number; levelId: string }>;
    slabs: Array<{
      id: string;
      name: string;
      material: string;
      levelId: string;
    }>;
    roofs: Array<{
      id: string;
      name: string;
      material: string;
      levelId: string;
    }>;
  };
};

export const createAiProjectContext = (project: Project): AiProjectContext => ({
  schemaVersion: 1,
  project: {
    id: project.id,
    revision: project.updatedAt,
    units: project.units,
    activeLevelId: project.activeLevelId,
    levels: project.levels.map(({ id, name, elevation }) => ({
      id,
      name,
      elevation,
    })),
    walls: project.walls.map(
      ({ id, name, start, end, height, thickness, material, levelId }) => ({
        id,
        name,
        start,
        end,
        height,
        thickness,
        material,
        levelId,
      }),
    ),
    openings: project.openings.map(
      ({ id, type, hostWallId, offset, width, height, sillHeight }) => ({
        id,
        type,
        hostWallId,
        offset,
        width,
        height,
        sillHeight,
      }),
    ),
    rooms: project.rooms.map(({ id, name, area, levelId }) => ({
      id,
      name,
      area,
      levelId,
    })),
    slabs: project.slabs.map(({ id, name, material, levelId }) => ({
      id,
      name,
      material,
      levelId,
    })),
    roofs: project.roofs.map(({ id, name, material, levelId }) => ({
      id,
      name,
      material,
      levelId,
    })),
  },
});
