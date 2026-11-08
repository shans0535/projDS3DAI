import { describe, expect, it } from "vitest";
import { verifyReleaseProvenance } from "./release-provenance";

const provenance = {
  version: 1,
  productVersion: "0.1.0",
  sourceCommit: "a".repeat(40),
  sourceDirty: false,
  packageLockSha256: "b".repeat(64),
  cargoLockSha256: "c".repeat(64),
  sbomSha256: "d".repeat(64),
  artifactSha256: "e".repeat(64),
  nodeVersion: "22.20.0",
  rustVersion: "1.90.0",
  generatedAt: "2026-10-01T00:00:00.000Z",
};

describe("release provenance", () => {
  it("seals a clean immutable release identity", () => {
    expect(verifyReleaseProvenance(provenance).identity).toMatch(
      /^[a-f0-9]{64}$/,
    );
  });

  it("rejects dirty, incomplete, and malformed release evidence", () => {
    expect(() =>
      verifyReleaseProvenance({ ...provenance, sourceDirty: true }),
    ).toThrow(/clean source/);
    expect(() =>
      verifyReleaseProvenance({ ...provenance, sourceCommit: "main" }),
    ).toThrow(/source identity/);
    expect(() =>
      verifyReleaseProvenance({ ...provenance, artifactSha256: "unknown" }),
    ).toThrow(/artifactSha256/);
  });
});
