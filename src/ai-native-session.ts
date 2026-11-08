import { sha256CanonicalSync } from "./deterministic-hash";

export const AI_SESSION_LIMITS = {
  sessions: 32,
  messages: 160,
  memory: 24,
  text: 4_000,
  bytes: 512_000,
} as const;
export const AI_SESSION_STORAGE_KEY = "formai.ai-sessions.v1";
const ZERO = "0".repeat(64);
const HASH = /^[a-f0-9]{64}$/;
type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export type AiSessionMessage = {
  id: string;
  role: "user" | "assistant" | "system";
  text: string;
  at: string;
  sequence: number;
  previousSha256: string;
  sha256: string;
};
export type AiDurableMemory = {
  id: string;
  label: string;
  value: string;
  sensitivity: "public" | "internal";
  sourceMessageId: string;
  sha256: string;
};
export type AiConversationSession = {
  schemaVersion: 1;
  id: string;
  projectId: string;
  revision: string;
  title: string;
  parentSessionId?: string;
  status: "active" | "archived";
  createdAt: string;
  updatedAt: string;
  messages: AiSessionMessage[];
  memory: AiDurableMemory[];
};
export type AiSessionArchive = {
  schemaVersion: 1;
  projectId: string;
  sessions: AiConversationSession[];
};

const clean = (value: string, maximum: number = AI_SESSION_LIMITS.text) => {
  const sanitized = value
    .normalize("NFC")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .trim();
  if (!sanitized || sanitized.length > maximum)
    throw new Error("AI session text is invalid or exceeds limits");
  return sanitized
    .replace(
      /\b(?:api[_-]?key|token|password|secret)\s*[:=]\s*[^\s,;]+/gi,
      "[REDACTED_SECRET]",
    )
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, "[REDACTED_EMAIL]");
};
const id = (value: string) => clean(value, 100);
const time = (value: string) => {
  if (!Number.isFinite(Date.parse(value)))
    throw new Error("AI session timestamp is invalid");
  return value;
};
const messageHashInput = ({ sha256: _sha256, ...value }: AiSessionMessage) =>
  value;

export function verifyAiSession(
  session: AiConversationSession,
  projectId = session.projectId,
): AiConversationSession {
  if (
    session.schemaVersion !== 1 ||
    session.projectId !== projectId ||
    !["active", "archived"].includes(session.status) ||
    session.messages.length > AI_SESSION_LIMITS.messages ||
    session.memory.length > AI_SESSION_LIMITS.memory
  )
    throw new Error("AI session schema or project binding is invalid");
  id(session.id);
  id(session.projectId);
  id(session.revision);
  clean(session.title, 200);
  time(session.createdAt);
  time(session.updatedAt);
  if (session.parentSessionId) id(session.parentSessionId);
  let previous = ZERO;
  const messageIds = new Set<string>();
  session.messages.forEach((message, index) => {
    id(message.id);
    clean(message.text);
    time(message.at);
    if (
      !messageIds.add(message.id) ||
      message.sequence !== index + 1 ||
      message.previousSha256 !== previous ||
      !HASH.test(message.sha256) ||
      message.sha256 !== sha256CanonicalSync(messageHashInput(message))
    )
      throw new Error("AI session message integrity is invalid");
    previous = message.sha256;
  });
  session.memory.forEach((memory) => {
    id(memory.id);
    clean(memory.label, 200);
    clean(memory.value, 1000);
    id(memory.sourceMessageId);
    if (
      !messageIds.has(memory.sourceMessageId) ||
      !["public", "internal"].includes(memory.sensitivity) ||
      memory.sha256 !==
        sha256CanonicalSync({
          id: memory.id,
          label: memory.label,
          value: memory.value,
          sensitivity: memory.sensitivity,
          sourceMessageId: memory.sourceMessageId,
        })
    )
      throw new Error("AI durable memory integrity is invalid");
  });
  if (JSON.stringify(session).length > AI_SESSION_LIMITS.bytes)
    throw new Error("AI session exceeds storage budget");
  return structuredClone(session);
}

export function createAiSession(input: {
  id: string;
  projectId: string;
  revision: string;
  title: string;
  at: string;
  parentSessionId?: string;
}): AiConversationSession {
  const session: AiConversationSession = {
    schemaVersion: 1,
    id: id(input.id),
    projectId: id(input.projectId),
    revision: id(input.revision),
    title: clean(input.title, 200),
    ...(input.parentSessionId
      ? { parentSessionId: id(input.parentSessionId) }
      : {}),
    status: "active",
    createdAt: time(input.at),
    updatedAt: input.at,
    messages: [],
    memory: [],
  };
  return verifyAiSession(session);
}

export function appendAiSessionMessage(
  session: AiConversationSession,
  input: {
    id: string;
    role: AiSessionMessage["role"];
    text: string;
    at: string;
  },
  currentRevision: string,
): AiConversationSession {
  const verified = verifyAiSession(session);
  if (verified.status !== "active")
    throw new Error("Archived AI sessions are read-only");
  if (verified.revision !== currentRevision)
    throw new Error("AI session is stale for the current project revision");
  if (verified.messages.length >= AI_SESSION_LIMITS.messages)
    throw new Error("AI session message budget exhausted");
  const base = {
    id: id(input.id),
    role: input.role,
    text: clean(input.text),
    at: time(input.at),
    sequence: verified.messages.length + 1,
    previousSha256:
      verified.messages[verified.messages.length - 1]?.sha256 ?? ZERO,
  };
  if (verified.messages.some(({ id: existing }) => existing === base.id))
    throw new Error("Duplicate AI session message id");
  return verifyAiSession({
    ...verified,
    updatedAt: input.at,
    messages: [
      ...verified.messages,
      { ...base, sha256: sha256CanonicalSync(base) },
    ],
  });
}

export function rememberAiSessionFact(
  session: AiConversationSession,
  input: Omit<AiDurableMemory, "sha256">,
  currentRevision: string,
): AiConversationSession {
  const verified = verifyAiSession(session);
  if (verified.revision !== currentRevision || verified.status !== "active")
    throw new Error("AI memory cannot modify a stale or archived session");
  if (verified.memory.length >= AI_SESSION_LIMITS.memory)
    throw new Error("AI memory budget exhausted");
  const base = {
    id: id(input.id),
    label: clean(input.label, 200),
    value: clean(input.value, 1000),
    sensitivity: input.sensitivity,
    sourceMessageId: id(input.sourceMessageId),
  };
  return verifyAiSession({
    ...verified,
    memory: [
      ...verified.memory,
      { ...base, sha256: sha256CanonicalSync(base) },
    ],
  });
}

export const archiveAiSession = (session: AiConversationSession) =>
  verifyAiSession({ ...verifyAiSession(session), status: "archived" });
export function branchAiSession(
  session: AiConversationSession,
  input: { id: string; revision: string; title: string; at: string },
): AiConversationSession {
  const source = verifyAiSession(session);
  const branch = createAiSession({
    ...input,
    projectId: source.projectId,
    parentSessionId: source.id,
  });
  return verifyAiSession({
    ...branch,
    messages: structuredClone(source.messages),
    memory: structuredClone(source.memory),
  });
}
export const exportAiSession = (session: AiConversationSession) =>
  JSON.stringify(verifyAiSession(session), null, 2);
export function loadAiSessionArchive(
  storage: StorageLike,
  projectId: string,
): { archive: AiSessionArchive; integrity: "verified" | "empty" | "rejected" } {
  const empty: AiSessionArchive = {
    schemaVersion: 1,
    projectId: id(projectId),
    sessions: [],
  };
  try {
    const raw = storage.getItem(
      `${AI_SESSION_STORAGE_KEY}:${encodeURIComponent(projectId)}`,
    );
    if (raw === null) return { archive: empty, integrity: "empty" };
    const value = JSON.parse(raw) as AiSessionArchive;
    if (
      value.schemaVersion !== 1 ||
      value.projectId !== projectId ||
      !Array.isArray(value.sessions) ||
      value.sessions.length > AI_SESSION_LIMITS.sessions
    )
      throw new Error();
    return {
      archive: {
        ...value,
        sessions: value.sessions.map((session) =>
          verifyAiSession(session, projectId),
        ),
      },
      integrity: "verified",
    };
  } catch {
    return { archive: empty, integrity: "rejected" };
  }
}
export function saveAiSessionArchive(
  storage: StorageLike,
  archive: AiSessionArchive,
): boolean {
  try {
    if (
      archive.schemaVersion !== 1 ||
      archive.sessions.length > AI_SESSION_LIMITS.sessions
    )
      throw new Error();
    const verified = {
      ...archive,
      sessions: archive.sessions.map((session) =>
        verifyAiSession(session, archive.projectId),
      ),
    };
    storage.setItem(
      `${AI_SESSION_STORAGE_KEY}:${encodeURIComponent(archive.projectId)}`,
      JSON.stringify(verified),
    );
    return true;
  } catch {
    return false;
  }
}
export function deleteAiSession(
  storage: StorageLike,
  archive: AiSessionArchive,
  sessionId: string,
): AiSessionArchive {
  const next = {
    ...archive,
    sessions: archive.sessions.filter(({ id }) => id !== sessionId),
  };
  if (next.sessions.length === archive.sessions.length)
    throw new Error("AI session does not exist");
  if (!saveAiSessionArchive(storage, next))
    throw new Error("AI session deletion could not be persisted");
  return next;
}
