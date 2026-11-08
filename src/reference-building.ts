import {
  createEmptyProject,
  type Project,
  type Room,
  type Vec3,
} from "./model";

export const REFERENCE_BUILDING_REQUIREMENTS = {
  id: "office-01",
  name: "Reference Office 01",
  footprint: { width: 15, depth: 20, area: 300 },
  elevations: { ground: 0, first: 3, roof: 6 },
  minimums: {
    levels: 3,
    walls: 14,
    doors: 10,
    windows: 18,
    rooms: 8,
    stairs: 1,
    roofs: 1,
    dimensions: 2,
    sections: 2,
    sheets: 2,
  },
} as const;

export type ReferenceAcceptanceResult = {
  passed: boolean;
  checks: Array<{
    id: string;
    status: "pass" | "fail";
    expected: string;
    actual: string;
  }>;
};

const rectangle = (x0: number, z0: number, x1: number, z1: number): Vec3[] => [
  [x0, 0, z0],
  [x1, 0, z0],
  [x1, 0, z1],
  [x0, 0, z1],
];

const room = (
  id: string,
  name: string,
  boundary: Vec3[],
  levelId: string,
): Room => {
  let signedArea = 0;
  let perimeter = 0;
  for (let index = 0; index < boundary.length; index += 1) {
    const current = boundary[index];
    const next = boundary[(index + 1) % boundary.length];
    signedArea += current[0] * next[2] - next[0] * current[2];
    perimeter += Math.hypot(next[0] - current[0], next[2] - current[2]);
  }
  return {
    id,
    signature: boundary.map(([x, , z]) => `${x},${z}`).join("|"),
    name,
    boundary,
    area: Math.abs(signedArea) / 2,
    perimeter,
    finish: "timber",
    levelId,
  };
};

export function createReferenceOfficeProject(): Project {
  const project = createEmptyProject(REFERENCE_BUILDING_REQUIREMENTS.name);
  const ground = {
    id: "office-level-ground",
    name: "Ground floor",
    elevation: 0,
  };
  const first = { id: "office-level-first", name: "First floor", elevation: 3 };
  const roof = { id: "office-level-roof", name: "Roof", elevation: 6 };
  const exterior = (
    id: string,
    name: string,
    start: Vec3,
    end: Vec3,
    levelId: string,
  ): Project["walls"][number] => ({
    id,
    name,
    start,
    end,
    height: 3,
    thickness: 0.2,
    material: "concrete",
    levelId,
  });
  const partition = (
    id: string,
    name: string,
    start: Vec3,
    end: Vec3,
    levelId: string,
  ): Project["walls"][number] => ({
    id,
    name,
    start,
    end,
    height: 3,
    thickness: 0.1,
    material: "plaster",
    levelId,
  });

  const walls = [
    exterior(
      "office-g-north",
      "Ground north exterior",
      [0, 0, 0],
      [15, 0, 0],
      ground.id,
    ),
    exterior(
      "office-g-east",
      "Ground east exterior",
      [15, 0, 0],
      [15, 0, 20],
      ground.id,
    ),
    exterior(
      "office-g-south",
      "Ground south exterior",
      [15, 0, 20],
      [0, 0, 20],
      ground.id,
    ),
    exterior(
      "office-g-west",
      "Ground west exterior",
      [0, 0, 20],
      [0, 0, 0],
      ground.id,
    ),
    partition(
      "office-g-spine",
      "Ground circulation spine",
      [7.5, 0, 0],
      [7.5, 0, 20],
      ground.id,
    ),
    partition(
      "office-g-cross-west",
      "Ground west partition",
      [0, 0, 10],
      [7.5, 0, 10],
      ground.id,
    ),
    partition(
      "office-g-cross-east",
      "Ground east partition",
      [7.5, 0, 10],
      [15, 0, 10],
      ground.id,
    ),
    exterior(
      "office-f-north",
      "First north exterior",
      [0, 0, 0],
      [15, 0, 0],
      first.id,
    ),
    exterior(
      "office-f-east",
      "First east exterior",
      [15, 0, 0],
      [15, 0, 20],
      first.id,
    ),
    exterior(
      "office-f-south",
      "First south exterior",
      [15, 0, 20],
      [0, 0, 20],
      first.id,
    ),
    exterior(
      "office-f-west",
      "First west exterior",
      [0, 0, 20],
      [0, 0, 0],
      first.id,
    ),
    partition(
      "office-f-spine",
      "First circulation spine",
      [7.5, 0, 0],
      [7.5, 0, 20],
      first.id,
    ),
    partition(
      "office-f-cross-west",
      "First west partition",
      [0, 0, 10],
      [7.5, 0, 10],
      first.id,
    ),
    partition(
      "office-f-cross-east",
      "First east partition",
      [7.5, 0, 10],
      [15, 0, 10],
      first.id,
    ),
  ];
  const doorHosts = [
    "office-g-north",
    "office-g-spine",
    "office-g-cross-west",
    "office-g-cross-east",
    "office-g-south",
    "office-f-spine",
    "office-f-cross-west",
    "office-f-cross-east",
    "office-f-south",
    "office-f-north",
  ];
  const openings: Project["openings"] = doorHosts.map((hostWallId, index) => ({
    id: `office-door-${index + 1}`,
    name: `Door ${index + 1}`,
    type: "door",
    hostWallId,
    offset: index % 2 === 0 ? 0.25 : 0.55,
    width: 1,
    height: 2.1,
    sillHeight: 0,
    levelId: index < 5 ? ground.id : first.id,
  }));
  const windowHosts = [
    "office-g-north",
    "office-g-east",
    "office-g-south",
    "office-g-west",
    "office-f-north",
    "office-f-east",
    "office-f-south",
    "office-f-west",
  ];
  for (let index = 0; index < 18; index += 1) {
    const hostWallId = windowHosts[index % windowHosts.length];
    openings.push({
      id: `office-window-${index + 1}`,
      name: `Window ${index + 1}`,
      type: "window",
      hostWallId,
      offset: 0.12 + Math.floor(index / windowHosts.length) * 0.28,
      width: 1.5,
      height: 1.35,
      sillHeight: 0.9,
      levelId: hostWallId.startsWith("office-g-") ? ground.id : first.id,
    });
  }

  const rooms = [
    room(
      "office-room-reception",
      "Reception",
      rectangle(0.2, 0.2, 7.4, 9.9),
      ground.id,
    ),
    room(
      "office-room-meeting",
      "Meeting room",
      rectangle(7.6, 0.2, 14.8, 9.9),
      ground.id,
    ),
    room(
      "office-room-studio",
      "Open studio",
      rectangle(0.2, 10.1, 7.4, 19.8),
      ground.id,
    ),
    room(
      "office-room-support",
      "Support",
      rectangle(7.6, 10.1, 14.8, 19.8),
      ground.id,
    ),
    room(
      "office-room-workspace",
      "Workspace",
      rectangle(0.2, 0.2, 7.4, 9.9),
      first.id,
    ),
    room(
      "office-room-conference",
      "Conference",
      rectangle(7.6, 0.2, 14.8, 9.9),
      first.id,
    ),
    room(
      "office-room-focus",
      "Focus area",
      rectangle(0.2, 10.1, 7.4, 19.8),
      first.id,
    ),
    room(
      "office-room-breakout",
      "Breakout",
      rectangle(7.6, 10.1, 14.8, 19.8),
      first.id,
    ),
  ];

  return {
    ...project,
    id: "reference-office-01",
    name: REFERENCE_BUILDING_REQUIREMENTS.name,
    level: ground,
    levels: [ground, first, roof],
    activeLevelId: ground.id,
    walls,
    slabs: [
      {
        id: "office-slab-ground",
        name: "Ground floor slab",
        start: [0, 0, 0],
        end: [15, 0, 20],
        thickness: 0.2,
        material: "concrete",
        levelId: ground.id,
      },
      {
        id: "office-slab-first",
        name: "First floor slab",
        start: [0, 0, 0],
        end: [15, 0, 20],
        thickness: 0.2,
        material: "concrete",
        levelId: first.id,
      },
    ],
    roofs: [
      {
        id: "office-roof",
        name: "Low-pitch roof",
        start: [0, 0, 0],
        end: [15, 0, 20],
        baseElevation: 0,
        thickness: 0.25,
        rise: 0.8,
        gableAxis: "x",
        material: "timber",
        levelId: roof.id,
      },
    ],
    openings,
    rooms,
    stairs: [
      {
        id: "office-stair",
        name: "Main stair",
        start: [6, 0, 8],
        end: [6, 0, 13],
        width: 1.4,
        height: 3,
        riserCount: 18,
        treadDepth: 0.28,
        material: "concrete",
        levelId: ground.id,
        targetLevelId: first.id,
      },
    ],
    dimensions: [
      {
        id: "office-dimension-width",
        name: "Overall width",
        start: [0, 0, 0],
        end: [15, 0, 0],
        offset: 1,
        levelId: ground.id,
      },
      {
        id: "office-dimension-depth",
        name: "Overall depth",
        start: [15, 0, 0],
        end: [15, 0, 20],
        offset: 1,
        levelId: ground.id,
      },
    ],
    roomTags: rooms.map((item) => ({
      id: `tag-${item.id}`,
      name: `${item.name} tag`,
      roomId: item.id,
      position: item.boundary[0],
      levelId: item.levelId,
    })),
    sectionCallouts: [
      {
        id: "office-section-a",
        name: "Section A-A",
        start: [7.5, 0, -2],
        end: [7.5, 0, 22],
        levelId: ground.id,
      },
      {
        id: "office-section-b",
        name: "Section B-B",
        start: [-2, 0, 10],
        end: [17, 0, 10],
        levelId: ground.id,
      },
    ],
    publishing: {
      ...project.publishing,
      profiles: project.publishing.profiles.map((profile) => ({
        ...profile,
        metadata: {
          projectNumber: "REF-OFFICE-01",
          client: "Internal qualification",
          author: "FORM AI",
        },
      })),
    },
    sheets: [
      {
        id: "office-sheet-a101",
        number: "A-101",
        name: "Floor plans",
        paper: "A3",
        revision: "00",
        views: [
          {
            id: "office-view-ground",
            name: "Ground floor plan",
            kind: "plan",
            levelId: ground.id,
            scale: 100,
            position: [15, 20],
            size: [185, 240],
          },
          {
            id: "office-view-first",
            name: "First floor plan",
            kind: "plan",
            levelId: first.id,
            scale: 100,
            position: [210, 20],
            size: [185, 225],
          },
        ],
      },
      {
        id: "office-sheet-a201",
        number: "A-201",
        name: "Sections",
        paper: "A3",
        revision: "00",
        views: [
          {
            id: "office-view-section-a",
            name: "Section A-A",
            kind: "section",
            levelId: ground.id,
            scale: 100,
            position: [15, 20],
            size: [380, 110],
            sectionCalloutId: "office-section-a",
          },
          {
            id: "office-view-section-b",
            name: "Section B-B",
            kind: "section",
            levelId: ground.id,
            scale: 100,
            position: [15, 135],
            size: [240, 110],
            sectionCalloutId: "office-section-b",
          },
        ],
      },
    ],
    updatedAt: "2026-10-26T00:00:00.000Z",
  };
}

export function assessReferenceOffice(
  project: Project,
): ReferenceAcceptanceResult {
  const requirements = REFERENCE_BUILDING_REQUIREMENTS;
  const count = (id: string, actual: number, expected: number) => ({
    id,
    status: actual >= expected ? ("pass" as const) : ("fail" as const),
    expected: `at least ${expected}`,
    actual: String(actual),
  });
  const doors = project.openings.filter(({ type }) => type === "door").length;
  const windows = project.openings.filter(
    ({ type }) => type === "window",
  ).length;
  const checks = [
    ...Object.entries(requirements.minimums).map(([key, expected]) => {
      const actual =
        key === "doors"
          ? doors
          : key === "windows"
            ? windows
            : key === "sections"
              ? project.sectionCallouts.length
              : project[
                  key as keyof Pick<
                    Project,
                    | "levels"
                    | "walls"
                    | "rooms"
                    | "stairs"
                    | "roofs"
                    | "dimensions"
                    | "sheets"
                  >
                ].length;
      return count(`model.${key}`, actual, expected);
    }),
    {
      id: "model.metric-units",
      status:
        project.units === "metric" ? ("pass" as const) : ("fail" as const),
      expected: "metric",
      actual: project.units,
    },
    {
      id: "model.fixed-identity",
      status:
        project.id === "reference-office-01"
          ? ("pass" as const)
          : ("fail" as const),
      expected: "reference-office-01",
      actual: project.id,
    },
  ];
  return { passed: checks.every(({ status }) => status === "pass"), checks };
}
