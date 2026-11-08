import {
  createDefaultVisualization,
  DEFAULT_PUBLISHING_PROFILE,
  type Level,
  type Project,
  type Vec3,
} from "./model";

export type BenchmarkFixtureSize = "small" | "medium" | "stress";

const FIXTURE_SHAPES: Record<
  BenchmarkFixtureSize,
  { levelCount: number; modulesPerLevel: number }
> = {
  small: { levelCount: 1, modulesPerLevel: 4 },
  medium: { levelCount: 4, modulesPerLevel: 24 },
  stress: { levelCount: 8, modulesPerLevel: 80 },
};

const point = (x: number, z: number): Vec3 => [x, 0, z];

export function createBenchmarkProject(size: BenchmarkFixtureSize): Project {
  const shape = FIXTURE_SHAPES[size];
  const levels: Level[] = Array.from(
    { length: shape.levelCount },
    (_, index) => ({
      id: `benchmark-${size}-level-${index + 1}`,
      name: `Level ${index + 1}`,
      elevation: index * 3.2,
    }),
  );
  const project: Project = {
    schemaVersion: 3,
    id: `benchmark-${size}-project`,
    name: `Benchmark ${size} project`,
    units: "metric",
    level: levels[0],
    levels,
    activeLevelId: levels[0].id,
    bimTypes: [],
    propertySets: [],
    walls: [],
    slabs: [],
    roofs: [],
    openings: [],
    rooms: [],
    stairs: [],
    grids: [],
    columns: [],
    beams: [],
    directSolids: [],
    componentDefinitions: [],
    componentInstances: [],
    dimensions: [],
    annotations: [],
    roomTags: [],
    sectionCallouts: [],
    federatedModels: [],
    coordinationIssues: [],
    aiAuditRecords: [],
    idsValidationRuns: [],
    pointCloudDatasets: [],
    roads: [],
    site: {
      location: {
        latitude: 0,
        longitude: 0,
        elevation: 0,
        trueNorth: 0,
        timeZone: "UTC",
      },
      terrainPoints: [],
    },
    drawingIssues: [],
    publishing: {
      activeProfileId: DEFAULT_PUBLISHING_PROFILE.id,
      profiles: [structuredClone(DEFAULT_PUBLISHING_PROFILE)],
    },
    sheets: [
      {
        id: `benchmark-${size}-sheet`,
        number: "A-101",
        name: "Benchmark plan",
        paper: "A3",
        revision: "00",
        views: [
          {
            id: `benchmark-${size}-plan-view`,
            name: "Benchmark ground floor plan",
            kind: "plan",
            levelId: levels[0].id,
            scale: 100,
            position: [20, 20],
            size: [270, 220],
          },
        ],
      },
    ],
    visualization: createDefaultVisualization(),
    authoring: {
      version: 1,
      tags: [],
      scenes: [],
      style: {},
      sectionPlanes: [],
      embeddedAssets: [],
    },
    updatedAt: "2026-01-01T00:00:00.000Z",
  };

  levels.forEach((level, levelIndex) => {
    for (
      let moduleIndex = 0;
      moduleIndex < shape.modulesPerLevel;
      moduleIndex += 1
    ) {
      const prefix = `benchmark-${size}-${levelIndex + 1}-${moduleIndex + 1}`;
      const column = moduleIndex % 10;
      const row = Math.floor(moduleIndex / 10);
      const x = column * 7;
      const z = row * 6;
      const corners = [
        point(x, z),
        point(x + 6, z),
        point(x + 6, z + 5),
        point(x, z + 5),
      ] as const;
      const wallIds = ["north", "east", "south", "west"].map(
        (side) => `${prefix}-wall-${side}`,
      );
      project.walls.push(
        ...wallIds.map((id, sideIndex) => ({
          id,
          name: `Module ${moduleIndex + 1} wall ${sideIndex + 1}`,
          start: corners[sideIndex],
          end: corners[(sideIndex + 1) % corners.length],
          height: 3,
          thickness: 0.22,
          material:
            sideIndex === 3 ? ("concrete" as const) : ("plaster" as const),
          levelId: level.id,
        })),
      );
      project.openings.push(
        {
          id: `${prefix}-door`,
          name: `Module ${moduleIndex + 1} door`,
          type: "door",
          hostWallId: wallIds[0],
          offset: 3,
          width: 1.1,
          height: 2.2,
          sillHeight: 0,
          levelId: level.id,
        },
        {
          id: `${prefix}-window`,
          name: `Module ${moduleIndex + 1} window`,
          type: "window",
          hostWallId: wallIds[2],
          offset: 3,
          width: 1.8,
          height: 1.35,
          sillHeight: 0.85,
          levelId: level.id,
        },
      );
      project.slabs.push({
        id: `${prefix}-slab`,
        name: `Module ${moduleIndex + 1} slab`,
        start: point(x, z),
        end: point(x + 6, z + 5),
        thickness: 0.2,
        material: "concrete",
        levelId: level.id,
      });
      project.columns.push({
        id: `${prefix}-column`,
        name: `Module ${moduleIndex + 1} column`,
        position: point(x + 0.25, z + 0.25),
        width: 0.3,
        depth: 0.3,
        height: 3,
        material: "steel",
        levelId: level.id,
      });
    }
  });

  return project;
}

export function countBenchmarkEntities(project: Project): number {
  return (
    project.levels.length +
    project.bimTypes.length +
    project.propertySets.length +
    project.walls.length +
    project.slabs.length +
    project.roofs.length +
    project.openings.length +
    project.rooms.length +
    project.stairs.length +
    project.grids.length +
    project.columns.length +
    project.beams.length +
    project.directSolids.length +
    project.componentDefinitions.length +
    project.componentInstances.length +
    project.dimensions.length +
    project.annotations.length +
    project.roomTags.length +
    project.sectionCallouts.length +
    project.sheets.length
  );
}
