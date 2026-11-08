import type { AiImageProvenance } from "./ai-images";
import { analyzeProposal, type ProposalImpact } from "./ai-proposal";
import {
  AI_MUTATING_COMMAND_TYPES,
  parseAiModelTransaction,
  type AiCommandType,
} from "./ai-tool-contract";
import type { ModelCommand, ModelTransaction } from "./model-command";
import type { Project } from "./model";

export const AI_PLAN_LIMITS = {
  maxStages: 8,
  maxDependencies: 7,
  maxOperationsPerStage: 24,
  maxEvidenceIds: 32,
  maxVerificationCriteria: 12,
  maxStringLength: 500,
  maxDepth: 10,
  maxSerializedBytes: 96_000,
} as const;

export const AI_PLAN_ENTITY_TYPES = [
  "wall",
  "opening",
  "slab",
  "roof",
  "room",
  "grid",
  "column",
  "beam",
  "dimension",
  "annotation",
  "room_tag",
] as const;
export type AiPlanEntityType = (typeof AI_PLAN_ENTITY_TYPES)[number];
export type AiPlanStageStatus =
  "pending" | "approved" | "completed" | "cancelled";
export type AiPlanStatus = "draft" | "active" | "completed" | "cancelled";
export const AI_PLAN_DOMAINS = [
  "architecture",
  "structure",
  "mep",
  "envelope",
  "cost",
  "sequencing",
] as const;
export type AiPlanDomain = (typeof AI_PLAN_DOMAINS)[number];

export const AI_PLAN_PROFESSIONAL_DISCLAIMERS: Record<AiPlanDomain, string> = {
  architecture:
    "Concept architectural planning only; requires review and approval by an appropriately licensed architect and applicable authorities.",
  structure:
    "Concept structural planning only; not engineering analysis or a construction design; requires a licensed structural engineer.",
  mep: "Concept MEP coordination only; not system sizing, code compliance, or construction design; requires qualified MEP professionals.",
  envelope:
    "Concept envelope review only; not hygrothermal, fire, energy, or waterproofing certification; requires qualified specialists.",
  cost: "Indicative cost-planning workflow only; no prices or quantities are certified; requires a qualified cost professional using current project data.",
  sequencing:
    "Indicative sequencing review only; not a construction means-and-methods or safety plan; requires qualified contractor and safety review.",
};

export type AiPlanStage = {
  id: string;
  title: string;
  rationale: string;
  assumptions: string[];
  evidenceIds: string[];
  dependencies: string[];
  expectedEntityTypes: AiPlanEntityType[];
  expectedToolTypes: AiCommandType[];
  risk: "low" | "medium" | "high";
  confidence: number;
  verificationCriteria: string[];
  operations: Array<Extract<ModelCommand, { type: AiCommandType }>>;
  status: AiPlanStageStatus;
};

export type AiPlanAuditRecord = {
  id: string;
  planId: string;
  stageId?: string;
  event:
    | "created"
    | "stage_approved"
    | "stage_proposed"
    | "stage_completed"
    | "cancelled";
  at: string;
  projectId: string;
  revision: string;
  attachmentProvenance?: AiImageProvenance[];
};

export type AiPlan = {
  schemaVersion: 1;
  id: string;
  projectId: string;
  baseRevision: string;
  currentRevision: string;
  goal: string;
  constraints: string[];
  assumptions: string[];
  evidenceIds: string[];
  stages: AiPlanStage[];
  status: AiPlanStatus;
  audit: AiPlanAuditRecord[];
};

const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const keysExactly = (value: Record<string, unknown>, keys: string[]) =>
  Object.keys(value).every((key) => keys.includes(key)) &&
  keys.every((key) => key in value);
const string = (
  value: unknown,
  max: number = AI_PLAN_LIMITS.maxStringLength,
): value is string =>
  typeof value === "string" && value.trim().length > 0 && value.length <= max;
const strings = (value: unknown, max: number) =>
  Array.isArray(value) &&
  value.length <= max &&
  value.every((item) => string(item));
const unique = (values: string[]) => new Set(values).size === values.length;

const assertDepth = (value: unknown, depth = 0): void => {
  if (depth > AI_PLAN_LIMITS.maxDepth)
    throw new Error("AI plan exceeds maximum nesting depth");
  if (Array.isArray(value))
    value.forEach((item) => assertDepth(item, depth + 1));
  else if (object(value))
    Object.values(value).forEach((item) => assertDepth(item, depth + 1));
};

const projectReferenceIds = (project: Project) =>
  new Set<string>([
    project.id,
    project.activeLevelId,
    ...project.levels.map(({ id }) => id),
    ...project.walls.map(({ id }) => id),
    ...project.openings.map(({ id }) => id),
    ...project.slabs.map(({ id }) => id),
    ...project.roofs.map(({ id }) => id),
    ...project.rooms.map(({ id }) => id),
    ...project.grids.map(({ id }) => id),
    ...project.columns.map(({ id }) => id),
    ...project.beams.map(({ id }) => id),
    ...project.dimensions.map(({ id }) => id),
    ...project.annotations.map(({ id }) => id),
    ...project.roomTags.map(({ id }) => id),
  ]);

const validateAudit = (value: unknown): value is AiPlanAuditRecord[] =>
  Array.isArray(value) &&
  value.length <= 64 &&
  value.every(
    (record) =>
      object(record) &&
      keysExactly(record, [
        "id",
        "planId",
        "event",
        "at",
        "projectId",
        "revision",
        ...(record.stageId === undefined ? [] : ["stageId"]),
        ...(record.attachmentProvenance === undefined
          ? []
          : ["attachmentProvenance"]),
      ]) &&
      string(record.id, 100) &&
      string(record.planId, 100) &&
      string(record.at, 80) &&
      string(record.projectId, 100) &&
      string(record.revision, 100) &&
      [
        "created",
        "stage_approved",
        "stage_proposed",
        "stage_completed",
        "cancelled",
      ].includes(record.event as string) &&
      (record.stageId === undefined || string(record.stageId, 100)) &&
      (record.attachmentProvenance === undefined ||
        (Array.isArray(record.attachmentProvenance) &&
          record.attachmentProvenance.length <= 4 &&
          record.attachmentProvenance.every(
            (item) => object(item) && !("dataBase64" in item),
          ))),
  );

const validateStage = (
  value: unknown,
  revision: string,
): value is AiPlanStage => {
  if (
    !object(value) ||
    !keysExactly(value, [
      "id",
      "title",
      "rationale",
      "assumptions",
      "evidenceIds",
      "dependencies",
      "expectedEntityTypes",
      "expectedToolTypes",
      "risk",
      "confidence",
      "verificationCriteria",
      "operations",
      "status",
    ])
  )
    return false;
  if (
    !string(value.id, 100) ||
    !string(value.title) ||
    !string(value.rationale)
  )
    return false;
  if (
    !strings(value.assumptions, 12) ||
    !strings(value.evidenceIds, AI_PLAN_LIMITS.maxEvidenceIds) ||
    !strings(value.dependencies, AI_PLAN_LIMITS.maxDependencies) ||
    !strings(value.verificationCriteria, AI_PLAN_LIMITS.maxVerificationCriteria)
  )
    return false;
  if (
    !unique(value.evidenceIds as string[]) ||
    !unique(value.dependencies as string[])
  )
    return false;
  if (
    !Array.isArray(value.expectedEntityTypes) ||
    !unique(value.expectedEntityTypes as string[]) ||
    !value.expectedEntityTypes.every((item) =>
      AI_PLAN_ENTITY_TYPES.includes(item as AiPlanEntityType),
    )
  )
    return false;
  if (
    !Array.isArray(value.expectedToolTypes) ||
    !unique(value.expectedToolTypes as string[]) ||
    !value.expectedToolTypes.every((item) =>
      AI_MUTATING_COMMAND_TYPES.includes(item as AiCommandType),
    )
  )
    return false;
  if (
    !["low", "medium", "high"].includes(value.risk as string) ||
    typeof value.confidence !== "number" ||
    !Number.isFinite(value.confidence) ||
    value.confidence < 0 ||
    value.confidence > 1
  )
    return false;
  if (
    !["pending", "approved", "completed", "cancelled"].includes(
      value.status as string,
    ) ||
    !Array.isArray(value.operations) ||
    value.operations.length > AI_PLAN_LIMITS.maxOperationsPerStage
  )
    return false;
  try {
    const parsed = parseAiModelTransaction(
      {
        schemaVersion: 1,
        expectedUpdatedAt: revision,
        commands: value.operations,
      },
      revision,
    );
    const declared = new Set(value.expectedToolTypes as string[]);
    return parsed.commands.every((command) => declared.has(command.type));
  } catch {
    return false;
  }
};

export function parseAiPlan(value: unknown, project: Project): AiPlan {
  const serialized = JSON.stringify(value);
  if (serialized.length > AI_PLAN_LIMITS.maxSerializedBytes)
    throw new Error("AI plan exceeds maximum serialized size");
  assertDepth(value);
  if (
    !object(value) ||
    !keysExactly(value, [
      "schemaVersion",
      "id",
      "projectId",
      "baseRevision",
      "currentRevision",
      "goal",
      "constraints",
      "assumptions",
      "evidenceIds",
      "stages",
      "status",
      "audit",
    ])
  )
    throw new Error("AI plan does not match schema version 1");
  if (
    value.schemaVersion !== 1 ||
    !string(value.id, 100) ||
    value.projectId !== project.id ||
    value.baseRevision !== project.updatedAt ||
    value.currentRevision !== project.updatedAt
  )
    throw new Error("AI plan does not target the current project revision");
  if (
    !string(value.goal) ||
    !strings(value.constraints, 16) ||
    !strings(value.assumptions, 16) ||
    !strings(value.evidenceIds, AI_PLAN_LIMITS.maxEvidenceIds) ||
    !unique(value.evidenceIds as string[])
  )
    throw new Error(
      "AI plan has invalid goal, constraints, assumptions, or evidence",
    );
  if (
    !Array.isArray(value.stages) ||
    value.stages.length < 1 ||
    value.stages.length > AI_PLAN_LIMITS.maxStages ||
    !value.stages.every((stage) => validateStage(stage, project.updatedAt))
  )
    throw new Error("AI plan contains an invalid or disallowed stage");
  if (
    !["draft", "active", "completed", "cancelled"].includes(
      value.status as string,
    ) ||
    !validateAudit(value.audit)
  )
    throw new Error("AI plan status or audit is invalid");
  const stages = value.stages as AiPlanStage[];
  const ids = stages.map(({ id }) => id);
  if (!unique(ids)) throw new Error("AI plan stage IDs must be unique");
  const order = new Map(ids.map((id, index) => [id, index]));
  for (const [index, stage] of stages.entries())
    for (const dependency of stage.dependencies) {
      const dependencyIndex = order.get(dependency);
      if (dependencyIndex === undefined)
        throw new Error(`AI plan dependency ${dependency} does not exist`);
      if (dependencyIndex >= index)
        throw new Error(
          "AI plan dependencies must form an ordered acyclic graph",
        );
    }
  const references = projectReferenceIds(project);
  for (const evidenceId of [
    ...(value.evidenceIds as string[]),
    ...stages.flatMap(({ evidenceIds }) => evidenceIds),
  ])
    if (!references.has(evidenceId))
      throw new Error(
        `AI plan evidence reference ${evidenceId} is unavailable`,
      );
  return structuredClone(value) as AiPlan;
}

export type AiPlanReadiness = {
  ready: boolean;
  reasons: string[];
  impact: ProposalImpact | null;
};
export function checkPlanStageReadiness(
  plan: AiPlan,
  stageId: string,
  project: Project,
): AiPlanReadiness {
  const stage = plan.stages.find(({ id }) => id === stageId);
  const reasons: string[] = [];
  if (!stage)
    return { ready: false, reasons: ["Stage does not exist"], impact: null };
  if (plan.status === "cancelled" || stage.status === "cancelled")
    reasons.push("Plan or stage is cancelled");
  if (
    plan.projectId !== project.id ||
    plan.currentRevision !== project.updatedAt
  )
    reasons.push("Plan is stale for the current project revision");
  if (stage.status !== "approved")
    reasons.push("Stage requires explicit approval");
  for (const dependency of stage.dependencies)
    if (plan.stages.find(({ id }) => id === dependency)?.status !== "completed")
      reasons.push(`Dependency ${dependency} is not completed`);
  const references = projectReferenceIds(project);
  for (const evidenceId of stage.evidenceIds)
    if (!references.has(evidenceId))
      reasons.push(`Evidence ${evidenceId} is no longer available`);
  const transaction: ModelTransaction = {
    schemaVersion: 1,
    expectedUpdatedAt: project.updatedAt,
    commands: stage.operations,
    source: "ai",
    label: `Plan stage: ${stage.title}`,
  };
  const impact = reasons.length ? null : analyzeProposal(project, transaction);
  if (impact && !impact.valid)
    reasons.push(impact.error ?? "Stage proposal is invalid");
  return { ready: reasons.length === 0, reasons, impact };
}

const audit = (
  plan: AiPlan,
  event: AiPlanAuditRecord["event"],
  revision: string,
  stageId?: string,
  attachments: AiImageProvenance[] = [],
): AiPlanAuditRecord => ({
  id: `${plan.id}-${event}-${plan.audit.length + 1}`,
  planId: plan.id,
  ...(stageId ? { stageId } : {}),
  event,
  at: new Date().toISOString(),
  projectId: plan.projectId,
  revision,
  ...(attachments.length
    ? { attachmentProvenance: attachments.map((item) => ({ ...item })) }
    : {}),
});

export function approvePlanStage(
  plan: AiPlan,
  stageId: string,
  project: Project,
): AiPlan {
  if (
    plan.currentRevision !== project.updatedAt ||
    plan.projectId !== project.id
  )
    throw new Error("Stale plans cannot be approved");
  const index = plan.stages.findIndex(({ id }) => id === stageId);
  if (index < 0 || plan.stages[index].status !== "pending")
    throw new Error("Only a pending stage can be approved");
  if (
    plan.stages[index].dependencies.some(
      (id) =>
        plan.stages.find((stage) => stage.id === id)?.status !== "completed",
    )
  )
    throw new Error("Stage dependencies are not completed");
  const stages = plan.stages.map((stage, i) =>
    i === index ? { ...stage, status: "approved" as const } : stage,
  );
  return {
    ...plan,
    status: "active",
    stages,
    audit: [
      ...plan.audit,
      audit(plan, "stage_approved", project.updatedAt, stageId),
    ],
  };
}

export function planStageToProposal(
  plan: AiPlan,
  stageId: string,
  project: Project,
  attachments: AiImageProvenance[] = [],
): { plan: AiPlan; transaction: ModelTransaction; impact: ProposalImpact } {
  const readiness = checkPlanStageReadiness(plan, stageId, project);
  if (!readiness.ready || !readiness.impact)
    throw new Error(readiness.reasons.join("; "));
  const stage = plan.stages.find(({ id }) => id === stageId)!;
  const transaction: ModelTransaction = {
    schemaVersion: 1,
    expectedUpdatedAt: project.updatedAt,
    commands: structuredClone(stage.operations),
    source: "ai",
    label: `Plan stage: ${stage.title}`,
    ...(attachments.length ? { aiImageProvenance: attachments } : {}),
  };
  return {
    plan: {
      ...plan,
      audit: [
        ...plan.audit,
        audit(plan, "stage_proposed", project.updatedAt, stageId, attachments),
      ],
    },
    transaction,
    impact: readiness.impact,
  };
}

export function completePlanStage(
  plan: AiPlan,
  stageId: string,
  previousRevision: string,
  resultingRevision: string,
): AiPlan {
  if (plan.currentRevision !== previousRevision)
    throw new Error("Plan revision changed before stage completion");
  const stage = plan.stages.find(({ id }) => id === stageId);
  if (!stage || stage.status !== "approved")
    throw new Error("Only an approved stage can complete");
  const stages = plan.stages.map((item) =>
    item.id === stageId ? { ...item, status: "completed" as const } : item,
  );
  const completed = stages.every(({ status }) => status === "completed");
  const next = {
    ...plan,
    currentRevision: resultingRevision,
    stages,
    status: completed ? ("completed" as const) : ("active" as const),
  };
  return {
    ...next,
    audit: [
      ...next.audit,
      audit(next, "stage_completed", resultingRevision, stageId),
    ],
  };
}

export function cancelAiPlan(plan: AiPlan, project: Project): AiPlan {
  if (plan.projectId !== project.id)
    throw new Error("Plan belongs to another project");
  if (plan.status === "completed")
    throw new Error("Completed plans cannot be cancelled");
  return {
    ...plan,
    status: "cancelled",
    stages: plan.stages.map((stage) =>
      stage.status === "completed" ? stage : { ...stage, status: "cancelled" },
    ),
    audit: [...plan.audit, audit(plan, "cancelled", project.updatedAt)],
  };
}

export function summarizeAiPlan(plan: AiPlan, project: Project) {
  return plan.stages.map((stage) => {
    const transaction: ModelTransaction = {
      schemaVersion: 1,
      expectedUpdatedAt: project.updatedAt,
      commands: stage.operations,
    };
    const impact = analyzeProposal(project, transaction);
    return {
      stageId: stage.id,
      title: stage.title,
      dependencies: [...stage.dependencies],
      operationCount: stage.operations.length,
      expectedToolTypes: [...stage.expectedToolTypes].sort(),
      risk: stage.risk,
      confidence: stage.confidence,
      valid: impact.valid,
      creates: impact.created.length,
      changes: impact.changed.length,
      deletes: impact.deleted.length,
    };
  });
}

type SpecialistStageTemplate = Omit<AiPlanStage, "operations" | "status"> & {
  note: string;
};

const specialistTemplates: Record<AiPlanDomain, SpecialistStageTemplate[]> = {
  architecture: [
    {
      id: "architecture-brief",
      title: "Review spatial brief",
      rationale:
        "Record the modeled spatial evidence and unresolved brief decisions before design development.",
      assumptions: ["Modeled geometry is the current design baseline"],
      evidenceIds: [],
      dependencies: [],
      expectedEntityTypes: ["annotation"],
      expectedToolTypes: ["create_annotation"],
      risk: "medium",
      confidence: 0.78,
      verificationCriteria: [
        "Architect confirms brief, circulation, accessibility, and authority requirements",
      ],
      note: "Architecture concept review — licensed architect and authority review required",
    },
    {
      id: "architecture-coordination",
      title: "Coordinate architectural intent",
      rationale: "Stage multidisciplinary review after the brief review.",
      assumptions: ["Specialist models may not yet be available"],
      evidenceIds: [],
      dependencies: ["architecture-brief"],
      expectedEntityTypes: ["annotation"],
      expectedToolTypes: ["create_annotation"],
      risk: "medium",
      confidence: 0.7,
      verificationCriteria: [
        "Interfaces, departures, and unresolved decisions are recorded",
      ],
      note: "Architecture coordination hold point — no construction reliance",
    },
  ],
  structure: [
    {
      id: "structure-concept",
      title: "Review structural concept",
      rationale:
        "Identify conceptual load-path and coordination questions without performing engineering analysis.",
      assumptions: [
        "No verified loads, geotechnical data, or calculations are supplied",
      ],
      evidenceIds: [],
      dependencies: [],
      expectedEntityTypes: ["annotation"],
      expectedToolTypes: ["create_annotation"],
      risk: "high",
      confidence: 0.55,
      verificationCriteria: [
        "Engineer verifies loads, stability, foundations, durability, and applicable codes",
      ],
      note: "Structural concept only — licensed structural engineer design required",
    },
    {
      id: "structure-interfaces",
      title: "Review structural interfaces",
      rationale:
        "Coordinate openings and interfaces only after concept review.",
      assumptions: ["Penetrations and connection demands remain unverified"],
      evidenceIds: [],
      dependencies: ["structure-concept"],
      expectedEntityTypes: ["annotation"],
      expectedToolTypes: ["create_annotation"],
      risk: "high",
      confidence: 0.5,
      verificationCriteria: [
        "Engineer approves every opening, support, and connection interface",
      ],
      note: "Structural interface hold point — do not fabricate or build",
    },
  ],
  mep: [
    {
      id: "mep-requirements",
      title: "Confirm MEP requirements",
      rationale: "Expose missing system criteria before coordination.",
      assumptions: [
        "Loads, capacities, routes, and authority requirements are not verified",
      ],
      evidenceIds: [],
      dependencies: [],
      expectedEntityTypes: ["annotation"],
      expectedToolTypes: ["create_annotation"],
      risk: "high",
      confidence: 0.48,
      verificationCriteria: [
        "Qualified designers confirm loads, sizing criteria, codes, and maintainability",
      ],
      note: "MEP requirements hold point — qualified system designers required",
    },
    {
      id: "mep-coordination",
      title: "Review MEP coordination zones",
      rationale:
        "Coordinate conceptual routes without sizing or approving systems.",
      assumptions: ["Modeled zones are indicative only"],
      evidenceIds: [],
      dependencies: ["mep-requirements"],
      expectedEntityTypes: ["annotation"],
      expectedToolTypes: ["create_annotation"],
      risk: "high",
      confidence: 0.45,
      verificationCriteria: [
        "Routes, access, fire stopping, structure, and envelope interfaces are approved",
      ],
      note: "MEP concept coordination only — not sized or code-approved",
    },
  ],
  envelope: [
    {
      id: "envelope-criteria",
      title: "Confirm envelope criteria",
      rationale:
        "Record project-specific exposure and performance inputs before assembly review.",
      assumptions: [
        "Climate, exposure, fire, acoustic, and energy criteria require confirmation",
      ],
      evidenceIds: [],
      dependencies: [],
      expectedEntityTypes: ["annotation"],
      expectedToolTypes: ["create_annotation"],
      risk: "high",
      confidence: 0.5,
      verificationCriteria: [
        "Qualified specialists confirm performance criteria and test standards",
      ],
      note: "Envelope criteria hold point — specialist verification required",
    },
    {
      id: "envelope-interfaces",
      title: "Review envelope interfaces",
      rationale: "Review conceptual continuity at openings and transitions.",
      assumptions: [
        "No hygrothermal or waterproofing analysis has been performed",
      ],
      evidenceIds: [],
      dependencies: ["envelope-criteria"],
      expectedEntityTypes: ["annotation"],
      expectedToolTypes: ["create_annotation"],
      risk: "high",
      confidence: 0.46,
      verificationCriteria: [
        "Water, air, thermal, fire, and movement continuity are detailed and approved",
      ],
      note: "Envelope interface concept only — testing and specialist design required",
    },
  ],
  cost: [
    {
      id: "cost-basis",
      title: "Confirm cost basis",
      rationale:
        "Establish scope, measurement, currency, location, date, exclusions, and source requirements before estimating.",
      assumptions: [
        "No current market rates or certified quantities are supplied",
      ],
      evidenceIds: [],
      dependencies: [],
      expectedEntityTypes: ["annotation"],
      expectedToolTypes: ["create_annotation"],
      risk: "high",
      confidence: 0.4,
      verificationCriteria: [
        "Cost professional confirms basis, sources, allowances, exclusions, escalation, and contingency",
      ],
      note: "Cost-planning basis incomplete — no price or quantity is certified",
    },
    {
      id: "cost-review",
      title: "Review cost plan",
      rationale:
        "Require reconciliation and professional sign-off without inventing monetary outputs.",
      assumptions: [
        "Design maturity and procurement strategy affect uncertainty",
      ],
      evidenceIds: [],
      dependencies: ["cost-basis"],
      expectedEntityTypes: ["annotation"],
      expectedToolTypes: ["create_annotation"],
      risk: "high",
      confidence: 0.38,
      verificationCriteria: [
        "Qualified cost professional reconciles quantities, rates, risk, and benchmark evidence",
      ],
      note: "Indicative cost workflow only — qualified cost review required",
    },
  ],
  sequencing: [
    {
      id: "sequence-constraints",
      title: "Confirm sequencing constraints",
      rationale:
        "Capture logistics, approvals, procurement, temporary works, and safety dependencies before sequencing.",
      assumptions: [
        "Contractor methods, resources, durations, and safety controls are unavailable",
      ],
      evidenceIds: [],
      dependencies: [],
      expectedEntityTypes: ["annotation"],
      expectedToolTypes: ["create_annotation"],
      risk: "high",
      confidence: 0.42,
      verificationCriteria: [
        "Contractor confirms means, methods, access, temporary works, permits, resources, and safety controls",
      ],
      note: "Sequencing inputs incomplete — contractor and safety review required",
    },
    {
      id: "sequence-review",
      title: "Review indicative sequence",
      rationale:
        "Create a review hold point without prescribing construction operations or durations.",
      assumptions: [
        "No critical-path calculation or field validation has been performed",
      ],
      evidenceIds: [],
      dependencies: ["sequence-constraints"],
      expectedEntityTypes: ["annotation"],
      expectedToolTypes: ["create_annotation"],
      risk: "high",
      confidence: 0.4,
      verificationCriteria: [
        "Qualified contractor validates dependencies, durations, inspections, and safe work planning",
      ],
      note: "Indicative sequence only — not means, methods, schedule, or safety plan",
    },
  ],
};

export function createLocalSpecialistPlan(
  project: Project,
  domain: AiPlanDomain,
  goal: string,
): AiPlan {
  if (!AI_PLAN_DOMAINS.includes(domain) || !string(goal))
    throw new Error(
      "A supported planning domain and bounded goal are required",
    );
  const levelId = project.activeLevelId;
  const evidenceIds = [levelId];
  const stages = specialistTemplates[domain].map(
    ({ note, ...template }, index): AiPlanStage => ({
      ...template,
      evidenceIds,
      operations: [
        {
          schemaVersion: 1,
          type: "create_annotation",
          id: `plan-${domain}-review-${index + 1}`,
          position: [index, 0, index],
          text: note,
          levelId,
        },
      ],
      status: "pending",
    }),
  );
  const id = `local-${domain}-plan-${project.id}-${project.updatedAt}`;
  const plan: AiPlan = {
    schemaVersion: 1,
    id,
    projectId: project.id,
    baseRevision: project.updatedAt,
    currentRevision: project.updatedAt,
    goal,
    constraints: [
      "Review-only plan: planning never mutates the model",
      "Each annotation proposal requires separate explicit approval and impact review",
      "Use constrained allowlisted tools only",
      "Stop when evidence is missing or the project revision changes",
    ],
    assumptions: [
      "Dimensions are metric",
      "Active level is the intended review context",
      AI_PLAN_PROFESSIONAL_DISCLAIMERS[domain],
    ],
    evidenceIds,
    stages,
    status: "draft",
    audit: [
      {
        id: `${id}-created-1`,
        planId: id,
        event: "created",
        at: project.updatedAt,
        projectId: project.id,
        revision: project.updatedAt,
      },
    ],
  };
  return parseAiPlan(plan, project);
}

export function createLocalArchitecturalPlan(
  project: Project,
  goal: string,
): AiPlan {
  const normalized = goal.toLowerCase();
  const createdAt = new Date().toISOString();
  const base = {
    schemaVersion: 1 as const,
    id: `local-plan-${project.id}-${project.updatedAt}`,
    projectId: project.id,
    baseRevision: project.updatedAt,
    currentRevision: project.updatedAt,
    goal,
    constraints: [
      "No model mutation before per-stage approval",
      "Use constrained allowlisted tools only",
    ],
    assumptions: [
      "Dimensions are metric",
      "Active level is the intended work plane",
    ],
    evidenceIds: [project.activeLevelId],
    status: "draft" as const,
  };
  let stages: AiPlanStage[];
  if (
    normalized.includes("room") &&
    (normalized.includes("annotation") || normalized.includes("tag"))
  ) {
    const rooms = project.rooms.slice(0, 12);
    if (!rooms.length)
      throw new Error("Room annotation planning requires modeled rooms");
    stages = [
      {
        id: "annotate-rooms",
        title: "Add room annotation set",
        rationale: "Create reviewable room tags for existing enclosed rooms.",
        assumptions: ["Existing room centroids are suitable tag positions"],
        evidenceIds: rooms.map(({ id }) => id),
        dependencies: [],
        expectedEntityTypes: ["room", "room_tag"],
        expectedToolTypes: ["create_room_tag"],
        risk: "low",
        confidence: 0.9,
        verificationCriteria: [
          "Every referenced room receives one tag",
          "Tags remain on the active level",
        ],
        operations: rooms.map((room, index) => ({
          schemaVersion: 1,
          type: "create_room_tag",
          id: `plan-room-tag-${index + 1}`,
          roomId: room.id,
          position: [
            room.boundary.reduce((sum, point) => sum + point[0], 0) /
              room.boundary.length,
            0,
            room.boundary.reduce((sum, point) => sum + point[2], 0) /
              room.boundary.length,
          ],
        })),
        status: "pending",
      },
    ];
  } else {
    const levelId = project.activeLevelId;
    stages = [
      {
        id: "structural-columns",
        title: "Place structural columns",
        rationale: "Establish a bounded structural bay on the active level.",
        assumptions: ["A 6 m square starter bay is appropriate for review"],
        evidenceIds: [levelId],
        dependencies: [],
        expectedEntityTypes: ["column"],
        expectedToolTypes: ["create_column"],
        risk: "medium",
        confidence: 0.72,
        verificationCriteria: [
          "Four columns exist at proposed bay corners",
          "Column sizes and material are reviewed",
        ],
        operations: [
          [0, 0],
          [6, 0],
          [0, 6],
          [6, 6],
        ].map(([x, z], index) => ({
          schemaVersion: 1,
          type: "create_column",
          id: `plan-column-${index + 1}`,
          position: [x, 0, z],
          width: 0.4,
          depth: 0.4,
          height: 3,
          material: "concrete",
          levelId,
        })),
        status: "pending",
      },
      {
        id: "structural-annotation",
        title: "Add structural review note",
        rationale:
          "Mark the conceptual layout as requiring engineering coordination.",
        assumptions: ["A single note is sufficient for concept review"],
        evidenceIds: [levelId],
        dependencies: ["structural-columns"],
        expectedEntityTypes: ["annotation"],
        expectedToolTypes: ["create_annotation"],
        risk: "low",
        confidence: 0.95,
        verificationCriteria: ["Review note identifies conceptual status"],
        operations: [
          {
            schemaVersion: 1,
            type: "create_annotation",
            id: "plan-structural-note",
            position: [3, 0, 3],
            text: "Concept structural layout — engineer review required",
            levelId,
          },
        ],
        status: "pending",
      },
    ];
  }
  const plan = { ...base, stages, audit: [] as AiPlanAuditRecord[] };
  plan.audit.push({
    id: `${plan.id}-created-1`,
    planId: plan.id,
    event: "created",
    at: createdAt,
    projectId: project.id,
    revision: project.updatedAt,
  });
  return parseAiPlan(plan, project);
}
