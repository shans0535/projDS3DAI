import { analyzeProposal, type ProposalImpact } from "./ai-proposal";
import { detectModelClashes } from "./clash-detection";
import { analyzeDaylight } from "./daylight-analysis";
import { analyzeDocumentation } from "./documentation-diagnostics";
import { analyzeEarlyEnergy } from "./energy-analysis";
import type { ModelCommand, ModelTransaction } from "./model-command";
import type { Project } from "./model";
import {
  evaluateCompliance,
  ILLUSTRATIVE_COMPLIANCE_PROFILE,
  type ComplianceEvaluation,
} from "./compliance-engine";

export type DesignReviewDomain =
  | "documentation"
  | "coordination"
  | "daylight"
  | "energy"
  | "bim-data"
  | "accessibility"
  | "data-safety";
export type DesignReviewSeverity = "error" | "warning" | "info";
export type DesignReviewFinding = {
  id: string;
  domain: DesignReviewDomain;
  severity: DesignReviewSeverity;
  evidenceEntityIds: string[];
  explanation: string;
  recommendedAction: string;
  confidence: number;
  modelRevision: string;
  advisoryOnly: boolean;
};
export type DesignReviewOptions = {
  domains?: DesignReviewDomain[];
  severities?: DesignReviewSeverity[];
  maxFindings?: number;
};
export type DesignReviewResult = {
  modelRevision: string;
  findings: DesignReviewFinding[];
  totalBeforeLimit: number;
  truncated: boolean;
  localOnly: true;
  disclaimer: string;
  compliance?: ComplianceEvaluation;
};
export type DesignReviewProposal = {
  findingId: string;
  transaction: ModelTransaction;
  impact: ProposalImpact;
};

const MAX_FINDINGS = 200;
const severityRank: Record<DesignReviewSeverity, number> = {
  error: 0,
  warning: 1,
  info: 2,
};
const domainRank: DesignReviewDomain[] = [
  "data-safety",
  "coordination",
  "documentation",
  "bim-data",
  "accessibility",
  "daylight",
  "energy",
];
const slug = (value: string) =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "") || "unknown";
const finite = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);
const validProject = (value: Project) =>
  !!value &&
  typeof value.updatedAt === "string" &&
  value.updatedAt.length > 0 &&
  [
    "levels",
    "walls",
    "slabs",
    "roofs",
    "openings",
    "rooms",
    "stairs",
    "columns",
    "beams",
    "sheets",
    "bimTypes",
    "propertySets",
  ].every((key) =>
    Array.isArray((value as unknown as Record<string, unknown>)[key]),
  );

const finding = (
  project: Project,
  domain: DesignReviewDomain,
  severity: DesignReviewSeverity,
  key: string,
  evidenceEntityIds: string[],
  explanation: string,
  recommendedAction: string,
  confidence: number,
  advisoryOnly = true,
): DesignReviewFinding => ({
  id: `review-${domain}-${slug(key)}-${evidenceEntityIds.map(slug).sort().join("-") || "project"}`,
  domain,
  severity,
  evidenceEntityIds: [...new Set(evidenceEntityIds.filter(Boolean))].sort(),
  explanation,
  recommendedAction,
  confidence,
  modelRevision: project.updatedAt,
  advisoryOnly,
});

const reviewBimData = (project: Project) => {
  const results: DesignReviewFinding[] = [];
  const levelIds = new Set(project.levels.map(({ id }) => id));
  const typeIds = new Set(project.bimTypes.map(({ id }) => id));
  const propertySetIds = new Set(project.propertySets.map(({ id }) => id));
  const entities = [
    ...project.walls,
    ...project.slabs,
    ...project.roofs,
    ...project.openings,
    ...project.stairs,
    ...project.columns,
    ...project.beams,
  ];
  for (const entity of entities) {
    if (!entity.name?.trim())
      results.push(
        finding(
          project,
          "bim-data",
          "warning",
          "blank-name",
          [entity.id],
          "The BIM entity has no usable name.",
          "Review and assign a descriptive entity name.",
          1,
          false,
        ),
      );
    if (!levelIds.has(entity.levelId))
      results.push(
        finding(
          project,
          "bim-data",
          "error",
          "missing-level",
          [entity.id, entity.levelId],
          "The entity references a level that is not present in the model.",
          "Repair the level reference before exchange or documentation.",
          1,
        ),
      );
    if (entity.typeId && !typeIds.has(entity.typeId))
      results.push(
        finding(
          project,
          "bim-data",
          "error",
          "missing-type",
          [entity.id, entity.typeId],
          "The entity references a BIM type that is not present.",
          "Restore the referenced type or assign an existing reviewed type.",
          1,
        ),
      );
    for (const id of entity.propertySetIds ?? [])
      if (!propertySetIds.has(id))
        results.push(
          finding(
            project,
            "bim-data",
            "error",
            "missing-property-set",
            [entity.id, id],
            "The entity references a property set that is not present.",
            "Restore or remove the dangling property-set reference after review.",
            1,
          ),
        );
  }
  return results;
};

const reviewAccessibility = (project: Project) => {
  const results: DesignReviewFinding[] = [];
  for (const door of project.openings.filter(({ type }) => type === "door")) {
    if (!finite(door.width) || door.width <= 0)
      results.push(
        finding(
          project,
          "accessibility",
          "error",
          "invalid-door-width",
          [door.id],
          "Door width is missing or invalid, so accessibility screening cannot evaluate it.",
          "Correct the door geometry and perform a qualified accessibility review.",
          1,
        ),
      );
    else if (door.width < 0.9)
      results.push(
        finding(
          project,
          "accessibility",
          "warning",
          "narrow-door",
          [door.id],
          `Door modeled width is ${door.width.toFixed(2)} m, below the review heuristic of 0.90 m.`,
          "Review a bounded proposal to set modeled width to 0.90 m, then verify clear opening, hardware, approach, and jurisdictional requirements.",
          0.9,
          false,
        ),
      );
  }
  for (const stair of project.stairs) {
    if (!finite(stair.width) || stair.width < 1)
      results.push(
        finding(
          project,
          "accessibility",
          "warning",
          "stair-width",
          [stair.id],
          "Stair modeled width is below the 1.00 m design-review heuristic or is invalid.",
          "Review clear width, landings, handrails, egress demand, and applicable requirements.",
          0.85,
        ),
      );
  }
  return results;
};

export function runDesignReview(
  project: Project,
  options: DesignReviewOptions = {},
): DesignReviewResult {
  const revision =
    typeof project?.updatedAt === "string" ? project.updatedAt : "invalid";
  if (!validProject(project))
    return {
      modelRevision: revision,
      findings: [
        {
          id: "review-data-safety-invalid-project",
          domain: "data-safety",
          severity: "error",
          evidenceEntityIds: [],
          explanation:
            "The model data is incomplete or malformed; no partial review was performed.",
          recommendedAction:
            "Repair or reload the project, then run the review again.",
          confidence: 1,
          modelRevision: revision,
          advisoryOnly: true,
        },
      ],
      totalBeforeLimit: 1,
      truncated: false,
      localOnly: true,
      disclaimer:
        "Deterministic design-review heuristics only; not a code-compliance determination.",
    };
  let findings: DesignReviewFinding[] = [];
  try {
    findings.push(
      ...analyzeDocumentation(project).map((item) =>
        finding(
          project,
          "documentation",
          item.severity,
          `${item.code}-${item.message}`,
          [item.sheetId, item.viewId ?? ""],
          item.message,
          "Review and correct the referenced drawing data before publishing.",
          1,
        ),
      ),
    );
    findings.push(
      ...detectModelClashes(project).map((item) =>
        finding(
          project,
          "coordination",
          item.severity,
          item.id,
          [item.first.id, item.second.id],
          item.description,
          "Coordinate the affected disciplines and verify with exact geometry before changing the model.",
          0.8,
        ),
      ),
    );
    findings.push(...reviewBimData(project), ...reviewAccessibility(project));
    if (project.site?.climateSummary) {
      const instant = new Date(
        project.site.analysisInstant ?? "2026-03-20T12:00:00.000Z",
      );
      const daylight = analyzeDaylight(
        project,
        Number.isFinite(instant.valueOf())
          ? instant
          : new Date("2026-03-20T12:00:00.000Z"),
      );
      findings.push(
        ...daylight.rooms
          .filter(({ daylightPotential }) => daylightPotential === "low")
          .map((room) =>
            finding(
              project,
              "daylight",
              "warning",
              "low-potential",
              [room.roomId],
              `Early daylight potential is low; modeled window-to-floor ratio is ${(room.windowToFloorRatio * 100).toFixed(1)}%.`,
              "Review glazing, room depth, orientation, and obstructions with an appropriate simulation.",
              0.65,
            ),
          ),
      );
      const energy = analyzeEarlyEnergy(project, project.site.climateSummary);
      if (energy.warnings.length)
        findings.push(
          ...energy.warnings.map((warning, index) =>
            finding(
              project,
              "energy",
              "warning",
              `input-warning-${index}-${warning}`,
              [],
              warning,
              "Correct the excluded or capped input before relying on the early-energy estimate.",
              0.9,
            ),
          ),
        );
      if (energy.floorArea <= 0)
        findings.push(
          finding(
            project,
            "energy",
            "warning",
            "zero-floor-area",
            [],
            "Early-energy analysis found no positive room floor area.",
            "Define valid room areas before comparing early-energy demand.",
            1,
          ),
        );
    }
  } catch {
    findings = [
      finding(
        project,
        "data-safety",
        "error",
        "analysis-failed",
        [],
        "A diagnostic input was malformed; no partial findings were returned.",
        "Repair or reload the project, then run the review again.",
        1,
      ),
    ];
  }
  const domains = options.domains
    ? new Set(options.domains.filter((item) => domainRank.includes(item)))
    : null;
  const severities = options.severities
    ? new Set(options.severities.filter((item) => item in severityRank))
    : null;
  findings = findings
    .filter(
      (item) =>
        (!domains || domains.has(item.domain)) &&
        (!severities || severities.has(item.severity)),
    )
    .sort(
      (a, b) =>
        severityRank[a.severity] - severityRank[b.severity] ||
        domainRank.indexOf(a.domain) - domainRank.indexOf(b.domain) ||
        a.id.localeCompare(b.id),
    );
  const requested = finite(options.maxFindings)
    ? Math.floor(options.maxFindings)
    : 50;
  const limit = Math.max(1, Math.min(MAX_FINDINGS, requested));
  const compliance = evaluateCompliance(
    project,
    ILLUSTRATIVE_COMPLIANCE_PROFILE,
    { maxResults: 200 },
  );
  return {
    modelRevision: project.updatedAt,
    findings: findings.slice(0, limit),
    totalBeforeLimit: findings.length,
    truncated: findings.length > limit,
    localOnly: true,
    disclaimer:
      "Deterministic design-review heuristics and illustrative compliance screening only; not a code-compliance determination or certified code checker.",
    compliance,
  };
}

export function createDesignReviewProposal(
  project: Project,
  reviewFinding: DesignReviewFinding,
): DesignReviewProposal | null {
  if (
    reviewFinding.modelRevision !== project.updatedAt ||
    reviewFinding.evidenceEntityIds.length !== 1
  )
    return null;
  const entityId = reviewFinding.evidenceEntityIds[0];
  let command: ModelCommand;
  let label: string;
  if (
    reviewFinding.domain === "bim-data" &&
    reviewFinding.id.includes("blank-name")
  ) {
    command = {
      schemaVersion: 1,
      type: "update_entity",
      entityId,
      patch: { name: `Reviewed ${entityId}` },
    };
    label = "Design review: name BIM entity";
  } else if (
    reviewFinding.domain === "accessibility" &&
    reviewFinding.id.includes("narrow-door")
  ) {
    command = {
      schemaVersion: 1,
      type: "update_entity",
      entityId,
      patch: { width: 0.9 },
    };
    label = "Design review: set modeled door width to 0.90 m";
  } else return null;
  const transaction: ModelTransaction = {
    schemaVersion: 1,
    commands: [command],
    expectedUpdatedAt: project.updatedAt,
    label,
    source: "ai",
  };
  const impact = analyzeProposal(project, transaction);
  return impact.valid
    ? { findingId: reviewFinding.id, transaction, impact }
    : null;
}
