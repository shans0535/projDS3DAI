import { describe, expect, it } from "vitest";
import {
  AI_SESSION_STORAGE_KEY,
  appendAiSessionMessage,
  archiveAiSession,
  branchAiSession,
  createAiSession,
  deleteAiSession,
  exportAiSession,
  loadAiSessionArchive,
  rememberAiSessionFact,
  saveAiSessionArchive,
} from "./ai-native-session";
const at = "2026-10-26T00:00:00.000Z";
const storage = () => {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
    values,
  };
};
const session = () =>
  appendAiSessionMessage(
    createAiSession({
      id: "s1",
      projectId: "p1",
      revision: "r1",
      title: "Coordination",
      at,
    }),
    { id: "m1", role: "user", text: "email me@example.com token=secret", at },
    "r1",
  );
describe("native AI conversation sessions", () => {
  it("sanitizes, hash-links, persists, branches, archives, exports and deletes", () => {
    const store = storage();
    let value = session();
    expect(value.messages[0].text).toBe(
      "email [REDACTED_EMAIL] [REDACTED_SECRET]",
    );
    value = rememberAiSessionFact(
      value,
      {
        id: "fact",
        label: "Preference",
        value: "contact me@example.com",
        sensitivity: "internal",
        sourceMessageId: "m1",
      },
      "r1",
    );
    const branch = branchAiSession(value, {
      id: "s2",
      revision: "r2",
      title: "Option B",
      at,
    });
    const archived = archiveAiSession(value);
    const archive = {
      schemaVersion: 1 as const,
      projectId: "p1",
      sessions: [archived, branch],
    };
    expect(saveAiSessionArchive(store, archive)).toBe(true);
    expect(loadAiSessionArchive(store, "p1")).toMatchObject({
      integrity: "verified",
      archive: {
        sessions: [{ status: "archived" }, { parentSessionId: "s1" }],
      },
    });
    expect(exportAiSession(branch)).not.toContain("me@example.com");
    expect(deleteAiSession(store, archive, "s1").sessions).toHaveLength(1);
  });
  it("rejects stale writes, archived writes and tampered durable state", () => {
    expect(() =>
      appendAiSessionMessage(
        session(),
        { id: "m2", role: "assistant", text: "x", at },
        "r2",
      ),
    ).toThrow(/stale/);
    expect(() =>
      appendAiSessionMessage(
        archiveAiSession(session()),
        { id: "m2", role: "assistant", text: "x", at },
        "r1",
      ),
    ).toThrow(/read-only/);
    const store = storage();
    const archive = {
      schemaVersion: 1 as const,
      projectId: "p1",
      sessions: [session()],
    };
    saveAiSessionArchive(store, archive);
    const key = `${AI_SESSION_STORAGE_KEY}:p1`;
    const raw = JSON.parse(store.values.get(key)!);
    raw.sessions[0].messages[0].text = "tampered";
    store.setItem(key, JSON.stringify(raw));
    expect(loadAiSessionArchive(store, "p1").integrity).toBe("rejected");
    expect(loadAiSessionArchive(store, "other").archive.sessions).toEqual([]);
  });
});
