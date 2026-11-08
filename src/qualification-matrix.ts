export const qualificationProfiles = [
  "openbim-vendor",
  "cad-dwg-dxf",
  "pdf-pdfa",
  "raster-point-cloud",
  "energy-weather-reference",
  "oidc-cde-operations",
  "device-browser-accessibility",
  "extension-signing-marketplace",
  "ai-security-professional",
] as const;

export type QualificationProfile = (typeof qualificationProfiles)[number];
export type QualificationOutcome = "pass" | "reject" | "unavailable";

type LocalArtifact = {
  path: string;
  sha256: string;
  mediaType: string;
};

export type QualificationCase = {
  id: string;
  profile: QualificationProfile;
  source: {
    type: "user-supplied-local";
    vendor: string;
    product: string;
    version: string;
    obtainedAt: string;
  };
  license: { expression: string; owner: string };
  input: LocalArtifact;
  result: LocalArtifact;
  expectedOutcome: QualificationOutcome;
  requiredAssertions: string[];
  limits: {
    maxInputBytes: number;
    maxResultBytes: number;
    maxDurationMs: number;
    maxEntities: number;
    maxEvidenceItems: number;
  };
};

export type QualificationManifest = {
  schemaVersion: 1;
  suiteId: string;
  suiteVersion: string;
  reportTimestamp: string;
  cases: QualificationCase[];
};

export type QualificationAdapterResult = {
  schemaVersion: 1;
  fixtureId: string;
  profile: QualificationProfile;
  outcome: QualificationOutcome;
  capability: { id: string; version: string };
  runtime: { name: string; version: string };
  metrics: { durationMs: number; entities: number };
  assertions: Record<string, boolean>;
  evidence: string[];
  diagnostics: string[];
};

export type QualificationReport = {
  schemaVersion: 1;
  suiteId: string;
  suiteVersion: string;
  reportTimestamp: string;
  summary: { pass: number; fail: number };
  results: Array<{
    caseId: string;
    profile: QualificationProfile;
    status: "pass" | "fail";
    expectedOutcome: QualificationOutcome;
    actualOutcome?: QualificationOutcome;
    capability?: { id: string; version: string };
    runtime?: { name: string; version: string };
    resources: {
      inputBytes: number;
      resultBytes: number;
      durationMs: number;
      entities: number;
    };
    assertions: Record<string, boolean>;
    evidence: string[];
    diagnostics: string[];
    inputHash: string;
    resultHash: string;
  }>;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const exactKeys = (
  value: Record<string, unknown>,
  keys: string[],
  label: string,
) => {
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  if (JSON.stringify(actual) !== JSON.stringify(expected))
    throw new Error(`${label} has unexpected or missing fields`);
};
const text = (value: unknown, label: string, max = 512) => {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.length > max ||
    /[\0\r\n]/.test(value)
  )
    throw new Error(`${label} must be bounded single-line text`);
  return value;
};
const positiveInteger = (value: unknown) =>
  Number.isSafeInteger(value) && Number(value) > 0;
const nonnegativeInteger = (value: unknown) =>
  Number.isSafeInteger(value) && Number(value) >= 0;
const timestamp = (value: unknown, label: string) => {
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value)))
    throw new Error(`${label} is invalid`);
};
const safePath = (value: unknown, label: string) => {
  const path = text(value, label, 2048);
  if (
    path.includes("\\") ||
    path.startsWith("/") ||
    /^[a-zA-Z]:/.test(path) ||
    path.split("/").some((part) => !part || part === "." || part === "..")
  )
    throw new Error(`${label} is unsafe`);
  return path;
};
const hash = (value: unknown, label: string) => {
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/.test(value))
    throw new Error(`${label} must be lowercase SHA-256`);
};
const stringArray = (value: unknown, label: string, max: number) => {
  if (
    !Array.isArray(value) ||
    value.length > max ||
    value.some(
      (item) =>
        typeof item !== "string" ||
        !item.trim() ||
        item.length > 512 ||
        /[\0\r\n]/.test(item),
    )
  )
    throw new Error(`${label} is malformed`);
  return value as string[];
};
const artifact = (value: unknown, label: string) => {
  if (!isRecord(value)) throw new Error(`${label} is malformed`);
  exactKeys(value, ["path", "sha256", "mediaType"], label);
  safePath(value.path, `${label} path`);
  hash(value.sha256, `${label} hash`);
  text(value.mediaType, `${label} media type`, 128);
};

export function parseQualificationManifest(
  value: unknown,
): QualificationManifest {
  if (!isRecord(value)) throw new Error("Qualification manifest is malformed");
  exactKeys(
    value,
    ["schemaVersion", "suiteId", "suiteVersion", "reportTimestamp", "cases"],
    "Manifest",
  );
  if (value.schemaVersion !== 1)
    throw new Error("Unsupported qualification manifest schema");
  text(value.suiteId, "Suite id");
  text(value.suiteVersion, "Suite version");
  timestamp(value.reportTimestamp, "Report timestamp");
  if (
    !Array.isArray(value.cases) ||
    !value.cases.length ||
    value.cases.length > 512
  )
    throw new Error("Manifest must contain 1 to 512 cases");
  const ids = new Set<string>();
  value.cases.forEach((raw, index) => {
    if (!isRecord(raw)) throw new Error(`Case ${index + 1} is malformed`);
    exactKeys(
      raw,
      [
        "id",
        "profile",
        "source",
        "license",
        "input",
        "result",
        "expectedOutcome",
        "requiredAssertions",
        "limits",
      ],
      `Case ${index + 1}`,
    );
    const id = text(raw.id, `Case ${index + 1} id`, 128);
    if (ids.has(id)) throw new Error(`Duplicate case id ${id}`);
    ids.add(id);
    if (!qualificationProfiles.includes(raw.profile as QualificationProfile))
      throw new Error(`Case ${id} has invalid profile`);
    if (
      !["pass", "reject", "unavailable"].includes(String(raw.expectedOutcome))
    )
      throw new Error(`Case ${id} has invalid expected outcome`);
    if (!isRecord(raw.source))
      throw new Error(`Case ${id} source is malformed`);
    exactKeys(
      raw.source,
      ["type", "vendor", "product", "version", "obtainedAt"],
      `Case ${id} source`,
    );
    if (raw.source.type !== "user-supplied-local")
      throw new Error(`Case ${id} must be user-supplied local input`);
    text(raw.source.vendor, `Case ${id} vendor`, 256);
    text(raw.source.product, `Case ${id} product`, 256);
    text(raw.source.version, `Case ${id} product version`, 128);
    timestamp(raw.source.obtainedAt, `Case ${id} obtainedAt`);
    if (!isRecord(raw.license))
      throw new Error(`Case ${id} license is malformed`);
    exactKeys(raw.license, ["expression", "owner"], `Case ${id} license`);
    text(raw.license.expression, `Case ${id} license expression`, 256);
    text(raw.license.owner, `Case ${id} license owner`, 512);
    artifact(raw.input, `Case ${id} input`);
    artifact(raw.result, `Case ${id} result`);
    const assertions = stringArray(
      raw.requiredAssertions,
      `Case ${id} required assertions`,
      256,
    );
    if (!assertions.length || new Set(assertions).size !== assertions.length)
      throw new Error(`Case ${id} must declare unique required assertions`);
    if (!isRecord(raw.limits))
      throw new Error(`Case ${id} limits are malformed`);
    const limits = raw.limits;
    exactKeys(
      limits,
      [
        "maxInputBytes",
        "maxResultBytes",
        "maxDurationMs",
        "maxEntities",
        "maxEvidenceItems",
      ],
      `Case ${id} limits`,
    );
    if (
      ![
        "maxInputBytes",
        "maxResultBytes",
        "maxDurationMs",
        "maxEntities",
        "maxEvidenceItems",
      ].every((key) => positiveInteger(limits[key]))
    )
      throw new Error(`Case ${id} has invalid resource limits`);
  });
  return value as QualificationManifest;
}

export function parseQualificationResult(
  value: unknown,
): QualificationAdapterResult {
  if (!isRecord(value)) throw new Error("Adapter result is malformed");
  exactKeys(
    value,
    [
      "schemaVersion",
      "fixtureId",
      "profile",
      "outcome",
      "capability",
      "runtime",
      "metrics",
      "assertions",
      "evidence",
      "diagnostics",
    ],
    "Adapter result",
  );
  if (value.schemaVersion !== 1)
    throw new Error("Unsupported adapter result schema");
  text(value.fixtureId, "Result fixture id", 128);
  if (!qualificationProfiles.includes(value.profile as QualificationProfile))
    throw new Error("Result profile is invalid");
  if (!["pass", "reject", "unavailable"].includes(String(value.outcome)))
    throw new Error("Result outcome is invalid");
  for (const [key, label] of [
    ["capability", "Capability"],
    ["runtime", "Runtime"],
  ] as const) {
    const item = value[key];
    if (!isRecord(item)) throw new Error(`${label} metadata is malformed`);
    exactKeys(
      item,
      key === "capability" ? ["id", "version"] : ["name", "version"],
      label,
    );
    text(item[key === "capability" ? "id" : "name"], `${label} name`, 256);
    text(item.version, `${label} version`, 128);
  }
  if (!isRecord(value.metrics)) throw new Error("Result metrics are malformed");
  exactKeys(value.metrics, ["durationMs", "entities"], "Result metrics");
  if (
    !nonnegativeInteger(value.metrics.durationMs) ||
    !nonnegativeInteger(value.metrics.entities)
  )
    throw new Error("Result metrics must be non-negative integers");
  if (
    !isRecord(value.assertions) ||
    Object.keys(value.assertions).length > 256 ||
    Object.entries(value.assertions).some(
      ([key, result]) =>
        !key || key.length > 128 || typeof result !== "boolean",
    )
  )
    throw new Error("Result assertions are malformed");
  stringArray(value.evidence, "Result evidence", 1024);
  stringArray(value.diagnostics, "Result diagnostics", 256);
  return value as QualificationAdapterResult;
}

export async function runQualificationMatrix(
  manifestInput: unknown,
  options: {
    readFile(path: string): Promise<Uint8Array>;
    sha256(bytes: Uint8Array): Promise<string>;
  },
): Promise<QualificationReport> {
  const manifest = parseQualificationManifest(manifestInput);
  const results: QualificationReport["results"] = [];
  for (const item of [...manifest.cases].sort((a, b) =>
    a.id.localeCompare(b.id),
  )) {
    const base = {
      caseId: item.id,
      profile: item.profile,
      expectedOutcome: item.expectedOutcome,
      resources: { inputBytes: 0, resultBytes: 0, durationMs: 0, entities: 0 },
      assertions: {},
      evidence: [],
      diagnostics: [] as string[],
      inputHash: item.input.sha256,
      resultHash: item.result.sha256,
    };
    try {
      const [inputBytes, resultBytes] = await Promise.all([
        options.readFile(item.input.path),
        options.readFile(item.result.path),
      ]);
      base.resources.inputBytes = inputBytes.byteLength;
      base.resources.resultBytes = resultBytes.byteLength;
      if (inputBytes.byteLength > item.limits.maxInputBytes)
        throw new Error(`Input exceeds ${item.limits.maxInputBytes} bytes`);
      if (resultBytes.byteLength > item.limits.maxResultBytes)
        throw new Error(`Result exceeds ${item.limits.maxResultBytes} bytes`);
      const [inputHash, resultHash] = await Promise.all([
        options.sha256(inputBytes),
        options.sha256(resultBytes),
      ]);
      if (inputHash !== item.input.sha256)
        throw new Error(`Input checksum mismatch: received ${inputHash}`);
      if (resultHash !== item.result.sha256)
        throw new Error(`Result checksum mismatch: received ${resultHash}`);
      let decoded: unknown;
      try {
        decoded = JSON.parse(
          new TextDecoder("utf-8", { fatal: true }).decode(resultBytes),
        );
      } catch {
        throw new Error("Adapter result is not valid UTF-8 JSON");
      }
      const result = parseQualificationResult(decoded);
      if (result.fixtureId !== item.id)
        throw new Error("Adapter result fixture id does not match manifest");
      if (result.profile !== item.profile)
        throw new Error("Adapter result profile does not match manifest");
      const diagnostics = [...result.diagnostics];
      const failed = item.requiredAssertions.filter(
        (name) => result.assertions[name] !== true,
      );
      if (failed.length)
        diagnostics.push(`Failed assertions: ${failed.join(", ")}`);
      if (result.metrics.durationMs > item.limits.maxDurationMs)
        diagnostics.push(`Duration exceeds ${item.limits.maxDurationMs} ms`);
      if (result.metrics.entities > item.limits.maxEntities)
        diagnostics.push(`Entity count exceeds ${item.limits.maxEntities}`);
      if (result.evidence.length > item.limits.maxEvidenceItems)
        diagnostics.push(
          `Evidence count exceeds ${item.limits.maxEvidenceItems}`,
        );
      if (result.outcome !== item.expectedOutcome)
        diagnostics.push(
          `Expected ${item.expectedOutcome}, received ${result.outcome}`,
        );
      results.push({
        ...base,
        status: diagnostics.length ? "fail" : "pass",
        actualOutcome: result.outcome,
        capability: result.capability,
        runtime: result.runtime,
        resources: {
          ...base.resources,
          durationMs: result.metrics.durationMs,
          entities: result.metrics.entities,
        },
        assertions: Object.fromEntries(
          Object.entries(result.assertions).sort(([a], [b]) =>
            a.localeCompare(b),
          ),
        ),
        evidence: [...result.evidence].sort(),
        diagnostics,
      });
    } catch (error) {
      results.push({
        ...base,
        status: "fail",
        diagnostics: [error instanceof Error ? error.message : String(error)],
      });
    }
  }
  return {
    schemaVersion: 1,
    suiteId: manifest.suiteId,
    suiteVersion: manifest.suiteVersion,
    reportTimestamp: manifest.reportTimestamp,
    summary: {
      pass: results.filter(({ status }) => status === "pass").length,
      fail: results.filter(({ status }) => status === "fail").length,
    },
    results,
  };
}
