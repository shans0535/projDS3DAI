import { describe, expect, it } from "vitest";
import {
  createConstructionPackage,
  compareConstructionRevisions,
} from "./construction-systems";
import { createSupertallProject } from "./supertall-generator";

describe("construction-grade coordination systems", () => {
  it("generates façade, transport, analytical, MEP, document and audit packages", () => {
    const project = createSupertallProject();
    const result = createConstructionPackage(project);
    expect(result.curtainWall.panels.length).toBeGreaterThan(3000);
    expect(result.curtainWall.mullionCount).toBe(
      result.curtainWall.panels.length * 2,
    );
    expect(result.verticalTransport.zones).toHaveLength(5);
    expect(result.verticalTransport.refugeLevelIds.length).toBeGreaterThan(5);
    expect(result.analytical.nodes).toHaveLength(12);
    expect(result.analytical.loadCases.map((item) => item.kind)).toEqual([
      "dead",
      "live",
      "wind-x",
      "wind-z",
    ]);
    expect(result.mep.systems).toHaveLength(5);
    expect(result.mep.penetrations).toBe(840);
    expect(result.documents.drawingRegister).toHaveLength(
      project.sheets.length,
    );
    expect(result.audit[0].action).toContain("generated");
  });

  it("reports deterministic revision impact", () => {
    const before = createSupertallProject({ storeys: 100 });
    const after = createSupertallProject({ storeys: 120 });
    const comparison = compareConstructionRevisions(before, after);
    expect(comparison.levels).toBe(20);
    expect(comparison.elements).toBe(20);
  });
});
