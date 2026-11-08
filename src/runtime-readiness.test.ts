import { describe, expect, it } from "vitest";
import {
  RUNTIME_CAPABILITIES,
  assessRuntimeReadiness,
  type RuntimeCapability,
  type RuntimeProbe,
} from "./runtime-readiness";

const assessedAt = "2026-10-26T10:45:00.000Z";
const sha = "a".repeat(64);

function probe(
  capability: RuntimeCapability,
  overrides: Partial<RuntimeProbe> = {},
): RuntimeProbe {
  return {
    capability,
    adapter: `${capability}-adapter`,
    version: "1.0.0",
    license:
      capability === "dwg-adapter"
        ? { kind: "commercial", status: "valid", identifier: "dwg-seat-1" }
        : {
            kind: "open-source",
            status: "valid",
            identifier: "SPDX:Apache-2.0",
          },
    availability: "available",
    latencyMs: 25,
    observedAt: "2026-10-26T10:44:30.000Z",
    provenance: {
      source: "local-runtime-probe",
      method: "bounded-smoke-test",
      collectedAt: "2026-10-26T10:44:30.000Z",
      evidenceSha256: sha,
    },
    ...overrides,
  };
}

function input(
  overrides: Partial<Record<RuntimeCapability, Partial<RuntimeProbe>>> = {},
) {
  return {
    assessedAt,
    probes: RUNTIME_CAPABILITIES.map((capability) =>
      probe(capability, overrides[capability]),
    ),
  };
}

describe("runtime readiness", () => {
  it("assesses every required runtime deterministically with stable SHA-256 identities", () => {
    const first = assessRuntimeReadiness(input());
    const second = assessRuntimeReadiness(input());

    expect(first).toEqual(second);
    expect(first).toMatchObject({
      status: "healthy",
      ready: true,
      blockers: [],
    });
    expect(first.capabilities.map(({ capability }) => capability)).toEqual(
      RUNTIME_CAPABILITIES,
    );
    expect(first.identity).toMatch(/^[a-f0-9]{64}$/);
    expect(
      first.capabilities.every(({ identity }) =>
        /^[a-f0-9]{64}$/.test(identity),
      ),
    ).toBe(true);
  });

  it("degrades licensed DWG only when the independently verified DXF fallback is healthy", () => {
    const result = assessRuntimeReadiness(
      input({
        "dwg-adapter": {
          availability: "unavailable",
          license: {
            kind: "commercial",
            status: "missing",
            identifier: "dwg-seat-1",
          },
        },
      }),
    );
    const dwg = result.capabilities.find(
      ({ capability }) => capability === "dwg-adapter",
    );

    expect(result).toMatchObject({
      status: "degraded",
      ready: true,
      blockers: [],
    });
    expect(dwg).toMatchObject({
      status: "degraded",
      verifiedFallback: { capability: "dxf-fallback" },
      blockers: [{ code: "unavailable" }, { code: "license-invalid" }],
    });
  });

  it("fails closed when DWG and its DXF fallback are unavailable", () => {
    const result = assessRuntimeReadiness(
      input({
        "dwg-adapter": { availability: "unavailable" },
        "dxf-fallback": { availability: "unavailable" },
      }),
    );

    expect(result.status).toBe("unavailable");
    expect(result.ready).toBe(false);
    expect(result.blockers.map(({ capability }) => capability)).toEqual([
      "dwg-adapter",
      "dxf-fallback",
    ]);
    expect(
      result.capabilities.find(({ capability }) => capability === "dwg-adapter")
        ?.verifiedFallback,
    ).toBeNull();
  });

  it("reports latency degradation without inventing qualification", () => {
    const result = assessRuntimeReadiness(
      input({ "luxcore-rendering": { latencyMs: 2_001 } }),
    );
    expect(result).toMatchObject({ status: "degraded", ready: true });
    expect(
      result.capabilities.find(
        ({ capability }) => capability === "luxcore-rendering",
      ),
    ).toMatchObject({ status: "degraded", verifiedFallback: null });
  });

  it.each([
    ["unknown fields", () => ({ ...input(), fabricated: true })],
    [
      "unbounded latency",
      () => input({ "ifc-service": { latencyMs: Number.MAX_SAFE_INTEGER } }),
    ],
    [
      "stale observation",
      () =>
        input({
          "occt-geometry": { observedAt: "2026-10-26T10:00:00.000Z" },
        }),
    ],
    [
      "stale provenance",
      () =>
        input({
          "ai-provider": {
            provenance: {
              source: "local-runtime-probe",
              method: "bounded-smoke-test",
              collectedAt: "2026-10-26T10:00:00.000Z",
              evidenceSha256: sha,
            },
          },
        }),
    ],
    [
      "duplicate capability",
      () => {
        const value = input();
        value.probes[1] = probe("occt-geometry");
        return value;
      },
    ],
  ])(
    "rejects malformed, unbounded, or stale probes: %s",
    (_label, makeInput) => {
      expect(() => assessRuntimeReadiness(makeInput())).toThrow();
    },
  );
});
