export const EXTERNAL_EVIDENCE_SCHEMA =
  "formai.external-qualification-evidence/1" as const;
export const EXTERNAL_BUNDLE_SCHEMA =
  "formai.external-qualification-bundle/1" as const;
export const EXTERNAL_AUDIT_SCHEMA =
  "formai.external-qualification-audit/1" as const;
export const EXTERNAL_LIMITS = Object.freeze({
  records: 512,
  auditEvents: 4096,
  gatesPerRecord: 64,
  provenanceEntries: 32,
  text: 512,
  artifactBytes: 512 * 1024 * 1024,
  importBytes: 8 * 1024 * 1024,
});

export const EXTERNAL_EVIDENCE_KINDS = [
  "licensed-runtime",
  "vendor-fixture-matrix",
  "device-browser-accessibility-matrix",
  "security-audit",
  "professional-approval",
  "dataset-license",
  "hosted-operations",
  "backup-restore",
  "certification",
] as const;
export type ExternalEvidenceKind = (typeof EXTERNAL_EVIDENCE_KINDS)[number];
export type EvidenceLifecycle = "active" | "revoked" | "superseded";
export type EvidenceIntegrity =
  | { method: "sha256" }
  | {
      method: "signature";
      algorithm: "ed25519";
      keyId: string;
      signature: string;
    };
export type EvidenceProvenance = {
  sourceUri: string;
  collectedBy: string;
  collectedAt: string;
  method: string;
};
export type QualificationBinding = {
  projectId: string;
  productId: string;
  releaseId: string;
  version: string;
};
export type ExternalEvidenceRecord = {
  schema: typeof EXTERNAL_EVIDENCE_SCHEMA;
  evidenceId: string;
  kind: ExternalEvidenceKind;
  binding: QualificationBinding;
  issuer: string;
  reviewer: string;
  issuedAt: string;
  expiresAt: string;
  artifact: {
    name: string;
    mediaType: string;
    byteLength: number;
    sha256: string;
  };
  provenance: EvidenceProvenance[];
  gateIds: string[];
  lifecycle: EvidenceLifecycle;
  revokedAt?: string;
  revocationReason?: string;
  supersededBy?: string;
  integrity: EvidenceIntegrity;
  recordSha256: string;
};
export type ExternalAuditEvent = {
  schema: typeof EXTERNAL_AUDIT_SCHEMA;
  sequence: number;
  eventId: string;
  occurredAt: string;
  actor: string;
  action: "imported" | "revoked" | "superseded";
  evidenceId: string;
  detail: string;
  previousHash: string;
  hash: string;
};
export type ExternalEvidenceBundle = {
  schema: typeof EXTERNAL_BUNDLE_SCHEMA;
  binding: QualificationBinding;
  records: ExternalEvidenceRecord[];
  audit: ExternalAuditEvent[];
};
export type QualificationGate = {
  gateId: string;
  kind: ExternalEvidenceKind;
  required: boolean;
  maximumAgeDays?: number;
};
export type GateDecision = {
  gateId: string;
  status: "ready" | "blocked";
  evidenceId?: string;
  reasons: string[];
};
export type QualificationReadiness = {
  ready: boolean;
  evaluatedAt: string;
  binding: QualificationBinding;
  gates: GateDecision[];
};
export type SignatureVerifier = (
  canonicalRecord: string,
  integrity: Extract<EvidenceIntegrity, { method: "signature" }>,
) => Promise<boolean> | boolean;

const HASH = /^[a-f0-9]{64}$/;
const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const MEDIA = /^[a-z0-9][a-z0-9.+-]*\/[a-z0-9][a-z0-9.+-]*$/;
const ZERO_HASH = "0".repeat(64);
const encoder = new TextEncoder();

export function stableQualificationJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value))
    return `[${value.map(stableQualificationJson).join(",")}]`;
  return `{${Object.entries(value as Record<string, unknown>)
    .filter(([, item]) => item !== undefined)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(
      ([key, item]) =>
        `${JSON.stringify(key)}:${stableQualificationJson(item)}`,
    )
    .join(",")}}`;
}

export async function qualificationSha256(
  value: string | Uint8Array,
): Promise<string> {
  const bytes = typeof value === "string" ? encoder.encode(value) : value;
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new Uint8Array(bytes).buffer,
  );
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function object(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error(`${label} must be an object`);
  return value as Record<string, unknown>;
}
function exact(
  value: Record<string, unknown>,
  allowed: readonly string[],
  label: string,
): void {
  const unknown = Object.keys(value).filter((key) => !allowed.includes(key));
  if (unknown.length)
    throw new Error(`${label} contains unknown field: ${unknown[0]}`);
}
function text(
  value: unknown,
  label: string,
  maximum: number = EXTERNAL_LIMITS.text,
): string {
  if (
    typeof value !== "string" ||
    value.length < 1 ||
    value.length > maximum ||
    value.trim() !== value ||
    /[\u0000-\u001f]/.test(value)
  )
    throw new Error(`Invalid ${label}`);
  return value;
}
function id(value: unknown, label: string): string {
  const result = text(value, label, 128);
  if (!ID.test(result)) throw new Error(`Invalid ${label}`);
  return result;
}
function hash(value: unknown, label: string): string {
  if (typeof value !== "string" || !HASH.test(value))
    throw new Error(`Invalid ${label}`);
  return value;
}
function instant(value: unknown, label: string): string {
  const result = text(value, label, 40);
  const time = Date.parse(result);
  if (!Number.isFinite(time) || new Date(time).toISOString() !== result)
    throw new Error(`Invalid ${label}`);
  return result;
}
function binding(value: unknown): QualificationBinding {
  const source = object(value, "binding");
  exact(source, ["projectId", "productId", "releaseId", "version"], "binding");
  return {
    projectId: id(source.projectId, "projectId"),
    productId: id(source.productId, "productId"),
    releaseId: id(source.releaseId, "releaseId"),
    version: id(source.version, "version"),
  };
}
function sameBinding(
  left: QualificationBinding,
  right: QualificationBinding,
): boolean {
  return (
    left.projectId === right.projectId &&
    left.productId === right.productId &&
    left.releaseId === right.releaseId &&
    left.version === right.version
  );
}
function canonicalRecord(record: ExternalEvidenceRecord): string {
  const { recordSha256: _recordSha256, ...unsigned } = record;
  return stableQualificationJson(unsigned);
}
function canonicalSignatureRecord(record: ExternalEvidenceRecord): string {
  const { recordSha256: _recordSha256, ...unsigned } = record;
  return stableQualificationJson({
    ...unsigned,
    integrity:
      record.integrity.method === "signature"
        ? { ...record.integrity, signature: "" }
        : record.integrity,
  });
}

export async function sealExternalEvidence(
  input: Omit<ExternalEvidenceRecord, "schema" | "recordSha256">,
): Promise<ExternalEvidenceRecord> {
  const draft = {
    ...structuredClone(input),
    schema: EXTERNAL_EVIDENCE_SCHEMA,
    recordSha256: ZERO_HASH,
  } as ExternalEvidenceRecord;
  const parsed = parseExternalEvidenceRecord(draft, false);
  return {
    ...parsed,
    recordSha256: await qualificationSha256(canonicalRecord(parsed)),
  };
}

export function parseExternalEvidenceRecord(
  value: unknown,
  requireHash = true,
): ExternalEvidenceRecord {
  const source = object(value, "evidence record");
  exact(
    source,
    [
      "schema",
      "evidenceId",
      "kind",
      "binding",
      "issuer",
      "reviewer",
      "issuedAt",
      "expiresAt",
      "artifact",
      "provenance",
      "gateIds",
      "lifecycle",
      "revokedAt",
      "revocationReason",
      "supersededBy",
      "integrity",
      "recordSha256",
    ],
    "evidence record",
  );
  if (source.schema !== EXTERNAL_EVIDENCE_SCHEMA)
    throw new Error("Unsupported evidence schema");
  if (!EXTERNAL_EVIDENCE_KINDS.includes(source.kind as ExternalEvidenceKind))
    throw new Error("Invalid evidence kind");
  const artifactSource = object(source.artifact, "artifact");
  exact(
    artifactSource,
    ["name", "mediaType", "byteLength", "sha256"],
    "artifact",
  );
  if (
    typeof artifactSource.byteLength !== "number" ||
    !Number.isSafeInteger(artifactSource.byteLength) ||
    artifactSource.byteLength < 1 ||
    artifactSource.byteLength > EXTERNAL_LIMITS.artifactBytes
  )
    throw new Error("Invalid artifact byteLength");
  const mediaType = text(
    artifactSource.mediaType,
    "artifact mediaType",
    128,
  ).toLowerCase();
  if (!MEDIA.test(mediaType)) throw new Error("Invalid artifact mediaType");
  if (
    !Array.isArray(source.provenance) ||
    source.provenance.length < 1 ||
    source.provenance.length > EXTERNAL_LIMITS.provenanceEntries
  )
    throw new Error("Invalid provenance");
  const provenance = source.provenance.map((entry, index) => {
    const item = object(entry, `provenance ${index}`);
    exact(
      item,
      ["sourceUri", "collectedBy", "collectedAt", "method"],
      `provenance ${index}`,
    );
    const sourceUri = text(item.sourceUri, "sourceUri", 2048);
    let uri: URL;
    try {
      uri = new URL(sourceUri);
    } catch {
      throw new Error("Invalid provenance sourceUri");
    }
    if (!new Set(["https:", "file:", "urn:"]).has(uri.protocol))
      throw new Error("Invalid provenance sourceUri protocol");
    return {
      sourceUri,
      collectedBy: text(item.collectedBy, "collectedBy"),
      collectedAt: instant(item.collectedAt, "collectedAt"),
      method: text(item.method, "provenance method"),
    };
  });
  if (
    !Array.isArray(source.gateIds) ||
    source.gateIds.length < 1 ||
    source.gateIds.length > EXTERNAL_LIMITS.gatesPerRecord
  )
    throw new Error("Invalid gateIds");
  const gateIds = source.gateIds.map((item) => id(item, "gateId"));
  if (new Set(gateIds).size !== gateIds.length)
    throw new Error("Duplicate gateId");
  if (
    !new Set(["active", "revoked", "superseded"]).has(
      source.lifecycle as string,
    )
  )
    throw new Error("Invalid lifecycle");
  const integritySource = object(source.integrity, "integrity");
  let integrity: EvidenceIntegrity;
  if (integritySource.method === "sha256") {
    exact(integritySource, ["method"], "integrity");
    integrity = { method: "sha256" };
  } else if (integritySource.method === "signature") {
    exact(
      integritySource,
      ["method", "algorithm", "keyId", "signature"],
      "integrity",
    );
    if (integritySource.algorithm !== "ed25519")
      throw new Error("Unsupported signature algorithm");
    const signature = text(integritySource.signature, "signature", 256);
    if (!/^[A-Za-z0-9_-]{43,128}$/.test(signature))
      throw new Error("Invalid signature");
    integrity = {
      method: "signature",
      algorithm: "ed25519",
      keyId: id(integritySource.keyId, "keyId"),
      signature,
    };
  } else throw new Error("Invalid integrity method");
  const lifecycle = source.lifecycle as EvidenceLifecycle;
  const issuedAt = instant(source.issuedAt, "issuedAt");
  const expiresAt = instant(source.expiresAt, "expiresAt");
  if (Date.parse(expiresAt) <= Date.parse(issuedAt))
    throw new Error("Evidence expiry must follow issue date");
  if (
    lifecycle === "active" &&
    (source.revokedAt !== undefined ||
      source.revocationReason !== undefined ||
      source.supersededBy !== undefined)
  )
    throw new Error(
      "Active evidence cannot contain lifecycle termination fields",
    );
  if (
    lifecycle === "revoked" &&
    (source.revokedAt === undefined ||
      source.revocationReason === undefined ||
      source.supersededBy !== undefined)
  )
    throw new Error("Revoked evidence requires revocation data");
  if (
    lifecycle === "superseded" &&
    (source.supersededBy === undefined ||
      source.revokedAt !== undefined ||
      source.revocationReason !== undefined)
  )
    throw new Error("Superseded evidence requires supersededBy");
  const record: ExternalEvidenceRecord = {
    schema: EXTERNAL_EVIDENCE_SCHEMA,
    evidenceId: id(source.evidenceId, "evidenceId"),
    kind: source.kind as ExternalEvidenceKind,
    binding: binding(source.binding),
    issuer: text(source.issuer, "issuer"),
    reviewer: text(source.reviewer, "reviewer"),
    issuedAt,
    expiresAt,
    artifact: {
      name: text(artifactSource.name, "artifact name"),
      mediaType,
      byteLength: artifactSource.byteLength,
      sha256: hash(artifactSource.sha256, "artifact sha256"),
    },
    provenance,
    gateIds,
    lifecycle,
    integrity,
    recordSha256: hash(source.recordSha256, "recordSha256"),
    ...(source.revokedAt !== undefined
      ? { revokedAt: instant(source.revokedAt, "revokedAt") }
      : {}),
    ...(source.revocationReason !== undefined
      ? { revocationReason: text(source.revocationReason, "revocationReason") }
      : {}),
    ...(source.supersededBy !== undefined
      ? { supersededBy: id(source.supersededBy, "supersededBy") }
      : {}),
  };
  if (
    record.revokedAt &&
    Date.parse(record.revokedAt) < Date.parse(record.issuedAt)
  )
    throw new Error("Revocation predates issue");
  if (requireHash && record.recordSha256 === ZERO_HASH)
    throw new Error("Unsealed evidence record");
  return record;
}

export async function verifyExternalEvidence(
  record: ExternalEvidenceRecord,
  artifactBytes?: Uint8Array,
  verifySignature?: SignatureVerifier,
): Promise<void> {
  const parsed = parseExternalEvidenceRecord(record);
  if (
    (await qualificationSha256(canonicalRecord(parsed))) !== parsed.recordSha256
  )
    throw new Error(`Evidence record hash mismatch: ${parsed.evidenceId}`);
  if (artifactBytes) {
    if (
      artifactBytes.byteLength !== parsed.artifact.byteLength ||
      (await qualificationSha256(artifactBytes)) !== parsed.artifact.sha256
    )
      throw new Error(`Evidence artifact mismatch: ${parsed.evidenceId}`);
  }
  if (parsed.integrity.method === "signature") {
    if (
      !verifySignature ||
      !(await verifySignature(
        canonicalSignatureRecord(parsed),
        parsed.integrity,
      ))
    )
      throw new Error(
        `Evidence signature verification failed: ${parsed.evidenceId}`,
      );
  }
}

function parseAudit(value: unknown): ExternalAuditEvent {
  const source = object(value, "audit event");
  exact(
    source,
    [
      "schema",
      "sequence",
      "eventId",
      "occurredAt",
      "actor",
      "action",
      "evidenceId",
      "detail",
      "previousHash",
      "hash",
    ],
    "audit event",
  );
  if (
    source.schema !== EXTERNAL_AUDIT_SCHEMA ||
    !Number.isSafeInteger(source.sequence) ||
    (source.sequence as number) < 1
  )
    throw new Error("Invalid audit event");
  if (
    !new Set(["imported", "revoked", "superseded"]).has(source.action as string)
  )
    throw new Error("Invalid audit action");
  return {
    schema: EXTERNAL_AUDIT_SCHEMA,
    sequence: source.sequence as number,
    eventId: id(source.eventId, "eventId"),
    occurredAt: instant(source.occurredAt, "occurredAt"),
    actor: text(source.actor, "actor"),
    action: source.action as ExternalAuditEvent["action"],
    evidenceId: id(source.evidenceId, "evidenceId"),
    detail: text(source.detail, "detail"),
    previousHash: hash(source.previousHash, "previousHash"),
    hash: hash(source.hash, "audit hash"),
  };
}
function canonicalAudit(event: ExternalAuditEvent): string {
  const { hash: _hash, ...payload } = event;
  return stableQualificationJson(payload);
}
export async function appendExternalAudit(
  audit: readonly ExternalAuditEvent[],
  input: Omit<
    ExternalAuditEvent,
    "schema" | "sequence" | "previousHash" | "hash"
  >,
): Promise<ExternalAuditEvent[]> {
  await verifyExternalAudit(audit);
  if (audit.length >= EXTERNAL_LIMITS.auditEvents)
    throw new Error("Audit event limit exceeded");
  const event = parseAudit({
    ...input,
    schema: EXTERNAL_AUDIT_SCHEMA,
    sequence: audit.length + 1,
    previousHash: audit.length ? audit[audit.length - 1].hash : ZERO_HASH,
    hash: ZERO_HASH,
  });
  event.hash = await qualificationSha256(canonicalAudit(event));
  return [...audit, event];
}
export async function verifyExternalAudit(
  audit: readonly ExternalAuditEvent[],
): Promise<void> {
  if (audit.length > EXTERNAL_LIMITS.auditEvents)
    throw new Error("Audit event limit exceeded");
  let previousHash = ZERO_HASH;
  const eventIds = new Set<string>();
  for (let index = 0; index < audit.length; index += 1) {
    const event = parseAudit(audit[index]);
    if (
      event.sequence !== index + 1 ||
      event.previousHash !== previousHash ||
      eventIds.has(event.eventId) ||
      (await qualificationSha256(canonicalAudit(event))) !== event.hash
    )
      throw new Error("Invalid append-only audit chain");
    eventIds.add(event.eventId);
    previousHash = event.hash;
  }
}

export async function parseExternalEvidenceBundle(
  value: unknown,
  verifySignature?: SignatureVerifier,
): Promise<ExternalEvidenceBundle> {
  const source = object(value, "evidence bundle");
  exact(source, ["schema", "binding", "records", "audit"], "evidence bundle");
  if (
    source.schema !== EXTERNAL_BUNDLE_SCHEMA ||
    !Array.isArray(source.records) ||
    !Array.isArray(source.audit)
  )
    throw new Error("Invalid evidence bundle");
  if (source.records.length > EXTERNAL_LIMITS.records)
    throw new Error("Evidence record limit exceeded");
  const bundleBinding = binding(source.binding);
  const records = source.records.map((record) =>
    parseExternalEvidenceRecord(record),
  );
  const ids = new Set<string>();
  for (const record of records) {
    if (
      ids.has(record.evidenceId) ||
      !sameBinding(bundleBinding, record.binding)
    )
      throw new Error("Duplicate or mismatched evidence record");
    ids.add(record.evidenceId);
    await verifyExternalEvidence(record, undefined, verifySignature);
  }
  const audit = source.audit.map(parseAudit);
  await verifyExternalAudit(audit);
  const imported = new Set(
    audit
      .filter((event) => event.action === "imported")
      .map((event) => event.evidenceId),
  );
  if (records.some((record) => !imported.has(record.evidenceId)))
    throw new Error("Evidence record is missing import audit");
  return {
    schema: EXTERNAL_BUNDLE_SCHEMA,
    binding: bundleBinding,
    records,
    audit,
  };
}

export async function evaluateQualificationReadiness(
  bundle: ExternalEvidenceBundle,
  gates: readonly QualificationGate[],
  evaluatedAt: string,
  verifySignature?: SignatureVerifier,
): Promise<QualificationReadiness> {
  const now = Date.parse(instant(evaluatedAt, "evaluatedAt"));
  const verified = await parseExternalEvidenceBundle(bundle, verifySignature);
  const gateIds = new Set<string>();
  const decisions: GateDecision[] = [];
  for (const gate of [...gates].sort((a, b) =>
    a.gateId.localeCompare(b.gateId),
  )) {
    const gateId = id(gate.gateId, "gateId");
    if (
      gateIds.has(gateId) ||
      !EXTERNAL_EVIDENCE_KINDS.includes(gate.kind) ||
      typeof gate.required !== "boolean"
    )
      throw new Error("Invalid qualification gate");
    gateIds.add(gateId);
    if (
      gate.maximumAgeDays !== undefined &&
      (!Number.isSafeInteger(gate.maximumAgeDays) ||
        gate.maximumAgeDays < 1 ||
        gate.maximumAgeDays > 3650)
    )
      throw new Error("Invalid maximumAgeDays");
    const candidates = verified.records
      .filter(
        (record) =>
          record.kind === gate.kind && record.gateIds.includes(gateId),
      )
      .sort(
        (a, b) =>
          b.issuedAt.localeCompare(a.issuedAt) ||
          a.evidenceId.localeCompare(b.evidenceId),
      );
    const reasons: string[] = [];
    let selected: ExternalEvidenceRecord | undefined;
    for (const candidate of candidates) {
      if (candidate.lifecycle !== "active") {
        reasons.push(`${candidate.evidenceId}:${candidate.lifecycle}`);
        continue;
      }
      if (Date.parse(candidate.issuedAt) > now) {
        reasons.push(`${candidate.evidenceId}:not-yet-issued`);
        continue;
      }
      if (Date.parse(candidate.expiresAt) <= now) {
        reasons.push(`${candidate.evidenceId}:expired`);
        continue;
      }
      if (
        gate.maximumAgeDays !== undefined &&
        now - Date.parse(candidate.issuedAt) > gate.maximumAgeDays * 86_400_000
      ) {
        reasons.push(`${candidate.evidenceId}:stale`);
        continue;
      }
      selected = candidate;
      break;
    }
    if (selected)
      decisions.push({
        gateId,
        status: "ready",
        evidenceId: selected.evidenceId,
        reasons: [],
      });
    else
      decisions.push({
        gateId,
        status: gate.required ? "blocked" : "ready",
        reasons: reasons.length ? reasons.sort() : ["missing-evidence"],
      });
  }
  return {
    ready: decisions.every((decision) => decision.status === "ready"),
    evaluatedAt,
    binding: verified.binding,
    gates: decisions,
  };
}

export function exportExternalEvidenceBundle(
  bundle: ExternalEvidenceBundle,
): Uint8Array {
  const bytes = encoder.encode(stableQualificationJson(bundle));
  if (bytes.byteLength > EXTERNAL_LIMITS.importBytes)
    throw new Error("Evidence export exceeds byte limit");
  return bytes;
}
export async function importExternalEvidenceBundle(
  bytes: Uint8Array,
  verifySignature?: SignatureVerifier,
): Promise<ExternalEvidenceBundle> {
  if (
    !(bytes instanceof Uint8Array) ||
    bytes.byteLength < 2 ||
    bytes.byteLength > EXTERNAL_LIMITS.importBytes
  )
    throw new Error("Invalid evidence import size");
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    throw new Error("Invalid evidence JSON");
  }
  return parseExternalEvidenceBundle(value, verifySignature);
}
