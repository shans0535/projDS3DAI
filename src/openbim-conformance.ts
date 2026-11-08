import type { Project } from "./model";

export type FixtureKind = "ifc" | "bcf" | "ids";
export type FixtureExpectation = "supported" | "unsupported";
export type ConformanceStatus = "pass" | "fail" | "skipped";

export type FixtureSource =
  | { type: "in-repository-synthetic"; uri: string }
  | {
      type: "user-supplied-local";
      uri: string;
      vendor: string;
      product: string;
      version: string;
      obtainedAt: string;
    };

export type ConformanceFixture = {
  id: string;
  kind: FixtureKind;
  path: string;
  sha256: string;
  source: FixtureSource;
  license: { spdx: string; copyright: string };
  expectation: FixtureExpectation;
  invariants: string[];
  limits: {
    maxInputBytes: number;
    maxOutputBytes: number;
    maxDurationMs: number;
    maxEntities: number;
  };
};

export type ConformanceManifest = {
  schemaVersion: 1;
  suiteId: string;
  suiteVersion: string;
  title: string;
  fixtures: ConformanceFixture[];
};

export type FixtureExecution = {
  outcome: "supported" | "unsupported";
  diagnostics: string[];
  invariants: Record<string, boolean>;
  outputBytes: number;
  entityCount: number;
  evidence: string[];
};

export type ConformanceAdapter = {
  available: boolean;
  implementation: string;
  execute(
    fixture: ConformanceFixture,
    bytes: Uint8Array,
  ): Promise<FixtureExecution>;
};

export type ConformanceResult = {
  fixtureId: string;
  kind: FixtureKind;
  status: ConformanceStatus;
  expected: FixtureExpectation;
  actual?: FixtureExpectation;
  diagnostics: string[];
  durationMs: number;
  resources: { inputBytes: number; outputBytes: number; entityCount: number };
  implementation: string;
  fixtureHash: string;
  evidence: string[];
};

export type CompatibilityEntry = {
  source: {
    type: FixtureSource["type"];
    vendor: string;
    product: string;
    version: string;
  };
  kind: FixtureKind;
  fixtures: number;
  summary: { pass: number; fail: number; skipped: number };
  status: "compatible" | "incompatible" | "untested";
  fixtureIds: string[];
};

export type ConformanceReport = {
  schemaVersion: 1;
  suiteId: string;
  suiteVersion: string;
  implementationVersion: string;
  generatedAt: string;
  summary: { pass: number; fail: number; skipped: number };
  results: ConformanceResult[];
  compatibility: CompatibilityEntry[];
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const RESOURCE_LIMIT_CAPS = {
  maxInputBytes: 128 * 1024 * 1024,
  maxOutputBytes: 128 * 1024 * 1024,
  maxDurationMs: 10 * 60 * 1000,
  maxEntities: 250_000,
} as const;
const boundedInteger = (value: unknown, cap: number) =>
  Number.isSafeInteger(value) && Number(value) > 0 && Number(value) <= cap;
const requiredText = (value: unknown, label: string, max = 512) => {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.length > max ||
    /[\0\r\n]/.test(value)
  )
    throw new Error(
      `${label} is required and must be bounded single-line text`,
    );
  return value;
};
const validTimestamp = (value: unknown) =>
  typeof value === "string" && Number.isFinite(Date.parse(value));

export function parseConformanceManifest(value: unknown): ConformanceManifest {
  if (!isRecord(value) || value.schemaVersion !== 1)
    throw new Error("Unsupported conformance manifest schema");
  requiredText(value.suiteId, "Suite id");
  requiredText(value.suiteVersion, "Suite version");
  requiredText(value.title, "Suite title");
  if (
    !Array.isArray(value.fixtures) ||
    !value.fixtures.length ||
    value.fixtures.length > 256
  )
    throw new Error("Manifest must contain 1 to 256 fixtures");
  const ids = new Set<string>();
  for (const [index, raw] of value.fixtures.entries()) {
    if (!isRecord(raw)) throw new Error(`Fixture ${index + 1} is malformed`);
    const id = requiredText(raw.id, `Fixture ${index + 1} id`);
    if (ids.has(id)) throw new Error(`Duplicate fixture id ${id}`);
    ids.add(id);
    if (!(["ifc", "bcf", "ids"] as unknown[]).includes(raw.kind))
      throw new Error(`Fixture ${id} has invalid kind`);
    if (!(["supported", "unsupported"] as unknown[]).includes(raw.expectation))
      throw new Error(`Fixture ${id} has invalid expectation`);
    const path = requiredText(raw.path, `Fixture ${id} path`);
    if (
      path.includes("\\") ||
      path.startsWith("/") ||
      path.split("/").some((part) => !part || part === "." || part === "..")
    )
      throw new Error(`Fixture ${id} path is unsafe`);
    if (typeof raw.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(raw.sha256))
      throw new Error(`Fixture ${id} has invalid SHA-256`);
    if (
      !isRecord(raw.source) ||
      !["in-repository-synthetic", "user-supplied-local"].includes(
        String(raw.source.type),
      )
    )
      throw new Error(`Fixture ${id} must declare supported source metadata`);
    requiredText(raw.source.uri, `Fixture ${id} source URI`, 2048);
    if (raw.source.type === "user-supplied-local") {
      requiredText(raw.source.vendor, `Fixture ${id} source vendor`, 256);
      requiredText(raw.source.product, `Fixture ${id} source product`, 256);
      requiredText(raw.source.version, `Fixture ${id} source version`, 128);
      if (!validTimestamp(raw.source.obtainedAt))
        throw new Error(`Fixture ${id} source obtainedAt is invalid`);
    }
    if (!isRecord(raw.license))
      throw new Error(`Fixture ${id} must declare license metadata`);
    requiredText(raw.license.spdx, `Fixture ${id} license SPDX`, 128);
    requiredText(raw.license.copyright, `Fixture ${id} license copyright`, 512);
    if (
      !Array.isArray(raw.invariants) ||
      !raw.invariants.length ||
      raw.invariants.length > 128 ||
      raw.invariants.some(
        (item) => typeof item !== "string" || !item.trim() || item.length > 128,
      )
    )
      throw new Error(`Fixture ${id} must declare bounded invariants`);
    const limits = raw.limits;
    if (
      !isRecord(limits) ||
      ![
        "maxInputBytes",
        "maxOutputBytes",
        "maxDurationMs",
        "maxEntities",
      ].every((key) =>
        boundedInteger(
          limits[key],
          RESOURCE_LIMIT_CAPS[key as keyof typeof RESOURCE_LIMIT_CAPS],
        ),
      )
    )
      throw new Error(`Fixture ${id} has invalid or excessive resource limits`);
  }
  return value as ConformanceManifest;
}

export type HarnessOptions = {
  implementationVersion: string;
  readFixture(path: string): Promise<Uint8Array>;
  sha256(bytes: Uint8Array): Promise<string>;
  adapters: Partial<Record<FixtureKind, ConformanceAdapter>>;
  now?: () => string;
  elapsedMs?: (started: number) => number;
  clock?: () => number;
};

const compatibilityMatrix = (
  manifest: ConformanceManifest,
  results: ConformanceResult[],
): CompatibilityEntry[] => {
  const groups = new Map<
    string,
    {
      source: CompatibilityEntry["source"];
      kind: FixtureKind;
      fixtureIds: string[];
    }
  >();
  for (const fixture of manifest.fixtures) {
    const source =
      fixture.source.type === "user-supplied-local"
        ? {
            type: fixture.source.type,
            vendor: fixture.source.vendor,
            product: fixture.source.product,
            version: fixture.source.version,
          }
        : {
            type: fixture.source.type,
            vendor: "Synthetic",
            product: manifest.suiteId,
            version: manifest.suiteVersion,
          };
    const key = JSON.stringify([
      source.type,
      source.vendor,
      source.product,
      source.version,
      fixture.kind,
    ]);
    const group = groups.get(key) ?? {
      source,
      kind: fixture.kind,
      fixtureIds: [],
    };
    group.fixtureIds.push(fixture.id);
    groups.set(key, group);
  }
  return [...groups.values()]
    .map((group) => {
      const groupResults = results.filter(({ fixtureId }) =>
        group.fixtureIds.includes(fixtureId),
      );
      const count = (status: ConformanceStatus) =>
        groupResults.filter((result) => result.status === status).length;
      const summary = {
        pass: count("pass"),
        fail: count("fail"),
        skipped: count("skipped"),
      };
      const status: CompatibilityEntry["status"] = summary.fail
        ? "incompatible"
        : summary.skipped
          ? "untested"
          : "compatible";
      return {
        source: group.source,
        kind: group.kind,
        fixtures: groupResults.length,
        summary,
        status,
        fixtureIds: [...group.fixtureIds].sort(),
      };
    })
    .sort((a, b) =>
      JSON.stringify([
        a.source.vendor,
        a.source.product,
        a.source.version,
        a.kind,
      ]).localeCompare(
        JSON.stringify([
          b.source.vendor,
          b.source.product,
          b.source.version,
          b.kind,
        ]),
      ),
    );
};

export async function runConformanceSuite(
  manifestInput: unknown,
  options: HarnessOptions,
): Promise<ConformanceReport> {
  const manifest = parseConformanceManifest(manifestInput);
  const results: ConformanceResult[] = [];
  for (const fixture of [...manifest.fixtures].sort((a, b) =>
    a.id.localeCompare(b.id),
  )) {
    const adapter = options.adapters[fixture.kind];
    const base = {
      fixtureId: fixture.id,
      kind: fixture.kind,
      expected: fixture.expectation,
      implementation: adapter?.implementation ?? "unavailable",
      fixtureHash: fixture.sha256,
    };
    if (!adapter?.available) {
      results.push({
        ...base,
        status: "skipped",
        diagnostics: [
          `${fixture.kind.toUpperCase()} capability is unavailable`,
        ],
        durationMs: 0,
        resources: { inputBytes: 0, outputBytes: 0, entityCount: 0 },
        evidence: [],
      });
      continue;
    }
    const started = (options.clock ?? Date.now)();
    let inputBytes = 0;
    try {
      const bytes = await options.readFixture(fixture.path);
      inputBytes = bytes.byteLength;
      if (inputBytes > fixture.limits.maxInputBytes)
        throw new Error(`Input exceeds ${fixture.limits.maxInputBytes} bytes`);
      const hash = await options.sha256(bytes);
      if (hash !== fixture.sha256)
        throw new Error(
          `Checksum mismatch: expected ${fixture.sha256}, received ${hash}`,
        );
      const execution = await adapter.execute(fixture, bytes);
      const durationMs = Math.max(
        0,
        Math.round(
          (options.elapsedMs ?? ((start) => Date.now() - start))(started),
        ),
      );
      const failedInvariants = fixture.invariants.filter(
        (name) => execution.invariants[name] !== true,
      );
      const diagnostics = [...execution.diagnostics];
      if (durationMs > fixture.limits.maxDurationMs)
        diagnostics.push(`Duration exceeds ${fixture.limits.maxDurationMs} ms`);
      if (execution.outputBytes > fixture.limits.maxOutputBytes)
        diagnostics.push(
          `Output exceeds ${fixture.limits.maxOutputBytes} bytes`,
        );
      if (execution.entityCount > fixture.limits.maxEntities)
        diagnostics.push(`Entity count exceeds ${fixture.limits.maxEntities}`);
      if (failedInvariants.length)
        diagnostics.push(`Failed invariants: ${failedInvariants.join(", ")}`);
      const status =
        execution.outcome === fixture.expectation && diagnostics.length === 0
          ? "pass"
          : "fail";
      results.push({
        ...base,
        status,
        actual: execution.outcome,
        diagnostics,
        durationMs,
        resources: {
          inputBytes,
          outputBytes: execution.outputBytes,
          entityCount: execution.entityCount,
        },
        evidence: [...execution.evidence].sort(),
      });
    } catch (error) {
      results.push({
        ...base,
        status: "fail",
        diagnostics: [error instanceof Error ? error.message : String(error)],
        durationMs: Math.max(
          0,
          Math.round(
            (options.elapsedMs ?? ((start) => Date.now() - start))(started),
          ),
        ),
        resources: { inputBytes, outputBytes: 0, entityCount: 0 },
        evidence: [],
      });
    }
  }
  const count = (status: ConformanceStatus) =>
    results.filter((result) => result.status === status).length;
  return {
    schemaVersion: 1,
    suiteId: manifest.suiteId,
    suiteVersion: manifest.suiteVersion,
    implementationVersion: options.implementationVersion,
    generatedAt: (options.now ?? (() => new Date().toISOString()))(),
    summary: {
      pass: count("pass"),
      fail: count("fail"),
      skipped: count("skipped"),
    },
    results,
    compatibility: compatibilityMatrix(manifest, results),
  };
}

export function createIdsAdapter(
  project: Project,
  parse: (
    input: string,
    project: Project,
    sourceName: string,
    idFactory: () => string,
    now: () => string,
  ) => { passed: number; failed: number; specifications: unknown[] },
): ConformanceAdapter {
  return {
    available: true,
    implementation: "FORM AI IDS result importer",
    async execute(fixture, bytes) {
      try {
        const run = parse(
          new TextDecoder().decode(bytes),
          project,
          fixture.path,
          () => `conformance-${fixture.id}`,
          () => "1970-01-01T00:00:00.000Z",
        );
        const invariants: Record<string, boolean> = {
          "ids.import-binding": true,
          "ids.validation-pass": run.passed > 0 && run.failed === 0,
          "ids.validation-fail": run.failed > 0,
        };
        return {
          outcome: "supported",
          diagnostics: [],
          invariants,
          outputBytes: JSON.stringify(run).length,
          entityCount: run.specifications.length,
          evidence: ["src/ids-results.ts", fixture.path],
        };
      } catch (error) {
        const invariants: Record<string, boolean> = { "input.rejected": true };
        return {
          outcome: "unsupported",
          diagnostics:
            fixture.expectation === "unsupported"
              ? []
              : [error instanceof Error ? error.message : String(error)],
          invariants,
          outputBytes: 0,
          entityCount: 0,
          evidence: ["src/ids-results.ts", fixture.path],
        };
      }
    },
  };
}
