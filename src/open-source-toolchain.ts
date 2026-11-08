import type { Project } from "./model";
import type {
  ConstructionQualification,
  QualificationResult,
} from "./construction-qualification";
import { createConstructionPackage } from "./construction-systems";
import type { ModelClash } from "./clash-detection";

export type ToolchainCapability = {
  id: string;
  project: string;
  capability: string;
  license: string;
  integration: "bundled" | "sidecar" | "exchange" | "planned";
  commercialReview: "approved-stack" | "release-review-required";
  homepage: string;
};

export const OPEN_SOURCE_TOOLCHAIN: ToolchainCapability[] = [
  {
    id: "occt",
    project: "Open CASCADE Technology",
    capability: "B-rep geometry and topology",
    license: "LGPL-2.1 with exception",
    integration: "sidecar",
    commercialReview: "approved-stack",
    homepage: "https://dev.opencascade.org/",
  },
  {
    id: "ifcopenshell",
    project: "IfcOpenShell",
    capability: "IFC4 import/export and openBIM semantics",
    license: "LGPL-3.0-or-later",
    integration: "sidecar",
    commercialReview: "approved-stack",
    homepage: "https://ifcopenshell.org/",
  },
  {
    id: "openseespy",
    project: "OpenSeesPy",
    capability: "Nonlinear structural analysis adapter",
    license: "BSD-style",
    integration: "exchange",
    commercialReview: "release-review-required",
    homepage: "https://openseespydoc.readthedocs.io/",
  },
  {
    id: "calculix",
    project: "CalculiX",
    capability: "Finite-element solver exchange",
    license: "GPL-2.0-or-later",
    integration: "exchange",
    commercialReview: "release-review-required",
    homepage: "https://www.calculix.de/",
  },
  {
    id: "pdal",
    project: "PDAL",
    capability: "Point-cloud filtering, reprojection and registration pipeline",
    license: "BSD-3-Clause",
    integration: "exchange",
    commercialReview: "release-review-required",
    homepage: "https://pdal.io/",
  },
  {
    id: "ifcids",
    project: "buildingSMART IDS",
    capability: "Machine-readable information requirements",
    license: "Open standard",
    integration: "exchange",
    commercialReview: "approved-stack",
    homepage:
      "https://technical.buildingsmart.org/projects/information-delivery-specification-ids/",
  },
  {
    id: "bcf",
    project: "buildingSMART BCF",
    capability: "Coordination issue exchange",
    license: "Open standard",
    integration: "exchange",
    commercialReview: "approved-stack",
    homepage: "https://technical.buildingsmart.org/standards/bcf/",
  },
  {
    id: "luxcore",
    project: "LuxCoreRender",
    capability: "Physically based path tracing",
    license: "Apache-2.0",
    integration: "sidecar",
    commercialReview: "approved-stack",
    homepage: "https://luxcorerender.org/",
  },
];

export function createOpenSeesPackage(project: Project) {
  const analytical = createConstructionPackage(project).analytical;
  const nodes = analytical.nodes.map((node, index) => ({
    tag: index + 1,
    id: node.id,
    x: node.position[0],
    y: node.position[1],
    z: node.position[2],
  }));
  const nodeTags = new Map(nodes.map((node) => [node.id, node.tag]));
  return {
    schemaVersion: 1,
    engine: "OpenSeesPy",
    units: { length: "m", force: "kN", mass: "tonne", time: "s" },
    project: {
      id: project.id,
      name: project.name,
      revision: project.updatedAt,
    },
    nodes,
    elements: analytical.members.map((member, index) => ({
      tag: index + 1,
      id: member.id,
      type: "elasticBeamColumn",
      iNode: nodeTags.get(member.startNodeId),
      jNode: nodeTags.get(member.endNodeId),
      role: member.role,
      section: "ENGINEER_ASSIGN",
      transformation: "PDelta",
    })),
    diaphragms: analytical.shells,
    loadCases: analytical.loadCases,
    requiredAssignments: [
      "materials",
      "sections",
      "masses",
      "supports",
      "load magnitudes",
      "combinations",
      "damping",
    ],
    status: "exchange-model-requires-engineer-validation",
  };
}

export function createCalculixPackage(project: Project) {
  const model = createOpenSeesPackage(project);
  return {
    schemaVersion: 1,
    engine: "CalculiX",
    project: model.project,
    units: model.units,
    nodes: model.nodes.map(
      (node) => `${node.tag}, ${node.x}, ${node.y}, ${node.z}`,
    ),
    elements: model.elements.map(
      (element) => `${element.tag}, ${element.iNode}, ${element.jNode}`,
    ),
    deckSections: [
      "*HEADING",
      "*NODE",
      "*ELEMENT, TYPE=B31",
      "*MATERIAL",
      "*BOUNDARY",
      "*STEP",
      "*STATIC",
      "*END STEP",
    ],
    requiredAssignments: model.requiredAssignments,
    status: model.status,
  };
}

const escapeXml = (value: string) =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

export function createIdsDocument(project: Project) {
  const specifications = [
    ["Walls classified", "IfcWall", "Name"],
    ["Slabs classified", "IfcSlab", "Name"],
    ["Columns carry design basis", "IfcColumn", "Pset_ConceptualDesignBasis"],
    ["Storeys named", "IfcBuildingStorey", "Name"],
  ];
  return `<?xml version="1.0" encoding="UTF-8"?>\n<ids xmlns="http://standards.buildingsmart.org/IDS" version="1.0"><info><title>${escapeXml(project.name)} information requirements</title><description>Generated requirements for revision ${escapeXml(project.updatedAt)}</description></info><specifications>${specifications.map(([name, entity, property]) => `<specification name="${name}" ifcVersion="IFC4"><applicability><entity><name><simpleValue>${entity}</simpleValue></name></entity></applicability><requirements><property dataType="IFCLABEL"><propertySet><simpleValue>${property.startsWith("Pset") ? property : "Identity"}</simpleValue></propertySet><baseName><simpleValue>${property}</simpleValue></baseName></property></requirements></specification>`).join("")}</specifications></ids>`;
}

export function createBcfPackage(
  project: Project,
  qualification: ConstructionQualification,
  result: QualificationResult,
  clashes: ModelClash[] = [],
) {
  return {
    version: { VersionId: "3.0", DetailedVersion: "3.0" },
    project: { ProjectId: project.id, Name: project.name },
    topics: [
      ...[
        ...qualification.issues,
        ...clashes,
        ...result.blockers.map((blocker, index) => ({
          id: `qualification-${index + 1}`,
          severity: "error",
          title: "Construction qualification blocker",
          description: blocker,
          status: "open",
        })),
      ].map((issue) => ({
        Guid: issue.id,
        TopicType: "Coordination",
        TopicStatus: issue.status === "open" ? "Open" : "Closed",
        Title: issue.title,
        Description: issue.description,
        Priority: issue.severity,
        CreationDate: qualification.generatedAt,
        CreationAuthor: "FORM AI Studio",
      })),
      ...project.coordinationIssues.map((issue) => ({
        Guid: issue.id,
        TopicType: "Coordination",
        TopicStatus: issue.status,
        Title: issue.title,
        Description: issue.description,
        Priority: issue.priority,
        AssignedTo: issue.assignedTo || undefined,
        SourceClashId: issue.sourceClashId,
        Viewpoint: issue.viewpoint,
        CreationDate: issue.createdAt,
        ModifiedDate: issue.updatedAt,
        CreationAuthor: "FORM AI Studio",
        Comments: issue.comments.map((comment) => ({
          Guid: comment.id,
          Author: comment.author,
          Comment: comment.text,
          Date: comment.createdAt,
        })),
      })),
    ],
  };
}

export function createPdalPipeline(project: Project) {
  return {
    pipeline: [
      { type: "readers.las", filename: "INPUT_POINT_CLOUD.laz" },
      {
        type: "filters.reprojection",
        in_srs: "SOURCE_CRS_REQUIRED",
        out_srs: "PROJECT_CRS_REQUIRED",
      },
      {
        type: "filters.outlier",
        method: "statistical",
        mean_k: 12,
        multiplier: 2.2,
      },
      {
        type: "filters.smrf",
        scalar: 1.2,
        slope: 0.2,
        threshold: 0.45,
        window: 16,
      },
      { type: "filters.voxelcenternearestneighbor", cell: 0.03 },
      {
        type: "writers.las",
        filename: `${project.id}-registered.laz`,
        extra_dims: "all",
        forward: "all",
      },
    ],
    surveyControl: {
      projectId: project.id,
      horizontalDatum: "SURVEYOR_REQUIRED",
      verticalDatum: "SURVEYOR_REQUIRED",
      unit: "metre",
      toleranceMm: "SURVEYOR_REQUIRED",
      controlPointFile: "CONTROL_POINTS.csv",
    },
    status: "pipeline-template-requires-surveyor-validation",
  };
}
