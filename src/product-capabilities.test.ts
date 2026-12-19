import { describe, expect, it } from "vitest";
import {
  assessCapabilities,
  capabilitySummary,
  parseProductCapabilities,
  PRODUCT_CAPABILITIES,
} from "./product-capabilities";

describe("product capability qualification", () => {
  it("strictly migrates legacy records and rejects duplicates, cycles, unknown references, and future assessment", () => {
    const legacy = PRODUCT_CAPABILITIES.map(
      ({
        subCapabilities: _subCapabilities,
        dependencies: _dependencies,
        requiredEvidence: _requiredEvidence,
        externalGates: _externalGates,
        lastAssessedAt: _lastAssessedAt,
        ...capability
      }) => capability,
    );
    const migrated = parseProductCapabilities(legacy);
    expect(
      migrated.every(({ lastAssessedAt }) => lastAssessedAt.startsWith("1970")),
    ).toBe(true);

    expect(() =>
      parseProductCapabilities([
        ...PRODUCT_CAPABILITIES,
        PRODUCT_CAPABILITIES[0],
      ]),
    ).toThrow(/Duplicate capability/);
    expect(() =>
      parseProductCapabilities(
        PRODUCT_CAPABILITIES.map((item, index) =>
          index === 0 ? { ...item, dependencies: ["missing"] } : item,
        ),
      ),
    ).toThrow(/unknown missing/);
    expect(() =>
      parseProductCapabilities(
        PRODUCT_CAPABILITIES.map((item, index) =>
          index === 0 ? { ...item, dependencies: [item.id] } : item,
        ),
      ),
    ).toThrow(/cycle/);
    expect(() =>
      parseProductCapabilities(
        PRODUCT_CAPABILITIES.map((item, index) =>
          index === 0
            ? { ...item, lastAssessedAt: "2999-01-01T00:00:00.000Z" }
            : item,
        ),
      ),
    ).toThrow(/assessment time/);
  });

  it("rejects future, expired, and duplicate evidence records", () => {
    const now = "2026-10-26T00:00:00.000Z";
    expect(() =>
      assessCapabilities(
        PRODUCT_CAPABILITIES,
        [{ id: "authoring-tests", issuedAt: "2026-10-27T00:00:00.000Z" }],
        now,
      ),
    ).toThrow(/future/);
    expect(() =>
      assessCapabilities(
        PRODUCT_CAPABILITIES,
        [
          {
            id: "authoring-tests",
            issuedAt: "2026-10-20T00:00:00.000Z",
            expiresAt: "2026-10-25T00:00:00.000Z",
          },
        ],
        now,
      ),
    ).toThrow(/expired/);
    expect(() =>
      assessCapabilities(
        PRODUCT_CAPABILITIES,
        ["authoring-tests", "authoring-tests"],
        now,
      ),
    ).toThrow(/duplicated/);
  });

  it("fails closed when qualification evidence, children, or external gates are outstanding", () => {
    const assessed = assessCapabilities(PRODUCT_CAPABILITIES, [
      "authoring-tests",
    ]);
    const modeling = assessed.find(({ id }) => id === "direct-modeling");
    const skp = assessed.find(({ id }) => id === "skp");
    expect(modeling?.effectiveStatus).toBe("partial");
    expect(modeling?.blockers).toContain(
      "child not qualified: dynamic-components",
    );
    expect(skp?.blockers).toContain("external gate: licensed-skp-sdk");
    expect(assessed.map(({ id }) => id)).toEqual(
      [...assessed.map(({ id }) => id)].sort(),
    );
  });

  it("tracks every studio domain with non-empty evidence and keeps externally gated domains partial", () => {
    expect(new Set(PRODUCT_CAPABILITIES.map(({ group }) => group))).toEqual(
      new Set([
        "modeling",
        "documentation",
        "visualization",
        "openBIM",
        "studio",
        "ai",
      ]),
    );
    expect(capabilitySummary().complete).toBe(false);
    expect(capabilitySummary().partial).toBeGreaterThan(0);

    const expectedPartialIds = [
      "ai-assistant",
      "documentation",
      "terrain",
      "point-cloud",
      "dwg",
      "extensions",
      "energy",
      "collaboration",
      "presentation",
    ];
    for (const id of expectedPartialIds) {
      const capability = PRODUCT_CAPABILITIES.find((item) => item.id === id);
      expect(capability, id).toMatchObject({ status: "partial" });
      expect(capability!.evidence.length, id).toBeGreaterThan(0);
    }

    for (const capability of PRODUCT_CAPABILITIES) {
      expect(capability.evidence.length, capability.id).toBeGreaterThan(0);
      expect(capability.requiredEvidence.length, capability.id).toBeGreaterThan(
        0,
      );
    }
  });

  it("reports completion only with explicit external qualification and evidence", () => {
    const qualified = PRODUCT_CAPABILITIES.map((capability) => ({
      ...capability,
      status: "qualified" as const,
      implementationStatus: "implemented" as const,
      qualificationStatus: "externally-qualified" as const,
      evidence: capability.evidence.length ? capability.evidence : ["verified"],
      subCapabilities: [],
      externalGates: [],
    }));
    const evidence = qualified.flatMap(
      ({ requiredEvidence }) => requiredEvidence,
    );
    expect(capabilitySummary(qualified, new Set(evidence)).complete).toBe(true);
    expect(
      capabilitySummary(
        qualified.map((capability, index) =>
          index === 0
            ? {
                ...capability,
                qualificationStatus: "internally-qualified" as const,
              }
            : capability,
        ),
        new Set(evidence),
      ).complete,
    ).toBe(false);
  });
});
