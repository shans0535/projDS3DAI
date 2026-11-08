import { sha256CanonicalSync } from "./deterministic-hash";

export const AI_CONVERSATION_LIMITS = {
  sessions: 32,
  messages: 200,
  memoryItems: 32,
  text: 8_000,
  bytes: 512_000,
} as const;
const ZERO = "0".repeat(64);
export type ConversationRole = "user" | "assistant" | "tool";
export type ConversationMessage = {
  id: string;
  role: ConversationRole;
  text: string;
  at: string;
  previousHash: string;
  hash: string;
};
export type ConversationSession = {
  schemaVersion: 1;
  id: string;
  projectId: string;
  revision: string;
  title: string;
  archived: boolean;
  parentId?: string;
  memory: string[];
  messages: ConversationMessage[];
};
type Data = { schemaVersion: 1; sessions: ConversationSession[] };
export type ConversationStorage = Pick<
  Storage,
  "getItem" | "setItem" | "removeItem"
>;

const clean = (
  value: string,
  maximum: number = AI_CONVERSATION_LIMITS.text,
) => {
  const result = value
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .trim();
  if (!result || result.length > maximum)
    throw new Error("Conversation text is invalid or exceeds its limit");
  return result;
};
const core = (
  message: ConversationMessage | Omit<ConversationMessage, "hash">,
) => {
  const { hash: _hash, ...value } = message as ConversationMessage;
  return value;
};
const verify = (session: ConversationSession) => {
  let previousHash = ZERO;
  if (session.messages.length > AI_CONVERSATION_LIMITS.messages)
    throw new Error("Conversation message limit exceeded");
  for (const message of session.messages) {
    if (
      message.previousHash !== previousHash ||
      message.hash !== sha256CanonicalSync(core(message))
    )
      throw new Error("Conversation hash-chain integrity failure");
    previousHash = message.hash;
  }
};
const clone = <T>(value: T): T => structuredClone(value);

export class AiConversationStore {
  private data: Data;
  constructor(
    private readonly storage: ConversationStorage,
    private readonly key = "formai.ai.conversations.v1",
  ) {
    const raw = storage.getItem(key);
    this.data = raw ? this.parse(raw) : { schemaVersion: 1, sessions: [] };
  }
  private parse(raw: string): Data {
    if (new TextEncoder().encode(raw).byteLength > AI_CONVERSATION_LIMITS.bytes)
      throw new Error("Conversation store exceeds its byte limit");
    const value = JSON.parse(raw) as Data;
    if (
      value.schemaVersion !== 1 ||
      !Array.isArray(value.sessions) ||
      value.sessions.length > AI_CONVERSATION_LIMITS.sessions
    )
      throw new Error("Conversation store is invalid");
    value.sessions.forEach(verify);
    return value;
  }
  private save() {
    const raw = JSON.stringify(this.data);
    if (new TextEncoder().encode(raw).byteLength > AI_CONVERSATION_LIMITS.bytes)
      throw new Error("Conversation store exceeds its byte limit");
    this.storage.setItem(this.key, raw);
  }
  private getMutable(id: string) {
    const session = this.data.sessions.find((item) => item.id === id);
    if (!session) throw new Error("Conversation session not found");
    return session;
  }
  list(projectId: string, revision?: string) {
    return clone(
      this.data.sessions.filter(
        (item) =>
          item.projectId === projectId &&
          (!revision || item.revision === revision),
      ),
    );
  }
  create(input: {
    id: string;
    projectId: string;
    revision: string;
    title: string;
    memory?: string[];
    parentId?: string;
  }) {
    if (this.data.sessions.length >= AI_CONVERSATION_LIMITS.sessions)
      throw new Error("Conversation session limit exceeded");
    if (this.data.sessions.some(({ id }) => id === input.id))
      throw new Error("Conversation session id already exists");
    const memory = (input.memory ?? []).map((item) => clean(item, 500));
    if (memory.length > AI_CONVERSATION_LIMITS.memoryItems)
      throw new Error("Conversation memory limit exceeded");
    const session: ConversationSession = {
      schemaVersion: 1,
      id: clean(input.id, 100),
      projectId: clean(input.projectId, 100),
      revision: clean(input.revision, 100),
      title: clean(input.title, 200),
      archived: false,
      ...(input.parentId ? { parentId: clean(input.parentId, 100) } : {}),
      memory,
      messages: [],
    };
    this.data.sessions.push(session);
    this.save();
    return clone(session);
  }
  append(
    id: string,
    expected: { projectId: string; revision: string },
    input: { id: string; role: ConversationRole; text: string; at: string },
  ) {
    const session = this.getMutable(id);
    if (session.archived) throw new Error("Conversation session is archived");
    if (
      session.projectId !== expected.projectId ||
      session.revision !== expected.revision
    )
      throw new Error(
        "Conversation session is stale or belongs to another project",
      );
    if (session.messages.length >= AI_CONVERSATION_LIMITS.messages)
      throw new Error("Conversation message limit exceeded");
    const previousHash =
      session.messages[session.messages.length - 1]?.hash ?? ZERO;
    const base = {
      id: clean(input.id, 100),
      role: input.role,
      text: clean(input.text),
      at: clean(input.at, 80),
      previousHash,
    };
    if (
      !["user", "assistant", "tool"].includes(input.role) ||
      session.messages.some(({ id }) => id === base.id)
    )
      throw new Error("Conversation message is invalid");
    const message = { ...base, hash: sha256CanonicalSync(base) };
    session.messages.push(message);
    this.save();
    return clone(message);
  }
  branch(id: string, input: { id: string; revision: string; title: string }) {
    const source = this.getMutable(id);
    verify(source);
    return this.create({
      ...input,
      projectId: source.projectId,
      parentId: source.id,
      memory: source.memory,
    });
  }
  archive(id: string) {
    this.getMutable(id).archived = true;
    this.save();
  }
  export(id: string) {
    const session = this.getMutable(id);
    verify(session);
    return JSON.stringify(clone(session));
  }
  delete(id: string) {
    const before = this.data.sessions.length;
    this.data.sessions = this.data.sessions.filter((item) => item.id !== id);
    if (before === this.data.sessions.length)
      throw new Error("Conversation session not found");
    this.save();
  }
}
