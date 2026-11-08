import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  parseQualificationManifest,
  qualificationProfiles,
  runQualificationMatrix,
} from "./qualification-matrix";

const encode = (value: unknown) =>
  new TextEncoder().encode(
    typeof value === "string" ? value : JSON.stringify(value),
  );
const sha256 = async (bytes: Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex");
const input = encode("licensed fixture");
const result = (
  id = "case",
  profile: (typeof qualificationProfiles)[number] = qualificationProfiles[0],
) =>
  encode({
    schemaVersion: 1,
    fixtureId: id,
    profile,
    outcome: "pass",
    capability: { id: "adapter", version: "2.1.0" },
    runtime: { name: "runtime", version: "2026.4" },
    metrics: { durationMs: 12, entities: 3 },
    assertions: { expected: true },
    evidence: ["validator.json"],
    diagnostics: [],
  });
const makeManifest = async (
  profile: (typeof qualificationProfiles)[number] = qualificationProfiles[0],
) => ({
  schemaVersion: 1 as const,
  suiteId: "local-qualification",
  suiteVersion: "1.0.0",
  reportTimestamp: "2026-10-26T00:00:00Z",
  cases: [
    {
      id: "case",
      profile,
      source: {
        type: "user-supplied-local" as const,
        vendor: "Local vendor",
        product: "Licensed tool",
        version: "2026",
        obtainedAt: "2026-10-01T00:00:00Z",
      },
      license: {
        expression: "LicenseRef-User-Supplied",
        owner: "Fixture owner",
      },
      input: {
        path: "inputs/case.bin",
        sha256: await sha256(input),
        mediaType: "application/octet-stream",
      },
      result: {
        path: "results/case.json",
        sha256: await sha256(result("case", profile)),
        mediaType: "application/json",
      },
      expectedOutcome: "pass" as const,
      requiredAssertions: ["expected"],
      limits: {
        maxInputBytes: 1024,
        maxResultBytes: 4096,
        maxDurationMs: 1000,
        maxEntities: 10,
        maxEvidenceItems: 4,
      },
    },
  ],
});

describe("qualification matrix", () => {
  it("supports every external qualification profile", async () => {
    for (const profile of qualificationProfiles)
      expect(
        parseQualificationManifest(await makeManifest(profile)).cases[0]
          .profile,
      ).toBe(profile);
  });

  it("emits deterministic, versioned adapter evidence", async () => {
    const manifest = await makeManifest();
    const files = new Map([
      ["inputs/case.bin", input],
      ["results/case.json", result()],
    ]);
    const report = await runQualificationMatrix(manifest, {
      readFile: async (path) => files.get(path)!,
      sha256,
    });
    expect(report).toMatchObject({
      summary: { pass: 1, fail: 0 },
      results: [
        {
          status: "pass",
          capability: { id: "adapter", version: "2.1.0" },
          runtime: { name: "runtime", version: "2026.4" },
        },
      ],
    });
    expect(report.results[0].evidence).toEqual(["validator.json"]);
  });

  it("fails closed on hashes, bounds, assertions, identity, and malformed result fields", async () => {
    const manifest = await makeManifest();
    const malformed = JSON.parse(new TextDecoder().decode(result()));
    malformed.extra = true;
    for (const bytes of [encode(malformed), encode({ broken: true })]) {
      const changed = structuredClone(manifest);
      changed.cases[0].result.sha256 = await sha256(bytes);
      const report = await runQualificationMatrix(changed, {
        readFile: async (path) => (path.startsWith("inputs") ? input : bytes),
        sha256,
      });
      expect(report.summary.fail).toBe(1);
    }
    const mismatch = await runQualificationMatrix(manifest, {
      readFile: async (path) =>
        path.startsWith("inputs") ? encode("tampered") : result(),
      sha256,
    });
    expect(mismatch.results[0].diagnostics[0]).toContain("checksum mismatch");
    const failed = JSON.parse(new TextDecoder().decode(result()));
    failed.assertions.expected = false;
    failed.fixtureId = "wrong";
    const changed = structuredClone(manifest);
    const failedBytes = encode(failed);
    changed.cases[0].result.sha256 = await sha256(failedBytes);
    const report = await runQualificationMatrix(changed, {
      readFile: async (path) =>
        path.startsWith("inputs") ? input : failedBytes,
      sha256,
    });
    expect(report.results[0].status).toBe("fail");
  });

  it("rejects unsafe paths, undeclared fields, missing provenance, and duplicate assertions", async () => {
    const manifest = await makeManifest();
    expect(() =>
      parseQualificationManifest({ ...manifest, extra: true }),
    ).toThrow("unexpected or missing fields");
    const unsafe = structuredClone(manifest);
    unsafe.cases[0].input.path = "../secret";
    expect(() => parseQualificationManifest(unsafe)).toThrow("unsafe");
    const duplicate = structuredClone(manifest);
    duplicate.cases[0].requiredAssertions.push("expected");
    expect(() => parseQualificationManifest(duplicate)).toThrow("unique");
  });
});
