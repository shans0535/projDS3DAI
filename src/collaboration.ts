import type {
  CoordinationIssue,
  CoordinationIssueEvent,
  Project,
} from "./model";

export const PROJECT_PACKAGE_SCHEMA_VERSION = 1 as const;
export const MAX_PACKAGE_DOCUMENTS = 256;
export const MAX_DOCUMENT_NAME_LENGTH = 160;
export const MAX_MEDIA_TYPE_LENGTH = 127;
export const MAX_DOCUMENT_SIZE = 512 * 1024 * 1024;
export const MAX_MANIFEST_JSON_BYTES = 2 * 1024 * 1024;
export const MAX_ACTOR_LENGTH = 160;
export const MAX_ORGANIZATION_LENGTH = 160;

export type CollaborationRole = "author" | "coordinator" | "reviewer";
export type IssueStatus = CoordinationIssue["status"];
export type ProjectPackageDocument = {
  id: string;
  name: string;
  mediaType: string;
  sha256: string;
  size: number;
};
export type ProjectPackageManifest = {
  schemaVersion: typeof PROJECT_PACKAGE_SCHEMA_VERSION;
  projectId: string;
  projectRevision: string;
  author: string;
  organization: string;
  createdAt: string;
  documents: ProjectPackageDocument[];
  coordination: {
    issues: CoordinationIssue[];
    events: CoordinationIssueEvent[];
  };
};
export type PackageDocumentInput = {
  id: string;
  name: string;
  mediaType: string;
  bytes: Uint8Array;
};
export type ManifestIdentity = { author: string; organization: string };
export type ManifestImportBinding = {
  projectId: string;
  projectRevision?: string;
};

const TRANSITIONS: Record<
  CollaborationRole,
  Partial<Record<IssueStatus, readonly IssueStatus[]>>
> = {
  author: {
    open: ["in-progress"],
    "in-progress": ["open", "resolved"],
    resolved: ["in-progress"],
  },
  coordinator: {
    open: ["in-progress", "closed"],
    "in-progress": ["open", "resolved", "closed"],
    resolved: ["in-progress", "closed"],
    closed: ["open"],
  },
  reviewer: { resolved: ["in-progress", "closed"], closed: ["open"] },
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const nonEmptyBounded = (value: unknown, maximum: number) =>
  typeof value === "string" &&
  value.trim() === value &&
  value.length > 0 &&
  value.length <= maximum;
const isIsoDate = (value: unknown) =>
  typeof value === "string" && Number.isFinite(Date.parse(value));
const isSha256 = (value: unknown) =>
  typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const deepFreeze = <T>(value: T): Readonly<T> => {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value as Record<string, unknown>).forEach(deepFreeze);
  }
  return value;
};
const cloneFrozen = <T>(value: T): Readonly<T> =>
  deepFreeze(structuredClone(value));

export function isIssueTransitionAllowed(
  role: CollaborationRole,
  from: IssueStatus,
  to: IssueStatus,
): boolean {
  return from !== to && (TRANSITIONS[role][from]?.includes(to) ?? false);
}

export type IssueTransitionResult =
  | { ok: true; issue: CoordinationIssue; event: CoordinationIssueEvent }
  | { ok: false; error: string };

export function transitionIssue(
  issue: CoordinationIssue,
  to: IssueStatus,
  role: CollaborationRole,
  actor: string,
  options: { at?: string; eventId?: string } = {},
): IssueTransitionResult {
  if (!nonEmptyBounded(actor, MAX_ACTOR_LENGTH))
    return { ok: false, error: "Actor is required and must be bounded" };
  if (!isIssueTransitionAllowed(role, issue.status, to))
    return {
      ok: false,
      error: `${role} cannot transition ${issue.status} to ${to}`,
    };
  const at = options.at ?? new Date().toISOString();
  if (!isIsoDate(at))
    return { ok: false, error: "Event date must be an ISO date-time" };
  const revision = (issue.revision ?? 0) + 1;
  const event: CoordinationIssueEvent = {
    id: options.eventId ?? crypto.randomUUID(),
    issueId: issue.id,
    revision,
    type: "status-transition",
    fromStatus: issue.status,
    toStatus: to,
    role,
    actor,
    createdAt: at,
  };
  return {
    ok: true,
    event,
    issue: {
      ...issue,
      status: to,
      revision,
      updatedAt: at,
      events: [...(issue.events ?? []), event],
    },
  };
}

async function sha256(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
  return [...new Uint8Array(digest)]
    .map((value) => value.toString(16).padStart(2, "0"))
    .join("");
}

export async function createProjectPackageManifest(
  project: Project,
  identity: ManifestIdentity,
  documents: PackageDocumentInput[],
  options: { createdAt?: string } = {},
): Promise<Readonly<ProjectPackageManifest>> {
  if (documents.length > MAX_PACKAGE_DOCUMENTS)
    throw new Error(`Package exceeds ${MAX_PACKAGE_DOCUMENTS} documents`);
  const entries = await Promise.all(
    documents.map(async (document) => {
      validateDocumentInput(document);
      return {
        id: document.id,
        name: document.name,
        mediaType: document.mediaType,
        size: document.bytes.byteLength,
        sha256: await sha256(document.bytes),
      };
    }),
  );
  const createdAt = options.createdAt ?? new Date().toISOString();
  const manifest: ProjectPackageManifest = {
    schemaVersion: PROJECT_PACKAGE_SCHEMA_VERSION,
    projectId: project.id,
    projectRevision: project.updatedAt,
    author: identity.author,
    organization: identity.organization,
    createdAt,
    documents: entries,
    coordination: {
      issues: structuredClone(project.coordinationIssues),
      events: project.coordinationIssues.flatMap((issue) =>
        structuredClone(issue.events ?? []),
      ),
    },
  };
  const errors = validateProjectPackageManifest(manifest, {
    projectId: project.id,
    projectRevision: project.updatedAt,
  });
  if (errors.length) throw new Error(errors.join("; "));
  return cloneFrozen(manifest);
}

function validateDocumentInput(document: PackageDocumentInput): void {
  if (!nonEmptyBounded(document.id, 128))
    throw new Error("Document id is required and must be bounded");
  if (
    !nonEmptyBounded(document.name, MAX_DOCUMENT_NAME_LENGTH) ||
    /[\\/:*?"<>|\u0000-\u001f]/.test(document.name)
  )
    throw new Error("Document name is invalid");
  if (
    !nonEmptyBounded(document.mediaType, MAX_MEDIA_TYPE_LENGTH) ||
    !/^[\w!#$&^_.+-]+\/[\w!#$&^_.+-]+$/.test(document.mediaType)
  )
    throw new Error("Document media type is invalid");
  if (
    !(document.bytes instanceof Uint8Array) ||
    document.bytes.byteLength > MAX_DOCUMENT_SIZE
  )
    throw new Error(`Document exceeds ${MAX_DOCUMENT_SIZE} bytes`);
}

export function validateProjectPackageManifest(
  value: unknown,
  binding?: ManifestImportBinding,
): string[] {
  const errors: string[] = [];
  if (!isRecord(value)) return ["Manifest must be an object"];
  if (value.schemaVersion !== PROJECT_PACKAGE_SCHEMA_VERSION)
    errors.push("Unsupported manifest schema version");
  if (!nonEmptyBounded(value.projectId, 128))
    errors.push("Project id is invalid");
  if (!isIsoDate(value.projectRevision))
    errors.push("Project revision must be an ISO date-time");
  if (!nonEmptyBounded(value.author, MAX_ACTOR_LENGTH))
    errors.push("Author is invalid");
  if (!nonEmptyBounded(value.organization, MAX_ORGANIZATION_LENGTH))
    errors.push("Organization is invalid");
  if (!isIsoDate(value.createdAt))
    errors.push("Created date must be an ISO date-time");
  if (binding && value.projectId !== binding.projectId)
    errors.push("Manifest belongs to a different project");
  if (
    binding?.projectRevision &&
    value.projectRevision !== binding.projectRevision
  )
    errors.push("Manifest belongs to a different project revision");
  if (
    !Array.isArray(value.documents) ||
    value.documents.length > MAX_PACKAGE_DOCUMENTS
  )
    errors.push("Documents must be a bounded array");
  else {
    const ids = new Set<string>();
    value.documents.forEach((entry, index) => {
      if (!isRecord(entry))
        return errors.push(`Document ${index} must be an object`);
      if (!nonEmptyBounded(entry.id, 128) || ids.has(entry.id as string))
        errors.push(`Document ${index} id is invalid or duplicated`);
      else ids.add(entry.id as string);
      if (
        !nonEmptyBounded(entry.name, MAX_DOCUMENT_NAME_LENGTH) ||
        /[\\/:*?"<>|\u0000-\u001f]/.test(String(entry.name))
      )
        errors.push(`Document ${index} name is invalid`);
      if (
        !nonEmptyBounded(entry.mediaType, MAX_MEDIA_TYPE_LENGTH) ||
        !/^[\w!#$&^_.+-]+\/[\w!#$&^_.+-]+$/.test(String(entry.mediaType))
      )
        errors.push(`Document ${index} media type is invalid`);
      if (!isSha256(entry.sha256))
        errors.push(`Document ${index} checksum is invalid`);
      if (
        !Number.isSafeInteger(entry.size) ||
        Number(entry.size) < 0 ||
        Number(entry.size) > MAX_DOCUMENT_SIZE
      )
        errors.push(`Document ${index} size is invalid`);
    });
  }
  if (
    !isRecord(value.coordination) ||
    !Array.isArray(value.coordination.issues) ||
    !Array.isArray(value.coordination.events)
  )
    errors.push("Coordination snapshot and events are required");
  else
    validateCoordination(
      value.coordination.issues,
      value.coordination.events,
      errors,
    );
  return errors;
}

function validateCoordination(
  issues: unknown[],
  events: unknown[],
  errors: string[],
): void {
  const issueIds = new Set<string>();
  const issueRevisions = new Map<string, number>();
  issues.forEach((item, index) => {
    if (
      !isRecord(item) ||
      !nonEmptyBounded(item.id, 128) ||
      issueIds.has(item.id as string)
    )
      errors.push(`Coordination issue ${index} id is invalid or duplicated`);
    else issueIds.add(item.id as string);
    if (
      !isRecord(item) ||
      !Number.isInteger(item.revision) ||
      Number(item.revision) < 0
    )
      errors.push(`Coordination issue ${index} revision is invalid`);
    else issueRevisions.set(String(item.id), Number(item.revision));
  });
  const eventIds = new Set<string>();
  const revisions = new Map<string, number[]>();
  events.forEach((item, index) => {
    if (
      !isRecord(item) ||
      !nonEmptyBounded(item.id, 128) ||
      eventIds.has(item.id as string)
    )
      errors.push(`Coordination event ${index} id is invalid or duplicated`);
    else eventIds.add(item.id as string);
    const valid =
      isRecord(item) &&
      issueIds.has(String(item.issueId)) &&
      Number.isInteger(item.revision) &&
      Number(item.revision) >= 1 &&
      item.type === "status-transition" &&
      ["open", "in-progress", "resolved", "closed"].includes(
        String(item.fromStatus),
      ) &&
      ["open", "in-progress", "resolved", "closed"].includes(
        String(item.toStatus),
      ) &&
      ["author", "coordinator", "reviewer"].includes(String(item.role)) &&
      nonEmptyBounded(item.actor, MAX_ACTOR_LENGTH) &&
      isIsoDate(item.createdAt);
    if (!valid) errors.push(`Coordination event ${index} metadata is invalid`);
    else
      revisions.set(String(item.issueId), [
        ...(revisions.get(String(item.issueId)) ?? []),
        Number(item.revision),
      ]);
  });
  issueRevisions.forEach((revision, issueId) => {
    const actual = (revisions.get(issueId) ?? []).sort((a, b) => a - b);
    if (
      actual.length !== revision ||
      actual.some((value, index) => value !== index + 1)
    )
      errors.push(
        `Coordination issue ${issueId} event revisions are incomplete`,
      );
  });
}

export function exportProjectPackageManifest(
  manifest: ProjectPackageManifest,
): string {
  const errors = validateProjectPackageManifest(manifest);
  if (errors.length) throw new Error(errors.join("; "));
  return JSON.stringify(manifest, null, 2);
}

export function importProjectPackageManifest(
  json: string,
  binding: ManifestImportBinding,
): Readonly<ProjectPackageManifest> {
  if (new TextEncoder().encode(json).byteLength > MAX_MANIFEST_JSON_BYTES)
    throw new Error("Manifest JSON exceeds size limit");
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    throw new Error("Manifest is not valid JSON");
  }
  const errors = validateProjectPackageManifest(value, binding);
  if (errors.length) throw new Error(errors.join("; "));
  return cloneFrozen(value as ProjectPackageManifest);
}
