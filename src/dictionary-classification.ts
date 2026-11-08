export const DICTIONARY_PROTOCOL = "formai.dictionary/1" as const;
export const DICTIONARY_SNAPSHOT_SCHEMA = 1 as const;

export type DictionaryStatus = "active" | "deprecated";
export interface DictionaryProvenance {
  uri: string;
  version: string;
  language: string;
  retrievedAt: string;
  responseHash: string;
}
export interface DictionaryConcept {
  code: string;
  name: string;
  description?: string;
  status: DictionaryStatus;
  replacedBy?: string;
  properties: ReadonlyArray<{
    code: string;
    name: string;
    dataType: "string" | "number" | "boolean";
    unit?: string;
    required?: boolean;
  }>;
}
export interface DictionaryPage {
  concepts: ReadonlyArray<DictionaryConcept>;
  nextCursor?: string;
  provenance: DictionaryProvenance;
}
export interface DictionaryQuery {
  dictionaryUri: string;
  version: string;
  language: string;
  search?: string;
  cursor?: string;
  pageSize: number;
}
export interface DictionaryProvider {
  readonly id: string;
  readonly hostedOperationsExternal: boolean;
  fetchPage(
    query: DictionaryQuery,
    signal: AbortSignal,
  ): Promise<DictionaryPage>;
}
export interface BsddAdapterContract extends DictionaryProvider {
  readonly id: "buildingSMART-bSDD";
  readonly access: "documented-public-api" | "licensed-api";
  readonly hostedOperationsExternal: true;
}
export interface DictionarySnapshot {
  schemaVersion: typeof DICTIONARY_SNAPSHOT_SCHEMA;
  query: Omit<DictionaryQuery, "cursor">;
  concepts: ReadonlyArray<DictionaryConcept>;
  provenance: DictionaryProvenance;
  snapshotHash: string;
}
export interface ClassificationAssignment {
  entityId: string;
  code: string;
  dictionaryUri: string;
  version: string;
  language: string;
  assignedAt: string;
  snapshotHash: string;
}
export interface MigrationDiagnostic {
  entityId: string;
  code: "deprecated" | "removed" | "replacement-missing";
  message: string;
  replacement?: string;
}
export interface AssignmentMigration {
  migrated: ReadonlyArray<ClassificationAssignment>;
  diagnostics: ReadonlyArray<MigrationDiagnostic>;
}
export interface IfcPropertyTemplate {
  templateId: string;
  name: string;
  dataType: DictionaryConcept["properties"][number]["dataType"];
  unit?: string;
  dictionaryUri: string;
  dictionaryVersion: string;
}
export interface IdsRequirement {
  classification: { system: string; value: string };
  properties: ReadonlyArray<{
    name: string;
    required: boolean;
    dataType: string;
  }>;
  provenance: DictionaryProvenance;
}

export class DictionaryError extends Error {
  constructor(
    readonly code: "invalid" | "integrity" | "offline" | "incompatible",
    message: string,
  ) {
    super(message);
    this.name = "DictionaryError";
  }
}

const hashPattern = /^[a-f0-9]{64}$/;
const encoder = new TextEncoder();
function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stable(record[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}
export async function dictionaryHash(value: unknown): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    encoder.encode(stable(value)),
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}
function assertQuery(query: Omit<DictionaryQuery, "cursor">): void {
  if (
    !query.dictionaryUri ||
    !query.version ||
    !query.language ||
    !Number.isSafeInteger(query.pageSize) ||
    query.pageSize < 1 ||
    query.pageSize > 1000
  )
    throw new DictionaryError("invalid", "Invalid dictionary query");
  try {
    new URL(query.dictionaryUri);
  } catch {
    throw new DictionaryError("invalid", "Dictionary URI must be absolute");
  }
}
function snapshotPayload(
  snapshot: Omit<DictionarySnapshot, "snapshotHash">,
): unknown {
  return {
    schemaVersion: snapshot.schemaVersion,
    query: snapshot.query,
    concepts: snapshot.concepts,
    provenance: snapshot.provenance,
  };
}

export class DictionaryClassificationService {
  private readonly cache = new Map<string, DictionarySnapshot>();
  constructor(private readonly provider: DictionaryProvider) {
    if (!provider.id)
      throw new DictionaryError("incompatible", "Provider ID is required");
  }

  async load(
    query: Omit<DictionaryQuery, "cursor">,
    options: { offline?: boolean; signal?: AbortSignal } = {},
  ): Promise<DictionarySnapshot> {
    assertQuery(query);
    const key = stable(query);
    const cached = this.cache.get(key);
    if (options.offline) {
      if (!cached)
        throw new DictionaryError(
          "offline",
          "No verified offline snapshot is available",
        );
      return structuredClone(cached);
    }
    const signal = options.signal ?? new AbortController().signal;
    const concepts: DictionaryConcept[] = [];
    let cursor: string | undefined;
    let provenance: DictionaryProvenance | undefined;
    const seen = new Set<string>();
    do {
      if (signal.aborted)
        throw new DictionaryError("invalid", "Dictionary request cancelled");
      const page = await this.provider.fetchPage({ ...query, cursor }, signal);
      if (
        page.provenance.uri !== query.dictionaryUri ||
        page.provenance.version !== query.version ||
        page.provenance.language !== query.language ||
        !hashPattern.test(page.provenance.responseHash)
      )
        throw new DictionaryError(
          "integrity",
          "Provider provenance does not match the pinned query",
        );
      if (provenance && stable(provenance) !== stable(page.provenance))
        throw new DictionaryError(
          "integrity",
          "Pagination provenance changed during retrieval",
        );
      provenance = page.provenance;
      for (const concept of page.concepts) {
        if (!concept.code || seen.has(concept.code))
          throw new DictionaryError(
            "integrity",
            "Duplicate or empty concept code",
          );
        seen.add(concept.code);
        concepts.push(structuredClone(concept));
      }
      if (page.nextCursor === cursor)
        throw new DictionaryError(
          "integrity",
          "Pagination cursor did not advance",
        );
      cursor = page.nextCursor;
    } while (cursor);
    if (!provenance)
      throw new DictionaryError("integrity", "Provider returned no page");
    concepts.sort((left, right) => left.code.localeCompare(right.code));
    const payload = {
      schemaVersion: DICTIONARY_SNAPSHOT_SCHEMA,
      query: { ...query },
      concepts,
      provenance,
    } as const;
    const snapshot: DictionarySnapshot = {
      ...payload,
      snapshotHash: await dictionaryHash(
        snapshotPayload(payload as Omit<DictionarySnapshot, "snapshotHash">),
      ),
    };
    this.cache.set(key, snapshot);
    return structuredClone(snapshot);
  }

  async importSnapshot(snapshot: DictionarySnapshot): Promise<void> {
    assertQuery(snapshot.query);
    if (snapshot.schemaVersion !== DICTIONARY_SNAPSHOT_SCHEMA)
      throw new DictionaryError("incompatible", "Unsupported snapshot schema");
    if (
      (await dictionaryHash(snapshotPayload(snapshot))) !==
      snapshot.snapshotHash
    )
      throw new DictionaryError("integrity", "Snapshot hash mismatch");
    this.cache.set(stable(snapshot.query), structuredClone(snapshot));
  }

  assign(
    entityId: string,
    code: string,
    snapshot: DictionarySnapshot,
    assignedAt: string,
  ): ClassificationAssignment {
    if (!entityId || !snapshot.concepts.some((item) => item.code === code))
      throw new DictionaryError(
        "invalid",
        "Assignment concept is not in the pinned snapshot",
      );
    return {
      entityId,
      code,
      dictionaryUri: snapshot.provenance.uri,
      version: snapshot.provenance.version,
      language: snapshot.provenance.language,
      assignedAt,
      snapshotHash: snapshot.snapshotHash,
    };
  }

  migrate(
    assignments: ReadonlyArray<ClassificationAssignment>,
    from: DictionarySnapshot,
    to: DictionarySnapshot,
  ): AssignmentMigration {
    const target = new Map(
      to.concepts.map((concept) => [concept.code, concept]),
    );
    const source = new Map(
      from.concepts.map((concept) => [concept.code, concept]),
    );
    const migrated: ClassificationAssignment[] = [];
    const diagnostics: MigrationDiagnostic[] = [];
    for (const assignment of assignments) {
      if (assignment.snapshotHash !== from.snapshotHash)
        throw new DictionaryError(
          "integrity",
          "Assignment is not bound to the source snapshot",
        );
      const old = source.get(assignment.code);
      const direct = target.get(assignment.code);
      const replacement = old?.replacedBy
        ? target.get(old.replacedBy)
        : undefined;
      const selected = direct?.status === "active" ? direct : replacement;
      if (old?.status === "deprecated" || direct?.status === "deprecated")
        diagnostics.push({
          entityId: assignment.entityId,
          code: "deprecated",
          message: `Classification ${assignment.code} is deprecated`,
          replacement: old?.replacedBy ?? direct?.replacedBy,
        });
      if (!direct && !old?.replacedBy)
        diagnostics.push({
          entityId: assignment.entityId,
          code: "removed",
          message: `Classification ${assignment.code} was removed`,
        });
      if (old?.replacedBy && !replacement)
        diagnostics.push({
          entityId: assignment.entityId,
          code: "replacement-missing",
          message: `Replacement ${old.replacedBy} is unavailable`,
          replacement: old.replacedBy,
        });
      if (selected)
        migrated.push({
          ...assignment,
          code: selected.code,
          dictionaryUri: to.provenance.uri,
          version: to.provenance.version,
          language: to.provenance.language,
          snapshotHash: to.snapshotHash,
        });
    }
    return { migrated, diagnostics };
  }

  mapToIfcTemplates(
    concept: DictionaryConcept,
    provenance: DictionaryProvenance,
  ): ReadonlyArray<IfcPropertyTemplate> {
    return concept.properties.map((property) => ({
      templateId: `${provenance.uri}#${concept.code}.${property.code}`,
      name: property.name,
      dataType: property.dataType,
      ...(property.unit ? { unit: property.unit } : {}),
      dictionaryUri: provenance.uri,
      dictionaryVersion: provenance.version,
    }));
  }

  mapToIds(
    concept: DictionaryConcept,
    provenance: DictionaryProvenance,
  ): IdsRequirement {
    return {
      classification: { system: provenance.uri, value: concept.code },
      properties: concept.properties.map((property) => ({
        name: property.name,
        required: property.required === true,
        dataType: property.dataType,
      })),
      provenance: structuredClone(provenance),
    };
  }
}
