import { sha256CanonicalSync } from "./deterministic-hash";
import { AI_GOVERNANCE_LIMITS, type AiAuditRecord } from "./ai-governance";

export const AI_AUDIT_STORAGE_KEY = "formai.ai-audit-history.v1";
const ZERO_HASH = "0".repeat(64);
const HASH = /^[a-f0-9]{64}$/;
const storageKey = (projectId: string) =>
  `${AI_AUDIT_STORAGE_KEY}:${encodeURIComponent(projectId)}`;
type StorageLike = Pick<Storage, "getItem" | "setItem">;

export type AiAuditHistoryEntry = AiAuditRecord & {
  sequence: number;
  previousRecordSha256: string;
  recordSha256: string;
};
export type AiAuditHistory = {
  schemaVersion: 1;
  projectId: string;
  entries: AiAuditHistoryEntry[];
};
export type AiAuditLoadResult = {
  history: AiAuditHistory;
  integrity: "verified" | "empty" | "rejected";
  message: string;
};

const exactKeys = (value: Record<string, unknown>, keys: string[]) =>
  Object.keys(value).length === keys.length &&
  keys.every((key) => key in value);
const text = (value: unknown, maximum = 500): value is string =>
  typeof value === "string" &&
  !!value.trim() &&
  value.length <= maximum &&
  !/[\u0000-\u001f\u007f]/.test(value);
const timestamp = (value: unknown): value is string =>
  typeof value === "string" && Number.isFinite(Date.parse(value));
const count = (value: unknown): value is number =>
  Number.isSafeInteger(value) &&
  (value as number) >= 0 &&
  (value as number) <= AI_GOVERNANCE_LIMITS.retrievalSources;
const events = [
  "context_prepared",
  "policy_denied",
  "proposal_received",
  "proposal_applied",
  "proposal_discarded",
];
const decisions = ["allowed", "denied"];
const scopes = ["selected", "active_level", "summary", "whole_project"];
const entryKeys = [
  "schemaVersion",
  "id",
  "requestId",
  "projectId",
  "projectRevision",
  "event",
  "provider",
  "at",
  "retrievalSourceCount",
  "imageCount",
  "external",
  "policyDecision",
  "contextScope",
  "provenanceSha256",
  "detail",
  "sequence",
  "previousRecordSha256",
  "recordSha256",
];
const hashInput = ({ recordSha256: _hash, ...entry }: AiAuditHistoryEntry) =>
  entry;

function parseEntry(
  value: unknown,
  projectId: string,
  index: number,
  previous: string,
): AiAuditHistoryEntry {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("AI audit entry must be an object");
  const item = value as Record<string, unknown>;
  if (!exactKeys(item, entryKeys))
    throw new Error("AI audit entry schema is invalid");
  if (
    item.schemaVersion !== 1 ||
    item.projectId !== projectId ||
    item.sequence !== index + 1 ||
    item.previousRecordSha256 !== previous
  )
    throw new Error("AI audit history linkage is invalid");
  if (
    !text(item.id, 100) ||
    !text(item.requestId, 100) ||
    !text(item.projectRevision, 100) ||
    !text(item.provider, 100) ||
    !timestamp(item.at) ||
    !text(item.detail)
  )
    throw new Error("AI audit entry fields are invalid");
  if (
    !events.includes(item.event as string) ||
    !decisions.includes(item.policyDecision as string) ||
    !scopes.includes(item.contextScope as string)
  )
    throw new Error("AI audit decision metadata is invalid");
  if (
    !count(item.retrievalSourceCount) ||
    !count(item.imageCount) ||
    typeof item.external !== "boolean" ||
    !HASH.test(item.provenanceSha256 as string) ||
    !HASH.test(item.recordSha256 as string)
  )
    throw new Error("AI audit provenance is invalid");
  const entry = value as AiAuditHistoryEntry;
  if (entry.recordSha256 !== sha256CanonicalSync(hashInput(entry)))
    throw new Error("AI audit history hash is invalid");
  return structuredClone(entry);
}

export function emptyAiAuditHistory(projectId: string): AiAuditHistory {
  if (!text(projectId, 100)) throw new Error("AI audit project id is invalid");
  return { schemaVersion: 1, projectId, entries: [] };
}

export function parseAiAuditHistory(
  value: unknown,
  projectId: string,
): AiAuditHistory {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("AI audit history must be an object");
  const history = value as Record<string, unknown>;
  if (
    !exactKeys(history, ["schemaVersion", "projectId", "entries"]) ||
    history.schemaVersion !== 1 ||
    history.projectId !== projectId ||
    !Array.isArray(history.entries) ||
    history.entries.length > AI_GOVERNANCE_LIMITS.auditRecords
  )
    throw new Error("AI audit history schema or project binding is invalid");
  let previous = ZERO_HASH;
  const ids = new Set<string>();
  const entries = history.entries.map((value, index) => {
    const parsed = parseEntry(value, projectId, index, previous);
    if (ids.has(parsed.id))
      throw new Error("AI audit history contains duplicate record ids");
    ids.add(parsed.id);
    previous = parsed.recordSha256;
    return parsed;
  });
  return { schemaVersion: 1, projectId, entries };
}

export function appendAiAuditRecord(
  history: AiAuditHistory,
  record: AiAuditRecord,
): AiAuditHistory {
  const verified = parseAiAuditHistory(history, history.projectId);
  if (record.projectId !== verified.projectId)
    throw new Error("AI audit record belongs to another project");
  const previousRecordSha256 =
    verified.entries[verified.entries.length - 1]?.recordSha256 ?? ZERO_HASH;
  const base = {
    ...structuredClone(record),
    sequence: verified.entries.length + 1,
    previousRecordSha256,
  };
  const entry: AiAuditHistoryEntry = {
    ...base,
    recordSha256: sha256CanonicalSync(base),
  };
  const bounded = [...verified.entries, entry].slice(
    -AI_GOVERNANCE_LIMITS.auditRecords,
  );
  if (bounded.length === verified.entries.length + 1)
    return { ...verified, entries: bounded };
  const entries: AiAuditHistoryEntry[] = [];
  for (const item of bounded) {
    const rebased = {
      ...item,
      sequence: entries.length + 1,
      previousRecordSha256:
        entries[entries.length - 1]?.recordSha256 ?? ZERO_HASH,
    };
    entries.push({
      ...rebased,
      recordSha256: sha256CanonicalSync(hashInput(rebased)),
    });
  }
  return { ...verified, entries };
}

export function loadAiAuditHistory(
  storage: StorageLike,
  projectId: string,
): AiAuditLoadResult {
  const empty = emptyAiAuditHistory(projectId);
  try {
    const raw = storage.getItem(storageKey(projectId));
    if (raw === null)
      return {
        history: empty,
        integrity: "empty",
        message: "No persistent AI audit evidence",
      };
    const history = parseAiAuditHistory(JSON.parse(raw), projectId);
    return {
      history,
      integrity: "verified",
      message: `${history.entries.length} verified persistent AI audit events`,
    };
  } catch {
    return {
      history: empty,
      integrity: "rejected",
      message:
        "Stored AI audit history failed integrity or project binding and was rejected",
    };
  }
}

export function saveAiAuditHistory(
  storage: StorageLike,
  history: AiAuditHistory,
): boolean {
  try {
    const verified = parseAiAuditHistory(history, history.projectId);
    storage.setItem(storageKey(verified.projectId), JSON.stringify(verified));
    return true;
  } catch {
    return false;
  }
}

export function auditRecordsForRevision(
  history: AiAuditHistory,
  revision?: string,
): AiAuditRecord[] {
  const verified = parseAiAuditHistory(history, history.projectId);
  return verified.entries.filter(
    (entry) => !revision || entry.projectRevision === revision,
  );
}
