import { analyzeDaylight } from "./daylight-analysis";
import { analyzeEarlyEnergy } from "./energy-analysis";
import type { Project } from "./model";

export const COMPLIANCE_ENGINE_VERSION = "1.0.0";
export const COMPLIANCE_LIMITS = {
  rules: 100,
  results: 1000,
  text: 160,
  sources: 20,
} as const;

export type ComplianceRuleType =
  | "door-clear-width-min"
  | "room-area-min"
  | "room-headroom-min"
  | "stair-width-min"
  | "stair-riser-max"
  | "stair-tread-min"
  | "stair-guard-height-min"
  | "daylight-ratio-min"
  | "energy-intensity-max";
export type ComplianceUnit =
  "m" | "mm" | "m2" | "ft2" | "ratio" | "percent" | "kWh/m2/year";
export type ComplianceStatus =
  "pass" | "fail" | "not-applicable" | "insufficient-data";
export type ComplianceSeverity = "error" | "warning" | "info";

export type ComplianceRule = {
  id: string;
  type: ComplianceRuleType;
  description: string;
  severity: ComplianceSeverity;
  threshold: { value: number; unit: ComplianceUnit };
  sourceCitationIds: string[];
  applicability?: { entityIds?: string[]; levelIds?: string[] };
  assumptions?: string[];
};
export type ComplianceRulePack = {
  schemaVersion: 1;
  format: "formai-compliance-rule-pack";
  id: string;
  version: string;
  name: string;
  profileKind: "illustrative" | "user-supplied";
  jurisdiction: { country: string; subdivision?: string; locality?: string };
  edition: string;
  effective: { from: string; to?: string };
  applicability: {
    projectUnits: "metric";
    occupancy?: string[];
    notes?: string[];
  };
  provenance: {
    publisher: string;
    publishedAt: string;
    sourceUri: string;
    contentSha256: string;
    license: {
      name: string;
      spdxId?: string;
      url: string;
      redistribution: "permitted" | "restricted" | "unknown";
    };
  };
  sources: Array<{ id: string; title: string; url: string }>;
  rules: ComplianceRule[];
};
export type ComplianceEvidence = {
  id: string;
  entityIds: string[];
  measuredValue?: number;
  requiredValue: number;
  unit: ComplianceUnit;
};
export type ComplianceResult = {
  id: string;
  ruleId: string;
  ruleType: ComplianceRuleType;
  status: ComplianceStatus;
  severity: ComplianceSeverity;
  evidence: ComplianceEvidence;
  explanation: string;
  assumptions: string[];
  sourceCitationIds: string[];
  modelRevision: string;
};
export type ComplianceEvaluation = {
  schemaVersion: 1;
  format: "formai-compliance-evaluation";
  engineVersion: string;
  rulePack: {
    id: string;
    version: string;
    profileKind: ComplianceRulePack["profileKind"];
  };
  model: { projectId: string; revision: string };
  evaluatedForDate: string;
  results: ComplianceResult[];
  summary: Record<ComplianceStatus, number>;
  totalBeforeLimit: number;
  truncated: boolean;
  stale: boolean;
  disclaimer: string;
  provenance: {
    deterministic: true;
    geometrySource: string;
    analysisSources: string[];
  };
};

const RULE_TYPES = new Set<ComplianceRuleType>([
  "door-clear-width-min",
  "room-area-min",
  "room-headroom-min",
  "stair-width-min",
  "stair-riser-max",
  "stair-tread-min",
  "stair-guard-height-min",
  "daylight-ratio-min",
  "energy-intensity-max",
]);
const UNITS: Record<ComplianceRuleType, ComplianceUnit[]> = {
  "door-clear-width-min": ["m", "mm"],
  "room-area-min": ["m2", "ft2"],
  "room-headroom-min": ["m", "mm"],
  "stair-width-min": ["m", "mm"],
  "stair-riser-max": ["m", "mm"],
  "stair-tread-min": ["m", "mm"],
  "stair-guard-height-min": ["m", "mm"],
  "daylight-ratio-min": ["ratio", "percent"],
  "energy-intensity-max": ["kWh/m2/year"],
};
const RULE_KEYS = new Set([
  "id",
  "type",
  "description",
  "severity",
  "threshold",
  "sourceCitationIds",
  "applicability",
  "assumptions",
]);
const PACK_KEYS = new Set([
  "schemaVersion",
  "format",
  "id",
  "version",
  "name",
  "profileKind",
  "jurisdiction",
  "edition",
  "effective",
  "applicability",
  "provenance",
  "sources",
  "rules",
]);
const idPattern = /^[a-z0-9][a-z0-9._-]{0,79}$/;
const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const finite = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);
const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const exactKeys = (
  value: Record<string, unknown>,
  allowed: Set<string>,
  path: string,
) => {
  const unknown = Object.keys(value).find((key) => !allowed.has(key));
  if (unknown) throw new Error(`${path}.${unknown} is not supported`);
};
const text = (value: unknown, path: string) => {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.length > COMPLIANCE_LIMITS.text
  )
    throw new Error(
      `${path} must be non-empty and at most ${COMPLIANCE_LIMITS.text} characters`,
    );
  return value;
};
const textArray = (value: unknown, path: string, required = false) => {
  if (
    !Array.isArray(value) ||
    (required && !value.length) ||
    value.length > 100 ||
    value.some(
      (item) =>
        typeof item !== "string" ||
        !item.trim() ||
        item.length > COMPLIANCE_LIMITS.text,
    )
  )
    throw new Error(`${path} must be a bounded text array`);
  return value as string[];
};
const normalize = (value: number, unit: ComplianceUnit): number =>
  unit === "mm"
    ? value / 1000
    : unit === "ft2"
      ? value * 0.09290304
      : unit === "percent"
        ? value / 100
        : value;
const canonicalUnit = (unit: ComplianceUnit): ComplianceUnit =>
  unit === "mm"
    ? "m"
    : unit === "ft2"
      ? "m2"
      : unit === "percent"
        ? "ratio"
        : unit;
const slug = (value: string) =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-|-$/g, "") || "project";

export function parseComplianceRulePackJson(json: string): ComplianceRulePack {
  if (json.length > 200_000)
    throw new Error("Rule pack JSON exceeds 200000 characters");
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    throw new Error("Rule pack is not valid JSON");
  }
  if (!object(raw)) throw new Error("Rule pack must be an object");
  exactKeys(raw, PACK_KEYS, "rulePack");
  if (raw.schemaVersion !== 1 || raw.format !== "formai-compliance-rule-pack")
    throw new Error("Unsupported rule-pack schema or format");
  text(raw.id, "id");
  text(raw.version, "version");
  text(raw.name, "name");
  text(raw.edition, "edition");
  if (!idPattern.test(raw.id as string))
    throw new Error("id has an invalid format");
  if (raw.profileKind !== "illustrative" && raw.profileKind !== "user-supplied")
    throw new Error("profileKind is invalid");
  if (!object(raw.jurisdiction)) throw new Error("jurisdiction is required");
  exactKeys(
    raw.jurisdiction,
    new Set(["country", "subdivision", "locality"]),
    "jurisdiction",
  );
  text(raw.jurisdiction.country, "jurisdiction.country");
  if (!object(raw.effective)) throw new Error("effective is required");
  exactKeys(raw.effective, new Set(["from", "to"]), "effective");
  if (
    typeof raw.effective.from !== "string" ||
    !datePattern.test(raw.effective.from) ||
    (raw.effective.to !== undefined &&
      (typeof raw.effective.to !== "string" ||
        !datePattern.test(raw.effective.to)))
  )
    throw new Error("effective dates must use YYYY-MM-DD");
  if (!object(raw.applicability) || raw.applicability.projectUnits !== "metric")
    throw new Error("Only metric project applicability is supported");
  exactKeys(
    raw.applicability,
    new Set(["projectUnits", "occupancy", "notes"]),
    "applicability",
  );
  if (raw.applicability.occupancy !== undefined)
    textArray(raw.applicability.occupancy, "applicability.occupancy");
  if (raw.applicability.notes !== undefined)
    textArray(raw.applicability.notes, "applicability.notes");
  if (!object(raw.provenance)) throw new Error("provenance is required");
  exactKeys(
    raw.provenance,
    new Set([
      "publisher",
      "publishedAt",
      "sourceUri",
      "contentSha256",
      "license",
    ]),
    "provenance",
  );
  text(raw.provenance.publisher, "provenance.publisher");
  if (
    typeof raw.provenance.publishedAt !== "string" ||
    !datePattern.test(raw.provenance.publishedAt)
  )
    throw new Error("provenance.publishedAt must use YYYY-MM-DD");
  if (
    typeof raw.provenance.contentSha256 !== "string" ||
    !/^[a-f0-9]{64}$/.test(raw.provenance.contentSha256)
  )
    throw new Error("provenance.contentSha256 must be lowercase SHA-256");
  const httpUrl = (value: unknown, path: string) => {
    try {
      const url = new URL(text(value, path));
      if (!["http:", "https:"].includes(url.protocol)) throw new Error();
    } catch {
      throw new Error(`${path} must be an HTTP(S) URL`);
    }
  };
  httpUrl(raw.provenance.sourceUri, "provenance.sourceUri");
  if (!object(raw.provenance.license))
    throw new Error("provenance.license is required");
  exactKeys(
    raw.provenance.license,
    new Set(["name", "spdxId", "url", "redistribution"]),
    "provenance.license",
  );
  text(raw.provenance.license.name, "provenance.license.name");
  httpUrl(raw.provenance.license.url, "provenance.license.url");
  if (raw.provenance.license.spdxId !== undefined)
    text(raw.provenance.license.spdxId, "provenance.license.spdxId");
  if (
    !["permitted", "restricted", "unknown"].includes(
      raw.provenance.license.redistribution as string,
    )
  )
    throw new Error("provenance.license.redistribution is invalid");
  if (
    !Array.isArray(raw.sources) ||
    raw.sources.length < 1 ||
    raw.sources.length > COMPLIANCE_LIMITS.sources
  )
    throw new Error("sources exceeds bounds");
  const sourceIds = new Set<string>();
  for (const [index, source] of raw.sources.entries()) {
    if (!object(source)) throw new Error(`sources[${index}] must be an object`);
    exactKeys(source, new Set(["id", "title", "url"]), `sources[${index}]`);
    const id = text(source.id, `sources[${index}].id`);
    text(source.title, `sources[${index}].title`);
    if (!idPattern.test(id) || sourceIds.has(id))
      throw new Error("Source IDs must be unique identifiers");
    try {
      const url = new URL(text(source.url, `sources[${index}].url`));
      if (url.protocol !== "https:" && url.protocol !== "http:")
        throw new Error();
    } catch {
      throw new Error(`sources[${index}].url must be an HTTP(S) URL`);
    }
    sourceIds.add(id);
  }
  if (
    !Array.isArray(raw.rules) ||
    raw.rules.length < 1 ||
    raw.rules.length > COMPLIANCE_LIMITS.rules
  )
    throw new Error("rules must contain 1 to 100 entries");
  const ruleIds = new Set<string>();
  for (const [index, rule] of raw.rules.entries()) {
    if (!object(rule)) throw new Error(`rules[${index}] must be an object`);
    exactKeys(rule, RULE_KEYS, `rules[${index}]`);
    const id = text(rule.id, `rules[${index}].id`);
    if (!idPattern.test(id) || ruleIds.has(id))
      throw new Error("Rule IDs must be unique identifiers");
    if (
      typeof rule.type !== "string" ||
      !RULE_TYPES.has(rule.type as ComplianceRuleType)
    )
      throw new Error(`rules[${index}].type is unsupported`);
    if (
      rule.severity !== "error" &&
      rule.severity !== "warning" &&
      rule.severity !== "info"
    )
      throw new Error(`rules[${index}].severity is invalid`);
    text(rule.description, `rules[${index}].description`);
    if (!object(rule.threshold))
      throw new Error(`rules[${index}].threshold is required`);
    exactKeys(
      rule.threshold,
      new Set(["value", "unit"]),
      `rules[${index}].threshold`,
    );
    const unit = rule.threshold.unit as ComplianceUnit;
    if (
      !UNITS[rule.type as ComplianceRuleType].includes(unit) ||
      !finite(rule.threshold.value) ||
      rule.threshold.value < 0 ||
      normalize(rule.threshold.value, unit) > 100_000
    )
      throw new Error(
        `rules[${index}].threshold is outside supported units or bounds`,
      );
    if (
      !Array.isArray(rule.sourceCitationIds) ||
      rule.sourceCitationIds.length < 1 ||
      new Set(rule.sourceCitationIds).size !== rule.sourceCitationIds.length ||
      rule.sourceCitationIds.some(
        (id) => typeof id !== "string" || !sourceIds.has(id),
      )
    )
      throw new Error(`rules[${index}] has unknown source citations`);
    if (rule.assumptions !== undefined)
      textArray(rule.assumptions, `rules[${index}].assumptions`);
    if (rule.applicability !== undefined) {
      if (!object(rule.applicability))
        throw new Error(`rules[${index}].applicability must be an object`);
      exactKeys(
        rule.applicability,
        new Set(["entityIds", "levelIds"]),
        `rules[${index}].applicability`,
      );
      for (const key of ["entityIds", "levelIds"] as const)
        if (rule.applicability[key] !== undefined)
          textArray(
            rule.applicability[key],
            `rules[${index}].applicability.${key}`,
          );
    }
    ruleIds.add(id);
  }
  return structuredClone(raw) as ComplianceRulePack;
}

export const exportComplianceRulePackJson = (pack: ComplianceRulePack) =>
  JSON.stringify(parseComplianceRulePackJson(JSON.stringify(pack)), null, 2);

export const ILLUSTRATIVE_COMPLIANCE_PROFILE: ComplianceRulePack = {
  schemaVersion: 1,
  format: "formai-compliance-rule-pack",
  id: "formai-illustrative-v1",
  version: "1.0.0",
  name: "FORMAI illustrative early-design screening",
  profileKind: "illustrative",
  jurisdiction: { country: "UNSPECIFIED" },
  edition: "Illustrative 2026",
  effective: { from: "2026-01-01" },
  applicability: {
    projectUnits: "metric",
    notes: [
      "Example thresholds only; replace with reviewed jurisdiction-specific metadata.",
    ],
  },
  provenance: {
    publisher: "FORM AI Studio",
    publishedAt: "2026-01-01",
    sourceUri: "https://example.com/formai/illustrative-compliance-profile",
    contentSha256:
      "0000000000000000000000000000000000000000000000000000000000000000",
    license: {
      name: "Illustrative internal example",
      url: "https://example.com/formai/license",
      redistribution: "permitted",
    },
  },
  sources: [
    {
      id: "illustrative-guidance",
      title: "Illustrative profile metadata — not an adopted code",
      url: "https://example.com/formai/illustrative-compliance-profile",
    },
  ],
  rules: [
    {
      id: "door-width",
      type: "door-clear-width-min",
      description: "Illustrative minimum modeled door width",
      severity: "warning",
      threshold: { value: 900, unit: "mm" },
      sourceCitationIds: ["illustrative-guidance"],
    },
    {
      id: "room-area",
      type: "room-area-min",
      description: "Illustrative minimum room area",
      severity: "warning",
      threshold: { value: 7.5, unit: "m2" },
      sourceCitationIds: ["illustrative-guidance"],
    },
    {
      id: "room-headroom",
      type: "room-headroom-min",
      description: "Illustrative room headroom",
      severity: "warning",
      threshold: { value: 2.1, unit: "m" },
      sourceCitationIds: ["illustrative-guidance"],
    },
    {
      id: "stair-width",
      type: "stair-width-min",
      description: "Illustrative stair width",
      severity: "warning",
      threshold: { value: 1, unit: "m" },
      sourceCitationIds: ["illustrative-guidance"],
    },
    {
      id: "stair-riser",
      type: "stair-riser-max",
      description: "Illustrative maximum stair riser",
      severity: "warning",
      threshold: { value: 190, unit: "mm" },
      sourceCitationIds: ["illustrative-guidance"],
    },
    {
      id: "stair-tread",
      type: "stair-tread-min",
      description: "Illustrative minimum stair tread",
      severity: "warning",
      threshold: { value: 250, unit: "mm" },
      sourceCitationIds: ["illustrative-guidance"],
    },
    {
      id: "stair-guard",
      type: "stair-guard-height-min",
      description: "Illustrative guard height",
      severity: "warning",
      threshold: { value: 1.1, unit: "m" },
      sourceCitationIds: ["illustrative-guidance"],
    },
    {
      id: "daylight-ratio",
      type: "daylight-ratio-min",
      description: "Illustrative window-to-floor daylight ratio",
      severity: "info",
      threshold: { value: 10, unit: "percent" },
      sourceCitationIds: ["illustrative-guidance"],
    },
    {
      id: "energy-intensity",
      type: "energy-intensity-max",
      description: "Illustrative early annual sensible-load intensity target",
      severity: "info",
      threshold: { value: 120, unit: "kWh/m2/year" },
      sourceCitationIds: ["illustrative-guidance"],
    },
  ],
};

type Candidate = {
  entityId?: string;
  levelId?: string;
  measured?: number;
  missing?: string;
  assumptions?: string[];
};
const applies = (rule: ComplianceRule, item: Candidate) =>
  (!rule.applicability?.entityIds?.length ||
    (!!item.entityId &&
      rule.applicability.entityIds.includes(item.entityId))) &&
  (!rule.applicability?.levelIds?.length ||
    (!!item.levelId && rule.applicability.levelIds.includes(item.levelId)));

export function evaluateCompliance(
  project: Project,
  packInput: ComplianceRulePack,
  options: { asOf?: string; maxResults?: number } = {},
): ComplianceEvaluation {
  const pack = parseComplianceRulePackJson(JSON.stringify(packInput));
  const asOf = options.asOf ?? new Date().toISOString().slice(0, 10);
  if (!datePattern.test(asOf) || Number.isNaN(Date.parse(`${asOf}T00:00:00Z`)))
    throw new Error("asOf must use a valid YYYY-MM-DD date");
  const active =
    asOf >= pack.effective.from &&
    (!pack.effective.to || asOf <= pack.effective.to);
  const results: ComplianceResult[] = [];
  const instantValue = new Date(
    project.site?.analysisInstant ?? "2026-03-20T12:00:00.000Z",
  );
  const instant = Number.isFinite(instantValue.valueOf())
    ? instantValue
    : new Date("2026-03-20T12:00:00.000Z");
  let daylight: ReturnType<typeof analyzeDaylight> | undefined;
  let energy: ReturnType<typeof analyzeEarlyEnergy> | undefined;
  const make = (
    rule: ComplianceRule,
    candidate: Candidate,
    index: number,
    status: ComplianceStatus,
    explanation: string,
  ): ComplianceResult => {
    const unit = canonicalUnit(rule.threshold.unit);
    const entityIds = candidate.entityId ? [candidate.entityId] : [];
    return {
      id: `compliance-${slug(pack.id)}-${slug(rule.id)}-${slug(candidate.entityId ?? `project-${index}`)}`,
      ruleId: rule.id,
      ruleType: rule.type,
      status,
      severity: rule.severity,
      evidence: {
        id: `evidence-${slug(pack.id)}-${slug(rule.id)}-${slug(candidate.entityId ?? `project-${index}`)}`,
        entityIds,
        ...(candidate.measured === undefined
          ? {}
          : { measuredValue: candidate.measured }),
        requiredValue: normalize(rule.threshold.value, rule.threshold.unit),
        unit,
      },
      explanation,
      assumptions: [
        ...(rule.assumptions ?? []),
        ...(candidate.assumptions ?? []),
      ],
      sourceCitationIds: [...rule.sourceCitationIds].sort(),
      modelRevision: project.updatedAt,
    };
  };
  for (const rule of [...pack.rules].sort((a, b) => a.id.localeCompare(b.id))) {
    let candidates: Candidate[];
    switch (rule.type) {
      case "door-clear-width-min":
        candidates = project.openings
          .filter((item) => item.type === "door")
          .map((item) => ({
            entityId: item.id,
            levelId: item.levelId,
            measured:
              finite(item.width) && item.width >= 0 ? item.width : undefined,
            missing: "Modeled door width is unavailable.",
          }));
        break;
      case "room-area-min":
        candidates = project.rooms.map((item) => ({
          entityId: item.id,
          levelId: item.levelId,
          measured: finite(item.area) && item.area >= 0 ? item.area : undefined,
          missing: "Room area is unavailable.",
        }));
        break;
      case "room-headroom-min":
        candidates = project.rooms.map((item) => ({
          entityId: item.id,
          levelId: item.levelId,
          missing: "Room headroom is not modeled in the current BIM schema.",
        }));
        break;
      case "stair-width-min":
        candidates = project.stairs.map((item) => ({
          entityId: item.id,
          levelId: item.levelId,
          measured:
            finite(item.width) && item.width >= 0 ? item.width : undefined,
          missing: "Stair width is unavailable.",
        }));
        break;
      case "stair-riser-max":
        candidates = project.stairs.map((item) => ({
          entityId: item.id,
          levelId: item.levelId,
          measured:
            finite(item.height) &&
            Number.isInteger(item.riserCount) &&
            item.riserCount > 0
              ? item.height / item.riserCount
              : undefined,
          missing:
            "Stair height or positive integer riser count is unavailable.",
          assumptions: [
            "Riser height is derived as modeled stair height divided by riser count.",
          ],
        }));
        break;
      case "stair-tread-min":
        candidates = project.stairs.map((item) => ({
          entityId: item.id,
          levelId: item.levelId,
          measured:
            finite(item.treadDepth) && item.treadDepth >= 0
              ? item.treadDepth
              : undefined,
          missing: "Stair tread depth is unavailable.",
        }));
        break;
      case "stair-guard-height-min":
        candidates = project.stairs.map((item) => ({
          entityId: item.id,
          levelId: item.levelId,
          missing: "Guard height is not modeled in the current BIM schema.",
        }));
        break;
      case "daylight-ratio-min":
        daylight ??= analyzeDaylight(project, instant);
        candidates = daylight.rooms.map((item) => ({
          entityId: item.roomId,
          levelId: project.rooms.find((room) => room.id === item.roomId)
            ?.levelId,
          measured: finite(item.windowToFloorRatio)
            ? item.windowToFloorRatio
            : undefined,
          missing: "Daylight ratio inputs are unavailable.",
          assumptions: daylight!.assumptions,
        }));
        break;
      case "energy-intensity-max":
        if (!project.site?.climateSummary)
          candidates = [
            {
              missing:
                "A climate summary is required for early energy intensity.",
            },
          ];
        else {
          energy ??= analyzeEarlyEnergy(project, project.site.climateSummary);
          candidates = [
            {
              measured:
                energy.floorArea > 0
                  ? energy.totalDemand / energy.floorArea
                  : undefined,
              missing: "Positive floor area is required for energy intensity.",
              assumptions: energy.assumptions,
            },
          ];
        }
        break;
    }
    const applicable = candidates
      .filter((item) => applies(rule, item))
      .sort((a, b) => (a.entityId ?? "").localeCompare(b.entityId ?? ""));
    if (!active)
      results.push(
        make(
          rule,
          {},
          0,
          "not-applicable",
          `Rule pack is not effective on ${asOf}.`,
        ),
      );
    else if (!applicable.length)
      results.push(
        make(
          rule,
          {},
          0,
          "not-applicable",
          "No modeled entities match this rule's applicability.",
        ),
      );
    else
      for (const [index, candidate] of applicable.entries()) {
        if (candidate.measured === undefined)
          results.push(
            make(
              rule,
              candidate,
              index,
              "insufficient-data",
              candidate.missing ?? "Required modeled data is unavailable.",
            ),
          );
        else {
          const required = normalize(rule.threshold.value, rule.threshold.unit);
          const pass = rule.type.endsWith("-max")
            ? candidate.measured <= required
            : candidate.measured >= required;
          results.push(
            make(
              rule,
              candidate,
              index,
              pass ? "pass" : "fail",
              `${pass ? "Meets" : "Does not meet"} the rule-pack threshold.`,
            ),
          );
        }
      }
  }
  results.sort(
    (a, b) => a.ruleId.localeCompare(b.ruleId) || a.id.localeCompare(b.id),
  );
  const requested = finite(options.maxResults)
    ? Math.floor(options.maxResults)
    : COMPLIANCE_LIMITS.results;
  const limit = Math.max(1, Math.min(COMPLIANCE_LIMITS.results, requested));
  const visible = results.slice(0, limit);
  const summary: Record<ComplianceStatus, number> = {
    pass: 0,
    fail: 0,
    "not-applicable": 0,
    "insufficient-data": 0,
  };
  for (const result of visible) summary[result.status]++;
  return {
    schemaVersion: 1,
    format: "formai-compliance-evaluation",
    engineVersion: COMPLIANCE_ENGINE_VERSION,
    rulePack: {
      id: pack.id,
      version: pack.version,
      profileKind: pack.profileKind,
    },
    model: { projectId: project.id, revision: project.updatedAt },
    evaluatedForDate: asOf,
    results: visible,
    summary,
    totalBeforeLimit: results.length,
    truncated: results.length > limit,
    stale: false,
    disclaimer:
      "Bounded deterministic early-design screening only. This is not a certified code checker, approval, or professional compliance determination.",
    provenance: {
      deterministic: true,
      geometrySource: "revision-bound project BIM rooms, openings, and stairs",
      analysisSources: ["daylight-analysis", "early-energy-analysis"],
    },
  };
}

export function markComplianceStale(
  evaluation: ComplianceEvaluation,
  project: Project,
): ComplianceEvaluation {
  return {
    ...evaluation,
    stale:
      evaluation.model.projectId !== project.id ||
      evaluation.model.revision !== project.updatedAt,
  };
}
export const exportComplianceEvaluationJson = (
  evaluation: ComplianceEvaluation,
) => JSON.stringify(evaluation, null, 2);
