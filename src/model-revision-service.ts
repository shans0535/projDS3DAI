import { durableSha256, type DurableCdeProvider } from "./cde-durable";

export const MODEL_REVISION_SCHEMA = 1 as const;
export type DeltaKind =
  | "entity"
  | "property"
  | "geometry"
  | "placement"
  | "relationship"
  | "classification";
export interface ModelEntityState {
  id: string;
  properties?: Readonly<Record<string, unknown>>;
  geometryHash?: string;
  placement?: ReadonlyArray<number>;
  relationships?: ReadonlyArray<string>;
  classifications?: ReadonlyArray<string>;
}
export interface ModelSnapshot {
  schemaVersion: typeof MODEL_REVISION_SCHEMA;
  entities: ReadonlyArray<ModelEntityState>;
  spatialIndexReference?: string;
}
export interface ModelRevision {
  hash: string;
  parentHashes: ReadonlyArray<string>;
  snapshotHash: string;
  authorId: string;
  createdAt: string;
  message: string;
}
export interface ModelDelta {
  entityId: string;
  kind: DeltaKind;
  before?: unknown;
  after?: unknown;
}
export type ConflictClass =
  | "entity-delete-update"
  | "property"
  | "geometry"
  | "placement"
  | "relationship"
  | "classification";
export interface MergeConflict {
  id: string;
  entityId: string;
  class: ConflictClass;
  base?: unknown;
  left?: unknown;
  right?: unknown;
  safeRule?: "identical" | "disjoint-property" | "set-union";
}
export interface MergeReviewDecision {
  conflictId: string;
  reviewerId: string;
  decision: "left" | "right" | "base";
  decidedAt: string;
}
export interface MergeResult {
  snapshot?: ModelSnapshot;
  conflicts: ReadonlyArray<MergeConflict>;
  requiresReview: boolean;
}
export type ModelRole = "reader" | "contributor" | "reviewer" | "administrator";
export type ModelAction =
  "read" | "commit" | "merge" | "lock" | "retain" | "backup" | "restore";
export interface ModelAuthorizationProvider {
  authorize(
    actorId: string,
    role: ModelRole,
    action: ModelAction,
    resource: string,
  ): Promise<boolean>;
}
export interface ModelAuditEvent {
  actorId: string;
  action: ModelAction;
  resource: string;
  timestamp: string;
  detailsHash: string;
}
export interface ModelAuditProvider {
  append(event: ModelAuditEvent): Promise<void>;
}
export interface ModelLockProvider {
  acquire(
    resource: string,
    actorId: string,
    expiresAt: string,
  ): Promise<string>;
  release(token: string, actorId: string): Promise<void>;
}
export interface ModelRetentionProvider {
  retain(hash: string, until: string, reason: string): Promise<void>;
  purgeEligible(asOf: string): Promise<ReadonlyArray<string>>;
}
export interface ModelBackupRestoreProvider {
  backup(
    id: string,
    revisionHashes: ReadonlyArray<string>,
  ): Promise<{ manifestHash: string }>;
  restore(
    id: string,
    expectedManifestHash: string,
  ): Promise<ReadonlyArray<string>>;
}
export interface SpatialIndexProvider {
  publish(
    snapshotHash: string,
    entries: ReadonlyArray<{
      entityId: string;
      bounds: readonly [number, number, number, number, number, number];
    }>,
  ): Promise<string>;
  query(
    reference: string,
    bounds: readonly [number, number, number, number, number, number],
  ): Promise<ReadonlyArray<string>>;
}
export interface ProductionModelProvider {
  readonly hostedOperationsExternal: true;
  readonly database: "postgresql-compatible";
  readonly objectStore: "content-addressed";
  readonly queue: "durable";
  readonly authorization: ModelAuthorizationProvider;
  readonly audit: ModelAuditProvider;
  readonly locks: ModelLockProvider;
  readonly retention: ModelRetentionProvider;
  readonly backupRestore: ModelBackupRestoreProvider;
  readonly spatialIndex: SpatialIndexProvider;
  putImmutable(hash: string, bytes: Uint8Array): Promise<void>;
  getImmutable(hash: string): Promise<Uint8Array | undefined>;
}
export class ModelRevisionError extends Error {
  constructor(
    readonly code:
      | "invalid"
      | "integrity"
      | "incompatible"
      | "not-found"
      | "conflict"
      | "forbidden",
    message: string,
  ) {
    super(message);
    this.name = "ModelRevisionError";
  }
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();
function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort()
      .filter((key) => record[key] !== undefined)
      .map((key) => `${JSON.stringify(key)}:${stable(record[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}
async function hash(value: unknown): Promise<string> {
  return durableSha256(stable(value));
}
function canonicalSnapshot(snapshot: ModelSnapshot): ModelSnapshot {
  if (snapshot.schemaVersion !== MODEL_REVISION_SCHEMA)
    throw new ModelRevisionError(
      "incompatible",
      "Unsupported model snapshot schema",
    );
  const ids = new Set<string>();
  const entities = snapshot.entities
    .map((entity) => {
      if (!entity.id || ids.has(entity.id))
        throw new ModelRevisionError(
          "invalid",
          "Entity IDs must be unique and non-empty",
        );
      ids.add(entity.id);
      return {
        ...structuredClone(entity),
        relationships: entity.relationships && [...entity.relationships].sort(),
        classifications:
          entity.classifications && [...entity.classifications].sort(),
      };
    })
    .sort((a, b) => a.id.localeCompare(b.id));
  return {
    schemaVersion: MODEL_REVISION_SCHEMA,
    entities,
    ...(snapshot.spatialIndexReference
      ? { spatialIndexReference: snapshot.spatialIndexReference }
      : {}),
  };
}
function equal(a: unknown, b: unknown): boolean {
  return stable(a) === stable(b);
}
function byId(snapshot: ModelSnapshot): Map<string, ModelEntityState> {
  return new Map(snapshot.entities.map((entity) => [entity.id, entity]));
}

export async function snapshotAddress(
  snapshot: ModelSnapshot,
): Promise<string> {
  return hash(canonicalSnapshot(snapshot));
}
export async function computeModelDelta(
  before: ModelSnapshot,
  after: ModelSnapshot,
): Promise<ReadonlyArray<ModelDelta>> {
  const left = byId(canonicalSnapshot(before));
  const right = byId(canonicalSnapshot(after));
  const result: ModelDelta[] = [];
  for (const id of [...new Set([...left.keys(), ...right.keys()])].sort()) {
    const a = left.get(id);
    const b = right.get(id);
    if (!a || !b) {
      result.push({
        entityId: id,
        kind: "entity",
        ...(a ? { before: a } : {}),
        ...(b ? { after: b } : {}),
      });
      continue;
    }
    const fields: ReadonlyArray<[DeltaKind, keyof ModelEntityState]> = [
      ["property", "properties"],
      ["geometry", "geometryHash"],
      ["placement", "placement"],
      ["relationship", "relationships"],
      ["classification", "classifications"],
    ];
    for (const [kind, field] of fields)
      if (!equal(a[field], b[field]))
        result.push({ entityId: id, kind, before: a[field], after: b[field] });
  }
  return result;
}

export async function mergeSnapshots(
  base: ModelSnapshot,
  left: ModelSnapshot,
  right: ModelSnapshot,
  decisions: ReadonlyArray<MergeReviewDecision> = [],
): Promise<MergeResult> {
  const b = byId(canonicalSnapshot(base));
  const l = byId(canonicalSnapshot(left));
  const r = byId(canonicalSnapshot(right));
  const entities: ModelEntityState[] = [];
  const conflicts: MergeConflict[] = [];
  for (const id of [
    ...new Set([...b.keys(), ...l.keys(), ...r.keys()]),
  ].sort()) {
    const original = b.get(id);
    const a = l.get(id);
    const c = r.get(id);
    if (equal(a, c)) {
      if (a) entities.push(a);
      continue;
    }
    if (equal(original, a)) {
      if (c) entities.push(c);
      continue;
    }
    if (equal(original, c)) {
      if (a) entities.push(a);
      continue;
    }
    if (!a || !c) {
      conflicts.push({
        id: `${id}:entity-delete-update`,
        entityId: id,
        class: "entity-delete-update",
        base: original,
        left: a,
        right: c,
      });
      continue;
    }
    const merged: ModelEntityState = { id };
    const fields: ReadonlyArray<[ConflictClass, keyof ModelEntityState]> = [
      ["property", "properties"],
      ["geometry", "geometryHash"],
      ["placement", "placement"],
      ["relationship", "relationships"],
      ["classification", "classifications"],
    ];
    for (const [kind, field] of fields) {
      const av = a[field];
      const cv = c[field];
      const ov = original?.[field];
      if (equal(av, cv)) Object.assign(merged, { [field]: av });
      else if (equal(av, ov)) Object.assign(merged, { [field]: cv });
      else if (equal(cv, ov)) Object.assign(merged, { [field]: av });
      else if (
        kind === "property" &&
        av &&
        cv &&
        typeof av === "object" &&
        typeof cv === "object"
      ) {
        const ao = av as Record<string, unknown>;
        const co = cv as Record<string, unknown>;
        const bo = (ov && typeof ov === "object" ? ov : {}) as Record<
          string,
          unknown
        >;
        const keys = new Set([
          ...Object.keys(bo),
          ...Object.keys(ao),
          ...Object.keys(co),
        ]);
        const collision = [...keys].some(
          (key) =>
            !equal(ao[key], bo[key]) &&
            !equal(co[key], bo[key]) &&
            !equal(ao[key], co[key]),
        );
        if (!collision) {
          const combined: Record<string, unknown> = {};
          for (const key of keys) {
            const value = !equal(co[key], bo[key]) ? co[key] : ao[key];
            if (value !== undefined) combined[key] = value;
          }
          Object.assign(merged, { [field]: combined });
        } else
          conflicts.push({
            id: `${id}:${kind}`,
            entityId: id,
            class: kind,
            base: ov,
            left: av,
            right: cv,
            safeRule: "disjoint-property",
          });
      } else
        conflicts.push({
          id: `${id}:${kind}`,
          entityId: id,
          class: kind,
          base: ov,
          left: av,
          right: cv,
        });
    }
    entities.push(merged);
  }
  const decisionMap = new Map(
    decisions.map((decision) => [decision.conflictId, decision]),
  );
  const unresolved = conflicts.filter(
    (conflict) => !decisionMap.has(conflict.id),
  );
  if (unresolved.length) return { conflicts, requiresReview: true };
  for (const conflict of conflicts) {
    const entity = entities.find((item) => item.id === conflict.entityId);
    const selected = decisionMap.get(conflict.id)!.decision;
    const value =
      selected === "left"
        ? conflict.left
        : selected === "right"
          ? conflict.right
          : conflict.base;
    if (conflict.class === "entity-delete-update") {
      const index = entities.findIndex((item) => item.id === conflict.entityId);
      if (index >= 0) entities.splice(index, 1);
      if (value) entities.push(value as ModelEntityState);
    } else if (entity)
      Object.assign(entity, {
        [conflict.class === "property"
          ? "properties"
          : `${conflict.class}${conflict.class === "geometry" ? "Hash" : conflict.class === "relationship" ? "s" : conflict.class === "classification" ? "s" : ""}`]:
          value,
      });
  }
  return {
    snapshot: canonicalSnapshot({
      schemaVersion: MODEL_REVISION_SCHEMA,
      entities,
    }),
    conflicts,
    requiresReview: false,
  };
}

export class LocalModelRevisionAdapter {
  constructor(private readonly cde: DurableCdeProvider) {}
  async writeSnapshot(
    snapshot: ModelSnapshot,
    requestId: string,
    signal = new AbortController().signal,
  ): Promise<string> {
    const canonical = canonicalSnapshot(snapshot);
    const bytes = encoder.encode(stable(canonical));
    const digest = await durableSha256(bytes);
    await this.cde.putObject(
      {
        protocol: "formai.cde-durable/1",
        requestId,
        key: `model/snapshots/${digest}`,
        bytes,
        sha256: digest,
      },
      signal,
    );
    return digest;
  }
  async readSnapshot(
    digest: string,
    signal = new AbortController().signal,
  ): Promise<ModelSnapshot> {
    const bytes = await this.cde.getObject(`model/snapshots/${digest}`, signal);
    if (!bytes) throw new ModelRevisionError("not-found", "Snapshot not found");
    if ((await durableSha256(bytes)) !== digest)
      throw new ModelRevisionError(
        "integrity",
        "Snapshot content hash mismatch",
      );
    let parsed: unknown;
    try {
      parsed = JSON.parse(decoder.decode(bytes));
    } catch {
      throw new ModelRevisionError("integrity", "Snapshot is not valid JSON");
    }
    return canonicalSnapshot(parsed as ModelSnapshot);
  }
  async createRevision(
    snapshot: ModelSnapshot,
    input: Omit<ModelRevision, "hash" | "snapshotHash">,
  ): Promise<ModelRevision> {
    const snapshotHash = await snapshotAddress(snapshot);
    const payload = {
      ...input,
      parentHashes: [...input.parentHashes].sort(),
      snapshotHash,
    };
    return { ...payload, hash: await hash(payload) };
  }
}

export function migrateModelSnapshot(raw: unknown): ModelSnapshot {
  if (!raw || typeof raw !== "object")
    throw new ModelRevisionError("invalid", "Invalid snapshot");
  const source = raw as {
    schemaVersion?: number;
    entities?: ReadonlyArray<ModelEntityState>;
  };
  if (source.schemaVersion !== MODEL_REVISION_SCHEMA)
    throw new ModelRevisionError(
      "incompatible",
      "No migration exists for this snapshot schema",
    );
  return canonicalSnapshot(source as ModelSnapshot);
}
