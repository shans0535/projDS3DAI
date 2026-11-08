import { createCivicHospital } from "./construction-samples";
import { createConstructionPackage } from "./construction-systems";
import { createConstructionQualification } from "./construction-qualification";
import {
  synchronizeExtrusionGeometry,
  type DirectSolid,
  type Project,
} from "./model";

export type DemoDataManifest = {
  schemaVersion: 1;
  demoId: string;
  title: string;
  status: "synthetic-complete-workflow-demo";
  transferableApproval: false;
  datasets: Array<{
    id: string;
    discipline: string;
    title: string;
    revision: string;
    checksum: string;
  }>;
  deliverables: Array<{ id: string; title: string; format: string }>;
  disclaimer: string;
};

export type CompleteWorkflowDemo = {
  project: Project;
  manifest: DemoDataManifest;
  constructionPackage: ReturnType<typeof createConstructionPackage>;
  qualification: ReturnType<typeof createConstructionQualification>;
};

const checksum = (id: string) => `sha256-demo-${id}-not-for-construction`;

export function createNorthlightCompleteWorkflowDemo(): CompleteWorkflowDemo {
  const project = createCivicHospital();
  project.id = "demo-northlight-complete-workflow";
  project.name = "Northlight Hospital · Complete Workflow Demo";
  project.propertySets = [
    ...project.propertySets,
    {
      id: "demo-room-requirements",
      name: "Pset_ClinicalRoomRequirements",
      properties: {
        AirChangesPerHour: 12,
        PressureRegime: "Department-specific",
        MedicalGasRequired: true,
        AccessibilityStandard: "Demo basis",
      },
    },
    {
      id: "demo-structural-basis",
      name: "Pset_StructuralDesignBasis",
      properties: {
        ConcreteGrade: "C40/50 demo",
        SteelGrade: "B500B demo",
        DesignLifeYears: 60,
        ImportanceClass: "Healthcare demo",
      },
    },
    {
      id: "demo-fire-basis",
      name: "Pset_FireLifeSafetyBasis",
      properties: {
        CompartmentMinutes: 120,
        Sprinklered: true,
        EvacuationStrategy: "Progressive horizontal evacuation demo",
      },
    },
  ];
  const ground = project.activeLevelId;
  const facadeBands: DirectSolid[] = project.levels.flatMap(
    (level, levelIndex) => {
      const elevation = level.elevation + 0.7;
      const wings = [
        { prefix: "west", x0: -41.6, x1: -8.4 },
        { prefix: "east", x0: 8.4, x1: 41.6 },
      ];
      return wings.flatMap((wing) =>
        Array.from({ length: 8 }, (_, bay) =>
          synchronizeExtrusionGeometry({
            id: `hospital-facade-${levelIndex + 1}-${wing.prefix}-${bay + 1}`,
            name: `${wing.prefix} vision panel L${levelIndex + 1}.${bay + 1}`,
            profile: [
              [wing.x0 + bay * 4.1, 0, 24.72],
              [wing.x0 + bay * 4.1 + 3.45, 0, 24.72],
              [wing.x0 + bay * 4.1 + 3.45, 0, 25.02],
              [wing.x0 + bay * 4.1, 0, 25.02],
            ],
            holes: [],
            height: Math.max(0.35, elevation),
            material: "plaster" as const,
            levelId: level.id,
          }),
        ),
      );
    },
  );
  const arrivalElements: DirectSolid[] = [
    synchronizeExtrusionGeometry({
      id: "hospital-arrival-canopy",
      name: "Emergency arrival canopy",
      profile: [
        [-39, 0, 25],
        [-9, 0, 25],
        [-9, 0, 33],
        [-39, 0, 33],
      ],
      holes: [],
      height: 0.5,
      material: "concrete",
      levelId: ground,
    }),
    synchronizeExtrusionGeometry({
      id: "hospital-main-canopy",
      name: "Main entrance timber canopy",
      profile: [
        [8, 0, 25],
        [39, 0, 25],
        [39, 0, 34],
        [8, 0, 34],
      ],
      holes: [],
      height: 0.45,
      material: "timber",
      levelId: ground,
    }),
    synchronizeExtrusionGeometry({
      id: "hospital-healing-garden",
      name: "Healing garden plinth",
      profile: [
        [-7, 0, -4],
        [7, 0, -4],
        [7, 0, 18],
        [-7, 0, 18],
      ],
      holes: [],
      height: 0.28,
      material: "timber",
      levelId: ground,
    }),
    synchronizeExtrusionGeometry({
      id: "hospital-roof-plant",
      name: "Screened roof plant",
      profile: [
        [-14, 0, -10],
        [14, 0, -10],
        [14, 0, 10],
        [-14, 0, 10],
      ],
      holes: [],
      height: 4.2,
      material: "concrete",
      levelId: project.levels[project.levels.length - 1].id,
    }),
    synchronizeExtrusionGeometry({
      id: "hospital-helipad",
      name: "Emergency helipad",
      profile: [
        [-10, 0, -10],
        [10, 0, -10],
        [10, 0, 10],
        [-10, 0, 10],
      ],
      holes: [],
      height: 0.35,
      material: "concrete",
      levelId: project.levels[project.levels.length - 1].id,
    }),
  ];
  project.directSolids = [
    ...project.directSolids,
    ...facadeBands,
    ...arrivalElements,
  ];
  project.visualization.assetInstances = [
    {
      id: "hospital-shrub-a",
      name: "Healing garden shrub A",
      assetId: "formai-courtyard-shrub",
      position: [-5, 0, 8],
      rotation: [0, 0, 0],
      scale: [2.2, 2.2, 2.2],
      levelId: ground,
    },
    {
      id: "hospital-shrub-b",
      name: "Healing garden shrub B",
      assetId: "formai-courtyard-shrub",
      position: [5, 0, 7],
      rotation: [0, 0.8, 0],
      scale: [2.5, 2.5, 2.5],
      levelId: ground,
    },
    {
      id: "hospital-shrub-c",
      name: "Arrival landscape",
      assetId: "formai-courtyard-shrub",
      position: [34, 0, 38],
      rotation: [0, 1.7, 0],
      scale: [3, 3, 3],
      levelId: ground,
    },
  ];
  project.annotations = [
    ...project.annotations,
    {
      id: "demo-status-note",
      name: "Demo status",
      text: "Synthetic complete workflow demonstration · not approved for construction at any real site",
      position: [0, 0, 36],
      fontSize: 3,
      levelId: project.activeLevelId,
    },
  ];
  project.sheets = [
    ...project.sheets,
    {
      id: "demo-sheet-s001",
      number: "S-101",
      name: "Structural framing plans",
      paper: "A3",
      revision: "D01",
      views: [
        {
          id: "demo-structural-plan",
          name: "Typical framing plan",
          kind: "plan",
          levelId: project.levels[2].id,
          scale: 100,
          position: [18, 18],
          size: [365, 210],
        },
      ],
    },
    {
      id: "demo-sheet-m001",
      number: "M-101",
      name: "Mechanical zoning",
      paper: "A3",
      revision: "D01",
      views: [
        {
          id: "demo-mep-schedule",
          name: "Mechanical equipment schedule",
          kind: "schedule",
          levelId: project.activeLevelId,
          scale: 100,
          position: [18, 18],
          size: [365, 210],
          scheduleScope: "project",
        },
      ],
    },
    {
      id: "demo-sheet-f001",
      number: "F-101",
      name: "Fire and life safety",
      paper: "A3",
      revision: "D01",
      views: [
        {
          id: "demo-fire-plan",
          name: "Compartment and egress plan",
          kind: "plan",
          levelId: project.levels[1].id,
          scale: 100,
          position: [18, 18],
          size: [365, 210],
        },
      ],
    },
  ];
  const datasets = [
    ["survey", "Survey", "Registered control network and scan registration"],
    [
      "architectural",
      "Architecture",
      "Coordinated architectural model and room data",
    ],
    [
      "structural",
      "Structural",
      "Analysis model, calculations and reinforcement intent",
    ],
    [
      "geotechnical",
      "Geotechnical",
      "Ground model and foundation recommendations",
    ],
    ["wind", "Wind", "Wind climate and cladding pressure study"],
    ["facade", "Façade", "Envelope performance and anchorage design"],
    ["fire", "Fire", "Fire engineering and evacuation strategy"],
    [
      "mep",
      "MEP",
      "Mechanical, electrical, plumbing and fire systems calculations",
    ],
    ["vertical", "Vertical transport", "Lift traffic and accessibility study"],
    ["code", "Code", "Synthetic authority review record"],
    [
      "fabrication",
      "Fabrication",
      "Trade coordination and fabrication model register",
    ],
    ["quality", "Quality", "Independent model and calculation check"],
  ].map(([id, discipline, title]) => ({
    id,
    discipline,
    title,
    revision: "D01",
    checksum: checksum(id),
  }));
  const manifest: DemoDataManifest = {
    schemaVersion: 1,
    demoId: "northlight-complete-workflow",
    title: "Northlight Hospital · Finished Design Showcase",
    status: "synthetic-complete-workflow-demo",
    transferableApproval: false,
    datasets,
    deliverables: [
      { id: "bim", title: "Federated BIM model", format: "FORM AI + IFC4" },
      {
        id: "drawings",
        title: "Architecture, structure, MEP and fire drawing register",
        format: "PDF",
      },
      {
        id: "analysis",
        title: "Structural analysis exchange",
        format: "OpenSeesPy + CalculiX JSON",
      },
      {
        id: "requirements",
        title: "Information requirements",
        format: "buildingSMART IDS",
      },
      {
        id: "issues",
        title: "Coordination issue package",
        format: "BCF 3.0 JSON",
      },
      {
        id: "survey-pipeline",
        title: "Point-cloud processing definition",
        format: "PDAL pipeline",
      },
      {
        id: "render",
        title: "Visualization scene",
        format: "LuxCore scene package",
      },
    ],
    disclaimer:
      "All geometry, calculations, approvals, references and checksums are synthetic demonstration data. They do not authorize construction and must not be transferred to another project.",
  };
  const qualification = createConstructionQualification(project);
  qualification.jurisdiction = "Synthetic demonstration jurisdiction";
  qualification.codeEdition = "Demonstration code basis D01";
  qualification.intendedUse = "coordination";
  return {
    project,
    manifest,
    constructionPackage: createConstructionPackage(project),
    qualification,
  };
}
