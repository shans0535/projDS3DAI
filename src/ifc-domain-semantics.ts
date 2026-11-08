export const IFC_DOMAIN_SEMANTICS_SCHEMA =
  "formai.ifc-domain-semantics" as const;
export const IFC_DOMAIN_SEMANTICS_VERSION = 2 as const;

export const IFC_DOMAIN_SEMANTICS_LIMITS = {
  items: 4096,
  fields: 256,
  text: 512,
  depth: 12,
} as const;

export const IFC_DOMAINS = [
  "architectural",
  "structural",
  "mep",
  "infrastructure",
  "asset",
  "control",
  "process",
  "resource",
  "cost",
  "facility",
] as const;
export type IfcDomain = (typeof IFC_DOMAINS)[number];

export const IFC_SEMANTIC_ROLES = [
  "product",
  "system",
  "port",
  "zone",
  "group",
  "task",
  "resource",
  "cost",
  "facility",
] as const;
export type IfcSemanticRole = (typeof IFC_SEMANTIC_ROLES)[number];

export const IFC_RELATIONSHIP_KINDS = [
  "system-membership",
  "port-connectivity",
  "zone-membership",
  "group-membership",
  "task-sequence",
  "task-assignment",
  "resource-assignment",
  "cost-assignment",
] as const;
export type IfcRelationshipKind = (typeof IFC_RELATIONSHIP_KINDS)[number];

export type JsonPrimitive = string | number | boolean | null;
export type JsonValue =
  JsonPrimitive | JsonValue[] | { [key: string]: JsonValue };
export type SourceUnknown = Readonly<Record<string, JsonValue>>;

export type IfcUnit = {
  symbol: string;
  dimension?: string;
  sourceUnknown?: SourceUnknown;
};
export type IfcProperty = {
  id: string;
  name: string;
  value: JsonValue;
  unit?: IfcUnit;
  templateId?: string;
  sourceUnknown?: SourceUnknown;
};
export type IfcQuantity = {
  id: string;
  name: string;
  value: number;
  unit: IfcUnit;
  sourceUnknown?: SourceUnknown;
};
export type IfcReference = {
  id: string;
  name?: string;
  uri?: string;
  role?: string;
  status?: string;
  sourceUnknown?: SourceUnknown;
};
export type IfcConstraint = IfcReference & {
  expression?: string;
};
export type IfcCalendar = IfcReference & {
  timeZone?: string;
};

export type IfcSemanticEntity = {
  id: string;
  domain: IfcDomain;
  role: IfcSemanticRole;
  kind: "type" | "occurrence";
  ifcClass: string;
  name?: string;
  predefinedType?: string;
  typeId?: string;
  properties: IfcProperty[];
  quantities: IfcQuantity[];
  classifications: IfcReference[];
  documents: IfcReference[];
  actors: IfcReference[];
  approvals: IfcReference[];
  constraints: IfcConstraint[];
  calendars: IfcCalendar[];
  sourceUnknown?: SourceUnknown;
};

export type IfcSemanticRelationship = {
  id: string;
  kind: IfcRelationshipKind;
  relatingId: string;
  relatedIds: string[];
  properties: IfcProperty[];
  sourceUnknown?: SourceUnknown;
};

export type IfcSemanticProfile = {
  id: string;
  version: string;
  propertyTemplateVersion?: string;
  mappingProfile?: string;
  sourceUnknown?: SourceUnknown;
};

export type IfcDomainSemantics = {
  schema: typeof IFC_DOMAIN_SEMANTICS_SCHEMA;
  version: typeof IFC_DOMAIN_SEMANTICS_VERSION;
  profile: IfcSemanticProfile;
  entities: IfcSemanticEntity[];
  relationships: IfcSemanticRelationship[];
  sourceUnknown?: SourceUnknown;
};

export class IfcDomainSemanticsError extends Error {
  constructor(
    readonly code: string,
    readonly path: string,
    message: string,
  ) {
    super(`${code} at ${path}: ${message}`);
    this.name = "IfcDomainSemanticsError";
  }
}

const ENTITY_KEYS = new Set([
  "id",
  "domain",
  "category",
  "role",
  "kind",
  "entityType",
  "ifcClass",
  "name",
  "predefinedType",
  "typeId",
  "properties",
  "quantities",
  "classifications",
  "documents",
  "actors",
  "approvals",
  "constraints",
  "calendars",
  "sourceUnknown",
]);
const REFERENCE_KEYS = new Set([
  "id",
  "name",
  "uri",
  "role",
  "status",
  "expression",
  "timeZone",
  "sourceUnknown",
]);
const PROPERTY_KEYS = new Set([
  "id",
  "name",
  "value",
  "unit",
  "templateId",
  "sourceUnknown",
]);
const QUANTITY_KEYS = new Set(["id", "name", "value", "unit", "sourceUnknown"]);
const UNIT_KEYS = new Set(["symbol", "dimension", "sourceUnknown"]);
const RELATIONSHIP_KEYS = new Set([
  "id",
  "kind",
  "relatingId",
  "relatedIds",
  "properties",
  "sourceUnknown",
]);
const PROFILE_KEYS = new Set([
  "id",
  "version",
  "propertyTemplateVersion",
  "mappingProfile",
  "sourceUnknown",
]);
const ROOT_KEYS = new Set([
  "schema",
  "version",
  "profile",
  "entities",
  "relationships",
  "sourceUnknown",
]);

const fail = (code: string, path: string, message: string): never => {
  throw new IfcDomainSemanticsError(code, path, message);
};
const record = (value: unknown, path: string): Record<string, unknown> => {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return fail("EXPECTED_OBJECT", path, "Expected an object");
  return value as Record<string, unknown>;
};
const text = (value: unknown, path: string): string => {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.length > IFC_DOMAIN_SEMANTICS_LIMITS.text
  )
    return fail(
      "INVALID_TEXT",
      path,
      `Expected non-empty text up to ${IFC_DOMAIN_SEMANTICS_LIMITS.text} characters`,
    );
  return value;
};
const optionalText = (value: unknown, path: string): string | undefined =>
  value === undefined ? undefined : text(value, path);
const finite = (value: unknown, path: string): number => {
  if (typeof value !== "number" || !Number.isFinite(value))
    return fail("INVALID_NUMBER", path, "Expected a finite number");
  return value;
};
const array = (value: unknown, path: string): unknown[] => {
  if (!Array.isArray(value))
    return fail("EXPECTED_ARRAY", path, "Expected an array");
  if (value.length > IFC_DOMAIN_SEMANTICS_LIMITS.items)
    return fail(
      "LIMIT_ITEMS",
      path,
      `Exceeds ${IFC_DOMAIN_SEMANTICS_LIMITS.items} items`,
    );
  return value;
};

function json(value: unknown, path: string, depth = 0): JsonValue {
  if (depth > IFC_DOMAIN_SEMANTICS_LIMITS.depth)
    return fail(
      "LIMIT_DEPTH",
      path,
      `Exceeds depth ${IFC_DOMAIN_SEMANTICS_LIMITS.depth}`,
    );
  if (value === null || typeof value === "boolean") return value;
  if (typeof value === "string") {
    if (value.length > IFC_DOMAIN_SEMANTICS_LIMITS.text)
      return fail("LIMIT_TEXT", path, "Text is too long");
    return value;
  }
  if (typeof value === "number") return finite(value, path);
  if (Array.isArray(value))
    return array(value, path).map((item, index) =>
      json(item, `${path}/${index}`, depth + 1),
    );
  const input = record(value, path);
  const keys = Object.keys(input).sort();
  if (keys.length > IFC_DOMAIN_SEMANTICS_LIMITS.fields)
    return fail(
      "LIMIT_FIELDS",
      path,
      `Exceeds ${IFC_DOMAIN_SEMANTICS_LIMITS.fields} fields`,
    );
  return Object.fromEntries(
    keys.map((key) => [
      text(key, `${path}/<key>`),
      json(input[key], `${path}/${key}`, depth + 1),
    ]),
  );
}

function unknowns(
  input: Record<string, unknown>,
  known: Set<string>,
  path: string,
): SourceUnknown | undefined {
  const supplied =
    input.sourceUnknown === undefined
      ? {}
      : record(input.sourceUnknown, `${path}/sourceUnknown`);
  const result: Record<string, JsonValue> = {};
  for (const key of Object.keys(supplied).sort()) {
    if (known.has(key))
      fail(
        "UNKNOWN_FIELD_COLLISION",
        `${path}/sourceUnknown/${key}`,
        "Source-preserved data cannot shadow a known field",
      );
    result[key] = json(supplied[key], `${path}/sourceUnknown/${key}`);
  }
  for (const key of Object.keys(input)
    .filter((key) => !known.has(key))
    .sort()) {
    if (key in result)
      fail(
        "DUPLICATE_UNKNOWN_FIELD",
        `${path}/${key}`,
        "Unknown field is present twice",
      );
    result[key] = json(input[key], `${path}/${key}`);
  }
  return Object.keys(result).length ? result : undefined;
}

function oneOf<T extends string>(
  value: unknown,
  values: readonly T[],
  path: string,
): T {
  if (typeof value !== "string" || !values.includes(value as T))
    return fail("INVALID_ENUM", path, `Expected one of: ${values.join(", ")}`);
  return value as T;
}

function unit(value: unknown, path: string): IfcUnit {
  const input = record(value, path);
  return compact({
    symbol: text(input.symbol, `${path}/symbol`),
    dimension: optionalText(input.dimension, `${path}/dimension`),
    sourceUnknown: unknowns(input, UNIT_KEYS, path),
  });
}

function property(value: unknown, path: string): IfcProperty {
  const input = record(value, path);
  if (!("value" in input))
    fail("MISSING_FIELD", `${path}/value`, "Property value is required");
  return compact({
    id: text(input.id, `${path}/id`),
    name: text(input.name, `${path}/name`),
    value: json(input.value, `${path}/value`),
    unit:
      input.unit === undefined ? undefined : unit(input.unit, `${path}/unit`),
    templateId: optionalText(input.templateId, `${path}/templateId`),
    sourceUnknown: unknowns(input, PROPERTY_KEYS, path),
  });
}

function quantity(value: unknown, path: string): IfcQuantity {
  const input = record(value, path);
  return compact({
    id: text(input.id, `${path}/id`),
    name: text(input.name, `${path}/name`),
    value: finite(input.value, `${path}/value`),
    unit: unit(input.unit, `${path}/unit`),
    sourceUnknown: unknowns(input, QUANTITY_KEYS, path),
  });
}

function reference(
  value: unknown,
  path: string,
  kind: "reference" | "constraint" | "calendar" = "reference",
): IfcReference | IfcConstraint | IfcCalendar {
  const input = record(value, path);
  const base = {
    id: text(input.id, `${path}/id`),
    name: optionalText(input.name, `${path}/name`),
    uri: optionalText(input.uri, `${path}/uri`),
    role: optionalText(input.role, `${path}/role`),
    status: optionalText(input.status, `${path}/status`),
    sourceUnknown: unknowns(input, REFERENCE_KEYS, path),
  };
  if (kind === "constraint")
    return compact({
      ...base,
      expression: optionalText(input.expression, `${path}/expression`),
    });
  if (kind === "calendar")
    return compact({
      ...base,
      timeZone: optionalText(input.timeZone, `${path}/timeZone`),
    });
  return compact(base);
}

function list<T>(
  value: unknown,
  path: string,
  parser: (item: unknown, path: string) => T,
): T[] {
  const result = array(value ?? [], path).map((item, index) =>
    parser(item, `${path}/${index}`),
  );
  const identified = result as Array<T & { id?: unknown }>;
  const seen = new Set<string>();
  for (let index = 0; index < identified.length; index++) {
    const id = identified[index].id;
    if (typeof id === "string" && seen.has(id))
      fail("DUPLICATE_ID", `${path}/${index}/id`, `Duplicate id ${id}`);
    if (typeof id === "string") seen.add(id);
  }
  return result.sort((a, b) =>
    String((a as T & { id?: string }).id ?? "").localeCompare(
      String((b as T & { id?: string }).id ?? ""),
    ),
  );
}

function entity(
  value: unknown,
  path: string,
  legacy: boolean,
): IfcSemanticEntity {
  const input = record(value, path);
  const domainValue = legacy ? (input.domain ?? input.category) : input.domain;
  const kindValue = legacy ? (input.kind ?? input.entityType) : input.kind;
  return compact({
    id: text(input.id, `${path}/id`),
    domain: oneOf(domainValue, IFC_DOMAINS, `${path}/domain`),
    role: oneOf(input.role, IFC_SEMANTIC_ROLES, `${path}/role`),
    kind: oneOf(kindValue, ["type", "occurrence"] as const, `${path}/kind`),
    ifcClass: text(input.ifcClass, `${path}/ifcClass`),
    name: optionalText(input.name, `${path}/name`),
    predefinedType: optionalText(
      input.predefinedType,
      `${path}/predefinedType`,
    ),
    typeId: optionalText(input.typeId, `${path}/typeId`),
    properties: list(input.properties, `${path}/properties`, property),
    quantities: list(input.quantities, `${path}/quantities`, quantity),
    classifications: list(
      input.classifications,
      `${path}/classifications`,
      reference,
    ) as IfcReference[],
    documents: list(
      input.documents,
      `${path}/documents`,
      reference,
    ) as IfcReference[],
    actors: list(input.actors, `${path}/actors`, reference) as IfcReference[],
    approvals: list(
      input.approvals,
      `${path}/approvals`,
      reference,
    ) as IfcReference[],
    constraints: list(
      input.constraints,
      `${path}/constraints`,
      (item, itemPath) => reference(item, itemPath, "constraint"),
    ) as IfcConstraint[],
    calendars: list(input.calendars, `${path}/calendars`, (item, itemPath) =>
      reference(item, itemPath, "calendar"),
    ) as IfcCalendar[],
    sourceUnknown: unknowns(input, ENTITY_KEYS, path),
  });
}

function relationship(value: unknown, path: string): IfcSemanticRelationship {
  const input = record(value, path);
  const relatedIds = array(input.relatedIds, `${path}/relatedIds`)
    .map((item, index) => text(item, `${path}/relatedIds/${index}`))
    .sort();
  if (!relatedIds.length)
    fail(
      "EMPTY_RELATIONSHIP",
      `${path}/relatedIds`,
      "At least one related id is required",
    );
  if (new Set(relatedIds).size !== relatedIds.length)
    fail(
      "DUPLICATE_REFERENCE",
      `${path}/relatedIds`,
      "Related ids must be unique",
    );
  return compact({
    id: text(input.id, `${path}/id`),
    kind: oneOf(input.kind, IFC_RELATIONSHIP_KINDS, `${path}/kind`),
    relatingId: text(input.relatingId, `${path}/relatingId`),
    relatedIds,
    properties: list(input.properties, `${path}/properties`, property),
    sourceUnknown: unknowns(input, RELATIONSHIP_KEYS, path),
  });
}

function profile(value: unknown, path: string): IfcSemanticProfile {
  const input = record(value, path);
  return compact({
    id: text(input.id, `${path}/id`),
    version: text(input.version, `${path}/version`),
    propertyTemplateVersion: optionalText(
      input.propertyTemplateVersion,
      `${path}/propertyTemplateVersion`,
    ),
    mappingProfile: optionalText(
      input.mappingProfile,
      `${path}/mappingProfile`,
    ),
    sourceUnknown: unknowns(input, PROFILE_KEYS, path),
  });
}

function compact<T extends object>(value: T): T {
  return Object.fromEntries(
    Object.entries(value).filter(([, item]) => item !== undefined),
  ) as T;
}

function parseCurrent(
  input: Record<string, unknown>,
  legacy: boolean,
): IfcDomainSemantics {
  if (input.schema !== IFC_DOMAIN_SEMANTICS_SCHEMA)
    fail(
      "UNSUPPORTED_SCHEMA",
      "/schema",
      `Expected ${IFC_DOMAIN_SEMANTICS_SCHEMA}`,
    );
  const entities = list(input.entities, "/entities", (item, path) =>
    entity(item, path, legacy),
  );
  const relationships = list(
    input.relationships,
    "/relationships",
    relationship,
  );
  const ids = new Set(entities.map(({ id }) => id));
  for (let index = 0; index < entities.length; index++) {
    const item = entities[index];
    if (item.typeId !== undefined) {
      const target = entities.find(({ id }) => id === item.typeId);
      if (!target || target.kind !== "type")
        fail(
          "INVALID_TYPE_REFERENCE",
          `/entities/${index}/typeId`,
          `Unknown or non-type entity ${item.typeId}`,
        );
      if (item.kind !== "occurrence")
        fail(
          "TYPE_HAS_TYPE",
          `/entities/${index}/typeId`,
          "Only occurrences may reference a type",
        );
    }
  }
  relationships.forEach((item, index) => {
    for (const id of [item.relatingId, ...item.relatedIds])
      if (!ids.has(id))
        fail(
          "UNKNOWN_ENTITY_REFERENCE",
          `/relationships/${index}`,
          `Unknown entity ${id}`,
        );
  });
  return compact({
    schema: IFC_DOMAIN_SEMANTICS_SCHEMA,
    version: IFC_DOMAIN_SEMANTICS_VERSION,
    profile: profile(input.profile, "/profile"),
    entities,
    relationships,
    sourceUnknown: unknowns(input, ROOT_KEYS, "/"),
  });
}

export function migrateIfcDomainSemantics(value: unknown): IfcDomainSemantics {
  const input = record(value, "/");
  const version = finite(input.version, "/version");
  if (!Number.isInteger(version))
    fail("INVALID_VERSION", "/version", "Version must be an integer");
  if (version !== 1 && version !== IFC_DOMAIN_SEMANTICS_VERSION)
    fail(
      "UNSUPPORTED_VERSION",
      "/version",
      `No deterministic migration from version ${version}`,
    );
  return parseCurrent(input, version === 1);
}

export function parseIfcDomainSemantics(value: unknown): IfcDomainSemantics {
  return migrateIfcDomainSemantics(value);
}

export function normalizeIfcDomainSemantics(
  value: IfcDomainSemantics,
): IfcDomainSemantics {
  return parseIfcDomainSemantics(value);
}
