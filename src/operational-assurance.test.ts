import { describe, expect, it } from "vitest";
import {
  assessOperationalAssurance,
  OPERATIONAL_CONTROLS,
} from "./operational-assurance";

const evidence = OPERATIONAL_CONTROLS.map((control) => ({
  control,
  artifactSha256: "a".repeat(64),
  verifiedAt: "2026-10-01T00:00:00.000Z",
  expiresAt: "2027-10-01T00:00:00.000Z",
  verifier: "independent-assessor",
}));

describe("operational assurance", () => {
  it("requires current evidence for every production control", () => {
    const ready = assessOperationalAssurance({
      assessedAt: "2026-11-01T00:00:00.000Z",
      evidence,
    });
    expect(ready.ready).toBe(true);
    expect(ready.identity).toMatch(/^[a-f0-9]{64}$/);
    const blocked = assessOperationalAssurance({
      assessedAt: "2026-11-01T00:00:00.000Z",
      evidence: evidence.slice(1),
    });
    expect(blocked.ready).toBe(false);
    expect(blocked.missing).toEqual(["identity"]);
  });

  it("rejects duplicate, future, malformed, and expired evidence", () => {
    expect(() =>
      assessOperationalAssurance({
        assessedAt: "2026-11-01T00:00:00.000Z",
        evidence: [evidence[0], evidence[0]],
      }),
    ).toThrow(/duplicate/);
    expect(() =>
      assessOperationalAssurance({
        assessedAt: "2026-09-01T00:00:00.000Z",
        evidence: [evidence[0]],
      }),
    ).toThrow(/dates/);
    const expired = assessOperationalAssurance({
      assessedAt: "2028-01-01T00:00:00.000Z",
      evidence,
    });
    expect(expired.ready).toBe(false);
    expect(expired.expired).toHaveLength(OPERATIONAL_CONTROLS.length);
  });
});
