export const CDE_PROTOCOL_VERSION = 1 as const;

export const CDE_LIMITS = Object.freeze({
  messageBytes: 8_192,
  idLength: 80,
  projectIdLength: 80,
  resourceIdLength: 120,
  userIdLength: 80,
  contentLength: 4_096,
  presenceTextLength: 160,
  maxObjectKeys: 16,
  maxArrayItems: 64,
  maxDepth: 6,
  maxPresence: 32,
  maxActivity: 64,
  maxOfflineQueue: 32,
  maxIdempotencyEntries: 256,
  maxConflicts: 64,
  maxAuditEntries: 512,
  leaseMaxMs: 300_000,
} as const);

export type CdeRole = "viewer" | "editor" | "manager";
export type SyncStatus =
  "disconnected" | "connecting" | "online" | "syncing" | "error";
export type CdeAction =
  | "resource.put"
  | "conflict.resolve"
  | "lock.acquire"
  | "lock.release"
  | "presence.set";

export interface CdeMessage {
  version: typeof CDE_PROTOCOL_VERSION;
  id: string;
  projectId: string;
  action: CdeAction;
  payload: Record<string, unknown>;
}

export interface ResourceSnapshot {
  id: string;
  content: string;
  revision: string;
}

export interface LeaseSnapshot {
  resourceId: string;
  ownerId: string;
  expiresAt: number;
}

export interface ConflictSnapshot {
  id: string;
  resourceId: string;
  actorId: string;
  expectedRevision: string;
  currentRevision: string;
  proposedContent: string;
  createdAt: number;
  resolved: boolean;
}

export interface PresenceSnapshot {
  userId: string;
  text: string;
  updatedAt: number;
}

export interface ActivitySnapshot {
  kind: CdeAction;
  actorId: string;
  resourceId?: string;
  at: number;
}

export type CdeResponse =
  | {
      ok: true;
      code: "applied" | "locked" | "released" | "present" | "resolved";
      revision?: string;
      replayed?: boolean;
    }
  | {
      ok: false;
      code:
        | "unauthenticated"
        | "forbidden"
        | "invalid"
        | "not-found"
        | "stale-revision"
        | "locked"
        | "not-lock-owner"
        | "conflict";
      message: string;
      conflict?: ConflictSnapshot;
      replayed?: boolean;
    };

export interface AuditEntry {
  index: number;
  at: number;
  projectId: string;
  actorId: string;
  action: CdeAction;
  messageId: string;
  outcome: string;
  previousHash: string;
  hash: string;
}

export type MessageValidation =
  | { ok: true; message: CdeMessage; bytes: Uint8Array }
  | { ok: false; error: string };

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });
const actions = new Set<CdeAction>([
  "resource.put",
  "conflict.resolve",
  "lock.acquire",
  "lock.release",
  "presence.set",
]);
const identifier = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.getPrototypeOf(value) === Object.prototype
  );
}

function exactKeys(
  value: Record<string, unknown>,
  expected: readonly string[],
): boolean {
  const actual = Object.keys(value).sort();
  return (
    actual.length === expected.length &&
    actual.every((key, index) => key === [...expected].sort()[index])
  );
}

function boundedIdentifier(value: unknown, max: number): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= max &&
    identifier.test(value)
  );
}

function boundedTree(value: unknown, depth = 0): boolean {
  if (depth > CDE_LIMITS.maxDepth) return false;
  if (value === null || typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isSafeInteger(value);
  if (typeof value === "string")
    return value.length <= CDE_LIMITS.contentLength;
  if (Array.isArray(value))
    return (
      value.length <= CDE_LIMITS.maxArrayItems &&
      value.every((item) => boundedTree(item, depth + 1))
    );
  if (!isRecord(value) || Object.keys(value).length > CDE_LIMITS.maxObjectKeys)
    return false;
  return Object.entries(value).every(
    ([key, item]) =>
      key.length <= CDE_LIMITS.idLength && boundedTree(item, depth + 1),
  );
}

function validatePayload(
  action: CdeAction,
  payload: Record<string, unknown>,
): string | undefined {
  const resource = (): boolean =>
    boundedIdentifier(payload.resourceId, CDE_LIMITS.resourceIdLength);
  switch (action) {
    case "resource.put":
      if (
        !exactKeys(payload, ["resourceId", "content", "expectedRevision"]) ||
        !resource() ||
        typeof payload.content !== "string" ||
        payload.content.length > CDE_LIMITS.contentLength ||
        typeof payload.expectedRevision !== "string" ||
        payload.expectedRevision.length > CDE_LIMITS.idLength
      )
        return "Invalid resource.put payload";
      return undefined;
    case "conflict.resolve":
      if (
        !exactKeys(payload, ["conflictId", "content", "expectedRevision"]) ||
        !boundedIdentifier(payload.conflictId, CDE_LIMITS.idLength) ||
        typeof payload.content !== "string" ||
        payload.content.length > CDE_LIMITS.contentLength ||
        typeof payload.expectedRevision !== "string" ||
        payload.expectedRevision.length > CDE_LIMITS.idLength
      )
        return "Invalid conflict.resolve payload";
      return undefined;
    case "lock.acquire":
      if (
        !exactKeys(payload, ["resourceId", "leaseMs"]) ||
        !resource() ||
        !Number.isSafeInteger(payload.leaseMs) ||
        (payload.leaseMs as number) < 1 ||
        (payload.leaseMs as number) > CDE_LIMITS.leaseMaxMs
      )
        return "Invalid lock.acquire payload";
      return undefined;
    case "lock.release":
      if (!exactKeys(payload, ["resourceId"]) || !resource())
        return "Invalid lock.release payload";
      return undefined;
    case "presence.set":
      if (
        !exactKeys(payload, ["text"]) ||
        typeof payload.text !== "string" ||
        payload.text.length > CDE_LIMITS.presenceTextLength
      )
        return "Invalid presence.set payload";
      return undefined;
  }
}

export function validateCdeMessage(input: unknown): MessageValidation {
  let bytes: Uint8Array;
  let value: unknown;
  try {
    if (input instanceof Uint8Array) {
      bytes = input;
      if (bytes.byteLength > CDE_LIMITS.messageBytes)
        return { ok: false, error: "Message exceeds byte limit" };
      value = JSON.parse(decoder.decode(bytes));
    } else {
      value = input;
      bytes = encoder.encode(JSON.stringify(input));
      if (bytes.byteLength > CDE_LIMITS.messageBytes)
        return { ok: false, error: "Message exceeds byte limit" };
    }
  } catch {
    return { ok: false, error: "Message is not valid UTF-8 JSON" };
  }
  if (
    !isRecord(value) ||
    !exactKeys(value, ["version", "id", "projectId", "action", "payload"]) ||
    !boundedTree(value)
  )
    return { ok: false, error: "Invalid message shape or bounds" };
  if (value.version !== CDE_PROTOCOL_VERSION)
    return { ok: false, error: "Unsupported protocol version" };
  if (
    !boundedIdentifier(value.id, CDE_LIMITS.idLength) ||
    !boundedIdentifier(value.projectId, CDE_LIMITS.projectIdLength) ||
    typeof value.action !== "string" ||
    !actions.has(value.action as CdeAction) ||
    !isRecord(value.payload)
  )
    return { ok: false, error: "Invalid message fields" };
  const action = value.action as CdeAction;
  const error = validatePayload(action, value.payload);
  if (error) return { ok: false, error };
  return { ok: true, message: value as unknown as CdeMessage, bytes };
}

export function encodeCdeMessage(message: CdeMessage): Uint8Array {
  const result = validateCdeMessage(message);
  if (!result.ok) throw new Error(result.error);
  return result.bytes;
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (isRecord(value))
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`)
      .join(",")}}`;
  return JSON.stringify(value);
}

function hex(bytes: ArrayBuffer): string {
  return Array.from(new Uint8Array(bytes), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

async function sha256(value: string): Promise<string> {
  return hex(await crypto.subtle.digest("SHA-256", encoder.encode(value)));
}

export async function verifyAuditChain(
  entries: readonly AuditEntry[],
): Promise<boolean> {
  let previousHash = "0".repeat(64);
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index];
    if (!entry || entry.index !== index || entry.previousHash !== previousHash)
      return false;
    const body = {
      index: entry.index,
      at: entry.at,
      projectId: entry.projectId,
      actorId: entry.actorId,
      action: entry.action,
      messageId: entry.messageId,
      outcome: entry.outcome,
      previousHash: entry.previousHash,
    };
    if ((await sha256(stableJson(body))) !== entry.hash) return false;
    previousHash = entry.hash;
  }
  return true;
}

interface SessionRecord {
  userId: string;
  expiresAt: number;
  roleCeiling?: CdeRole;
}
interface ProjectState {
  members: Map<string, CdeRole>;
  resources: Map<string, ResourceSnapshot>;
  locks: Map<string, LeaseSnapshot>;
  conflicts: ConflictSnapshot[];
  presence: Map<string, PresenceSnapshot>;
  activity: ActivitySnapshot[];
  audit: AuditEntry[];
  idempotency: Map<string, CdeResponse>;
}

export interface CdeServerOptions {
  now?: () => number;
  sessionTtlMs?: number;
}

export class InMemoryCdeServer {
  readonly #projects = new Map<string, ProjectState>();
  readonly #sessions = new Map<string, SessionRecord>();
  readonly #now: () => number;
  readonly #sessionTtlMs: number;
  #tokenCounter = 0;

  constructor(options: CdeServerOptions = {}) {
    this.#now = options.now ?? (() => Date.now());
    this.#sessionTtlMs = options.sessionTtlMs ?? 3_600_000;
  }

  createProject(
    projectId: string,
    members: Readonly<Record<string, CdeRole>>,
  ): void {
    if (
      !boundedIdentifier(projectId, CDE_LIMITS.projectIdLength) ||
      Object.keys(members).length > CDE_LIMITS.maxPresence
    )
      throw new Error("Invalid project or member bounds");
    const memberMap = new Map<string, CdeRole>();
    for (const [userId, role] of Object.entries(members)) {
      if (
        !boundedIdentifier(userId, CDE_LIMITS.userIdLength) ||
        !["viewer", "editor", "manager"].includes(role)
      )
        throw new Error("Invalid member");
      memberMap.set(userId, role);
    }
    if (this.#projects.has(projectId))
      throw new Error("Project already exists");
    this.#projects.set(projectId, {
      members: memberMap,
      resources: new Map(),
      locks: new Map(),
      conflicts: [],
      presence: new Map(),
      activity: [],
      audit: [],
      idempotency: new Map(),
    });
  }

  setMemberRole(projectId: string, userId: string, role?: CdeRole): void {
    const project = this.#projects.get(projectId);
    if (!project || !boundedIdentifier(userId, CDE_LIMITS.userIdLength))
      throw new Error("Invalid project or user");
    if (role) project.members.set(userId, role);
    else project.members.delete(userId);
  }

  async openSession(
    userId: string,
    authenticate: () => boolean | Promise<boolean>,
    roleCeiling?: CdeRole,
  ): Promise<string> {
    if (
      !boundedIdentifier(userId, CDE_LIMITS.userIdLength) ||
      !(await authenticate()) ||
      (roleCeiling !== undefined &&
        !["viewer", "editor", "manager"].includes(roleCeiling))
    )
      throw new Error("Authentication failed");
    this.#tokenCounter += 1;
    const token = `${crypto.randomUUID()}.${this.#tokenCounter}`;
    this.#sessions.set(await sha256(token), {
      userId,
      expiresAt: this.#now() + this.#sessionTtlMs,
      roleCeiling,
    });
    return token;
  }

  async closeSession(token: string): Promise<void> {
    this.#sessions.delete(await sha256(token));
  }

  async receive(token: string, bytes: Uint8Array): Promise<CdeResponse> {
    const validation = validateCdeMessage(bytes);
    if (!validation.ok)
      return { ok: false, code: "invalid", message: validation.error };
    const session = this.#sessions.get(await sha256(token));
    if (!session || session.expiresAt <= this.#now())
      return {
        ok: false,
        code: "unauthenticated",
        message: "Session is invalid or expired",
      };
    const message = validation.message;
    const project = this.#projects.get(message.projectId);
    if (!project)
      return { ok: false, code: "not-found", message: "Project not found" };
    const projectRole = project.members.get(session.userId);
    if (!projectRole)
      return {
        ok: false,
        code: "forbidden",
        message: "Project membership required",
      };
    const rank: Readonly<Record<CdeRole, number>> = {
      viewer: 0,
      editor: 1,
      manager: 2,
    };
    const role =
      session.roleCeiling && rank[session.roleCeiling] < rank[projectRole]
        ? session.roleCeiling
        : projectRole;
    const replayKey = `${session.userId}:${message.id}`;
    const replay = project.idempotency.get(replayKey);
    if (replay) return { ...structuredClone(replay), replayed: true };
    const response = await this.#dispatch(
      project,
      message,
      session.userId,
      role,
    );
    project.idempotency.set(replayKey, structuredClone(response));
    while (project.idempotency.size > CDE_LIMITS.maxIdempotencyEntries)
      project.idempotency.delete(
        project.idempotency.keys().next().value as string,
      );
    await this.#audit(project, message, session.userId, response.code);
    return structuredClone(response);
  }

  async #dispatch(
    project: ProjectState,
    message: CdeMessage,
    actorId: string,
    role: CdeRole,
  ): Promise<CdeResponse> {
    if (message.action !== "presence.set" && role === "viewer")
      return {
        ok: false,
        code: "forbidden",
        message: "Role cannot modify project state",
      };
    const payload = message.payload;
    switch (message.action) {
      case "presence.set": {
        if (
          !project.presence.has(actorId) &&
          project.presence.size >= CDE_LIMITS.maxPresence
        )
          return {
            ok: false,
            code: "invalid",
            message: "Presence capacity reached",
          };
        project.presence.set(actorId, {
          userId: actorId,
          text: payload.text as string,
          updatedAt: this.#now(),
        });
        this.#activity(project, message.action, actorId);
        return { ok: true, code: "present" };
      }
      case "lock.acquire": {
        const resourceId = payload.resourceId as string;
        const current = this.#activeLock(project, resourceId);
        if (current && current.ownerId !== actorId)
          return {
            ok: false,
            code: "locked",
            message: "Resource is leased by another member",
          };
        project.locks.set(resourceId, {
          resourceId,
          ownerId: actorId,
          expiresAt: this.#now() + (payload.leaseMs as number),
        });
        this.#activity(project, message.action, actorId, resourceId);
        return { ok: true, code: "locked" };
      }
      case "lock.release": {
        const resourceId = payload.resourceId as string;
        const current = this.#activeLock(project, resourceId);
        if (!current)
          return { ok: false, code: "not-found", message: "No active lease" };
        if (current.ownerId !== actorId && role !== "manager")
          return {
            ok: false,
            code: "not-lock-owner",
            message: "Only the owner or manager can release the lease",
          };
        project.locks.delete(resourceId);
        this.#activity(project, message.action, actorId, resourceId);
        return { ok: true, code: "released" };
      }
      case "resource.put":
        return this.#put(project, message, actorId);
      case "conflict.resolve": {
        if (role !== "manager")
          return {
            ok: false,
            code: "forbidden",
            message: "Manager role required to resolve conflicts",
          };
        const conflict = project.conflicts.find(
          (item) => item.id === payload.conflictId && !item.resolved,
        );
        if (!conflict)
          return {
            ok: false,
            code: "not-found",
            message: "Open conflict not found",
          };
        const current = project.resources.get(conflict.resourceId);
        const currentRevision = current?.revision ?? "r0";
        if (payload.expectedRevision !== currentRevision)
          return {
            ok: false,
            code: "stale-revision",
            message: "Resolution revision is stale",
            conflict: structuredClone(conflict),
          };
        const revision = await this.#nextRevision(
          currentRevision,
          payload.content as string,
        );
        project.resources.set(conflict.resourceId, {
          id: conflict.resourceId,
          content: payload.content as string,
          revision,
        });
        conflict.resolved = true;
        this.#activity(project, message.action, actorId, conflict.resourceId);
        return { ok: true, code: "resolved", revision };
      }
    }
  }

  async #put(
    project: ProjectState,
    message: CdeMessage,
    actorId: string,
  ): Promise<CdeResponse> {
    const payload = message.payload;
    const resourceId = payload.resourceId as string;
    const lock = this.#activeLock(project, resourceId);
    if (lock && lock.ownerId !== actorId)
      return {
        ok: false,
        code: "locked",
        message: "Resource is leased by another member",
      };
    const current = project.resources.get(resourceId);
    const currentRevision = current?.revision ?? "r0";
    if (payload.expectedRevision !== currentRevision) {
      if (project.conflicts.length >= CDE_LIMITS.maxConflicts)
        return {
          ok: false,
          code: "conflict",
          message: "Conflict capacity reached",
        };
      const conflict: ConflictSnapshot = {
        id: `conflict-${message.id}`,
        resourceId,
        actorId,
        expectedRevision: payload.expectedRevision as string,
        currentRevision,
        proposedContent: payload.content as string,
        createdAt: this.#now(),
        resolved: false,
      };
      project.conflicts.push(conflict);
      return {
        ok: false,
        code: "stale-revision",
        message: "Revision is stale; explicit resolution required",
        conflict: structuredClone(conflict),
      };
    }
    const revision = await this.#nextRevision(
      currentRevision,
      payload.content as string,
    );
    project.resources.set(resourceId, {
      id: resourceId,
      content: payload.content as string,
      revision,
    });
    this.#activity(project, message.action, actorId, resourceId);
    return { ok: true, code: "applied", revision };
  }

  #activeLock(
    project: ProjectState,
    resourceId: string,
  ): LeaseSnapshot | undefined {
    const lock = project.locks.get(resourceId);
    if (lock && lock.expiresAt <= this.#now()) {
      project.locks.delete(resourceId);
      return undefined;
    }
    return lock;
  }

  async #nextRevision(previous: string, content: string): Promise<string> {
    const number = Number(/^r(\d+)/.exec(previous)?.[1] ?? 0) + 1;
    return `r${number}-${(await sha256(content)).slice(0, 16)}`;
  }

  #activity(
    project: ProjectState,
    kind: CdeAction,
    actorId: string,
    resourceId?: string,
  ): void {
    project.activity.push({
      kind,
      actorId,
      ...(resourceId ? { resourceId } : {}),
      at: this.#now(),
    });
    if (project.activity.length > CDE_LIMITS.maxActivity)
      project.activity.splice(
        0,
        project.activity.length - CDE_LIMITS.maxActivity,
      );
  }

  async #audit(
    project: ProjectState,
    message: CdeMessage,
    actorId: string,
    outcome: string,
  ): Promise<void> {
    if (project.audit.length >= CDE_LIMITS.maxAuditEntries)
      throw new Error("Audit capacity reached");
    const previousHash =
      project.audit[project.audit.length - 1]?.hash ?? "0".repeat(64);
    const body = {
      index: project.audit.length,
      at: this.#now(),
      projectId: message.projectId,
      actorId,
      action: message.action,
      messageId: message.id,
      outcome,
      previousHash,
    };
    project.audit.push({ ...body, hash: await sha256(stableJson(body)) });
  }

  resource(
    projectId: string,
    resourceId: string,
  ): ResourceSnapshot | undefined {
    const value = this.#projects.get(projectId)?.resources.get(resourceId);
    return value ? structuredClone(value) : undefined;
  }
  locks(projectId: string): LeaseSnapshot[] {
    const project = this.#projects.get(projectId);
    if (!project) return [];
    for (const id of [...project.locks.keys()]) this.#activeLock(project, id);
    return structuredClone([...project.locks.values()]);
  }
  conflicts(projectId: string): ConflictSnapshot[] {
    return structuredClone(this.#projects.get(projectId)?.conflicts ?? []);
  }
  presence(projectId: string): PresenceSnapshot[] {
    return structuredClone([
      ...(this.#projects.get(projectId)?.presence.values() ?? []),
    ]);
  }
  activity(projectId: string): ActivitySnapshot[] {
    return structuredClone(this.#projects.get(projectId)?.activity ?? []);
  }
  audit(projectId: string): AuditEntry[] {
    return structuredClone(this.#projects.get(projectId)?.audit ?? []);
  }
}

export class InMemoryCdeTransport {
  #connected = false;
  constructor(readonly server: InMemoryCdeServer) {}
  connect(): void {
    this.#connected = true;
  }
  disconnect(): void {
    this.#connected = false;
  }
  get connected(): boolean {
    return this.#connected;
  }
  async send(token: string, bytes: Uint8Array): Promise<CdeResponse> {
    if (!this.#connected) throw new Error("Transport is disconnected");
    return this.server.receive(token, new Uint8Array(bytes));
  }
}

export interface CdeClientOptions {
  maxQueue?: number;
}

export class CdeSyncClient {
  readonly #queue: Uint8Array[] = [];
  readonly #maxQueue: number;
  #token?: string;
  #status: SyncStatus = "disconnected";
  #counter = 0;

  constructor(
    readonly projectId: string,
    readonly transport: InMemoryCdeTransport,
    options: CdeClientOptions = {},
  ) {
    if (!boundedIdentifier(projectId, CDE_LIMITS.projectIdLength))
      throw new Error("Invalid project id");
    this.#maxQueue = options.maxQueue ?? CDE_LIMITS.maxOfflineQueue;
    if (
      !Number.isSafeInteger(this.#maxQueue) ||
      this.#maxQueue < 1 ||
      this.#maxQueue > CDE_LIMITS.maxOfflineQueue
    )
      throw new Error("Invalid queue limit");
  }

  get status(): SyncStatus {
    return this.#status;
  }
  get queuedCount(): number {
    return this.#queue.length;
  }

  connect(token: string): void {
    if (!token) throw new Error("Session token required");
    this.#status = "connecting";
    this.#token = token;
    this.transport.connect();
    this.#status = "online";
  }

  disconnect(): void {
    this.transport.disconnect();
    this.#status = "disconnected";
  }

  message(
    action: CdeAction,
    payload: Record<string, unknown>,
    id?: string,
  ): CdeMessage {
    this.#counter += 1;
    return {
      version: CDE_PROTOCOL_VERSION,
      id: id ?? `client-${this.#counter}`,
      projectId: this.projectId,
      action,
      payload,
    };
  }

  async submit(message: CdeMessage): Promise<CdeResponse | undefined> {
    const bytes = encodeCdeMessage(message);
    if (!this.transport.connected || !this.#token) {
      if (this.#queue.length >= this.#maxQueue)
        throw new Error("Offline queue limit reached");
      this.#queue.push(bytes);
      return undefined;
    }
    return this.transport.send(this.#token, bytes);
  }

  async sync(): Promise<CdeResponse[]> {
    if (!this.transport.connected || !this.#token)
      throw new Error("Client is not connected");
    this.#status = "syncing";
    const results: CdeResponse[] = [];
    try {
      while (this.#queue.length > 0) {
        const bytes = this.#queue[0];
        if (!bytes) break;
        const result = await this.transport.send(this.#token, bytes);
        results.push(result);
        this.#queue.shift();
      }
      this.#status = "online";
      return results;
    } catch (error) {
      this.#status = "error";
      throw error;
    }
  }
}
