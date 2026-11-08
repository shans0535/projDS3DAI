export const IFC_SCHEMA_COVERAGE_VERSION = 1 as const;
export const NEUTRAL_BIM_SEMANTICS_VERSION = "1.0.0" as const;

export type IfcSchemaProfile =
  | "IFC2X3-TC1"
  | "IFC4-ADD2-TC1"
  | "IFC4X3-ADD2-ALIGNMENT"
  | "IFC4X3-ADD2-BRIDGE";
export type IfcCoverageLevel =
  "supported" | "preserved" | "proxy" | "unsupported";
export type IfcOperation = "import" | "edit" | "export" | "roundtrip" | "proxy";
export type IfcCoverageEntryV1 = {
  entity: string;
  attributes: readonly string[];
  relationships: readonly string[];
  properties: readonly string[];
  representations: readonly string[];
  behavior: Readonly<Record<IfcOperation, IfcCoverageLevel>>;
};
export type IfcSchemaCoverageV1 = {
  schemaVersion: 1;
  neutralSemanticsVersion: string;
  profile: IfcSchemaProfile;
  entries: readonly IfcCoverageEntryV1[];
};
export type IfcCoverageDiagnostic = {
  code: string;
  path: string;
  message: string;
};
export type IfcCoverageReportV1 = {
  schemaVersion: 1;
  profile: IfcSchemaProfile;
  neutralSemanticsVersion: string;
  valid: boolean;
  diagnostics: readonly IfcCoverageDiagnostic[];
  totals: Readonly<
    Record<IfcOperation, Readonly<Record<IfcCoverageLevel, number>>>
  >;
  qualificationCases: readonly string[];
};

const profiles: readonly IfcSchemaProfile[] = [
  "IFC2X3-TC1",
  "IFC4-ADD2-TC1",
  "IFC4X3-ADD2-ALIGNMENT",
  "IFC4X3-ADD2-BRIDGE",
];
const operations: readonly IfcOperation[] = [
  "import",
  "edit",
  "export",
  "roundtrip",
  "proxy",
];
const levels: readonly IfcCoverageLevel[] = [
  "supported",
  "preserved",
  "proxy",
  "unsupported",
];
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const text = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z][A-Za-z0-9_.-]{0,127}$/.test(value);
const stringList = (value: unknown) =>
  Array.isArray(value) &&
  value.length <= 512 &&
  value.every(text) &&
  new Set(value).size === value.length;

export function parseIfcSchemaCoverage(value: unknown): IfcSchemaCoverageV1 {
  if (!record(value) || value.schemaVersion !== IFC_SCHEMA_COVERAGE_VERSION)
    throw new Error("Unsupported IFC coverage schema version");
  if (!profiles.includes(value.profile as IfcSchemaProfile))
    throw new Error("Unsupported IFC schema profile");
  if (
    typeof value.neutralSemanticsVersion !== "string" ||
    !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(value.neutralSemanticsVersion)
  )
    throw new Error("Invalid neutral semantics version");
  if (
    !Array.isArray(value.entries) ||
    !value.entries.length ||
    value.entries.length > 10_000
  )
    throw new Error("Coverage entries must contain 1 to 10000 items");
  const entities = new Set<string>();
  value.entries.forEach((raw, index) => {
    if (!record(raw) || !text(raw.entity))
      throw new Error(`Invalid entity at entries/${index}`);
    if (entities.has(raw.entity))
      throw new Error(`Duplicate entity ${raw.entity}`);
    entities.add(raw.entity);
    for (const field of [
      "attributes",
      "relationships",
      "properties",
      "representations",
    ] as const)
      if (!stringList(raw[field]))
        throw new Error(`Invalid ${field} at entries/${index}`);
    const behavior = raw.behavior;
    if (
      !record(behavior) ||
      Object.keys(behavior).sort().join(",") !==
        [...operations].sort().join(",") ||
      operations.some(
        (operation) =>
          !levels.includes(behavior[operation] as IfcCoverageLevel),
      )
    )
      throw new Error(
        `Every operation requires declared behavior at entries/${index}`,
      );
  });
  return structuredClone(value) as IfcSchemaCoverageV1;
}

export function validateIfcSchemaCoverage(
  value: IfcSchemaCoverageV1,
): IfcCoverageDiagnostic[] {
  const diagnostics: IfcCoverageDiagnostic[] = [];
  value.entries.forEach((entry, index) => {
    const b = entry.behavior;
    if (b.edit === "supported" && b.import !== "supported")
      diagnostics.push({
        code: "EDIT_WITHOUT_IMPORT",
        path: `/entries/${index}/behavior/edit`,
        message: `${entry.entity} cannot be editable without supported import`,
      });
    if (
      b.roundtrip === "supported" &&
      (b.import !== "supported" || b.export !== "supported")
    )
      diagnostics.push({
        code: "INVALID_ROUNDTRIP",
        path: `/entries/${index}/behavior/roundtrip`,
        message: `${entry.entity} round-trip requires supported import and export`,
      });
    if (b.import === "unsupported" && b.proxy === "unsupported")
      diagnostics.push({
        code: "NO_SAFE_IMPORT",
        path: `/entries/${index}/behavior`,
        message: `${entry.entity} has neither import nor proxy behavior`,
      });
    if (entry.representations.length === 0 && b.import === "supported")
      diagnostics.push({
        code: "MISSING_REPRESENTATION_COVERAGE",
        path: `/entries/${index}/representations`,
        message: `${entry.entity} declares import without representation coverage`,
      });
  });
  return diagnostics.sort(
    (a, b) => a.path.localeCompare(b.path) || a.code.localeCompare(b.code),
  );
}

export function createIfcCoverageReport(input: unknown): IfcCoverageReportV1 {
  const coverage = parseIfcSchemaCoverage(input);
  const totals = Object.fromEntries(
    operations.map((operation) => [
      operation,
      Object.fromEntries(levels.map((level) => [level, 0])),
    ]),
  ) as IfcCoverageReportV1["totals"];
  for (const entry of coverage.entries)
    for (const operation of operations)
      (totals[operation] as Record<IfcCoverageLevel, number>)[
        entry.behavior[operation]
      ]++;
  const diagnostics = validateIfcSchemaCoverage(coverage);
  return {
    schemaVersion: 1,
    profile: coverage.profile,
    neutralSemanticsVersion: coverage.neutralSemanticsVersion,
    valid: diagnostics.length === 0,
    diagnostics,
    totals,
    qualificationCases: [...coverage.entries]
      .sort((a, b) => a.entity.localeCompare(b.entity))
      .flatMap((entry) =>
        operations.map(
          (operation) =>
            `${coverage.profile}:${entry.entity}:${operation}:${entry.behavior[operation]}`,
        ),
      ),
  };
}
