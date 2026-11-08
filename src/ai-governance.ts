import type { AiProjectContext } from "./ai-context";
import type { AiImageAttachment, AiImageProvenance } from "./ai-images";
import { imageProvenance, validateAiImageSet } from "./ai-images";
import { sha256Canonical } from "./crs-sidecar";
import type { AiContextScope } from "./ai-context";

export const AI_GOVERNANCE_LIMITS = {
  retrievalSources: 8,
  sourceCharacters: 24_000,
  totalCharacters: 64_000,
  auditRecords: 200,
  redactionRules: 16,
} as const;

export type AiDataSensitivity = "public" | "internal" | "confidential";
export type AiRetrievalSourceKind =
  "project_document" | "local_file" | "user_note";
export type AiRetrievalSource = {
  schemaVersion: 1;
  id: string;
  kind: AiRetrievalSourceKind;
  title: string;
  sourceRevision: string;
  projectRevision: string;
  sensitivity: AiDataSensitivity;
  content: string;
  contentSha256: string;
};
export type AiRetrievalConsent = {
  granted: true;
  requestId: string;
  projectRevision: string;
  sourceIds: string[];
};
export type AiPolicy = {
  schemaVersion: 1;
  retrieval: "disabled" | "consented_only";
  externalProviders: "deny" | "allow_with_consent";
  maximumSensitivity: AiDataSensitivity;
  images: "disabled" | "sanitized_only";
  redactPersonalData: boolean;
};
export type AiRetrievalProvenance = Omit<AiRetrievalSource, "content"> & {
  redactedSha256: string;
  characters: number;
  redactions: number;
};
export type AiGovernedContext = {
  schemaVersion: 1;
  requestId: string;
  projectRevision: string;
  context: AiProjectContext;
  retrieval: Array<{
    id: string;
    title: string;
    kind: AiRetrievalSourceKind;
    content: string;
  }>;
  retrievalProvenance: AiRetrievalProvenance[];
  imageProvenance: AiImageProvenance[];
  policy: AiPolicy;
};
export type AiAuditRecord = {
  schemaVersion: 1;
  id: string;
  requestId: string;
  projectId: string;
  projectRevision: string;
  event:
    | "context_prepared"
    | "policy_denied"
    | "proposal_received"
    | "proposal_applied"
    | "proposal_discarded";
  provider: string;
  at: string;
  retrievalSourceCount: number;
  imageCount: number;
  external: boolean;
  policyDecision: "allowed" | "denied";
  contextScope: AiContextScope;
  provenanceSha256: string;
  detail: string;
};
export type AiAuditDashboard = {
  total: number;
  stale: number;
  allowed: number;
  denied: number;
  external: number;
  retrievalSources: number;
  images: number;
  recent: AiAuditRecord[];
};

const sensitivityRank: Record<AiDataSensitivity, number> = {
  public: 0,
  internal: 1,
  confidential: 2,
};
const bounded = (value: string, label: string, maximum = 200) => {
  if (
    !value.trim() ||
    value.length > maximum ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)
  )
    throw new Error(`${label} is invalid`);
  return value;
};
const sha256Text = async (value: string) =>
  Array.from(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)),
    ),
  )
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");

export const DEFAULT_AI_POLICY: AiPolicy = {
  schemaVersion: 1,
  retrieval: "disabled",
  externalProviders: "deny",
  maximumSensitivity: "internal",
  images: "sanitized_only",
  redactPersonalData: true,
};

export async function createAiRetrievalSource(
  input: Omit<AiRetrievalSource, "schemaVersion" | "contentSha256">,
): Promise<AiRetrievalSource> {
  bounded(input.id, "Retrieval source id", 100);
  bounded(input.title, "Retrieval source title");
  bounded(input.sourceRevision, "Retrieval source revision", 100);
  bounded(input.projectRevision, "Retrieval project revision", 100);
  if (!["project_document", "local_file", "user_note"].includes(input.kind))
    throw new Error("Retrieval source kind is unsupported");
  if (!(input.sensitivity in sensitivityRank))
    throw new Error("Retrieval source sensitivity is unsupported");
  if (
    !input.content.trim() ||
    input.content.length > AI_GOVERNANCE_LIMITS.sourceCharacters
  )
    throw new Error("Retrieval source content exceeds bounded limits");
  return {
    schemaVersion: 1,
    ...input,
    contentSha256: await sha256Text(input.content),
  };
}

const redact = (content: string, enabled: boolean) => {
  if (!enabled) return { content, redactions: 0 };
  let redactions = 0;
  const patterns = [
    /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi,
    /\b(?:api[_-]?key|token|password|secret)\s*[:=]\s*[^\s,;]+/gi,
    /\b(?:\+?\d[\d .()-]{7,}\d)\b/g,
  ];
  const output = patterns.reduce(
    (value, pattern) =>
      value.replace(pattern, () => {
        redactions += 1;
        return "[REDACTED]";
      }),
    content,
  );
  return { content: output, redactions };
};

export async function assembleAiGovernedContext(input: {
  requestId: string;
  context: AiProjectContext;
  sources?: AiRetrievalSource[];
  consent?: AiRetrievalConsent;
  images?: AiImageAttachment[];
  policy: AiPolicy;
  external: boolean;
}): Promise<AiGovernedContext> {
  bounded(input.requestId, "AI request id", 100);
  const projectRevision = input.context.project.revision;
  const sources = input.sources ?? [];
  const images = input.images ?? [];
  if (input.policy.schemaVersion !== 1)
    throw new Error("Unsupported AI policy schema");
  if (input.external && input.policy.externalProviders !== "allow_with_consent")
    throw new Error("AI policy denies external providers");
  if (sources.length > AI_GOVERNANCE_LIMITS.retrievalSources)
    throw new Error("Retrieval source count exceeds bounded limits");
  if (sources.length && input.policy.retrieval !== "consented_only")
    throw new Error("AI policy denies retrieval");
  if (sources.length && (!input.consent || input.consent.granted !== true))
    throw new Error("Retrieval requires explicit per-request consent");
  if (
    sources.length &&
    (input.consent?.requestId !== input.requestId ||
      input.consent.projectRevision !== projectRevision)
  )
    throw new Error(
      "Retrieval consent is not bound to this request and revision",
    );
  const consentIds = input.consent?.sourceIds ?? [];
  if (
    new Set(consentIds).size !== consentIds.length ||
    sources.some(({ id }) => !consentIds.includes(id)) ||
    consentIds.some((id) => !sources.some((source) => source.id === id))
  )
    throw new Error("Retrieval consent does not exactly match source IDs");
  if (
    sources.some(
      ({ projectRevision: revision }) => revision !== projectRevision,
    )
  )
    throw new Error("Retrieval source is stale for the project revision");
  if (
    sources.some(
      ({ sensitivity }) =>
        sensitivityRank[sensitivity] >
        sensitivityRank[input.policy.maximumSensitivity],
    )
  )
    throw new Error("Retrieval source exceeds the policy sensitivity limit");
  if (
    sources.reduce((sum, source) => sum + source.content.length, 0) >
    AI_GOVERNANCE_LIMITS.totalCharacters
  )
    throw new Error("Retrieval content exceeds the total bounded limit");
  for (const source of sources)
    if ((await sha256Text(source.content)) !== source.contentSha256)
      throw new Error(
        "Retrieval source content hash does not match provenance",
      );
  if (images.length && input.policy.images !== "sanitized_only")
    throw new Error("AI policy denies image context");
  validateAiImageSet(images, projectRevision);
  const retrieval = [] as AiGovernedContext["retrieval"];
  const retrievalProvenance = [] as AiRetrievalProvenance[];
  for (const source of sources) {
    const result = redact(source.content, input.policy.redactPersonalData);
    const { content: _content, ...provenance } = source;
    retrieval.push({
      id: source.id,
      title: source.title,
      kind: source.kind,
      content: result.content,
    });
    retrievalProvenance.push({
      ...provenance,
      redactedSha256: await sha256Text(result.content),
      characters: result.content.length,
      redactions: result.redactions,
    });
  }
  return {
    schemaVersion: 1,
    requestId: input.requestId,
    projectRevision,
    context: structuredClone(input.context),
    retrieval,
    retrievalProvenance,
    imageProvenance: imageProvenance(images),
    policy: structuredClone(input.policy),
  };
}

export async function createAiAuditRecord(
  input: Omit<AiAuditRecord, "schemaVersion" | "id">,
): Promise<AiAuditRecord> {
  bounded(input.requestId, "Audit request id", 100);
  bounded(input.projectId, "Audit project id", 100);
  bounded(input.projectRevision, "Audit project revision", 100);
  bounded(input.provider, "Audit provider", 100);
  bounded(input.at, "Audit timestamp", 80);
  bounded(input.detail, "Audit detail", 500);
  if (!/^[a-f0-9]{64}$/.test(input.provenanceSha256))
    throw new Error("Audit provenance hash is invalid");
  const id = `ai-audit-${(await sha256Canonical(input)).slice(0, 24)}`;
  return { schemaVersion: 1, id, ...structuredClone(input) };
}

export function createAiAuditDashboard(
  records: AiAuditRecord[],
  currentRevision?: string,
): AiAuditDashboard {
  const boundedRecords = records.slice(-AI_GOVERNANCE_LIMITS.auditRecords);
  return {
    total: boundedRecords.length,
    stale: currentRevision
      ? boundedRecords.filter(
          ({ projectRevision }) => projectRevision !== currentRevision,
        ).length
      : 0,
    allowed: boundedRecords.filter(
      ({ policyDecision }) => policyDecision === "allowed",
    ).length,
    denied: boundedRecords.filter(
      ({ policyDecision }) => policyDecision === "denied",
    ).length,
    external: boundedRecords.filter(({ external }) => external).length,
    retrievalSources: boundedRecords.reduce(
      (sum, record) => sum + record.retrievalSourceCount,
      0,
    ),
    images: boundedRecords.reduce((sum, record) => sum + record.imageCount, 0),
    recent: [...boundedRecords].reverse().slice(0, 12),
  };
}
