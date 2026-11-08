import type { Project } from "./model";
import {
  createConstructionPackage,
  type CoordinationIssue,
} from "./construction-systems";
import { sha256CanonicalSync } from "./deterministic-hash";

export const QUALIFICATION_LIMITS = {
  evidence: 50,
  events: 1000,
  text: 500,
} as const;
export type EvidenceStatus =
  "missing" | "draft" | "in-review" | "approved" | "rejected" | "revoked";
export type EvidenceDiscipline =
  | "survey"
  | "architecture"
  | "structural"
  | "geotechnical"
  | "wind"
  | "facade"
  | "fire"
  | "mep"
  | "vertical-transportation"
  | "code"
  | "fabrication"
  | "quality";
export type ConstructionEvidence = {
  id: string;
  discipline: EvidenceDiscipline;
  title: string;
  status: EvidenceStatus;
  revision: number;
  projectRevision: string;
  reference?: string;
  artifactSha256?: string;
  submittedBy?: string;
  submittedAt?: string;
  previousRecordSha256?: string;
  recordSha256?: string;
  approvedBy?: string;
  approvedAt?: string;
  checksum?: string;
};
export type EvidenceAuditEvent = {
  sequence: number;
  id: string;
  type: "submitted" | "approved" | "rejected" | "revoked";
  evidenceId: string;
  evidenceRevision: number;
  evidenceRecordSha256: string;
  projectRevision: string;
  actor: string;
  occurredAt: string;
  reason?: string;
  previousEventSha256?: string;
  eventSha256: string;
};
export type ConstructionQualification = {
  schemaVersion: 2;
  projectId: string;
  projectRevision: string;
  jurisdiction: string;
  codeEdition: string;
  intendedUse: "coordination" | "permit" | "construction" | "fabrication";
  evidence: ConstructionEvidence[];
  auditEvents: EvidenceAuditEvent[];
  issues: CoordinationIssue[];
  generatedAt: string;
};
export type QualificationResult = {
  qualified: boolean;
  score: number;
  blockers: string[];
  warnings: string[];
  approvedEvidence: number;
  requiredEvidence: number;
};

export const REQUIRED_CONSTRUCTION_EVIDENCE: ReadonlyArray<
  Pick<ConstructionEvidence, "id" | "discipline" | "title">
> = [
  {
    id: "survey-control",
    discipline: "survey",
    title: "Verified survey and geospatial control",
  },
  {
    id: "architect-signoff",
    discipline: "architecture",
    title: "Architect-of-record review evidence",
  },
  {
    id: "structural-analysis",
    discipline: "structural",
    title: "Structural analysis review evidence",
  },
  {
    id: "geotechnical-report",
    discipline: "geotechnical",
    title: "Geotechnical and foundation report",
  },
  {
    id: "wind-study",
    discipline: "wind",
    title: "Wind study and peer-review evidence",
  },
  {
    id: "facade-engineering",
    discipline: "facade",
    title: "Façade engineering validation evidence",
  },
  {
    id: "fire-life-safety",
    discipline: "fire",
    title: "Fire and life-safety strategy evidence",
  },
  {
    id: "mep-calculations",
    discipline: "mep",
    title: "MEP calculations and specifications",
  },
  {
    id: "vertical-transport",
    discipline: "vertical-transportation",
    title: "Vertical transportation study",
  },
  {
    id: "authority-review",
    discipline: "code",
    title: "Authority review evidence (if independently obtained)",
  },
  {
    id: "fabrication-models",
    discipline: "fabrication",
    title: "Fabrication-model review evidence",
  },
  {
    id: "independent-check",
    discipline: "quality",
    title: "Independent multidisciplinary check evidence",
  },
];
const sha = /^[a-f0-9]{64}$/;
const timestamp = (value: string) => Number.isFinite(Date.parse(value));
const requiredText = (value: string, label: string) => {
  if (!value?.trim() || value.length > QUALIFICATION_LIMITS.text)
    throw new Error(`${label} is required and bounded`);
  return value.trim();
};
const evidenceHashInput = (record: ConstructionEvidence) => ({
  id: record.id,
  discipline: record.discipline,
  title: record.title,
  revision: record.revision,
  projectRevision: record.projectRevision,
  reference: record.reference,
  artifactSha256: record.artifactSha256,
  submittedBy: record.submittedBy,
  submittedAt: record.submittedAt,
  previousRecordSha256: record.previousRecordSha256,
});
const eventHashInput = (event: Omit<EvidenceAuditEvent, "eventSha256">) =>
  event;
const statusFor = (
  record: ConstructionEvidence,
  events: EvidenceAuditEvent[],
): EvidenceStatus => {
  if (!record.recordSha256) return "missing";
  const decision = [...events]
    .reverse()
    .find(
      (event) =>
        event.evidenceId === record.id &&
        event.evidenceRevision === record.revision &&
        event.evidenceRecordSha256 === record.recordSha256,
    );
  return decision?.type === "approved"
    ? "approved"
    : decision?.type === "rejected"
      ? "rejected"
      : decision?.type === "revoked"
        ? "revoked"
        : "in-review";
};
const materialize = (
  qualification: ConstructionQualification,
): ConstructionQualification => ({
  ...qualification,
  evidence: qualification.evidence.map((record) => ({
    ...record,
    status: statusFor(record, qualification.auditEvents),
    approvedBy: undefined,
    approvedAt: undefined,
    checksum: record.artifactSha256,
  })),
});

export function createConstructionQualification(
  project: Project,
): ConstructionQualification {
  return {
    schemaVersion: 2,
    projectId: project.id,
    projectRevision: project.updatedAt,
    jurisdiction: "Unspecified",
    codeEdition: "Unspecified",
    intendedUse: "coordination",
    evidence: REQUIRED_CONSTRUCTION_EVIDENCE.map((item) => ({
      ...item,
      status: "missing",
      revision: 0,
      projectRevision: project.updatedAt,
    })),
    auditEvents: [],
    issues: createConstructionPackage(project).validation.issues,
    generatedAt: new Date().toISOString(),
  };
}
function appendEvent(
  qualification: ConstructionQualification,
  record: ConstructionEvidence,
  type: EvidenceAuditEvent["type"],
  actor: string,
  occurredAt: string,
  reason?: string,
) {
  requiredText(actor, "actor");
  if (!timestamp(occurredAt))
    throw new Error("occurredAt must be an ISO timestamp");
  const sequence = qualification.auditEvents.length + 1;
  const base = {
    sequence,
    id: `evidence-event-${sequence}`,
    type,
    evidenceId: record.id,
    evidenceRevision: record.revision,
    evidenceRecordSha256: record.recordSha256!,
    projectRevision: record.projectRevision,
    actor: actor.trim(),
    occurredAt,
    ...(reason ? { reason: requiredText(reason, "reason") } : {}),
    ...(qualification.auditEvents.length
      ? {
          previousEventSha256:
            qualification.auditEvents[qualification.auditEvents.length - 1]
              .eventSha256,
        }
      : {}),
  };
  const event = {
    ...base,
    eventSha256: sha256CanonicalSync(eventHashInput(base)),
  };
  if (sequence > QUALIFICATION_LIMITS.events)
    throw new Error("Evidence audit-event limit exceeded");
  return materialize({
    ...qualification,
    auditEvents: [...qualification.auditEvents, event],
    generatedAt: occurredAt,
  });
}
export function submitEvidence(
  qualification: ConstructionQualification,
  evidenceId: string,
  submission: {
    projectRevision: string;
    reference: string;
    artifactSha256: string;
    submittedBy: string;
    submittedAt: string;
  },
): ConstructionQualification {
  if (submission.projectRevision !== qualification.projectRevision)
    throw new Error("Evidence submission is bound to a stale project revision");
  const existing = qualification.evidence.find(
    (item) => item.id === evidenceId,
  );
  if (!existing) throw new Error("Unknown evidence requirement");
  if (!sha.test(submission.artifactSha256))
    throw new Error("artifactSha256 must be lowercase SHA-256");
  if (!timestamp(submission.submittedAt))
    throw new Error("submittedAt must be an ISO timestamp");
  const record: ConstructionEvidence = {
    id: existing.id,
    discipline: existing.discipline,
    title: existing.title,
    status: "in-review",
    revision: existing.revision + 1,
    projectRevision: submission.projectRevision,
    reference: requiredText(submission.reference, "reference"),
    artifactSha256: submission.artifactSha256,
    submittedBy: requiredText(submission.submittedBy, "submittedBy"),
    submittedAt: submission.submittedAt,
    ...(existing.recordSha256
      ? { previousRecordSha256: existing.recordSha256 }
      : {}),
  };
  record.recordSha256 = sha256CanonicalSync(evidenceHashInput(record));
  const next = {
    ...qualification,
    evidence: qualification.evidence.map((item) =>
      item.id === evidenceId ? record : item,
    ),
  };
  return appendEvent(
    next,
    record,
    "submitted",
    submission.submittedBy,
    submission.submittedAt,
  );
}
export function reviewEvidence(
  qualification: ConstructionQualification,
  evidenceId: string,
  review: {
    decision: "approved" | "rejected";
    reviewer: string;
    reviewedAt: string;
    evidenceRevision: number;
    evidenceRecordSha256: string;
    projectRevision: string;
    reason: string;
  },
): ConstructionQualification {
  const record = qualification.evidence.find((item) => item.id === evidenceId);
  if (!record?.recordSha256) throw new Error("Evidence has not been submitted");
  if (
    review.projectRevision !== qualification.projectRevision ||
    record.projectRevision !== review.projectRevision
  )
    throw new Error("Review is bound to a stale project revision");
  if (
    record.revision !== review.evidenceRevision ||
    record.recordSha256 !== review.evidenceRecordSha256
  )
    throw new Error("Review is bound to a stale evidence revision");
  if (statusFor(record, qualification.auditEvents) !== "in-review")
    throw new Error("Evidence revision is no longer awaiting review");
  return appendEvent(
    qualification,
    record,
    review.decision,
    review.reviewer,
    review.reviewedAt,
    review.reason,
  );
}
export function approveEvidence(
  qualification: ConstructionQualification,
  evidenceId: string,
  approval: {
    reference: string;
    approvedBy: string;
    approvedAt: string;
    checksum: string;
  },
): ConstructionQualification {
  const submitted = submitEvidence(qualification, evidenceId, {
    projectRevision: qualification.projectRevision,
    reference: approval.reference,
    artifactSha256: approval.checksum,
    submittedBy: approval.approvedBy,
    submittedAt: approval.approvedAt,
  });
  const record = submitted.evidence.find((item) => item.id === evidenceId)!;
  return reviewEvidence(submitted, evidenceId, {
    decision: "approved",
    reviewer: approval.approvedBy,
    reviewedAt: approval.approvedAt,
    evidenceRevision: record.revision,
    evidenceRecordSha256: record.recordSha256!,
    projectRevision: record.projectRevision,
    reason:
      "Legacy one-step approval migrated through explicit submission and review events",
  });
}
export function rejectEvidence(
  qualification: ConstructionQualification,
  evidenceId: string,
  review: Omit<Parameters<typeof reviewEvidence>[2], "decision">,
) {
  return reviewEvidence(qualification, evidenceId, {
    ...review,
    decision: "rejected",
  });
}
export function revokeEvidence(
  qualification: ConstructionQualification,
  evidenceId: string,
  actor = "local-user",
  occurredAt = new Date().toISOString(),
  reason = "Approval revoked",
) {
  const record = qualification.evidence.find((item) => item.id === evidenceId);
  if (
    !record?.recordSha256 ||
    statusFor(record, qualification.auditEvents) !== "approved"
  )
    throw new Error("Only approved evidence can be revoked");
  return appendEvent(
    qualification,
    record,
    "revoked",
    actor,
    occurredAt,
    reason,
  );
}
const approved = (
  evidence: ConstructionEvidence,
  qualification: ConstructionQualification,
) =>
  statusFor(evidence, qualification.auditEvents) === "approved" &&
  evidence.projectRevision === qualification.projectRevision;
export function evaluateConstructionQualification(
  project: Project,
  qualification: ConstructionQualification,
): QualificationResult {
  const blockers: string[] = [],
    warnings: string[] = [];
  if (qualification.projectId !== project.id)
    blockers.push(
      "Qualification belongs to a different project revision family",
    );
  if (qualification.projectRevision !== project.updatedAt)
    blockers.push("Qualification is bound to a stale project revision");
  if (qualification.jurisdiction === "Unspecified")
    blockers.push("Project jurisdiction is not configured");
  if (qualification.codeEdition === "Unspecified")
    blockers.push("Applicable code edition is not configured");
  if (
    !(["construction", "fabrication"] as string[]).includes(
      qualification.intendedUse,
    )
  )
    blockers.push("Intended use is not construction or fabrication");
  const evidenceById = new Map(
    qualification.evidence.map((item) => [item.id, item]),
  );
  for (const requirement of REQUIRED_CONSTRUCTION_EVIDENCE) {
    const evidence = evidenceById.get(requirement.id);
    if (!evidence)
      blockers.push(`Missing evidence record: ${requirement.title}`);
    else if (!approved(evidence, qualification))
      blockers.push(
        `Evidence is not currently reviewer-approved: ${requirement.title}`,
      );
  }
  const openIssues = qualification.issues.filter(
      (issue) => issue.status === "open",
    ),
    errors = openIssues.filter((issue) => issue.severity === "error");
  if (errors.length)
    blockers.push(
      `${errors.length} open coordination error${errors.length === 1 ? "" : "s"}`,
    );
  const nonErrors = openIssues.length - errors.length;
  if (nonErrors)
    warnings.push(
      `${nonErrors} open coordination warning${nonErrors === 1 ? "" : "s"}`,
    );
  const approvedEvidence = qualification.evidence.filter((item) =>
    approved(item, qualification),
  ).length;
  const score = Math.round(
    ((approvedEvidence +
      (qualification.jurisdiction !== "Unspecified" ? 1 : 0) +
      (qualification.codeEdition !== "Unspecified" ? 1 : 0) +
      (errors.length === 0 ? 1 : 0)) /
      (REQUIRED_CONSTRUCTION_EVIDENCE.length + 3)) *
      100,
  );
  return {
    qualified: blockers.length === 0,
    score,
    blockers,
    warnings,
    approvedEvidence,
    requiredEvidence: REQUIRED_CONSTRUCTION_EVIDENCE.length,
  };
}
function validateLoaded(value: ConstructionQualification) {
  if (
    value.schemaVersion !== 2 ||
    !Array.isArray(value.evidence) ||
    !Array.isArray(value.auditEvents) ||
    value.evidence.length > QUALIFICATION_LIMITS.evidence ||
    value.auditEvents.length > QUALIFICATION_LIMITS.events
  )
    throw new Error("Unsupported or over-limit qualification");
  let previous: string | undefined;
  for (const [index, event] of value.auditEvents.entries()) {
    const { eventSha256, ...input } = event;
    if (
      event.sequence !== index + 1 ||
      event.previousEventSha256 !== previous ||
      eventSha256 !== sha256CanonicalSync(eventHashInput(input))
    )
      throw new Error("Qualification audit chain is invalid");
    previous = eventSha256;
  }
  for (const record of value.evidence)
    if (
      record.recordSha256 &&
      record.recordSha256 !== sha256CanonicalSync(evidenceHashInput(record))
    )
      throw new Error("Evidence record hash is invalid");
}
export function saveConstructionQualification(
  storage: Pick<Storage, "setItem">,
  qualification: ConstructionQualification,
) {
  validateLoaded(qualification);
  storage.setItem(
    `formai:construction-qualification:${qualification.projectId}`,
    JSON.stringify(qualification),
  );
}
const migrateV1 = (raw: any, project: Project): ConstructionQualification => {
  let next = createConstructionQualification(project);
  next = {
    ...next,
    jurisdiction:
      typeof raw.jurisdiction === "string" ? raw.jurisdiction : "Unspecified",
    codeEdition:
      typeof raw.codeEdition === "string" ? raw.codeEdition : "Unspecified",
    intendedUse: [
      "coordination",
      "permit",
      "construction",
      "fabrication",
    ].includes(raw.intendedUse)
      ? raw.intendedUse
      : "coordination",
    issues: Array.isArray(raw.issues) ? raw.issues : next.issues,
  };
  for (const legacy of Array.isArray(raw.evidence) ? raw.evidence : [])
    if (
      legacy.status === "approved" &&
      sha.test(legacy.checksum) &&
      timestamp(legacy.approvedAt)
    )
      next = approveEvidence(next, legacy.id, legacy);
  return next;
};
export function loadConstructionQualification(
  storage: Pick<Storage, "getItem">,
  project: Project,
): ConstructionQualification {
  const raw = storage.getItem(
    `formai:construction-qualification:${project.id}`,
  );
  if (!raw) return createConstructionQualification(project);
  try {
    const parsed = JSON.parse(raw);
    if (parsed.projectId !== project.id)
      return createConstructionQualification(project);
    const value =
      parsed.schemaVersion === 1
        ? migrateV1(parsed, project)
        : (parsed as ConstructionQualification);
    validateLoaded(value);
    return materialize(value);
  } catch {
    return createConstructionQualification(project);
  }
}
