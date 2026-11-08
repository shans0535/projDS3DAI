import { createInitialProject } from "./initial-project";
import { createSupertallProject } from "./supertall-generator";
import { createCascadeCliffHouseProject } from "./cliff-house";
import { createReferenceOfficeProject } from "./reference-building";
import {
  createConstructionSample,
  type ConstructionSampleId,
} from "./construction-samples";
import {
  createEmptyProject,
  synchronizeExtrusionGeometry,
  type DirectSolid,
  type Project,
  type Vec3,
} from "./model";

export type ProjectTemplateId =
  | "blank"
  | "reference-office-01"
  | "courtyard"
  | "sunlight-villa"
  | "cascade-cliff-house"
  | "supertall-study"
  | ConstructionSampleId;
export type ProjectTemplate = {
  id: ProjectTemplateId;
  name: string;
  category: string;
  description: string;
  metrics: string[];
  collection: "starter" | "architecture" | "construction" | "visualization";
  tone:
    | "paper"
    | "courtyard"
    | "sunlight"
    | "cliff"
    | "supertall"
    | "hospital"
    | "transit"
    | "stadium"
    | "industrial"
    | "timber";
};

export const PROJECT_TEMPLATES: ProjectTemplate[] = [
  {
    id: "blank",
    name: "Blank architectural model",
    category: "Essential",
    collection: "starter",
    description:
      "A clean metric project with one level, a documentation sheet, and photoreal defaults.",
    metrics: ["1 level", "Metric", "Empty model"],
    tone: "paper",
  },
  {
    id: "reference-office-01",
    name: "Reference Office 01",
    category: "Qualification",
    collection: "starter",
    description:
      "A deterministic two-storey office for native persistence, documentation, IFC, AI, and workflow acceptance testing.",
    metrics: ["2 storeys", "IFC target", "Acceptance ready"],
    tone: "paper",
  },
  {
    id: "courtyard",
    name: "Aurelia courtyard residence",
    category: "Residential",
    collection: "architecture",
    description:
      "A complete BIM residence with courtyard, pavilion, furniture, sheets, and render-ready scenes.",
    metrics: ["3 levels", "BIM ready", "4K scenes"],
    tone: "courtyard",
  },
  {
    id: "sunlight-villa",
    name: "Solstice glass villa",
    category: "Visualization",
    collection: "visualization",
    description:
      "An original low-slung villa composed around warm sunset light, deep overhangs, and a reflective pool.",
    metrics: ["2 levels", "Sun study", "Render ready"],
    tone: "sunlight",
  },
  {
    id: "cascade-cliff-house",
    name: "Cascade cliff house",
    category: "Photoreal architecture",
    collection: "visualization",
    description:
      "A cinematic coastal residence with cantilevered stone volumes, panoramic glazing, infinity pool, furnished interiors, landscaping, and dusk lighting.",
    metrics: ["3 levels", "5 cameras", "Render ready"],
    tone: "cliff",
  },
  {
    id: "supertall-study",
    name: "Triad supertall systems study",
    category: "High-rise coordination",
    collection: "construction",
    description:
      "A 168-storey parametric tower study with stepped tri-wing plates, buttressed core, transfer floors, and design-basis metadata.",
    metrics: ["168 storeys", "774m study", "BIM basis"],
    tone: "supertall",
  },
  {
    id: "civic-hospital",
    name: "Northlight civic hospital",
    category: "Healthcare coordination",
    collection: "construction",
    description:
      "Nine-storey clinical campus with diagnostic and inpatient wings, central core, structural grid, sheets, and coordination basis.",
    metrics: ["9 levels", "36 columns", "Clinical BIM"],
    tone: "hospital",
  },
  {
    id: "metro-interchange",
    name: "Meridian metro interchange",
    category: "Transport coordination",
    collection: "construction",
    description:
      "Twin-platform rail interchange with paid concourse, long-span canopy, structural frames, evacuation and accessibility basis.",
    metrics: ["4 levels", "2 platforms", "Rail systems"],
    tone: "transit",
  },
  {
    id: "stadium-bowl",
    name: "Horizon stadium bowl",
    category: "Assembly coordination",
    collection: "construction",
    description:
      "Multi-tier stadium bowl with competition field, perimeter frame, concourses, crowd circulation and life-safety coordination.",
    metrics: ["6 levels", "3 tiers", "48 frames"],
    tone: "stadium",
  },
  {
    id: "industrial-plant",
    name: "Atlas process plant",
    category: "Industrial coordination",
    collection: "construction",
    description:
      "Process hall, vessels, warehouse, steel frames, hazardous-area and process-safety coordination foundation.",
    metrics: ["5 levels", "6 vessels", "Process BIM"],
    tone: "industrial",
  },
  {
    id: "timber-campus",
    name: "Cedar mass-timber campus",
    category: "Timber coordination",
    collection: "construction",
    description:
      "Twelve-storey hybrid mass-timber building with CLT floors, glulam frame, concrete cores, quantities and sheets.",
    metrics: ["12 levels", "CLT + glulam", "Hybrid cores"],
    tone: "timber",
  },
];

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

export function createSunlightVillaProject(): Project {
  const project = createEmptyProject("Solstice Glass Villa");
  const ground = {
    ...project.levels[0],
    id: "solstice-ground",
    name: "Living level",
  };
  const roof = { id: "solstice-roof", name: "Roof terrace", elevation: 3.25 };
  const wall = (
    id: string,
    name: string,
    start: Vec3,
    end: Vec3,
    material: "plaster" | "concrete" | "timber" = "plaster",
    height = 3.05,
  ): Project["walls"][number] => ({
    id,
    name,
    start,
    end,
    height,
    thickness: material === "concrete" ? 0.3 : 0.22,
    material,
    levelId: ground.id,
  });

  return {
    ...project,
    id: crypto.randomUUID(),
    name: "Solstice Glass Villa",
    level: ground,
    levels: [ground, roof],
    activeLevelId: ground.id,
    walls: [
      wall(
        "solstice-wall-north",
        "Gallery spine",
        [-8, 0, -3.8],
        [8, 0, -3.8],
        "concrete",
      ),
      wall(
        "solstice-wall-west",
        "Stone service wall",
        [-8, 0, -3.8],
        [-8, 0, 3.6],
        "concrete",
      ),
      wall("solstice-wall-east", "Bedroom wing", [8, 0, -3.8], [8, 0, 1.8]),
      wall(
        "solstice-wall-south-west",
        "Studio return",
        [-8, 0, 3.6],
        [-2.2, 0, 3.6],
        "timber",
      ),
      wall(
        "solstice-wall-south-east",
        "Suite return",
        [2.2, 0, 1.8],
        [8, 0, 1.8],
        "timber",
      ),
      wall(
        "solstice-core-a",
        "Service core west",
        [-1.6, 0, -3.8],
        [-1.6, 0, -0.4],
      ),
      wall(
        "solstice-core-b",
        "Service core east",
        [1.6, 0, -3.8],
        [1.6, 0, -0.4],
      ),
    ],
    slabs: [
      {
        id: "solstice-floor",
        name: "Honed concrete floor",
        start: [-8.4, 0, -4.2],
        end: [8.4, 0, 4],
        thickness: 0.18,
        material: "concrete",
        levelId: ground.id,
      },
      {
        id: "solstice-terrace",
        name: "Sunset terrace",
        start: [-7.2, 0, 3.6],
        end: [7.2, 0, 7.4],
        thickness: 0.16,
        material: "timber",
        levelId: ground.id,
      },
    ],
    roofs: [
      {
        id: "solstice-canopy",
        name: "Floating shadow canopy",
        start: [-9.1, 0, -4.5],
        end: [9.1, 0, 4.7],
        baseElevation: 3.05,
        thickness: 0.22,
        rise: 0.01,
        gableAxis: "x",
        material: "concrete",
        levelId: ground.id,
      },
    ],
    openings: [
      {
        id: "solstice-glass-north",
        name: "Gallery glazing",
        type: "window",
        hostWallId: "solstice-wall-north",
        offset: 8,
        width: 7.6,
        height: 2.55,
        sillHeight: 0.2,
        levelId: ground.id,
      },
      {
        id: "solstice-pivot",
        name: "Bronze pivot entry",
        type: "door",
        hostWallId: "solstice-wall-west",
        offset: 3.4,
        width: 1.4,
        height: 2.7,
        sillHeight: 0,
        levelId: ground.id,
      },
      {
        id: "solstice-suite-glass",
        name: "Suite sunset glazing",
        type: "window",
        hostWallId: "solstice-wall-east",
        offset: 2.4,
        width: 3.2,
        height: 2.4,
        sillHeight: 0.25,
        levelId: ground.id,
      },
    ],
    directSolids: [
      solid(
        "solstice-pool",
        "Reflecting pool",
        rectangle(-5.8, 4.6, 5.8, 7),
        0.12,
        "concrete",
        ground.id,
      ),
      solid(
        "solstice-hearth",
        "Monolithic hearth",
        rectangle(-0.9, -0.1, 0.9, 0.65),
        1.05,
        "concrete",
        ground.id,
      ),
      solid(
        "solstice-bench",
        "Sunset bench",
        rectangle(-4.8, 3.9, -1.8, 4.35),
        0.42,
        "timber",
        ground.id,
      ),
      solid(
        "solstice-planter-west",
        "Olive court planter",
        rectangle(-8.8, 4.6, -7.5, 7),
        0.6,
        "concrete",
        ground.id,
      ),
      solid(
        "solstice-planter-east",
        "Grass court planter",
        rectangle(7.5, 4.6, 8.8, 7),
        0.6,
        "concrete",
        ground.id,
      ),
    ],
    dimensions: [
      {
        id: "solstice-dimension-width",
        name: "Villa width",
        start: [-8, 0, -3.8],
        end: [8, 0, -3.8],
        offset: 1,
        levelId: ground.id,
      },
      {
        id: "solstice-dimension-pool",
        name: "Pool length",
        start: [-5.8, 0, 7],
        end: [5.8, 0, 7],
        offset: 0.8,
        levelId: ground.id,
      },
    ],
    annotations: [
      {
        id: "solstice-note",
        name: "Solar intent",
        text: "Deep canopy · western sun · reflecting water",
        position: [0, 0, 7.8],
        fontSize: 3,
        levelId: ground.id,
      },
    ],
    sheets: [
      {
        id: "solstice-sheet-a101",
        number: "A-101",
        name: "Solstice concept",
        paper: "A3",
        revision: "00",
        views: [
          {
            id: "solstice-plan",
            name: "Living level plan",
            kind: "plan",
            levelId: ground.id,
            scale: 100,
            position: [18, 18],
            size: [238, 210],
          },
          {
            id: "solstice-schedule",
            name: "Concept quantities",
            kind: "schedule",
            levelId: ground.id,
            scale: 100,
            position: [270, 18],
            size: [115, 210],
            scheduleScope: "project",
          },
        ],
      },
    ],
    visualization: {
      ...project.visualization,
      activeCameraId: "solstice-sunset",
      cameras: [
        {
          id: "solstice-sunset",
          name: "Sunset pool hero",
          position: [13.8, 4.1, 15.8],
          target: [0, 1.7, 0.8],
          fieldOfView: 39,
        },
        {
          id: "solstice-terrace",
          name: "Terrace eye level",
          position: [-6.4, 1.65, 6.1],
          target: [2.8, 1.4, -1.2],
          fieldOfView: 52,
        },
      ],
      environment: {
        ...project.visualization.environment,
        rotation: Math.PI * 0.72,
        intensity: 0.62,
        sunDirection: [-0.82, -0.24, 0.52],
        sunIntensity: 4.2,
        skyIntensity: 0.5,
        exposure: -0.2,
      },
      lights: [
        {
          id: "solstice-hearth-light",
          name: "Hearth glow",
          kind: "area",
          position: [0, 1.15, 0.48],
          target: [0, 1, 2],
          colorTemperature: 2400,
          luminousPower: 1800,
          efficacy: 85,
          coneAngle: 1.22,
          coneBlend: 0.4,
          width: 1.4,
          height: 0.55,
          enabled: true,
          castShadow: true,
        },
      ],
    },
    updatedAt: new Date().toISOString(),
  };
}

export function createProjectFromTemplate(id: ProjectTemplateId): Project {
  if (id === "reference-office-01") return createReferenceOfficeProject();
  if (id === "courtyard") return createInitialProject();
  if (id === "sunlight-villa") return createSunlightVillaProject();
  if (id === "cascade-cliff-house") return createCascadeCliffHouseProject();
  if (id === "supertall-study") return createSupertallProject();
  if (
    id === "civic-hospital" ||
    id === "metro-interchange" ||
    id === "stadium-bowl" ||
    id === "industrial-plant" ||
    id === "timber-campus"
  )
    return createConstructionSample(id);
  return createEmptyProject();
}
