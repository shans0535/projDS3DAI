import {
  createEmptyProject,
  synchronizeExtrusionGeometry,
  type DirectSolid,
  type Project,
  type Vec3,
} from "./model";

export type SupertallConfig = {
  name: string;
  storeys: number;
  floorToFloor: number;
  podiumStoreys: number;
  mechanicalInterval: number;
  baseRadius: number;
  topRadius: number;
  spireHeight: number;
};

export const DEFAULT_SUPERTALL_CONFIG: SupertallConfig = {
  name: "Triad Supertall Systems Study",
  storeys: 168,
  floorToFloor: 3.9,
  podiumStoreys: 5,
  mechanicalInterval: 24,
  baseRadius: 34,
  topRadius: 9,
  spireHeight: 118,
};

const rotate = ([x, y, z]: Vec3, angle: number): Vec3 => [
  x * Math.cos(angle) - z * Math.sin(angle),
  y,
  x * Math.sin(angle) + z * Math.cos(angle),
];

export function triWingProfile(radius: number, rotation = 0): Vec3[] {
  const core = Math.max(4.5, radius * 0.22);
  const halfWing = Math.max(3.8, radius * 0.14);
  const points: Vec3[] = [];
  for (let wing = 0; wing < 3; wing += 1) {
    const angle = (wing * Math.PI * 2) / 3;
    const local: Vec3[] = [
      [core, 0, -halfWing],
      [radius, 0, -halfWing * 0.62],
      [radius, 0, halfWing * 0.62],
      [core, 0, halfWing],
    ];
    points.push(...local.map((point) => rotate(point, angle + rotation)));
  }
  return points;
}

const solid = (
  id: string,
  name: string,
  profile: Vec3[],
  height: number,
  material: DirectSolid["material"],
  levelId: string,
): DirectSolid =>
  synchronizeExtrusionGeometry({
    id,
    name,
    profile,
    holes: [],
    height,
    material,
    levelId,
  });

const boundedConfig = (input: Partial<SupertallConfig>): SupertallConfig => ({
  name: input.name?.trim() || DEFAULT_SUPERTALL_CONFIG.name,
  storeys: Math.round(
    Math.min(
      240,
      Math.max(24, input.storeys ?? DEFAULT_SUPERTALL_CONFIG.storeys),
    ),
  ),
  floorToFloor: Math.min(
    6,
    Math.max(3, input.floorToFloor ?? DEFAULT_SUPERTALL_CONFIG.floorToFloor),
  ),
  podiumStoreys: Math.round(
    Math.min(
      12,
      Math.max(
        1,
        input.podiumStoreys ?? DEFAULT_SUPERTALL_CONFIG.podiumStoreys,
      ),
    ),
  ),
  mechanicalInterval: Math.round(
    Math.min(
      40,
      Math.max(
        8,
        input.mechanicalInterval ?? DEFAULT_SUPERTALL_CONFIG.mechanicalInterval,
      ),
    ),
  ),
  baseRadius: Math.min(
    60,
    Math.max(18, input.baseRadius ?? DEFAULT_SUPERTALL_CONFIG.baseRadius),
  ),
  topRadius: Math.min(
    18,
    Math.max(5, input.topRadius ?? DEFAULT_SUPERTALL_CONFIG.topRadius),
  ),
  spireHeight: Math.min(
    220,
    Math.max(20, input.spireHeight ?? DEFAULT_SUPERTALL_CONFIG.spireHeight),
  ),
});

export function createSupertallProject(
  input: Partial<SupertallConfig> = {},
): Project {
  const config = boundedConfig(input);
  const project = createEmptyProject(config.name);
  const levels = Array.from({ length: config.storeys }, (_, index) => ({
    id: `triad-level-${String(index + 1).padStart(3, "0")}`,
    name:
      index < config.podiumStoreys
        ? `Podium ${index + 1}`
        : (index + 1) % config.mechanicalInterval === 0
          ? `Mechanical ${index + 1}`
          : `Level ${index + 1}`,
    elevation: index * config.floorToFloor,
  }));
  const occupiedHeight = config.storeys * config.floorToFloor;
  const directSolids: DirectSolid[] = [];

  levels.forEach((level, index) => {
    const progress = index / Math.max(1, config.storeys - 1);
    const tier = Math.floor(progress * 7);
    const steppedProgress = Math.min(1, tier / 7 + (progress % (1 / 7)) * 0.38);
    const radius =
      config.baseRadius +
      (config.topRadius - config.baseRadius) * steppedProgress;
    const rotation = tier * (Math.PI / 18);
    const isMechanical = (index + 1) % config.mechanicalInterval === 0;
    directSolids.push(
      solid(
        `triad-floor-${index + 1}`,
        isMechanical
          ? `Mechanical transfer floor ${index + 1}`
          : `Composite floor plate ${index + 1}`,
        triWingProfile(radius, rotation),
        isMechanical ? 0.65 : 0.22,
        "concrete",
        level.id,
      ),
    );
  });

  const groundId = levels[0].id;
  const coreRadius = config.topRadius * 0.62;
  directSolids.push(
    solid(
      "triad-core",
      "Reinforced concrete buttressed core",
      triWingProfile(coreRadius, 0),
      occupiedHeight,
      "concrete",
      groundId,
    ),
    solid(
      "triad-spire",
      "Tapered spire envelope",
      triWingProfile(2.1, 0),
      config.spireHeight,
      "concrete",
      levels[levels.length - 1].id,
    ),
  );

  const megaColumns = Array.from({ length: 6 }, (_, index) => {
    const angle = (index / 6) * Math.PI * 2;
    return {
      id: `triad-mega-column-${index + 1}`,
      name: `Perimeter mega-column ${index + 1}`,
      position: [
        Math.cos(angle) * config.baseRadius * 0.48,
        0,
        Math.sin(angle) * config.baseRadius * 0.48,
      ] as Vec3,
      width: 1.8,
      depth: 1.8,
      height: occupiedHeight * 0.72,
      material: "concrete" as const,
      levelId: groundId,
      typeId: "triad-column-type",
      propertySetIds: ["triad-structural-basis"],
    };
  });

  return {
    ...project,
    id: crypto.randomUUID(),
    name: config.name,
    level: levels[0],
    levels,
    activeLevelId: groundId,
    bimTypes: [
      {
        id: "triad-column-type",
        name: "Supertall reinforced concrete mega-column",
        ifcClass: "IfcColumnType",
        layers: [
          {
            name: "High-strength concrete",
            thickness: 1.8,
            material: "Concrete C80 conceptual",
          },
        ],
        propertySetIds: ["triad-structural-basis"],
      },
    ],
    propertySets: [
      {
        id: "triad-structural-basis",
        name: "Pset_ConceptualDesignBasis",
        properties: {
          Status: "Conceptual - engineer verification required",
          LateralSystem: "Buttressed core study",
          WindEngineeringRequired: true,
          PerformanceBasedDesignRequired: true,
          Storeys: config.storeys,
          FloorToFloor: config.floorToFloor,
        },
      },
    ],
    directSolids,
    columns: megaColumns,
    dimensions: [
      {
        id: "triad-height-dimension",
        name: "Occupied height",
        start: [config.baseRadius + 6, 0, 0],
        end: [config.baseRadius + 6, 0, occupiedHeight],
        offset: 2,
        levelId: groundId,
      },
    ],
    annotations: [
      {
        id: "triad-basis-note",
        name: "Design basis warning",
        text: "Conceptual geometry only · licensed structural, façade, fire, wind, vertical-transportation and MEP design required",
        position: [0, 0, config.baseRadius + 8],
        fontSize: 3,
        levelId: groundId,
      },
    ],
    sheets: [
      {
        id: "triad-sheet-g001",
        number: "G-001",
        name: "Supertall conceptual design basis",
        paper: "A3",
        revision: "00",
        views: [
          {
            id: "triad-base-plan",
            name: "Base plan",
            kind: "plan",
            levelId: groundId,
            scale: 200,
            position: [18, 18],
            size: [175, 210],
          },
          {
            id: "triad-mid-plan",
            name: "Mid-tower plan",
            kind: "plan",
            levelId: levels[Math.floor(levels.length / 2)].id,
            scale: 200,
            position: [210, 18],
            size: [175, 100],
          },
          {
            id: "triad-quantities",
            name: "Concept quantities",
            kind: "schedule",
            levelId: groundId,
            scale: 200,
            position: [210, 132],
            size: [175, 96],
            scheduleScope: "project",
          },
        ],
      },
    ],
    visualization: {
      ...project.visualization,
      activeCameraId: "triad-hero",
      cameras: [
        {
          id: "triad-hero",
          name: "Supertall skyline hero",
          position: [430, 265, 510],
          target: [0, occupiedHeight * 0.43, 0],
          fieldOfView: 35,
        },
        {
          id: "triad-base",
          name: "Arrival plaza",
          position: [90, 8, 110],
          target: [0, 28, 0],
          fieldOfView: 58,
        },
      ],
      environment: {
        ...project.visualization.environment,
        sunDirection: [-0.72, -0.42, 0.55],
        sunIntensity: 3.8,
        skyIntensity: 0.72,
        exposure: -0.45,
      },
    },
    updatedAt: new Date().toISOString(),
  };
}
