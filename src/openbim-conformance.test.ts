import { describe, expect, it } from "vitest";
import {
  createIdsAdapter,
  parseConformanceManifest,
  runConformanceSuite,
  type ConformanceAdapter,
  type ConformanceFixture,
  type ConformanceManifest,
} from "./openbim-conformance";
import { parseIdsValidationResults } from "./ids-results";
import { createEmptyProject } from "./model";

const bytes = (value: string) => new TextEncoder().encode(value);
const fixture = (
  id: string,
  kind: "ifc" | "bcf" | "ids" = "ifc",
): ConformanceFixture => ({
  id,
  kind,
  path: `${kind}/${id}.json`,
  sha256: "a".repeat(64),
  source: { type: "in-repository-synthetic", uri: `fixtures/${id}` },
  license: { spdx: "CC0-1.0", copyright: "Fixture authors" },
  expectation: "supported",
  invariants: ["roundtrip"],
  limits: {
    maxInputBytes: 10000,
    maxOutputBytes: 10000,
    maxDurationMs: 100,
    maxEntities: 10,
  },
});
const manifest = (...fixtures: ConformanceFixture[]): ConformanceManifest => ({
  schemaVersion: 1,
  suiteId: "test",
  suiteVersion: "1.0.0",
  title: "Test",
  fixtures,
});
const adapter: ConformanceAdapter = {
  available: true,
  implementation: "test-adapter",
  async execute() {
    return {
      outcome: "supported",
      diagnostics: [],
      invariants: { roundtrip: true },
      outputBytes: 2,
      entityCount: 1,
      evidence: ["z", "a"],
    };
  },
};
const options = {
  implementationVersion: "0.1.0",
  readFixture: async () => bytes("{}"),
  sha256: async () => "a".repeat(64),
  adapters: { ifc: adapter },
  now: () => "2026-01-01T00:00:00.000Z",
  clock: () => 0,
  elapsedMs: () => 7,
};

describe("openBIM conformance harness", () => {
  it("validates strict manifest metadata and paths", () => {
    expect(
      parseConformanceManifest(manifest(fixture("safe"))).suiteVersion,
    ).toBe("1.0.0");
    expect(() =>
      parseConformanceManifest(
        manifest({ ...fixture("unsafe"), path: "../vendor.ifc" }),
      ),
    ).toThrow("unsafe");
    expect(() =>
      parseConformanceManifest(manifest({ ...fixture("hash"), sha256: "bad" })),
    ).toThrow("SHA-256");
  });

  it("rejects resource limits above local safety caps", () => {
    const excessive = {
      ...fixture("excessive"),
      limits: { ...fixture("excessive").limits, maxEntities: 250001 },
    };
    expect(() => parseConformanceManifest(manifest(excessive))).toThrow(
      "excessive resource limits",
    );
  });

  it("orders reports deterministically and records evidence/resources", async () => {
    const report = await runConformanceSuite(
      manifest(fixture("z"), fixture("a")),
      options,
    );
    expect(report.results.map(({ fixtureId }) => fixtureId)).toEqual([
      "a",
      "z",
    ]);
    expect(report.results[0]).toMatchObject({
      status: "pass",
      durationMs: 7,
      resources: { inputBytes: 2, outputBytes: 2, entityCount: 1 },
      evidence: ["a", "z"],
    });
    expect(report.summary).toEqual({ pass: 2, fail: 0, skipped: 0 });
    expect(report.compatibility).toEqual([
      expect.objectContaining({
        source: {
          type: "in-repository-synthetic",
          vendor: "Synthetic",
          product: "test",
          version: "1.0.0",
        },
        kind: "ifc",
        fixtures: 2,
        status: "compatible",
        fixtureIds: ["a", "z"],
      }),
    ]);
  });

  it("accepts licensed user-supplied local fixtures and builds a vendor compatibility matrix", async () => {
    const source = {
      type: "user-supplied-local" as const,
      uri: "local://fixtures/vendor.ifc",
      vendor: "Vendor",
      product: "Authoring Suite",
      version: "2026",
      obtainedAt: "2026-10-01T00:00:00Z",
    };
    const vendorFixture = {
      ...fixture("vendor"),
      source,
      license: { spdx: "LicenseRef-User-Supplied", copyright: "Fixture owner" },
    };
    expect(
      parseConformanceManifest(manifest(vendorFixture)).fixtures[0].source,
    ).toEqual(source);
    const report = await runConformanceSuite(manifest(vendorFixture), options);
    expect(report.compatibility).toEqual([
      expect.objectContaining({
        source: {
          type: "user-supplied-local",
          vendor: "Vendor",
          product: "Authoring Suite",
          version: "2026",
        },
        kind: "ifc",
        status: "compatible",
      }),
    ]);
  });

  it("rejects incomplete vendor provenance and reports failures as incompatible", async () => {
    const source = {
      type: "user-supplied-local" as const,
      uri: "local://vendor.ifc",
      vendor: "Vendor",
      product: "Suite",
      version: "1",
      obtainedAt: "invalid",
    };
    expect(() =>
      parseConformanceManifest(manifest({ ...fixture("vendor"), source })),
    ).toThrow("obtainedAt");
    const failing: ConformanceAdapter = {
      ...adapter,
      async execute() {
        return {
          outcome: "unsupported",
          diagnostics: [],
          invariants: { roundtrip: true },
          outputBytes: 0,
          entityCount: 0,
          evidence: [],
        };
      },
    };
    const validSource = { ...source, obtainedAt: "2026-01-01T00:00:00Z" };
    const report = await runConformanceSuite(
      manifest({ ...fixture("vendor"), source: validSource }),
      { ...options, adapters: { ifc: failing } },
    );
    expect(report.compatibility[0]).toMatchObject({
      status: "incompatible",
      summary: { pass: 0, fail: 1, skipped: 0 },
    });
  });

  it("fails checksum mismatch and oversized input/output", async () => {
    const mismatch = await runConformanceSuite(manifest(fixture("checksum")), {
      ...options,
      sha256: async () => "b".repeat(64),
    });
    expect(mismatch.results[0].diagnostics[0]).toContain("Checksum mismatch");
    const inputFixture = {
      ...fixture("large-input"),
      limits: { ...fixture("large-input").limits, maxInputBytes: 1 },
    };
    const input = await runConformanceSuite(manifest(inputFixture), options);
    expect(input.results[0].diagnostics[0]).toContain("Input exceeds");
    const oversized: ConformanceAdapter = {
      ...adapter,
      async execute() {
        return {
          outcome: "supported",
          diagnostics: [],
          invariants: { roundtrip: true },
          outputBytes: 10001,
          entityCount: 11,
          evidence: [],
        };
      },
    };
    const report = await runConformanceSuite(manifest(fixture("oversized")), {
      ...options,
      adapters: { ifc: oversized },
    });
    expect(report.results[0].status).toBe("fail");
    expect(report.results[0].diagnostics).toEqual(
      expect.arrayContaining([
        expect.stringContaining("Output exceeds"),
        expect.stringContaining("Entity count exceeds"),
      ]),
    );
  });

  it("gates unavailable capabilities as skipped", async () => {
    const report = await runConformanceSuite(
      manifest(fixture("missing", "bcf")),
      options,
    );
    expect(report.results[0]).toMatchObject({
      status: "skipped",
      implementation: "unavailable",
    });
  });

  it("covers IDS pass, deliberate validation failure, malformed rejection and project binding", async () => {
    const project = createEmptyProject("IDS");
    project.id = "project";
    project.updatedAt = "revision";
    const idsAdapter = createIdsAdapter(project, parseIdsValidationResults);
    const run = async (
      id: string,
      body: string,
      expectation: "supported" | "unsupported",
      invariant: string,
    ) =>
      runConformanceSuite(
        {
          ...manifest(fixture(id, "ids")),
          fixtures: [
            { ...fixture(id, "ids"), expectation, invariants: [invariant] },
          ],
        },
        {
          ...options,
          readFixture: async () => bytes(body),
          adapters: { ids: idsAdapter },
        },
      );
    const payload = (status: string, projectId = "project") =>
      JSON.stringify({
        schemaVersion: 1,
        format: "ids-validation-results",
        projectId,
        modelRevision: "revision",
        idsTitle: "Synthetic",
        validator: "Test",
        specifications: [
          { id: "s", name: "S", status, message: "", entityIds: [] },
        ],
      });
    expect(
      (await run("pass", payload("passed"), "supported", "ids.validation-pass"))
        .results[0].status,
    ).toBe("pass");
    expect(
      (await run("fail", payload("failed"), "supported", "ids.validation-fail"))
        .results[0].status,
    ).toBe("pass");
    expect(
      (await run("malformed", "{", "unsupported", "input.rejected")).results[0]
        .status,
    ).toBe("pass");
    expect(
      (
        await run(
          "foreign",
          payload("passed", "other"),
          "supported",
          "ids.import-binding",
        )
      ).results[0].status,
    ).toBe("fail");
  });
});
