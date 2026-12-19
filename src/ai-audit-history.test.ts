import { describe, expect, it } from "vitest";
import { createAiAuditRecord } from "./ai-governance";
import {
  AI_AUDIT_STORAGE_KEY,
  appendAiAuditRecord,
  auditRecordsForRevision,
  emptyAiAuditHistory,
  loadAiAuditHistory,
  saveAiAuditHistory,
} from "./ai-audit-history";

const record = (revision = "rev-1") =>
  createAiAuditRecord({
    requestId: `request-${revision}`,
    projectId: "project-1",
    projectRevision: revision,
    event: "context_prepared",
    provider: "local",
    at: "2026-01-01T00:00:00.000Z",
    retrievalSourceCount: 1,
    imageCount: 0,
    external: false,
    policyDecision: "allowed",
    contextScope: "summary",
    provenanceSha256: "a".repeat(64),
    detail: "Validated local context",
  });
const storage = () => {
  let value: string | null = null;
  return {
    getItem: () => value,
    setItem: (_key: string, next: string) => {
      value = next;
    },
  };
};

describe("persistent AI audit history", () => {
  it("round trips a bounded hash-linked project history and filters revisions", async () => {
    const store = storage();
    let history = appendAiAuditRecord(
      emptyAiAuditHistory("project-1"),
      await record(),
    );
    history = appendAiAuditRecord(history, await record("rev-2"));
    expect(history.entries[1].previousRecordSha256).toBe(
      history.entries[0].recordSha256,
    );
    expect(saveAiAuditHistory(store, history)).toBe(true);
    const loaded = loadAiAuditHistory(store, "project-1");
    expect(loaded.integrity).toBe("verified");
    expect(auditRecordsForRevision(loaded.history, "rev-2")).toHaveLength(1);
  });

  it("fails closed for tampered detail, sequence, or hash-chain fields", async () => {
    for (const field of [
      "detail",
      "sequence",
      "previousRecordSha256",
      "recordSha256",
    ]) {
      const store = storage();
      const history = appendAiAuditRecord(
        emptyAiAuditHistory("project-1"),
        await record(),
      );
      const raw = JSON.parse(JSON.stringify(history));
      raw.entries[0][field] =
        field === "sequence"
          ? 9
          : field.endsWith("Sha256")
            ? "b".repeat(64)
            : "tampered";
      store.setItem(`${AI_AUDIT_STORAGE_KEY}:project-1`, JSON.stringify(raw));
      const loaded = loadAiAuditHistory(store, "project-1");
      expect(loaded.integrity).toBe("rejected");
      expect(loaded.history.entries).toEqual([]);
    }
  });

  it("rejects malformed, unknown-field, and cross-project evidence", async () => {
    const store = storage();
    store.setItem(`${AI_AUDIT_STORAGE_KEY}:project-1`, "{");
    expect(loadAiAuditHistory(store, "project-1").integrity).toBe("rejected");
    const history = appendAiAuditRecord(
      emptyAiAuditHistory("project-1"),
      await record(),
    );
    store.setItem(
      `${AI_AUDIT_STORAGE_KEY}:project-1`,
      JSON.stringify({ ...history, extra: true }),
    );
    expect(loadAiAuditHistory(store, "project-1").integrity).toBe("rejected");
    store.setItem(`${AI_AUDIT_STORAGE_KEY}:project-1`, JSON.stringify(history));
    expect(loadAiAuditHistory(store, "project-2").integrity).toBe("rejected");
  });

  it("fails closed when persistence is unavailable", async () => {
    const history = appendAiAuditRecord(
      emptyAiAuditHistory("project-1"),
      await record(),
    );
    expect(
      saveAiAuditHistory(
        {
          getItem: () => null,
          setItem: () => {
            throw new Error("quota");
          },
        },
        history,
      ),
    ).toBe(false);
  });
});
