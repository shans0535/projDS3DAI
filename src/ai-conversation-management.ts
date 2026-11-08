import { sha256CanonicalSync } from "./deterministic-hash";
import type {
  ConversationSession,
  ConversationStorage,
} from "./ai-conversation-store";

export function searchConversations(
  sessions: readonly ConversationSession[],
  query: string,
) {
  const terms = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length || query.length > 200)
    throw new Error("Conversation search query is invalid");
  return sessions
    .filter((session) =>
      terms.every((term) =>
        `${session.title} ${session.memory.join(" ")} ${session.messages.map((message) => message.text).join(" ")}`
          .toLocaleLowerCase()
          .includes(term),
      ),
    )
    .sort((a, b) => a.id.localeCompare(b.id));
}
export function renameConversation(
  session: ConversationSession,
  title: string,
): ConversationSession {
  const value = title.trim();
  if (!value || value.length > 200)
    throw new Error("Conversation title is invalid");
  return { ...structuredClone(session), title: value };
}
export function setConversationPinned(
  ids: readonly string[],
  id: string,
  pinned: boolean,
  maximum = 32,
) {
  const result = new Set(ids);
  pinned ? result.add(id) : result.delete(id);
  if (result.size > maximum)
    throw new Error("Pinned conversation limit exceeded");
  return [...result].sort();
}

type ConversationPreferences = {
  schemaVersion: 1;
  projectId: string;
  pinned: string[];
  digest: string;
};
export function loadConversationPins(
  storage: ConversationStorage,
  projectId: string,
): string[] {
  const key = `formai.ai.conversation-preferences.v1:${encodeURIComponent(projectId)}`;
  const raw = storage.getItem(key);
  if (!raw) return [];
  const value = JSON.parse(raw) as ConversationPreferences;
  const { digest, ...base } = value;
  if (
    value.schemaVersion !== 1 ||
    value.projectId !== projectId ||
    !Array.isArray(value.pinned) ||
    value.pinned.length > 32 ||
    new Set(value.pinned).size !== value.pinned.length ||
    value.pinned.some((id) => !id.trim() || id.length > 100) ||
    digest !== sha256CanonicalSync(base)
  )
    throw new Error("Conversation preferences integrity failure");
  return [...value.pinned].sort();
}
export function saveConversationPins(
  storage: ConversationStorage,
  projectId: string,
  pinned: readonly string[],
) {
  const normalized = [...new Set(pinned)].sort();
  if (
    normalized.length > 32 ||
    normalized.some((id) => !id.trim() || id.length > 100)
  )
    throw new Error("Pinned conversation preferences are invalid");
  const base = {
    schemaVersion: 1 as const,
    projectId,
    pinned: normalized,
  };
  storage.setItem(
    `formai.ai.conversation-preferences.v1:${encodeURIComponent(projectId)}`,
    JSON.stringify({ ...base, digest: sha256CanonicalSync(base) }),
  );
}

export const CONTEXT_SOURCE_LIMITS = {
  sources: 32,
  contentChars: 20_000,
  bytes: 512_000,
} as const;
export type ManagedContextSource = {
  id: string;
  projectId: string;
  revision: string;
  label: string;
  content: string;
  contentHash: string;
};
type ContextData = {
  schemaVersion: 1;
  projectId: string;
  revision: string;
  sources: ManagedContextSource[];
  digest: string;
};
const payload = (value: Omit<ContextData, "digest"> | ContextData) => {
  const { digest: _digest, ...rest } = value as ContextData;
  return rest;
};
export class AiContextSourceManager {
  private data: ContextData;
  private readonly key: string;
  constructor(
    private storage: ConversationStorage,
    private projectId: string,
    private revision: string,
    key?: string,
  ) {
    this.key =
      key ??
      `formai.ai.context-sources.v1:${encodeURIComponent(projectId)}:${encodeURIComponent(revision)}`;
    const raw = storage.getItem(this.key);
    if (!raw) {
      const base = {
        schemaVersion: 1 as const,
        projectId,
        revision,
        sources: [],
      };
      this.data = { ...base, digest: sha256CanonicalSync(base) };
      return;
    }
    if (new TextEncoder().encode(raw).byteLength > CONTEXT_SOURCE_LIMITS.bytes)
      throw new Error("Context source store exceeds its byte limit");
    const data = JSON.parse(raw) as ContextData;
    if (
      data.schemaVersion !== 1 ||
      data.projectId !== projectId ||
      data.revision !== revision ||
      !Array.isArray(data.sources) ||
      data.sources.length > CONTEXT_SOURCE_LIMITS.sources ||
      data.digest !== sha256CanonicalSync(payload(data))
    )
      throw new Error("Context source store integrity or binding failure");
    data.sources.forEach((source) => {
      if (
        source.projectId !== projectId ||
        source.revision !== revision ||
        source.contentHash !== sha256CanonicalSync(source.content)
      )
        throw new Error("Context source integrity or binding failure");
    });
    this.data = data;
  }
  list() {
    return structuredClone(this.data.sources);
  }
  upsert(
    input: Omit<ManagedContextSource, "projectId" | "revision" | "contentHash">,
  ) {
    const content = input.content.trim();
    if (
      !input.id.trim() ||
      !input.label.trim() ||
      !content ||
      content.length > CONTEXT_SOURCE_LIMITS.contentChars
    )
      throw new Error("Context source is invalid");
    const source = {
      ...input,
      content,
      projectId: this.projectId,
      revision: this.revision,
      contentHash: sha256CanonicalSync(content),
    };
    const index = this.data.sources.findIndex((item) => item.id === source.id);
    if (index < 0 && this.data.sources.length >= CONTEXT_SOURCE_LIMITS.sources)
      throw new Error("Context source limit exceeded");
    index < 0
      ? this.data.sources.push(source)
      : this.data.sources.splice(index, 1, source);
    this.save();
    return structuredClone(source);
  }
  remove(id: string) {
    this.data.sources = this.data.sources.filter((source) => source.id !== id);
    this.save();
  }
  private save() {
    const base = payload(this.data);
    this.data = { ...base, digest: sha256CanonicalSync(base) };
    const raw = JSON.stringify(this.data);
    if (new TextEncoder().encode(raw).byteLength > CONTEXT_SOURCE_LIMITS.bytes)
      throw new Error("Context source store exceeds its byte limit");
    this.storage.setItem(this.key, raw);
  }
}
