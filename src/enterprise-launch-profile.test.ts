import { describe, expect, it } from "vitest";
import {
  assessEnterpriseLaunchProfile,
  parseEnterpriseLaunchProfile,
} from "./enterprise-launch-profile";
import { PRODUCT_CAPABILITIES } from "./product-capabilities";

const profile = {
  version: 1,
  productVersion: "0.1.0",
  entries: PRODUCT_CAPABILITIES.map((capability) => ({
    capabilityId: capability.id,
    disposition:
      capability.id === "release-readiness" ? "supported" : "blocked",
    requiredEvidence:
      capability.id === "release-readiness" ? ["release-owner-signoff"] : [],
    acceptedExternalGates: [],
  })),
};

describe("enterprise launch profile", () => {
  it("requires exact bounded coverage", () => {
    expect(parseEnterpriseLaunchProfile(profile).entries).toHaveLength(
      PRODUCT_CAPABILITIES.length,
    );
    expect(() =>
      assessEnterpriseLaunchProfile(
        { ...profile, entries: profile.entries.slice(1) },
        PRODUCT_CAPABILITIES,
        [],
      ),
    ).toThrow(/cover every/);
    expect(() =>
      parseEnterpriseLaunchProfile({ ...profile, unexpected: true }),
    ).toThrow(/shape/);
  });

  it("does not make incomplete or externally blocked capabilities usable", () => {
    const assessed = assessEnterpriseLaunchProfile(
      profile,
      PRODUCT_CAPABILITIES,
      ["release-owner-signoff"],
    );
    expect(assessed.every(({ usable }) => !usable)).toBe(true);
    expect(
      assessed.find(({ capabilityId }) => capabilityId === "release-readiness")
        ?.blockers,
    ).toContain("unaccepted external gate: release-owner-signoff");
  });
});
