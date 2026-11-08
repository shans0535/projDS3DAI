import { describe, expect, it } from "vitest";
import {
  AiContextSourceManager,
  loadConversationPins,
  renameConversation,
  saveConversationPins,
  searchConversations,
  setConversationPinned,
} from "./ai-conversation-management";
import type { ConversationSession } from "./ai-conversation-store";

const session: ConversationSession = {
  schemaVersion: 1,
  id: "b",
  projectId: "p",
  revision: "r",
  title: "Facade review",
  archived: false,
  memory: ["north elevation"],
  messages: [],
};
const memory = (initial?: string) => {
  let value: string | null = initial ?? null;
  return {
    getItem: () => value,
    setItem: (_key: string, next: string) => {
      value = next;
    },
    removeItem: () => {
      value = null;
    },
    raw: () => value,
  };
};

describe("conversation management", () => {
  it("searches, pins, and renames without mutating sessions", () => {
    expect(searchConversations([session], "north facade")).toHaveLength(1);
    expect(renameConversation(session, "Envelope review").title).toBe(
      "Envelope review",
    );
    expect(session.title).toBe("Facade review");
    expect(setConversationPinned(["z"], "b", true)).toEqual(["b", "z"]);
    const storage = memory();
    saveConversationPins(storage, "p", ["z", "b"]);
    expect(loadConversationPins(storage, "p")).toEqual(["b", "z"]);
    const tampered = JSON.parse(storage.raw()!);
    tampered.pinned.push("x");
    storage.setItem("ignored", JSON.stringify(tampered));
    expect(() => loadConversationPins(storage, "p")).toThrow("integrity");
  });
  it("persists bounded project/revision-bound sources and rejects tampering", () => {
    const storage = memory();
    const manager = new AiContextSourceManager(storage, "p", "r");
    const source = manager.upsert({
      id: "selection",
      label: "Current selection",
      content: "wall-1",
    });
    expect(source.contentHash).toHaveLength(64);
    expect(new AiContextSourceManager(storage, "p", "r").list()).toHaveLength(
      1,
    );
    const parsed = JSON.parse(storage.raw()!);
    parsed.sources[0].content = "wall-2";
    storage.setItem("x", JSON.stringify(parsed));
    expect(() => new AiContextSourceManager(storage, "p", "r")).toThrow(
      "integrity",
    );
    expect(
      () => new AiContextSourceManager(memory(storage.raw()!), "other", "r"),
    ).toThrow("binding");
  });
});
