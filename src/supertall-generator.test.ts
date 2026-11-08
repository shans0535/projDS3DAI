import { describe, expect, it } from "vitest";
import { validateProjectDocument } from "./project-document";
import {
  createSupertallProject,
  DEFAULT_SUPERTALL_CONFIG,
  triWingProfile,
} from "./supertall-generator";

describe("parametric supertall generator", () => {
  it("creates a valid 168-storey BIM systems study", () => {
    const project = createSupertallProject();
    expect(validateProjectDocument(project)).toEqual([]);
    expect(project.levels).toHaveLength(168);
    expect(project.directSolids).toHaveLength(170);
    expect(project.columns).toHaveLength(6);
    expect(project.levels[project.levels.length - 1].elevation).toBeCloseTo(
      167 * 3.9,
    );
    expect(project.propertySets[0].properties.WindEngineeringRequired).toBe(
      true,
    );
  });

  it("generates stepped floor plates that reduce toward the crown", () => {
    const project = createSupertallProject();
    const base = project.directSolids[0].profile;
    const crown =
      project.directSolids[DEFAULT_SUPERTALL_CONFIG.storeys - 1].profile;
    const extent = (profile: [number, number, number][]) =>
      Math.max(...profile.map((point) => Math.hypot(point[0], point[2])));
    expect(extent(base)).toBeGreaterThan(extent(crown) * 2);
    expect(
      new Set(
        project.directSolids
          .slice(0, 168)
          .map((solid) => solid.geometry.recipeHash),
      ).size,
    ).toBeGreaterThan(7);
  });

  it("bounds unsafe inputs and creates deterministic tri-wing profiles", () => {
    const project = createSupertallProject({ storeys: 999, floorToFloor: 20 });
    expect(project.levels).toHaveLength(240);
    expect(project.levels[1].elevation).toBe(6);
    expect(triWingProfile(30)).toHaveLength(12);
    expect(triWingProfile(30)).toEqual(triWingProfile(30));
  });
});
