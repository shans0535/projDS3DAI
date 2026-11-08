export const IDS_REFERENCE_VERSION = 2 as const;

export const IDS_SPECIFICATION_LIMITS = Object.freeze({
  inputBytes: 2 * 1024 * 1024,
  specifications: 1_000,
  facetsPerSpecification: 128,
  textLength: 2_048,
  patternLength: 256,
  entities: 100_000,
} as const);

export type IdsFacetKind =
  | "entity"
  | "attribute"
  | "property"
  | "classification"
  | "material"
  | "partOf";

export type IdsValueConstraint =
  | { kind: "exact"; value: string | number | boolean; caseSensitive?: boolean }
  | {
      kind: "oneOf";
      values: Array<string | number | boolean>;
      caseSensitive?: boolean;
    }
  | {
      kind: "range";
      min?: number;
      max?: number;
      minInclusive?: boolean;
      maxInclusive?: boolean;
    }
  | { kind: "pattern"; pattern: string; flags?: "" | "i" };

export interface IdsCardinality {
  min: number;
  max: number | null;
}

interface FacetBase {
  cardinality?: IdsCardinality;
}

export type IdsFacet =
  | (FacetBase & { kind: "entity"; name: string; predefinedType?: string })
  | (FacetBase & {
      kind: "attribute";
      name: string;
      value?: IdsValueConstraint;
    })
  | (FacetBase & {
      kind: "property";
      propertySet: string;
      name: string;
      value?: IdsValueConstraint;
      dataType?: "string" | "number" | "boolean";
      unit?: string;
    })
  | (FacetBase & {
      kind: "classification";
      system: string;
      value?: IdsValueConstraint;
    })
  | (FacetBase & { kind: "material"; value?: IdsValueConstraint })
  | (FacetBase & { kind: "partOf"; entity: string; relation?: string });

export interface IdsSpecification {
  id: string;
  name: string;
  description?: string;
  applicability: IdsFacet[];
  requirements: IdsFacet[];
}

export interface IdsDocument {
  schemaVersion: typeof IDS_REFERENCE_VERSION;
  format: "ids-reference-specification";
  title: string;
  author?: string;
  specifications: IdsSpecification[];
  extensions?: Record<string, never>;
}

export interface IdsEntity {
  id: string;
  type: string;
  predefinedType?: string;
  attributes?: Record<string, string | number | boolean | null>;
  properties?: Record<
    string,
    Record<string, { value: string | number | boolean | null; unit?: string }>
  >;
  classifications?: Array<{ system: string; value: string }>;
  materials?: string[];
  parents?: Array<{ entity: string; relation?: string }>;
}

export interface IdsDiagnostic {
  code:
    | "invalid-document"
    | "unsupported-version"
    | "unsupported-extension"
    | "unsafe-pattern"
    | "unsupported-unit";
  path: string;
  message: string;
}

export interface IdsEntityResult {
  specificationId: string;
  entityId: string;
  status: "passed" | "failed" | "waived";
  failures: Array<{ facetIndex: number; facet: IdsFacetKind; message: string }>;
  waiverId?: string;
  issueId?: string;
}

export interface IdsSpecificationResult {
  specificationId: string;
  status: "passed" | "failed" | "not-applicable" | "waived";
  applicableEntities: number;
  passed: number;
  failed: number;
  waived: number;
  entities: IdsEntityResult[];
}

export interface IdsReferenceReport {
  schemaVersion: 1;
  format: "ids-reference-report";
  documentTitle: string;
  modelRevision: string;
  summary: {
    passed: number;
    failed: number;
    notApplicable: number;
    waived: number;
  };
  specifications: IdsSpecificationResult[];
}

export interface IdsEvaluationHooks {
  findWaiver?: (
    failure: Readonly<IdsEntityResult>,
  ) => { id: string } | undefined;
  createIssue?: (
    failure: Readonly<IdsEntityResult>,
  ) => { id: string } | undefined;
}

export class IdsSpecificationError extends Error {
  constructor(
    message: string,
    readonly diagnostics: IdsDiagnostic[],
  ) {
    super(message);
    this.name = "IdsSpecificationError";
  }
}

const encoder = new TextEncoder();
const identifier = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/;
const unitFactors: Record<string, { dimension: string; factor: number }> = {
  m: { dimension: "length", factor: 1 },
  mm: { dimension: "length", factor: 0.001 },
  cm: { dimension: "length", factor: 0.01 },
  km: { dimension: "length", factor: 1_000 },
  m2: { dimension: "area", factor: 1 },
  mm2: { dimension: "area", factor: 0.000001 },
  cm2: { dimension: "area", factor: 0.0001 },
  m3: { dimension: "volume", factor: 1 },
  l: { dimension: "volume", factor: 0.001 },
  kg: { dimension: "mass", factor: 1 },
  g: { dimension: "mass", factor: 0.001 },
  Pa: { dimension: "pressure", factor: 1 },
  kPa: { dimension: "pressure", factor: 1_000 },
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" &&
  value !== null &&
  !Array.isArray(value) &&
  Object.getPrototypeOf(value) === Object.prototype;

function fail(
  code: IdsDiagnostic["code"],
  path: string,
  message: string,
): never {
  const diagnostic = { code, path, message };
  throw new IdsSpecificationError(message, [diagnostic]);
}

const text = (value: unknown, path: string, id = false): string => {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.length > IDS_SPECIFICATION_LIMITS.textLength
  )
    fail(
      "invalid-document",
      path,
      `${path} must be a non-empty bounded string`,
    );
  const result = value.trim();
  if (id && !identifier.test(result))
    fail("invalid-document", path, `${path} is not a valid identifier`);
  return result;
};

const assertKeys = (
  value: Record<string, unknown>,
  allowed: readonly string[],
  path: string,
) => {
  const extra = Object.keys(value).filter((key) => !allowed.includes(key));
  if (extra.length) {
    const extension = extra.find(
      (key) => key === "extensions" || key.includes(":"),
    );
    fail(
      extension ? "unsupported-extension" : "invalid-document",
      `${path}.${extension ?? extra[0]}`,
      extension
        ? `Unsupported IDS extension at ${path}.${extension}`
        : `Unexpected field ${path}.${extra[0]}`,
    );
  }
};

const cardinality = (
  value: unknown,
  path: string,
): IdsCardinality | undefined => {
  if (value === undefined) return undefined;
  if (!isRecord(value))
    fail("invalid-document", path, `${path} must be an object`);
  assertKeys(value, ["min", "max"], path);
  if (!Number.isSafeInteger(value.min) || (value.min as number) < 0)
    fail(
      "invalid-document",
      `${path}.min`,
      "Cardinality min must be a non-negative integer",
    );
  if (
    value.max !== null &&
    (!Number.isSafeInteger(value.max) || (value.max as number) < 0)
  )
    fail(
      "invalid-document",
      `${path}.max`,
      "Cardinality max must be null or a non-negative integer",
    );
  if (value.max !== null && (value.max as number) < (value.min as number))
    fail("invalid-document", path, "Cardinality max must not be less than min");
  return { min: value.min as number, max: value.max as number | null };
};

export function compileSafeIdsPattern(
  pattern: string,
  flags: "" | "i" = "",
): RegExp {
  if (
    !pattern ||
    pattern.length > IDS_SPECIFICATION_LIMITS.patternLength ||
    /\\[1-9]|\(\?[=!<]|\(\?>|\(\?<[A-Za-z]/.test(pattern) ||
    /\([^)]*[+*][^)]*\)\s*[+*{]/.test(pattern) ||
    /(?:\+|\*|\{\d+(?:,\d*)?\})\s*(?:\+|\*|\{)/.test(pattern)
  )
    fail(
      "unsafe-pattern",
      "pattern",
      "Pattern uses unsupported or potentially unsafe regular-expression constructs",
    );
  try {
    return new RegExp(`^(?:${pattern})$`, flags);
  } catch {
    fail(
      "unsafe-pattern",
      "pattern",
      "Pattern is not a valid regular expression",
    );
  }
}

const constraint = (value: unknown, path: string): IdsValueConstraint => {
  if (!isRecord(value) || typeof value.kind !== "string")
    fail("invalid-document", path, `${path} must be a value constraint`);
  const scalar = (item: unknown) =>
    typeof item === "string" ||
    typeof item === "boolean" ||
    (typeof item === "number" && Number.isFinite(item));
  switch (value.kind) {
    case "exact":
      assertKeys(value, ["kind", "value", "caseSensitive"], path);
      if (
        !scalar(value.value) ||
        (value.caseSensitive !== undefined &&
          typeof value.caseSensitive !== "boolean")
      )
        fail("invalid-document", path, `Invalid exact constraint at ${path}`);
      return {
        kind: "exact",
        value: value.value as string | number | boolean,
        ...(value.caseSensitive === undefined
          ? {}
          : { caseSensitive: value.caseSensitive as boolean }),
      };
    case "oneOf":
      assertKeys(value, ["kind", "values", "caseSensitive"], path);
      if (
        !Array.isArray(value.values) ||
        !value.values.length ||
        value.values.length > 256 ||
        !value.values.every(scalar)
      )
        fail("invalid-document", path, `Invalid oneOf constraint at ${path}`);
      return {
        kind: "oneOf",
        values: value.values as Array<string | number | boolean>,
        ...(value.caseSensitive === undefined
          ? {}
          : { caseSensitive: Boolean(value.caseSensitive) }),
      };
    case "range":
      assertKeys(
        value,
        ["kind", "min", "max", "minInclusive", "maxInclusive"],
        path,
      );
      if (
        (value.min !== undefined &&
          (typeof value.min !== "number" || !Number.isFinite(value.min))) ||
        (value.max !== undefined &&
          (typeof value.max !== "number" || !Number.isFinite(value.max))) ||
        (value.min === undefined && value.max === undefined) ||
        (typeof value.min === "number" &&
          typeof value.max === "number" &&
          value.min > value.max)
      )
        fail("invalid-document", path, `Invalid range constraint at ${path}`);
      return {
        kind: "range",
        ...(value.min === undefined ? {} : { min: value.min as number }),
        ...(value.max === undefined ? {} : { max: value.max as number }),
        ...(value.minInclusive === undefined
          ? {}
          : { minInclusive: Boolean(value.minInclusive) }),
        ...(value.maxInclusive === undefined
          ? {}
          : { maxInclusive: Boolean(value.maxInclusive) }),
      };
    case "pattern": {
      assertKeys(value, ["kind", "pattern", "flags"], path);
      if (
        typeof value.pattern !== "string" ||
        (value.flags !== undefined && value.flags !== "" && value.flags !== "i")
      )
        fail("unsafe-pattern", path, `Invalid pattern constraint at ${path}`);
      compileSafeIdsPattern(value.pattern, (value.flags ?? "") as "" | "i");
      return {
        kind: "pattern",
        pattern: value.pattern,
        ...(value.flags ? { flags: value.flags as "i" } : {}),
      };
    }
    default:
      fail(
        "invalid-document",
        `${path}.kind`,
        `Unsupported value constraint ${value.kind}`,
      );
  }
};

const parseFacet = (value: unknown, path: string): IdsFacet => {
  if (!isRecord(value) || typeof value.kind !== "string")
    fail("invalid-document", path, `${path} must be a facet`);
  const card = cardinality(value.cardinality, `${path}.cardinality`);
  const base = card ? { cardinality: card } : {};
  switch (value.kind) {
    case "entity":
      assertKeys(
        value,
        ["kind", "name", "predefinedType", "cardinality"],
        path,
      );
      return {
        kind: "entity",
        name: text(value.name, `${path}.name`),
        ...(value.predefinedType === undefined
          ? {}
          : {
              predefinedType: text(
                value.predefinedType,
                `${path}.predefinedType`,
              ),
            }),
        ...base,
      };
    case "attribute":
      assertKeys(value, ["kind", "name", "value", "cardinality"], path);
      return {
        kind: "attribute",
        name: text(value.name, `${path}.name`),
        ...(value.value === undefined
          ? {}
          : { value: constraint(value.value, `${path}.value`) }),
        ...base,
      };
    case "property": {
      assertKeys(
        value,
        [
          "kind",
          "propertySet",
          "name",
          "value",
          "dataType",
          "unit",
          "cardinality",
        ],
        path,
      );
      if (
        value.dataType !== undefined &&
        !["string", "number", "boolean"].includes(String(value.dataType))
      )
        fail(
          "invalid-document",
          `${path}.dataType`,
          "Unsupported property data type",
        );
      if (
        value.unit !== undefined &&
        (typeof value.unit !== "string" || !unitFactors[value.unit])
      )
        fail(
          "unsupported-unit",
          `${path}.unit`,
          `Unsupported IDS unit ${String(value.unit)}`,
        );
      return {
        kind: "property",
        propertySet: text(value.propertySet, `${path}.propertySet`),
        name: text(value.name, `${path}.name`),
        ...(value.value === undefined
          ? {}
          : { value: constraint(value.value, `${path}.value`) }),
        ...(value.dataType === undefined
          ? {}
          : { dataType: value.dataType as "string" | "number" | "boolean" }),
        ...(value.unit === undefined ? {} : { unit: value.unit }),
        ...base,
      };
    }
    case "classification":
      assertKeys(value, ["kind", "system", "value", "cardinality"], path);
      return {
        kind: "classification",
        system: text(value.system, `${path}.system`),
        ...(value.value === undefined
          ? {}
          : { value: constraint(value.value, `${path}.value`) }),
        ...base,
      };
    case "material":
      assertKeys(value, ["kind", "value", "cardinality"], path);
      return {
        kind: "material",
        ...(value.value === undefined
          ? {}
          : { value: constraint(value.value, `${path}.value`) }),
        ...base,
      };
    case "partOf":
      assertKeys(value, ["kind", "entity", "relation", "cardinality"], path);
      return {
        kind: "partOf",
        entity: text(value.entity, `${path}.entity`),
        ...(value.relation === undefined
          ? {}
          : { relation: text(value.relation, `${path}.relation`) }),
        ...base,
      };
    default:
      fail(
        "invalid-document",
        `${path}.kind`,
        `Unsupported IDS facet ${value.kind}`,
      );
  }
};

function migrate(value: Record<string, unknown>): Record<string, unknown> {
  if (value.schemaVersion === 2) return value;
  if (value.schemaVersion !== 1)
    fail(
      "unsupported-version",
      "schemaVersion",
      `Unsupported IDS reference schema version ${String(value.schemaVersion)}`,
    );
  assertKeys(
    value,
    ["schemaVersion", "format", "title", "author", "specifications"],
    "document",
  );
  return { ...value, schemaVersion: 2, format: "ids-reference-specification" };
}

export function parseIdsSpecification(input: string): IdsDocument {
  if (encoder.encode(input).byteLength > IDS_SPECIFICATION_LIMITS.inputBytes)
    fail(
      "invalid-document",
      "document",
      "IDS specification exceeds the input byte limit",
    );
  let raw: unknown;
  try {
    raw = JSON.parse(input);
  } catch {
    fail(
      "invalid-document",
      "document",
      "IDS specification must be valid JSON",
    );
  }
  if (!isRecord(raw))
    fail("invalid-document", "document", "IDS specification must be an object");
  const value = migrate(raw);
  assertKeys(
    value,
    [
      "schemaVersion",
      "format",
      "title",
      "author",
      "specifications",
      "extensions",
    ],
    "document",
  );
  if (
    value.extensions !== undefined &&
    (!isRecord(value.extensions) || Object.keys(value.extensions).length)
  )
    fail(
      "unsupported-extension",
      "document.extensions",
      "IDS extensions are not supported by the repository reference behavior",
    );
  if (value.format !== "ids-reference-specification")
    fail("invalid-document", "format", "Unsupported IDS reference format");
  if (
    !Array.isArray(value.specifications) ||
    !value.specifications.length ||
    value.specifications.length > IDS_SPECIFICATION_LIMITS.specifications
  )
    fail(
      "invalid-document",
      "specifications",
      "IDS specifications must be a non-empty bounded array",
    );
  const ids = new Set<string>();
  const specifications = value.specifications
    .map((item, index): IdsSpecification => {
      const path = `specifications[${index}]`;
      if (!isRecord(item))
        fail("invalid-document", path, `${path} must be an object`);
      assertKeys(
        item,
        ["id", "name", "description", "applicability", "requirements"],
        path,
      );
      const id = text(item.id, `${path}.id`, true);
      if (ids.has(id))
        fail(
          "invalid-document",
          `${path}.id`,
          `Duplicate IDS specification id ${id}`,
        );
      ids.add(id);
      const facets = (source: unknown, label: string, allowEmpty: boolean) => {
        if (
          !Array.isArray(source) ||
          (!allowEmpty && !source.length) ||
          source.length > IDS_SPECIFICATION_LIMITS.facetsPerSpecification
        )
          fail(
            "invalid-document",
            `${path}.${label}`,
            `${path}.${label} must be a bounded facet array`,
          );
        return source.map((facet, facetIndex) =>
          parseFacet(facet, `${path}.${label}[${facetIndex}]`),
        );
      };
      return {
        id,
        name: text(item.name, `${path}.name`),
        ...(item.description === undefined
          ? {}
          : { description: text(item.description, `${path}.description`) }),
        applicability: facets(item.applicability, "applicability", true),
        requirements: facets(item.requirements, "requirements", false),
      };
    })
    .sort((left, right) => left.id.localeCompare(right.id));
  return {
    schemaVersion: 2,
    format: "ids-reference-specification",
    title: text(value.title, "title"),
    ...(value.author === undefined
      ? {}
      : { author: text(value.author, "author") }),
    specifications,
  };
}

const canonicalize = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (!isRecord(value)) return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, canonicalize(value[key])]),
  );
};

export function serializeIdsSpecification(document: IdsDocument): string {
  const parsed = parseIdsSpecification(JSON.stringify(document));
  const normalized = {
    ...parsed,
    specifications: parsed.specifications.map((specification) => ({
      ...specification,
      applicability: [...specification.applicability].sort((a, b) =>
        JSON.stringify(canonicalize(a)).localeCompare(
          JSON.stringify(canonicalize(b)),
        ),
      ),
      requirements: [...specification.requirements].sort((a, b) =>
        JSON.stringify(canonicalize(a)).localeCompare(
          JSON.stringify(canonicalize(b)),
        ),
      ),
    })),
  };
  return JSON.stringify(canonicalize(normalized));
}

const normalize = (value: string | number | boolean, caseSensitive = true) =>
  typeof value === "string" && !caseSensitive
    ? value.toLocaleLowerCase("en-US")
    : value;
const matches = (
  actual: string | number | boolean,
  expected?: IdsValueConstraint,
  sourceUnit?: string,
  targetUnit?: string,
): boolean => {
  if (!expected) return true;
  let candidate = actual;
  if (
    typeof candidate === "number" &&
    targetUnit &&
    sourceUnit &&
    sourceUnit !== targetUnit
  ) {
    const source = unitFactors[sourceUnit];
    const target = unitFactors[targetUnit];
    if (!source || !target || source.dimension !== target.dimension)
      return false;
    candidate = (candidate * source.factor) / target.factor;
  }
  if (expected.kind === "exact")
    return (
      normalize(candidate, expected.caseSensitive) ===
      normalize(expected.value, expected.caseSensitive)
    );
  if (expected.kind === "oneOf")
    return expected.values.some(
      (item) =>
        normalize(candidate, expected.caseSensitive) ===
        normalize(item, expected.caseSensitive),
    );
  if (expected.kind === "pattern")
    return (
      typeof candidate === "string" &&
      compileSafeIdsPattern(expected.pattern, expected.flags).test(candidate)
    );
  if (typeof candidate !== "number") return false;
  return (
    (expected.min === undefined ||
      (expected.minInclusive === false
        ? candidate > expected.min
        : candidate >= expected.min)) &&
    (expected.max === undefined ||
      (expected.maxInclusive === false
        ? candidate < expected.max
        : candidate <= expected.max))
  );
};

const facetValues = (
  entity: IdsEntity,
  facet: IdsFacet,
): Array<string | number | boolean> => {
  switch (facet.kind) {
    case "entity":
      return entity.type === facet.name &&
        (!facet.predefinedType ||
          entity.predefinedType === facet.predefinedType)
        ? [entity.type]
        : [];
    case "attribute": {
      const value = entity.attributes?.[facet.name];
      return value === null ||
        value === undefined ||
        !matches(value, facet.value)
        ? []
        : [value];
    }
    case "property": {
      const property = entity.properties?.[facet.propertySet]?.[facet.name];
      if (
        !property ||
        property.value === null ||
        (facet.dataType && typeof property.value !== facet.dataType) ||
        !matches(property.value, facet.value, property.unit, facet.unit)
      )
        return [];
      return [property.value];
    }
    case "classification":
      return (entity.classifications ?? [])
        .filter(
          (item) =>
            item.system === facet.system && matches(item.value, facet.value),
        )
        .map((item) => item.value);
    case "material":
      return (entity.materials ?? []).filter((item) =>
        matches(item, facet.value),
      );
    case "partOf":
      return (entity.parents ?? [])
        .filter(
          (item) =>
            item.entity === facet.entity &&
            (!facet.relation || item.relation === facet.relation),
        )
        .map((item) => item.entity);
  }
};

const facetPasses = (entity: IdsEntity, facet: IdsFacet) => {
  const count = facetValues(entity, facet).length;
  const card = facet.cardinality ?? { min: 1, max: null };
  return count >= card.min && (card.max === null || count <= card.max);
};

export function evaluateIdsSpecification(
  document: IdsDocument,
  entities: readonly IdsEntity[],
  modelRevision: string,
  hooks: IdsEvaluationHooks = {},
): IdsReferenceReport {
  const valid = parseIdsSpecification(serializeIdsSpecification(document));
  if (!modelRevision.trim()) throw new Error("Model revision is required");
  if (entities.length > IDS_SPECIFICATION_LIMITS.entities)
    throw new Error("IDS entity limit exceeded");
  const entityIds = new Set<string>();
  const ordered = [...entities].sort((a, b) => a.id.localeCompare(b.id));
  for (const entity of ordered) {
    if (!identifier.test(entity.id) || entityIds.has(entity.id))
      throw new Error(`Invalid or duplicate IDS entity id ${entity.id}`);
    entityIds.add(entity.id);
  }
  const specifications = valid.specifications.map(
    (specification): IdsSpecificationResult => {
      const applicable = ordered.filter((entity) =>
        specification.applicability.every((facet) =>
          facetPasses(entity, facet),
        ),
      );
      const results = applicable.map((entity): IdsEntityResult => {
        const failures = specification.requirements.flatMap(
          (facet, facetIndex) =>
            facetPasses(entity, facet)
              ? []
              : [
                  {
                    facetIndex,
                    facet: facet.kind,
                    message: `${facet.kind} requirement ${facetIndex + 1} was not satisfied`,
                  },
                ],
        );
        let result: IdsEntityResult = {
          specificationId: specification.id,
          entityId: entity.id,
          status: failures.length ? "failed" : "passed",
          failures,
        };
        if (failures.length) {
          const waiver = hooks.findWaiver?.(result);
          if (waiver)
            result = { ...result, status: "waived", waiverId: waiver.id };
          else {
            const issue = hooks.createIssue?.(result);
            if (issue) result = { ...result, issueId: issue.id };
          }
        }
        return result;
      });
      const passed = results.filter(
        (result) => result.status === "passed",
      ).length;
      const failed = results.filter(
        (result) => result.status === "failed",
      ).length;
      const waived = results.filter(
        (result) => result.status === "waived",
      ).length;
      return {
        specificationId: specification.id,
        status: !applicable.length
          ? "not-applicable"
          : failed
            ? "failed"
            : passed
              ? "passed"
              : "waived",
        applicableEntities: applicable.length,
        passed,
        failed,
        waived,
        entities: results,
      };
    },
  );
  const count = (status: IdsSpecificationResult["status"]) =>
    specifications.filter((item) => item.status === status).length;
  return {
    schemaVersion: 1,
    format: "ids-reference-report",
    documentTitle: valid.title,
    modelRevision,
    summary: {
      passed: count("passed"),
      failed: count("failed"),
      notApplicable: count("not-applicable"),
      waived: count("waived"),
    },
    specifications,
  };
}
