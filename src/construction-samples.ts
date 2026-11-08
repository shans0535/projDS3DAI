import {
  createEmptyProject,
  synchronizeExtrusionGeometry,
  type DirectSolid,
  type Project,
  type Vec3,
} from "./model";

export type ConstructionSampleId =
  | "civic-hospital"
  | "metro-interchange"
  | "stadium-bowl"
  | "industrial-plant"
  | "timber-campus";

const rectangle = (x0: number, z0: number, x1: number, z1: number): Vec3[] => [
  [x0, 0, z0],
  [x1, 0, z0],
  [x1, 0, z1],
  [x0, 0, z1],
];
const solid = (
  id: string,
  name: string,
  profile: Vec3[],
  height: number,
  material: DirectSolid["material"],
  levelId: string,
) =>
  synchronizeExtrusionGeometry({
    id,
    name,
    profile,
    holes: [],
    height,
    material,
    levelId,
  });
const levels = (prefix: string, count: number, spacing: number) =>
  Array.from({ length: count }, (_, index) => ({
    id: `${prefix}-level-${index + 1}`,
    name: index === 0 ? "Ground" : `Level ${index + 1}`,
    elevation: index * spacing,
  }));

function baseProject(
  name: string,
  prefix: string,
  levelCount: number,
  spacing: number,
): Project {
  const project = createEmptyProject(name);
  const projectLevels = levels(prefix, levelCount, spacing);
  return {
    ...project,
    id: crypto.randomUUID(),
    name,
    level: projectLevels[0],
    levels: projectLevels,
    activeLevelId: projectLevels[0].id,
    propertySets: [
      {
        id: `${prefix}-basis`,
        name: "Pset_ConstructionSampleBasis",
        properties: {
          Status:
            "Construction coordination sample - professional verification required",
          DisciplineCoordination: true,
          Revision: "P01",
        },
      },
    ],
    updatedAt: new Date().toISOString(),
  };
}

export function createCivicHospital(): Project {
  const project = baseProject("Northlight Civic Hospital", "hospital", 9, 4.2);
  const floorPlates = project.levels.map((level, index) =>
    solid(
      `hospital-floor-${index + 1}`,
      `Clinical floor plate ${index + 1}`,
      rectangle(-42, -25, 42, 25),
      0.32,
      "concrete",
      level.id,
    ),
  );
  const wings = [
    [-40, -24, -8, 24],
    [8, -24, 40, 24],
    [-7, -18, 7, 18],
  ] as const;
  return {
    ...project,
    directSolids: [
      ...floorPlates,
      ...wings.map((bounds, index) =>
        solid(
          `hospital-wing-${index + 1}`,
          ["Diagnostic wing", "Inpatient wing", "Clinical core"][index],
          rectangle(bounds[0], bounds[1], bounds[2], bounds[3]),
          index === 2 ? 37.4 : 33.5,
          index === 2 ? "concrete" : "plaster",
          project.activeLevelId,
        ),
      ),
    ],
    columns: Array.from({ length: 36 }, (_, index) => ({
      id: `hospital-column-${index + 1}`,
      name: `Clinical grid column ${index + 1}`,
      position: [
        -35 + (index % 9) * 8.75,
        0,
        -18 + Math.floor(index / 9) * 12,
      ] as Vec3,
      width: 0.65,
      depth: 0.65,
      height: 37.4,
      material: "concrete" as const,
      levelId: project.activeLevelId,
      propertySetIds: ["hospital-basis"],
    })),
    annotations: [
      {
        id: "hospital-note",
        name: "Clinical planning basis",
        text: "Emergency · diagnostics · surgery · inpatient · isolation · central plant",
        position: [0, 0, 31],
        fontSize: 3,
        levelId: project.activeLevelId,
      },
    ],
    sheets: [
      {
        id: "hospital-sheet",
        number: "A-100",
        name: "Hospital coordination plans",
        paper: "A3",
        revision: "P01",
        views: [
          {
            id: "hospital-plan",
            name: "Clinical floor",
            kind: "plan",
            levelId: project.levels[2].id,
            scale: 200,
            position: [20, 18],
            size: [245, 210],
          },
          {
            id: "hospital-schedule",
            name: "Element schedule",
            kind: "schedule",
            levelId: project.activeLevelId,
            scale: 200,
            position: [280, 18],
            size: [105, 210],
            scheduleScope: "project",
          },
        ],
      },
    ],
    visualization: {
      ...project.visualization,
      activeCameraId: "hospital-camera",
      cameras: [
        {
          id: "hospital-camera",
          name: "Hospital campus",
          position: [112, 64, 125],
          target: [0, 15, 0],
          fieldOfView: 42,
        },
      ],
    },
  };
}

export function createMetroInterchange(): Project {
  const project = baseProject("Meridian Metro Interchange", "metro", 4, 7);
  const ground = project.activeLevelId;
  return {
    ...project,
    directSolids: [
      solid(
        "metro-concourse",
        "Passenger concourse",
        rectangle(-65, -18, 65, 18),
        1,
        "concrete",
        project.levels[2].id,
      ),
      solid(
        "metro-platform-a",
        "Platform A",
        rectangle(-62, -13, 62, -7),
        0.55,
        "concrete",
        project.levels[0].id,
      ),
      solid(
        "metro-platform-b",
        "Platform B",
        rectangle(-62, 7, 62, 13),
        0.55,
        "concrete",
        project.levels[0].id,
      ),
      solid(
        "metro-canopy",
        "Long-span interchange canopy",
        rectangle(-70, -24, 70, 24),
        2.2,
        "concrete",
        project.levels[3].id,
      ),
    ],
    columns: Array.from({ length: 28 }, (_, index) => ({
      id: `metro-column-${index + 1}`,
      name: `Canopy column ${index + 1}`,
      position: [-60 + (index % 14) * 9.2, 0, index < 14 ? -17 : 17] as Vec3,
      width: 0.55,
      depth: 0.55,
      height: 21,
      material: "steel" as const,
      levelId: ground,
      propertySetIds: ["metro-basis"],
    })),
    annotations: [
      {
        id: "metro-note",
        name: "Rail systems basis",
        text: "Twin platforms · paid concourse · smoke extract · evacuation and accessibility zones",
        position: [0, 0, 29],
        fontSize: 3,
        levelId: ground,
      },
    ],
    sheets: [
      {
        id: "metro-sheet",
        number: "G-101",
        name: "Interchange general arrangement",
        paper: "A3",
        revision: "P01",
        views: [
          {
            id: "metro-plan",
            name: "Platform level",
            kind: "plan",
            levelId: ground,
            scale: 200,
            position: [18, 18],
            size: [365, 210],
          },
        ],
      },
    ],
    visualization: {
      ...project.visualization,
      activeCameraId: "metro-camera",
      cameras: [
        {
          id: "metro-camera",
          name: "Interchange arrival",
          position: [120, 40, 95],
          target: [0, 8, 0],
          fieldOfView: 46,
        },
      ],
    },
  };
}

export function createStadiumBowl(): Project {
  const project = baseProject("Horizon Stadium Bowl", "stadium", 6, 6);
  const rings = [58, 49, 39, 29];
  const ringProfile = (outer: number, inner: number): Vec3[] => {
    const outerPoints = Array.from({ length: 48 }, (_, index): Vec3 => [
      Math.cos((index / 48) * Math.PI * 2) * outer,
      0,
      Math.sin((index / 48) * Math.PI * 2) * outer,
    ]);
    const innerPoints = Array.from({ length: 48 }, (_, index): Vec3 => [
      Math.cos(((47 - index) / 48) * Math.PI * 2) * inner,
      0,
      Math.sin(((47 - index) / 48) * Math.PI * 2) * inner,
    ]);
    return [...outerPoints, ...innerPoints];
  };
  return {
    ...project,
    directSolids: [
      ...rings
        .slice(0, 3)
        .map((outer, index) =>
          solid(
            `stadium-tier-${index + 1}`,
            `Seating tier ${index + 1}`,
            ringProfile(outer, rings[index + 1]),
            4.5 + index * 2,
            "concrete",
            project.levels[index].id,
          ),
        ),
      solid(
        "stadium-pitch",
        "Competition field",
        rectangle(-34, -52.5, 34, 52.5),
        0.18,
        "timber",
        project.activeLevelId,
      ),
    ],
    columns: Array.from({ length: 48 }, (_, index) => {
      const angle = (index / 48) * Math.PI * 2;
      return {
        id: `stadium-column-${index + 1}`,
        name: `Perimeter frame ${index + 1}`,
        position: [Math.cos(angle) * 61, 0, Math.sin(angle) * 61] as Vec3,
        width: 0.9,
        depth: 0.9,
        height: 33,
        material: "steel" as const,
        levelId: project.activeLevelId,
        propertySetIds: ["stadium-basis"],
      };
    }),
    annotations: [
      {
        id: "stadium-note",
        name: "Crowd basis",
        text: "Bowl circulation · vomitories · hospitality · broadcast · life safety",
        position: [0, 0, 70],
        fontSize: 3,
        levelId: project.activeLevelId,
      },
    ],
    sheets: [
      {
        id: "stadium-sheet",
        number: "A-101",
        name: "Stadium bowl plans",
        paper: "A3",
        revision: "P01",
        views: [
          {
            id: "stadium-plan",
            name: "Concourse plan",
            kind: "plan",
            levelId: project.levels[1].id,
            scale: 200,
            position: [18, 18],
            size: [365, 210],
          },
        ],
      },
    ],
    visualization: {
      ...project.visualization,
      activeCameraId: "stadium-camera",
      cameras: [
        {
          id: "stadium-camera",
          name: "Stadium aerial",
          position: [155, 105, 165],
          target: [0, 10, 0],
          fieldOfView: 45,
        },
      ],
    },
  };
}

export function createIndustrialPlant(): Project {
  const project = baseProject("Atlas Process Plant", "plant", 5, 8);
  const ground = project.activeLevelId;
  return {
    ...project,
    directSolids: [
      solid(
        "plant-hall",
        "Process hall",
        rectangle(-45, -28, 45, 28),
        24,
        "concrete",
        ground,
      ),
      ...Array.from({ length: 6 }, (_, index) =>
        solid(
          `plant-vessel-${index + 1}`,
          `Process vessel ${index + 1}`,
          rectangle(-34 + index * 13, -8, -27 + index * 13, -1),
          18 + index * 1.5,
          "concrete",
          ground,
        ),
      ),
      solid(
        "plant-warehouse",
        "Finished goods warehouse",
        rectangle(-42, 34, 42, 70),
        14,
        "concrete",
        ground,
      ),
    ],
    columns: Array.from({ length: 40 }, (_, index) => ({
      id: `plant-column-${index + 1}`,
      name: `Process frame ${index + 1}`,
      position: [
        -40 + (index % 10) * 9,
        0,
        -22 + Math.floor(index / 10) * 14,
      ] as Vec3,
      width: 0.6,
      depth: 0.6,
      height: 28,
      material: "steel" as const,
      levelId: ground,
      propertySetIds: ["plant-basis"],
    })),
    annotations: [
      {
        id: "plant-note",
        name: "Process safety basis",
        text: "Hazardous areas · process containment · access · lifting · firewater",
        position: [0, 0, 78],
        fontSize: 3,
        levelId: ground,
      },
    ],
    sheets: [
      {
        id: "plant-sheet",
        number: "P-100",
        name: "Plant general arrangement",
        paper: "A3",
        revision: "P01",
        views: [
          {
            id: "plant-plan",
            name: "Process floor",
            kind: "plan",
            levelId: ground,
            scale: 200,
            position: [18, 18],
            size: [365, 210],
          },
        ],
      },
    ],
    visualization: {
      ...project.visualization,
      activeCameraId: "plant-camera",
      cameras: [
        {
          id: "plant-camera",
          name: "Process campus",
          position: [130, 76, 150],
          target: [0, 12, 18],
          fieldOfView: 44,
        },
      ],
    },
  };
}

export function createTimberCampus(): Project {
  const project = baseProject("Cedar Mass-Timber Campus", "timber", 12, 3.7);
  const floorPlates = project.levels.map((level, index) =>
    solid(
      `timber-floor-${index + 1}`,
      `CLT floor ${index + 1}`,
      rectangle(-32 + index * 0.25, -18, 32 - index * 0.25, 18),
      0.24,
      "timber",
      level.id,
    ),
  );
  return {
    ...project,
    directSolids: [
      ...floorPlates,
      solid(
        "timber-core-a",
        "East concrete core",
        rectangle(17, -7, 23, 7),
        44.4,
        "concrete",
        project.activeLevelId,
      ),
      solid(
        "timber-core-b",
        "West concrete core",
        rectangle(-23, -7, -17, 7),
        44.4,
        "concrete",
        project.activeLevelId,
      ),
    ],
    columns: Array.from({ length: 40 }, (_, index) => ({
      id: `timber-column-${index + 1}`,
      name: `Glulam column ${index + 1}`,
      position: [
        -27 + (index % 10) * 6,
        0,
        -13 + Math.floor(index / 10) * 8.6,
      ] as Vec3,
      width: 0.55,
      depth: 0.55,
      height: 44.4,
      material: "timber" as const,
      levelId: project.activeLevelId,
      propertySetIds: ["timber-basis"],
    })),
    annotations: [
      {
        id: "timber-note",
        name: "Timber basis",
        text: "CLT floors · glulam frame · hybrid cores · fire and moisture strategy",
        position: [0, 0, 24],
        fontSize: 3,
        levelId: project.activeLevelId,
      },
    ],
    sheets: [
      {
        id: "timber-sheet",
        number: "A-101",
        name: "Timber campus plans",
        paper: "A3",
        revision: "P01",
        views: [
          {
            id: "timber-plan",
            name: "Typical timber floor",
            kind: "plan",
            levelId: project.levels[3].id,
            scale: 200,
            position: [18, 18],
            size: [250, 210],
          },
          {
            id: "timber-schedule",
            name: "Material quantities",
            kind: "schedule",
            levelId: project.activeLevelId,
            scale: 200,
            position: [282, 18],
            size: [103, 210],
            scheduleScope: "project",
          },
        ],
      },
    ],
    visualization: {
      ...project.visualization,
      activeCameraId: "timber-camera",
      cameras: [
        {
          id: "timber-camera",
          name: "Timber campus",
          position: [105, 62, 120],
          target: [0, 17, 0],
          fieldOfView: 43,
        },
      ],
    },
  };
}

export function createConstructionSample(id: ConstructionSampleId): Project {
  if (id === "civic-hospital") return createCivicHospital();
  if (id === "metro-interchange") return createMetroInterchange();
  if (id === "stadium-bowl") return createStadiumBowl();
  if (id === "industrial-plant") return createIndustrialPlant();
  return createTimberCampus();
}
