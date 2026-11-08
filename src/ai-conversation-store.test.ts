import { describe, expect, it } from "vitest";
import { AiConversationStore } from "./ai-conversation-store";
class MemoryStorage {
  data = new Map<string, string>();
  getItem(k: string) {
    return this.data.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.data.set(k, v);
  }
  removeItem(k: string) {
    this.data.delete(k);
  }
}
describe("durable AI conversations", () => {
  it("persists project-bound hash-chained sessions and supports lifecycle", () => {
    const storage = new MemoryStorage();
    const store = new AiConversationStore(storage);
    store.create({
      id: "s1",
      projectId: "p1",
      revision: "r1",
      title: "Design",
      memory: [" sanitized fact "],
    });
    store.append(
      "s1",
      { projectId: "p1", revision: "r1" },
      { id: "m1", role: "user", text: "hello", at: "2026-01-01T00:00:00Z" },
    );
    expect(
      new AiConversationStore(storage).list("p1", "r1")[0].messages,
    ).toHaveLength(1);
    expect(
      store.branch("s1", { id: "s2", revision: "r2", title: "Branch" })
        .parentId,
    ).toBe("s1");
    store.archive("s1");
    expect(() =>
      store.append(
        "s1",
        { projectId: "p1", revision: "r1" },
        { id: "m2", role: "user", text: "x", at: "now" },
      ),
    ).toThrow(/archived/);
    expect(JSON.parse(store.export("s1")).memory).toEqual(["sanitized fact"]);
    store.delete("s1");
    expect(store.list("p1")).toHaveLength(1);
  });
  it("rejects stale binding, controls, and persisted tampering", () => {
    const storage = new MemoryStorage();
    const store = new AiConversationStore(storage);
    store.create({ id: "s", projectId: "p", revision: "r", title: "T" });
    expect(() =>
      store.append(
        "s",
        { projectId: "other", revision: "r" },
        { id: "m", role: "user", text: "x", at: "now" },
      ),
    ).toThrow(/stale/);
    store.append(
      "s",
      { projectId: "p", revision: "r" },
      { id: "m", role: "user", text: "safe\u0000", at: "now" },
    );
    const key = "formai.ai.conversations.v1";
    const raw = storage.getItem(key)!;
    storage.setItem(key, raw.replace("safe", "evil"));
    expect(() => new AiConversationStore(storage)).toThrow(/integrity/);
  });
});
