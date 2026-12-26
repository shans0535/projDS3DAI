import { describe, expect, it } from "vitest";
import { circleProfile, normalizeProfile } from "./geometry";
import { arcPoints } from "./shape-outlines";

describe("curved face profiles", () => {
  it("creates a valid segmented circle at the requested radius", () => {
    const profile = circleProfile([1, 0, 2], [3, 0, 2], 32);
    expect(profile).toHaveLength(32);
    expect(normalizeProfile(profile)).not.toBeNull();
    for (const point of profile)
      expect(Math.hypot(point[0] - 1, point[2] - 2)).toBeCloseTo(2);
  });

  it("creates a valid semicircular face and rejects negligible spans", () => {
    const profile = arcPoints([0, 0, 0], [4, 0, 0], 2, [0, 1, 0]);
    expect(profile.length).toBeGreaterThanOrEqual(24);
    expect(normalizeProfile(profile)).not.toBeNull();
    expect(circleProfile([0, 0, 0], [0.01, 0, 0])).toEqual([]);
    expect(arcPoints([0, 0, 0], [0.005, 0, 0], 0.01, [0, 1, 0])).toEqual([]);
  });
});
