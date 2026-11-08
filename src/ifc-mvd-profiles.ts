export type IfcMvdProfileId =
  | "ifc4-reference"
  | "ifc4-design-transfer"
  | "coordination-handover"
  | "approved-ifc4x3";

export type IfcMvdRuleCategory =
  "entity" | "representation" | "property-set" | "relationship";

export type IfcMvdRuleSet = Readonly<{
  required: readonly string[];
  forbidden: readonly string[];
}>;

export type IfcMvdProfile = Readonly<{
  id: IfcMvdProfileId;
  title: string;
  schema: "IFC4" | "IFC4X3_ADD2";
  mvd: string;
  description: string;
  entities: IfcMvdRuleSet;
  representations: IfcMvdRuleSet;
  propertySets: IfcMvdRuleSet;
  relationships: IfcMvdRuleSet;
}>;

const rules = (
  required: readonly string[],
  forbidden: readonly string[] = [],
): IfcMvdRuleSet =>
  Object.freeze({
    required: Object.freeze([...required].sort()),
    forbidden: Object.freeze([...forbidden].sort()),
  });

export const IFC_MVD_PROFILES: Readonly<
  Record<IfcMvdProfileId, IfcMvdProfile>
> = Object.freeze({
  "ifc4-reference": Object.freeze({
    id: "ifc4-reference",
    title: "IFC4 Reference View",
    schema: "IFC4",
    mvd: "IFC4 Reference View 1.2",
    description: "Read-only geometric and property reference exchange.",
    entities: rules([
      "IfcBuilding",
      "IfcBuildingStorey",
      "IfcProject",
      "IfcSite",
    ]),
    representations: rules(["Body"], ["MappedDesignParameters"]),
    propertySets: rules(["Pset_ManufacturerTypeInformation"]),
    relationships: rules([
      "IfcRelAggregates",
      "IfcRelContainedInSpatialStructure",
    ]),
  }),
  "ifc4-design-transfer": Object.freeze({
    id: "ifc4-design-transfer",
    title: "IFC4 Design Transfer View",
    schema: "IFC4",
    mvd: "IFC4 Design Transfer View 1.1",
    description: "Editable parametric design transfer exchange.",
    entities: rules([
      "IfcBuilding",
      "IfcBuildingStorey",
      "IfcProject",
      "IfcSite",
      "IfcTypeProduct",
    ]),
    representations: rules(
      ["Body", "MappedDesignParameters"],
      ["TessellationOnly"],
    ),
    propertySets: rules([
      "Pset_ManufacturerTypeInformation",
      "Pset_TypeCommon",
    ]),
    relationships: rules([
      "IfcRelAggregates",
      "IfcRelContainedInSpatialStructure",
      "IfcRelDefinesByType",
    ]),
  }),
  "coordination-handover": Object.freeze({
    id: "coordination-handover",
    title: "Coordination Handover",
    schema: "IFC4",
    mvd: "FORM AI Coordination Handover 1.0",
    description: "Federation-ready coordination exchange with asset identity.",
    entities: rules([
      "IfcBuilding",
      "IfcBuildingStorey",
      "IfcProject",
      "IfcSite",
      "IfcSystem",
    ]),
    representations: rules(["Body", "Box"]),
    propertySets: rules(["Pset_Asset", "Pset_ManufacturerTypeInformation"]),
    relationships: rules([
      "IfcRelAggregates",
      "IfcRelAssignsToGroup",
      "IfcRelContainedInSpatialStructure",
    ]),
  }),
  "approved-ifc4x3": Object.freeze({
    id: "approved-ifc4x3",
    title: "Approved IFC4.3 Alignment Handover",
    schema: "IFC4X3_ADD2",
    mvd: "FORM AI Approved IFC4.3 Alignment Handover 1.0",
    description: "Approved IFC4.3 alignment and facility handover use case.",
    entities: rules(
      ["IfcAlignment", "IfcFacility", "IfcProject", "IfcSite"],
      ["IfcBuildingStorey"],
    ),
    representations: rules(["Axis", "Body"], ["MappedDesignParameters"]),
    propertySets: rules(["Pset_Asset", "Pset_LinearReferencingMethod"]),
    relationships: rules([
      "IfcRelAggregates",
      "IfcRelContainedInSpatialStructure",
      "IfcRelPositions",
    ]),
  }),
});

export type IfcMvdInventory = {
  schema: string;
  entities: readonly string[];
  representations: readonly string[];
  propertySets: readonly string[];
  relationships: readonly string[];
};

export type IfcMvdDiagnostic = {
  code: "SCHEMA_MISMATCH" | "REQUIRED_ITEM_MISSING" | "FORBIDDEN_ITEM_PRESENT";
  category: "schema" | IfcMvdRuleCategory;
  item: string;
  path: string;
  message: string;
};

export type IfcMvdPreflight = {
  profileId: IfcMvdProfileId;
  schema: IfcMvdProfile["schema"];
  mvd: string;
  conforms: boolean;
  diagnostics: IfcMvdDiagnostic[];
};

const MAX_ITEMS = 10_000;
const MAX_TEXT = 128;
const categories = [
  ["entity", "entities"],
  ["representation", "representations"],
  ["property-set", "propertySets"],
  ["relationship", "relationships"],
] as const;

const boundedText = (value: unknown, label: string): string => {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > MAX_TEXT ||
    value.trim() !== value ||
    /[\0\r\n]/.test(value)
  )
    throw new Error(`${label} must be bounded, non-empty, single-line text`);
  return value;
};

const inventorySet = (value: readonly string[], label: string): Set<string> => {
  if (!Array.isArray(value) || value.length > MAX_ITEMS)
    throw new Error(`${label} must contain at most ${MAX_ITEMS} items`);
  const result = new Set<string>();
  value.forEach((item, index) => {
    const checked = boundedText(item, `${label}[${index}]`);
    if (result.has(checked))
      throw new Error(`${label} contains duplicate ${checked}`);
    result.add(checked);
  });
  return result;
};

export function preflightIfcMvdProfile(
  profileId: IfcMvdProfileId,
  inventory: IfcMvdInventory,
): IfcMvdPreflight {
  const profile = IFC_MVD_PROFILES[profileId];
  if (!profile) throw new Error(`Unknown IFC MVD profile: ${profileId}`);
  const schema = boundedText(inventory.schema, "schema");
  const diagnostics: IfcMvdDiagnostic[] = [];
  if (schema !== profile.schema)
    diagnostics.push({
      code: "SCHEMA_MISMATCH",
      category: "schema",
      item: schema,
      path: "/schema",
      message: `${profile.title} requires schema ${profile.schema}; received ${schema}`,
    });

  for (const [category, field] of categories) {
    const present = inventorySet(inventory[field], field);
    const ruleSet = profile[field];
    for (const item of ruleSet.required)
      if (!present.has(item))
        diagnostics.push({
          code: "REQUIRED_ITEM_MISSING",
          category,
          item,
          path: `/${field}/${item}`,
          message: `${profile.title} requires ${category} ${item}`,
        });
    for (const item of ruleSet.forbidden)
      if (present.has(item))
        diagnostics.push({
          code: "FORBIDDEN_ITEM_PRESENT",
          category,
          item,
          path: `/${field}/${item}`,
          message: `${profile.title} forbids ${category} ${item}`,
        });
  }
  diagnostics.sort(
    (a, b) =>
      a.path.localeCompare(b.path) ||
      a.code.localeCompare(b.code) ||
      a.item.localeCompare(b.item),
  );
  return {
    profileId,
    schema: profile.schema,
    mvd: profile.mvd,
    conforms: diagnostics.length === 0,
    diagnostics,
  };
}

export type IfcQualificationBinding = {
  schema: IfcMvdProfile["schema"];
  profileId: IfcMvdProfileId;
  mvd: string;
  adapter: { name: string; version: string };
  runtime: { name: string; version: string };
};

export type IfcQualificationEvidence = IfcQualificationBinding & {
  validator: { name: string; version: string };
  result: "pass";
  artifactSha256: string;
};

export type IfcMvdExportRequest = {
  profileId: IfcMvdProfileId;
  inventory: IfcMvdInventory;
  mode: "qualified" | "diagnostic-draft";
  outputName: string;
  binding: IfcQualificationBinding;
  evidence?: IfcQualificationEvidence;
};

export type IfcMvdExportDecision = {
  allowed: boolean;
  status: "QUALIFIED" | "BLOCKED" | "DIAGNOSTIC_DRAFT_NOT_QUALIFIED";
  outputName?: string;
  headerDescription?: string;
  preflight: IfcMvdPreflight;
  evidenceErrors: string[];
};

const evidenceErrors = (
  profile: IfcMvdProfile,
  binding: IfcQualificationBinding,
  evidence: IfcQualificationEvidence | undefined,
): string[] => {
  const errors: string[] = [];
  const expected = {
    schema: profile.schema,
    profileId: profile.id,
    mvd: profile.mvd,
  };
  for (const [field, value] of Object.entries(expected))
    if (binding[field as keyof typeof expected] !== value)
      errors.push(`Binding ${field} does not match selected profile`);
  for (const owner of ["adapter", "runtime"] as const) {
    boundedText(binding[owner].name, `${owner} name`);
    boundedText(binding[owner].version, `${owner} version`);
  }
  if (!evidence)
    return [...errors, "Qualification evidence is required"].sort();
  boundedText(evidence.validator.name, "validator name");
  boundedText(evidence.validator.version, "validator version");
  if (!/^[a-f0-9]{64}$/.test(evidence.artifactSha256))
    errors.push("Evidence artifactSha256 must be lowercase SHA-256");
  for (const field of ["schema", "profileId", "mvd"] as const)
    if (evidence[field] !== binding[field])
      errors.push(`Evidence ${field} does not match binding`);
  for (const owner of ["adapter", "runtime"] as const)
    for (const field of ["name", "version"] as const)
      if (evidence[owner][field] !== binding[owner][field])
        errors.push(`Evidence ${owner}.${field} does not match binding`);
  return errors.sort();
};

const draftName = (name: string) => {
  const checked = boundedText(name, "outputName");
  return checked.toLowerCase().endsWith(".ifc")
    ? `${checked.slice(0, -4)}.diagnostic-draft.ifc`
    : `${checked}.diagnostic-draft.ifc`;
};

export function prepareIfcMvdExport(
  request: IfcMvdExportRequest,
): IfcMvdExportDecision {
  const profile = IFC_MVD_PROFILES[request.profileId];
  if (!profile)
    throw new Error(`Unknown IFC MVD profile: ${request.profileId}`);
  const preflight = preflightIfcMvdProfile(
    request.profileId,
    request.inventory,
  );
  if (request.mode === "diagnostic-draft")
    return {
      allowed: true,
      status: "DIAGNOSTIC_DRAFT_NOT_QUALIFIED",
      outputName: draftName(request.outputName),
      headerDescription: `DIAGNOSTIC DRAFT — NOT QUALIFIED — ${profile.title} — ${profile.schema}`,
      preflight,
      evidenceErrors: [],
    };

  boundedText(request.outputName, "outputName");
  const errors = evidenceErrors(profile, request.binding, request.evidence);
  const allowed = preflight.conforms && errors.length === 0;
  return {
    allowed,
    status: allowed ? "QUALIFIED" : "BLOCKED",
    ...(allowed
      ? {
          outputName: request.outputName,
          headerDescription: `QUALIFIED — ${profile.title} — ${profile.schema}`,
        }
      : {}),
    preflight,
    evidenceErrors: errors,
  };
}
