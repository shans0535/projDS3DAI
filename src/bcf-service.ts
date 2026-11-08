export const BCF_SERVICE_VERSION = "3.0" as const;

export const BCF_SERVICE_LIMITS = Object.freeze({
  defaultPageSize: 50,
  maxPageSize: 100,
  maxQueue: 256,
  retryBudget: 3,
  maxTextLength: 16_384,
  maxDocumentBytes: 8 * 1024 * 1024,
});

export type BcfResourceKind =
  | "project"
  | "topic"
  | "comment"
  | "viewpoint"
  | "document"
  | "extension"
  | "user";
export type BcfScope = "bcf:read" | "bcf:write" | "bcf:admin";
export type BcfTopicStatus = "open" | "in-progress" | "resolved" | "closed";

export interface BcfProject {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
}
export interface BcfTopic {
  id: string;
  projectId: string;
  title: string;
  description: string;
  status: BcfTopicStatus;
  assignedTo?: string;
  createdAt: string;
  updatedAt: string;
}
export interface BcfComment {
  id: string;
  projectId: string;
  topicId: string;
  authorId: string;
  text: string;
  createdAt: string;
  updatedAt: string;
}
export interface BcfViewpoint {
  id: string;
  projectId: string;
  topicId: string;
  data: Readonly<Record<string, unknown>>;
  snapshotDocumentId?: string;
  createdAt: string;
  updatedAt: string;
}
export interface BcfDocument {
  id: string;
  projectId: string;
  topicId?: string;
  name: string;
  mediaType: string;
  content: Uint8Array;
  contentHash: string;
  createdAt: string;
  updatedAt: string;
}
export interface BcfExtension {
  id: string;
  projectId: string;
  name: string;
  values: readonly string[];
  createdAt: string;
  updatedAt: string;
}
export interface BcfUser {
  id: string;
  displayName: string;
  email?: string;
  createdAt: string;
  updatedAt: string;
}

export interface BcfResourceMap {
  project: BcfProject;
  topic: BcfTopic;
  comment: BcfComment;
  viewpoint: BcfViewpoint;
  document: BcfDocument;
  extension: BcfExtension;
  user: BcfUser;
}
export type BcfResource = BcfResourceMap[BcfResourceKind];
export type BcfWritable<K extends BcfResourceKind> = Omit<
  BcfResourceMap[K],
  "createdAt" | "updatedAt" | "contentHash"
>;

export interface BcfPrincipal {
  userId: string;
  scopes: readonly BcfScope[];
  projectIds: readonly string[] | "*";
}
export interface BcfRequestContext {
  accessToken: string;
}
export interface BcfPageRequest {
  cursor?: string;
  limit?: number;
}
export interface BcfPage<T> {
  items: readonly BcfVersioned<T>[];
  nextCursor?: string;
}
export interface BcfVersioned<T> {
  value: T;
  etag: string;
}
export interface BcfResourceFilter {
  projectId?: string;
  topicId?: string;
}

export type BcfFailureCode =
  | "unauthenticated"
  | "forbidden"
  | "invalid"
  | "not-found"
  | "precondition-required"
  | "precondition-failed"
  | "conflict"
  | "offline"
  | "transient"
  | "queue-full";

export class BcfServiceError extends Error {
  constructor(
    readonly code: BcfFailureCode,
    message: string,
    readonly status: number,
    readonly retryable = false,
    readonly current?: BcfVersioned<BcfResource>,
  ) {
    super(message);
    this.name = "BcfServiceError";
  }
}

export type BcfEvent =
  | {
      type: "resource.created";
      kind: BcfResourceKind;
      id: string;
      projectId?: string;
      actorId: string;
      etag: string;
    }
  | {
      type: "resource.updated";
      kind: BcfResourceKind;
      id: string;
      projectId?: string;
      actorId: string;
      etag: string;
    }
  | {
      type: "resource.deleted";
      kind: BcfResourceKind;
      id: string;
      projectId?: string;
      actorId: string;
    }
  | {
      type: "topic.assigned";
      topicId: string;
      projectId: string;
      assigneeId: string;
      actorId: string;
    }
  | {
      type: "queue.conflict";
      mutationId: string;
      kind: BcfResourceKind;
      resourceId: string;
    };
export type BcfEventListener = (event: BcfEvent) => void;
export type BcfAssignmentRule = (
  topic: Readonly<BcfTopic>,
  event: Extract<BcfEvent, { type: "resource.created" | "resource.updated" }>,
) => string | undefined;

export interface BcfArchiveProject {
  id: string;
  name: string;
  topics: readonly BcfTopic[];
  comments: readonly BcfComment[];
  viewpoints: readonly BcfViewpoint[];
  documents: readonly BcfDocument[];
  extensions: readonly BcfExtension[];
}
export interface BcfArchiveAdapter {
  exportProject(project: BcfArchiveProject): Uint8Array | Promise<Uint8Array>;
  importProject(
    bytes: Uint8Array,
  ): BcfArchiveProject | Promise<BcfArchiveProject>;
}
export interface BcfArchiveHooks {
  beforeExport?(projectId: string): void;
  afterExport?(projectId: string, bytes: Uint8Array): void;
  beforeImport?(bytes: Uint8Array): void;
  afterImport?(projectId: string): void;
}

export type BcfMutation =
  | {
      id: string;
      operation: "create";
      kind: BcfResourceKind;
      value: BcfWritable<BcfResourceKind>;
    }
  | {
      id: string;
      operation: "update";
      kind: BcfResourceKind;
      resourceId: string;
      patch: Partial<BcfResource>;
      ifMatch: string;
    }
  | {
      id: string;
      operation: "delete";
      kind: BcfResourceKind;
      resourceId: string;
      ifMatch: string;
    };
export interface BcfMutationResult {
  mutationId: string;
  state: "applied" | "deduplicated" | "conflict" | "failed";
  resource?: BcfVersioned<BcfResource>;
  error?: BcfServiceError;
}
export interface BcfMutationTransport {
  execute(
    mutation: BcfMutation,
    context: BcfRequestContext,
  ): Promise<BcfVersioned<BcfResource> | undefined>;
}

function cloneMutationResult(result: BcfMutationResult): BcfMutationResult {
  return {
    mutationId: result.mutationId,
    state: result.state,
    ...(result.resource ? { resource: clone(result.resource) } : {}),
    ...(result.error ? { error: result.error } : {}),
  };
}

const KINDS: readonly BcfResourceKind[] = [
  "project",
  "topic",
  "comment",
  "viewpoint",
  "document",
  "extension",
  "user",
];
const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$/;
const encoder = new TextEncoder();
const clone = <T>(value: T): T => structuredClone(value);
const projectOf = (value: Partial<BcfResource>): string | undefined =>
  "projectId" in value && typeof value.projectId === "string"
    ? value.projectId
    : undefined;

function stableJson(value: unknown): string {
  if (value instanceof Uint8Array) return `[${Array.from(value).join(",")}]`;
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableJson(record[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}
function hash(value: unknown): string {
  const bytes = encoder.encode(stableJson(value));
  let first = 0x811c9dc5;
  let second = 0x9e3779b9;
  for (const byte of bytes) {
    first = Math.imul(first ^ byte, 0x01000193) >>> 0;
    second = Math.imul(second ^ byte, 0x85ebca6b) >>> 0;
  }
  return `${first.toString(16).padStart(8, "0")}${second.toString(16).padStart(8, "0")}`;
}
function etag(value: BcfResource): string {
  return `"${hash(value)}"`;
}
function contentHash(bytes: Uint8Array): string {
  return `fnv-${hash(bytes)}`;
}
function fail(
  code: BcfFailureCode,
  message: string,
  status: number,
  retryable = false,
  current?: BcfVersioned<BcfResource>,
): never {
  throw new BcfServiceError(code, message, status, retryable, current);
}
function assertId(value: unknown, field = "id"): asserts value is string {
  if (typeof value !== "string" || !ID.test(value))
    fail("invalid", `Invalid ${field}`, 400);
}
function bounded(value: unknown, field: string): asserts value is string {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > BCF_SERVICE_LIMITS.maxTextLength
  )
    fail("invalid", `Invalid ${field}`, 400);
}
function cursorFor(offset: number, anchor: string): string {
  return `bcf1:${offset}:${hash(anchor)}`;
}
function cursorOffset(cursor: string | undefined, anchor: string): number {
  if (!cursor) return 0;
  const match = /^bcf1:(\d+):([0-9a-f]{16})$/.exec(cursor);
  if (!match || match[2] !== hash(anchor))
    fail("invalid", "Invalid or stale pagination cursor", 400);
  const offset = Number(match[1]);
  if (!Number.isSafeInteger(offset))
    fail("invalid", "Invalid pagination cursor", 400);
  return offset;
}

export class InMemoryBcfRepository implements BcfMutationTransport {
  readonly #resources = new Map<BcfResourceKind, Map<string, BcfResource>>();
  readonly #tokens = new Map<string, BcfPrincipal>();
  readonly #listeners = new Set<BcfEventListener>();
  readonly #mutationResults = new Map<
    string,
    BcfVersioned<BcfResource> | undefined
  >();
  readonly #documentBlobs = new Map<string, Uint8Array>();
  readonly #assignmentRules = new Set<BcfAssignmentRule>();
  readonly #now: () => string;
  readonly #archive?: BcfArchiveAdapter;
  readonly #hooks?: BcfArchiveHooks;

  constructor(
    options: {
      now?: () => string;
      archive?: BcfArchiveAdapter;
      archiveHooks?: BcfArchiveHooks;
    } = {},
  ) {
    this.#now = options.now ?? (() => new Date().toISOString());
    this.#archive = options.archive;
    this.#hooks = options.archiveHooks;
    for (const kind of KINDS) this.#resources.set(kind, new Map());
  }

  registerToken(token: string, principal: BcfPrincipal): void {
    if (!token) fail("invalid", "Token must not be empty", 400);
    assertId(principal.userId, "userId");
    this.#tokens.set(token, clone(principal));
  }
  subscribe(listener: BcfEventListener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }
  addAssignmentRule(rule: BcfAssignmentRule): () => void {
    this.#assignmentRules.add(rule);
    return () => this.#assignmentRules.delete(rule);
  }

  list<K extends BcfResourceKind>(
    kind: K,
    context: BcfRequestContext,
    filter: BcfResourceFilter = {},
    page: BcfPageRequest = {},
  ): BcfPage<BcfResourceMap[K]> {
    const principal = this.#authorize(context, "bcf:read", filter.projectId);
    const limit = page.limit ?? BCF_SERVICE_LIMITS.defaultPageSize;
    if (
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > BCF_SERVICE_LIMITS.maxPageSize
    )
      fail("invalid", "Page limit is outside the supported range", 400);
    const visible = [...this.#map(kind).values()]
      .filter((item) => this.#visible(principal, item))
      .filter(
        (item) =>
          !filter.projectId ||
          projectOf(item) === filter.projectId ||
          (kind === "project" && item.id === filter.projectId),
      )
      .filter(
        (item) =>
          !filter.topicId ||
          ("topicId" in item && item.topicId === filter.topicId),
      )
      .sort((a, b) => a.id.localeCompare(b.id));
    const anchor = `${kind}|${filter.projectId ?? ""}|${filter.topicId ?? ""}|${visible.map((item) => `${item.id}:${etag(item)}`).join("|")}`;
    const offset = cursorOffset(page.cursor, anchor);
    if (offset > visible.length)
      fail("invalid", "Pagination cursor is outside the result set", 400);
    const slice = visible.slice(offset, offset + limit);
    return {
      items: slice.map((value) => ({
        value: clone(value) as BcfResourceMap[K],
        etag: etag(value),
      })),
      ...(offset + limit < visible.length
        ? { nextCursor: cursorFor(offset + limit, anchor) }
        : {}),
    };
  }

  get<K extends BcfResourceKind>(
    kind: K,
    id: string,
    context: BcfRequestContext,
  ): BcfVersioned<BcfResourceMap[K]> {
    assertId(id);
    const value = this.#map(kind).get(id);
    if (!value) fail("not-found", `${kind} '${id}' was not found`, 404);
    const principal = this.#authorize(
      context,
      "bcf:read",
      projectOf(value) ?? (kind === "project" ? id : undefined),
    );
    if (!this.#visible(principal, value))
      fail("not-found", `${kind} '${id}' was not found`, 404);
    return { value: clone(value) as BcfResourceMap[K], etag: etag(value) };
  }

  create<K extends BcfResourceKind>(
    kind: K,
    input: BcfWritable<K>,
    context: BcfRequestContext,
  ): BcfVersioned<BcfResourceMap[K]> {
    const raw = input as unknown as Record<string, unknown>;
    assertId(raw.id);
    const projectId =
      kind === "project"
        ? (raw.id as string)
        : typeof raw.projectId === "string"
          ? raw.projectId
          : undefined;
    const principal = this.#authorize(
      context,
      "bcf:write",
      projectId,
      kind === "project",
    );
    if (this.#map(kind).has(raw.id))
      fail("conflict", `${kind} '${raw.id}' already exists`, 409);
    this.#validateRelations(kind, raw);
    const timestamp = this.#now();
    let value = {
      ...clone(input),
      createdAt: timestamp,
      updatedAt: timestamp,
    } as unknown as BcfResourceMap[K];
    if (kind === "document") {
      const document = value as BcfDocument;
      if (
        !(document.content instanceof Uint8Array) ||
        document.content.byteLength > BCF_SERVICE_LIMITS.maxDocumentBytes
      )
        fail(
          "invalid",
          "Document content is invalid or exceeds the byte limit",
          400,
        );
      const digest = contentHash(document.content);
      const existing = this.#documentBlobs.get(digest);
      if (!existing)
        this.#documentBlobs.set(digest, new Uint8Array(document.content));
      value = {
        ...document,
        contentHash: digest,
        content: new Uint8Array(existing ?? document.content),
      } as BcfResourceMap[K];
    }
    this.#validate(kind, value);
    this.#map(kind).set(value.id, clone(value));
    const versioned = { value: clone(value), etag: etag(value) };
    const event: Extract<BcfEvent, { type: "resource.created" }> = {
      type: "resource.created",
      kind,
      id: value.id,
      ...(projectId ? { projectId } : {}),
      actorId: principal.userId,
      etag: versioned.etag,
    };
    this.#emit(event);
    if (kind === "topic")
      this.#assign(value as BcfTopic, event, principal.userId);
    return versioned;
  }

  update<K extends BcfResourceKind>(
    kind: K,
    id: string,
    patch: Partial<BcfResourceMap[K]>,
    ifMatch: string | undefined,
    context: BcfRequestContext,
  ): BcfVersioned<BcfResourceMap[K]> {
    assertId(id);
    const current = this.#map(kind).get(id);
    if (!current) fail("not-found", `${kind} '${id}' was not found`, 404);
    const principal = this.#authorize(
      context,
      "bcf:write",
      projectOf(current) ?? (kind === "project" ? id : undefined),
    );
    if (!ifMatch)
      fail("precondition-required", "If-Match ETag is required", 428);
    const currentVersion = { value: clone(current), etag: etag(current) };
    if (ifMatch !== currentVersion.etag)
      fail(
        "precondition-failed",
        "ETag does not match the current resource",
        412,
        false,
        currentVersion,
      );
    const forbidden = [
      "id",
      "projectId",
      "topicId",
      "createdAt",
      "contentHash",
    ];
    if (
      forbidden.some(
        (key) =>
          key in patch &&
          (patch as Record<string, unknown>)[key] !==
            (current as unknown as Record<string, unknown>)[key],
      )
    )
      fail("invalid", "Immutable resource identity cannot be changed", 400);
    let value = {
      ...clone(current),
      ...clone(patch),
      updatedAt: this.#now(),
    } as BcfResourceMap[K];
    if (kind === "document" && "content" in patch) {
      const document = value as BcfDocument;
      if (
        !(document.content instanceof Uint8Array) ||
        document.content.byteLength > BCF_SERVICE_LIMITS.maxDocumentBytes
      )
        fail(
          "invalid",
          "Document content is invalid or exceeds the byte limit",
          400,
        );
      const digest = contentHash(document.content);
      const existing = this.#documentBlobs.get(digest);
      if (!existing)
        this.#documentBlobs.set(digest, new Uint8Array(document.content));
      value = {
        ...document,
        contentHash: digest,
        content: new Uint8Array(existing ?? document.content),
      } as BcfResourceMap[K];
    }
    this.#validate(kind, value);
    this.#map(kind).set(id, clone(value));
    const versioned = { value: clone(value), etag: etag(value) };
    const event: Extract<BcfEvent, { type: "resource.updated" }> = {
      type: "resource.updated",
      kind,
      id,
      ...(projectOf(value) ? { projectId: projectOf(value)! } : {}),
      actorId: principal.userId,
      etag: versioned.etag,
    };
    this.#emit(event);
    if (kind === "topic")
      this.#assign(value as BcfTopic, event, principal.userId);
    return versioned;
  }

  delete(
    kind: BcfResourceKind,
    id: string,
    ifMatch: string | undefined,
    context: BcfRequestContext,
  ): void {
    const current = this.get(kind, id, context);
    const principal = this.#authorize(
      context,
      "bcf:write",
      projectOf(current.value) ?? (kind === "project" ? id : undefined),
    );
    if (!ifMatch)
      fail("precondition-required", "If-Match ETag is required", 428);
    if (ifMatch !== current.etag)
      fail(
        "precondition-failed",
        "ETag does not match the current resource",
        412,
        false,
        current as BcfVersioned<BcfResource>,
      );
    if (
      kind === "project" &&
      KINDS.some(
        (child) =>
          child !== "project" &&
          child !== "user" &&
          [...this.#map(child).values()].some((item) => projectOf(item) === id),
      )
    )
      fail("conflict", "Project has dependent resources", 409);
    this.#map(kind).delete(id);
    this.#emit({
      type: "resource.deleted",
      kind,
      id,
      ...(projectOf(current.value)
        ? { projectId: projectOf(current.value)! }
        : {}),
      actorId: principal.userId,
    });
  }

  async execute(
    mutation: BcfMutation,
    context: BcfRequestContext,
  ): Promise<BcfVersioned<BcfResource> | undefined> {
    if (this.#mutationResults.has(mutation.id))
      return clone(this.#mutationResults.get(mutation.id));
    let result: BcfVersioned<BcfResource> | undefined;
    if (mutation.operation === "create")
      result = this.create(
        mutation.kind,
        mutation.value,
        context,
      ) as BcfVersioned<BcfResource>;
    else if (mutation.operation === "update")
      result = this.update(
        mutation.kind,
        mutation.resourceId,
        mutation.patch,
        mutation.ifMatch,
        context,
      ) as BcfVersioned<BcfResource>;
    else
      this.delete(
        mutation.kind,
        mutation.resourceId,
        mutation.ifMatch,
        context,
      );
    this.#mutationResults.set(mutation.id, clone(result));
    return result;
  }

  async exportArchive(
    projectId: string,
    context: BcfRequestContext,
  ): Promise<Uint8Array> {
    if (!this.#archive)
      fail("invalid", "Archive fallback adapter is not configured", 501);
    const project = this.get("project", projectId, context).value;
    this.#hooks?.beforeExport?.(projectId);
    const collect = <K extends Exclude<BcfResourceKind, "project" | "user">>(
      kind: K,
    ) =>
      this.list(
        kind,
        context,
        { projectId },
        { limit: BCF_SERVICE_LIMITS.maxPageSize },
      ).items.map((item) => item.value);
    const bytes = new Uint8Array(
      await this.#archive.exportProject({
        id: project.id,
        name: project.name,
        topics: collect("topic"),
        comments: collect("comment"),
        viewpoints: collect("viewpoint"),
        documents: collect("document"),
        extensions: collect("extension"),
      }),
    );
    this.#hooks?.afterExport?.(projectId, new Uint8Array(bytes));
    return bytes;
  }

  async importArchive(
    bytes: Uint8Array,
    context: BcfRequestContext,
  ): Promise<BcfProject> {
    if (!this.#archive)
      fail("invalid", "Archive fallback adapter is not configured", 501);
    this.#hooks?.beforeImport?.(new Uint8Array(bytes));
    const archive = await this.#archive.importProject(new Uint8Array(bytes));
    const project = this.create(
      "project",
      { id: archive.id, name: archive.name },
      context,
    ).value;
    for (const kind of [
      "topic",
      "comment",
      "viewpoint",
      "document",
      "extension",
    ] as const)
      for (const value of archive[`${kind}s`])
        this.create(kind, value as BcfWritable<typeof kind>, context);
    this.#hooks?.afterImport?.(project.id);
    return project;
  }

  #map(kind: BcfResourceKind): Map<string, BcfResource> {
    return this.#resources.get(kind)!;
  }
  #authorize(
    context: BcfRequestContext,
    scope: BcfScope,
    projectId?: string,
    creatingProject = false,
  ): BcfPrincipal {
    const principal = this.#tokens.get(context.accessToken);
    if (!principal)
      fail("unauthenticated", "Access token is missing or invalid", 401);
    const allowedScope =
      principal.scopes.includes("bcf:admin") ||
      principal.scopes.includes(scope);
    if (!allowedScope) fail("forbidden", `Scope '${scope}' is required`, 403);
    if (
      projectId &&
      principal.projectIds !== "*" &&
      !principal.projectIds.includes(projectId) &&
      !creatingProject
    )
      fail("forbidden", "Principal is not authorized for this project", 403);
    return principal;
  }
  #visible(principal: BcfPrincipal, value: BcfResource): boolean {
    const projectId =
      projectOf(value) ??
      ("name" in value &&
      !projectOf(value) &&
      "id" in value &&
      this.#map("project").has(value.id)
        ? value.id
        : undefined);
    return (
      !projectId ||
      principal.projectIds === "*" ||
      principal.projectIds.includes(projectId)
    );
  }
  #validateRelations(
    kind: BcfResourceKind,
    value: Record<string, unknown>,
  ): void {
    if (kind !== "project" && kind !== "user") {
      assertId(value.projectId, "projectId");
      if (!this.#map("project").has(value.projectId))
        fail("not-found", `project '${value.projectId}' was not found`, 404);
    }
    if (kind === "comment" || kind === "viewpoint") {
      assertId(value.topicId, "topicId");
      const topic = this.#map("topic").get(value.topicId);
      if (!topic || projectOf(topic) !== value.projectId)
        fail(
          "not-found",
          `topic '${value.topicId}' was not found in project`,
          404,
        );
    }
  }
  #validate(kind: BcfResourceKind, value: BcfResource): void {
    assertId(value.id);
    if (kind === "project") bounded((value as BcfProject).name, "name");
    if (kind === "topic") {
      const topic = value as BcfTopic;
      bounded(topic.title, "title");
      bounded(topic.description, "description");
      if (!["open", "in-progress", "resolved", "closed"].includes(topic.status))
        fail("invalid", "Invalid topic status", 400);
    }
    if (kind === "comment") bounded((value as BcfComment).text, "text");
    if (kind === "document") {
      bounded((value as BcfDocument).name, "name");
      bounded((value as BcfDocument).mediaType, "mediaType");
    }
    if (kind === "extension") bounded((value as BcfExtension).name, "name");
    if (kind === "user") bounded((value as BcfUser).displayName, "displayName");
  }
  #emit(event: BcfEvent): void {
    for (const listener of this.#listeners) listener(clone(event));
  }
  #assign(
    topic: BcfTopic,
    event: Extract<BcfEvent, { type: "resource.created" | "resource.updated" }>,
    actorId: string,
  ): void {
    if (topic.assignedTo) return;
    for (const rule of this.#assignmentRules) {
      const assigneeId = rule(clone(topic), clone(event));
      if (!assigneeId) continue;
      assertId(assigneeId, "assigneeId");
      const assigned = {
        ...topic,
        assignedTo: assigneeId,
        updatedAt: this.#now(),
      };
      this.#map("topic").set(topic.id, assigned);
      this.#emit({
        type: "topic.assigned",
        topicId: topic.id,
        projectId: topic.projectId,
        assigneeId,
        actorId,
      });
      return;
    }
  }
}

export class BcfOfflineMutationQueue {
  readonly #queue: BcfMutation[] = [];
  readonly #completed = new Map<string, BcfMutationResult>();
  readonly #conflicts: BcfMutationResult[] = [];
  #online = true;
  constructor(
    readonly transport: BcfMutationTransport,
    readonly context: BcfRequestContext,
    readonly options: {
      maxQueue?: number;
      retryBudget?: number;
      onEvent?: BcfEventListener;
    } = {},
  ) {}
  setOnline(online: boolean): void {
    this.#online = online;
  }
  get pending(): readonly BcfMutation[] {
    return clone(this.#queue);
  }
  get conflicts(): readonly BcfMutationResult[] {
    return this.#conflicts.map(cloneMutationResult);
  }
  enqueue(mutation: BcfMutation): BcfMutationResult | undefined {
    assertId(mutation.id, "mutation id");
    const completed = this.#completed.get(mutation.id);
    if (completed)
      return { ...cloneMutationResult(completed), state: "deduplicated" };
    if (this.#queue.some((item) => item.id === mutation.id))
      return { mutationId: mutation.id, state: "deduplicated" };
    if (
      this.#queue.length >=
      (this.options.maxQueue ?? BCF_SERVICE_LIMITS.maxQueue)
    )
      fail("queue-full", "Offline mutation queue is full", 429);
    this.#queue.push(clone(mutation));
    return undefined;
  }
  async flush(): Promise<readonly BcfMutationResult[]> {
    if (!this.#online) return [];
    const results: BcfMutationResult[] = [];
    while (this.#queue.length) {
      const mutation = this.#queue[0];
      let attempts = 0;
      let result: BcfMutationResult | undefined;
      while (!result) {
        try {
          const resource = await this.transport.execute(
            clone(mutation),
            this.context,
          );
          result = {
            mutationId: mutation.id,
            state: "applied",
            ...(resource ? { resource } : {}),
          };
        } catch (error) {
          const failure =
            error instanceof BcfServiceError
              ? error
              : new BcfServiceError(
                  "transient",
                  "Mutation transport failed",
                  503,
                  true,
                );
          if (
            failure.code === "precondition-failed" ||
            failure.code === "conflict"
          ) {
            result = {
              mutationId: mutation.id,
              state: "conflict",
              error: failure,
            };
            this.#conflicts.push(result);
            const resourceId =
              mutation.operation === "create"
                ? mutation.value.id
                : mutation.resourceId;
            this.options.onEvent?.({
              type: "queue.conflict",
              mutationId: mutation.id,
              kind: mutation.kind,
              resourceId,
            });
          } else if (
            failure.retryable &&
            attempts <
              (this.options.retryBudget ?? BCF_SERVICE_LIMITS.retryBudget)
          )
            attempts += 1;
          else
            result = {
              mutationId: mutation.id,
              state: "failed",
              error: failure,
            };
        }
      }
      this.#queue.shift();
      this.#completed.set(mutation.id, result);
      results.push(cloneMutationResult(result));
      if (result.state === "failed" && result.error?.code === "offline") break;
    }
    return results;
  }
  resolveConflict(mutationId: string, replacement?: BcfMutation): void {
    const index = this.#conflicts.findIndex(
      (item) => item.mutationId === mutationId,
    );
    if (index < 0)
      fail("not-found", `Conflict '${mutationId}' was not found`, 404);
    this.#conflicts.splice(index, 1);
    this.#completed.delete(mutationId);
    if (replacement) this.enqueue(replacement);
  }
}

export function createBcfArchiveFallbackAdapter(
  exportProject: BcfArchiveAdapter["exportProject"],
  importProject: BcfArchiveAdapter["importProject"],
): BcfArchiveAdapter {
  return { exportProject, importProject };
}
