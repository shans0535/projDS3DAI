import type { Project, Vec3 } from "./model";

export type CurtainWallPanel = {
  id: string;
  levelId: string;
  zone: "vision" | "spandrel";
  width: number;
  height: number;
  family: string;
};
export type VerticalTransportZone = {
  id: string;
  name: string;
  servedLevelIds: string[];
  elevatorCount: number;
  refugeLevelIds: string[];
};
export type AnalyticalModel = {
  schemaVersion: 1;
  nodes: Array<{ id: string; position: Vec3 }>;
  members: Array<{
    id: string;
    startNodeId: string;
    endNodeId: string;
    role: "column" | "core";
  }>;
  shells: Array<{ id: string; levelId: string; role: "floor" | "core" }>;
  loadCases: Array<{
    id: string;
    name: string;
    kind: "dead" | "live" | "wind-x" | "wind-z";
  }>;
};
export type MepSystem = {
  id: string;
  discipline: "mechanical" | "electrical" | "plumbing" | "fire";
  riserPosition: Vec3;
  diameter: number;
  servedLevelIds: string[];
};
export type CoordinationIssue = {
  id: string;
  severity: "error" | "warning" | "info";
  title: string;
  description: string;
  levelId?: string;
  status: "open" | "resolved";
};
export type DrawingRegisterItem = {
  number: string;
  name: string;
  revision: string;
  status: "work-in-progress" | "shared" | "published";
};
export type ConstructionPackage = {
  curtainWall: {
    panels: CurtainWallPanel[];
    mullionCount: number;
    familyCount: number;
  };
  verticalTransport: {
    zones: VerticalTransportZone[];
    stairCount: number;
    refugeLevelIds: string[];
  };
  analytical: AnalyticalModel;
  mep: {
    systems: MepSystem[];
    penetrations: number;
    clashes: CoordinationIssue[];
  };
  documents: { drawingRegister: DrawingRegisterItem[]; issueSet: string };
  validation: { issues: CoordinationIssue[]; passed: number; failed: number };
  audit: Array<{ action: string; actor: string; revision: string }>;
};

const supertall = (project: Project) => project.levels.length >= 24;

export function createCurtainWallSystem(
  project: Project,
): ConstructionPackage["curtainWall"] {
  if (!supertall(project))
    return { panels: [], mullionCount: 0, familyCount: 0 };
  const panels = project.levels.flatMap((level, levelIndex) => {
    const count = Math.max(
      12,
      42 - Math.floor((levelIndex / project.levels.length) * 24),
    );
    return Array.from({ length: count }, (_, index): CurtainWallPanel => ({
      id: `cw-${level.id}-${index + 1}`,
      levelId: level.id,
      zone: index % 4 === 0 ? "spandrel" : "vision",
      width: 1.5,
      height: index % 4 === 0 ? 0.9 : 3,
      family:
        index % 4 === 0
          ? "Unitized insulated spandrel"
          : "Unitized low-e vision panel",
    }));
  });
  return { panels, mullionCount: panels.length * 2, familyCount: 2 };
}

export function createVerticalTransport(
  project: Project,
): ConstructionPackage["verticalTransport"] {
  if (!supertall(project))
    return { zones: [], stairCount: project.stairs.length, refugeLevelIds: [] };
  const zoneSize = 36;
  const refugeLevelIds = project.levels
    .filter((_, index) => index > 0 && (index + 1) % 24 === 0)
    .map((level) => level.id);
  const zones = Array.from(
    { length: Math.ceil(project.levels.length / zoneSize) },
    (_, index): VerticalTransportZone => ({
      id: `elevator-zone-${index + 1}`,
      name: `Elevator zone ${index + 1}`,
      servedLevelIds: project.levels
        .slice(index * zoneSize, (index + 1) * zoneSize)
        .map((level) => level.id),
      elevatorCount: index === 0 ? 8 : 6,
      refugeLevelIds: refugeLevelIds.filter(
        (id) =>
          project.levels.findIndex((level) => level.id === id) >=
            index * zoneSize &&
          project.levels.findIndex((level) => level.id === id) <
            (index + 1) * zoneSize,
      ),
    }),
  );
  return { zones, stairCount: 2, refugeLevelIds };
}

export function createAnalyticalModel(project: Project): AnalyticalModel {
  const nodes: AnalyticalModel["nodes"] = [];
  const members: AnalyticalModel["members"] = [];
  project.columns.forEach((column) => {
    const levelElevation =
      (project.levels.find((level) => level.id === column.levelId)?.elevation ??
        0) + column.position[1];
    const base = `${column.id}-base`,
      top = `${column.id}-top`;
    nodes.push(
      {
        id: base,
        position: [column.position[0], levelElevation, column.position[2]],
      },
      {
        id: top,
        position: [
          column.position[0],
          levelElevation + column.height,
          column.position[2],
        ],
      },
    );
    members.push({
      id: `member-${column.id}`,
      startNodeId: base,
      endNodeId: top,
      role: "column",
    });
  });
  return {
    schemaVersion: 1,
    nodes,
    members,
    shells: project.slabs
      .map((slab) => ({
        id: `shell-${slab.id}`,
        levelId: slab.levelId,
        role: "floor" as const,
      }))
      .concat(
        project.directSolids
          .filter((solid) => solid.name.includes("floor plate"))
          .map((solid) => ({
            id: `shell-${solid.id}`,
            levelId: solid.levelId,
            role: "floor" as const,
          })),
      ),
    loadCases: [
      { id: "DL", name: "Dead load", kind: "dead" },
      { id: "LL", name: "Live load", kind: "live" },
      { id: "WX", name: "Wind X", kind: "wind-x" },
      { id: "WZ", name: "Wind Z", kind: "wind-z" },
    ],
  };
}

export function createMepCoordination(
  project: Project,
): ConstructionPackage["mep"] {
  if (!supertall(project)) return { systems: [], penetrations: 0, clashes: [] };
  const levelIds = project.levels.map((level) => level.id);
  const systems: MepSystem[] = [
    {
      id: "mep-supply",
      discipline: "mechanical",
      riserPosition: [-2.2, 0, 0],
      diameter: 1.4,
      servedLevelIds: levelIds,
    },
    {
      id: "mep-return",
      discipline: "mechanical",
      riserPosition: [2.2, 0, 0],
      diameter: 1.4,
      servedLevelIds: levelIds,
    },
    {
      id: "mep-power",
      discipline: "electrical",
      riserPosition: [0, 0, -2.2],
      diameter: 0.8,
      servedLevelIds: levelIds,
    },
    {
      id: "mep-water",
      discipline: "plumbing",
      riserPosition: [0, 0, 2.2],
      diameter: 0.6,
      servedLevelIds: levelIds,
    },
    {
      id: "mep-fire",
      discipline: "fire",
      riserPosition: [1.1, 0, 1.1],
      diameter: 0.35,
      servedLevelIds: levelIds,
    },
  ];
  const clashes = systems
    .filter(
      (system) =>
        Math.hypot(system.riserPosition[0], system.riserPosition[2]) <
        system.diameter,
    )
    .map((system): CoordinationIssue => ({
      id: `clash-${system.id}`,
      severity: "error",
      title: `${system.discipline} riser conflicts with core`,
      description: "Riser clearance intersects the protected core zone.",
      status: "open",
    }));
  return {
    systems,
    penetrations: systems.length * project.levels.length,
    clashes,
  };
}

export function createConstructionPackage(
  project: Project,
): ConstructionPackage {
  const curtainWall = createCurtainWallSystem(project);
  const verticalTransport = createVerticalTransport(project);
  const analytical = createAnalyticalModel(project);
  const mep = createMepCoordination(project);
  const issues: CoordinationIssue[] = [...mep.clashes];
  if (supertall(project) && verticalTransport.zones.length === 0)
    issues.push({
      id: "ids-vertical",
      severity: "error",
      title: "Vertical transportation missing",
      description: "High-rise projects require at least one elevator zone.",
      status: "open",
    });
  if (supertall(project) && curtainWall.panels.length === 0)
    issues.push({
      id: "ids-facade",
      severity: "warning",
      title: "Façade system missing",
      description: "No curtain-wall system is assigned.",
      status: "open",
    });
  const drawingRegister = project.sheets.map((sheet): DrawingRegisterItem => ({
    number: sheet.number,
    name: sheet.name,
    revision: sheet.revision,
    status: "work-in-progress",
  }));
  return {
    curtainWall,
    verticalTransport,
    analytical,
    mep,
    documents: {
      drawingRegister,
      issueSet: `${project.name} · coordination issue set`,
    },
    validation: { issues, passed: 6 - issues.length, failed: issues.length },
    audit: [
      {
        action: "Construction package generated",
        actor: "FORM AI Studio",
        revision: project.updatedAt,
      },
    ],
  };
}

export function compareConstructionRevisions(before: Project, after: Project) {
  return {
    levels: after.levels.length - before.levels.length,
    elements:
      after.walls.length +
      after.slabs.length +
      after.directSolids.length +
      after.columns.length -
      (before.walls.length +
        before.slabs.length +
        before.directSolids.length +
        before.columns.length),
    revisionFrom: before.updatedAt,
    revisionTo: after.updatedAt,
  };
}
