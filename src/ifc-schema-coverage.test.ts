import { describe, expect, it } from "vitest";
import {
  createIfcCoverageReport,
  parseIfcSchemaCoverage,
} from "./ifc-schema-coverage";

const entry = (entity: string) => ({
  entity,
  attributes: ["Name"],
  relationships: ["ContainedInStructure"],
  properties: ["Pset_Common"],
  representations: ["Body"],
  behavior: {
    import: "supported",
    edit: "supported",
    export: "supported",
    roundtrip: "supported",
    proxy: "unsupported",
  } as const,
});
const matrix = {
  schemaVersion: 1 as const,
  neutralSemanticsVersion: "1.0.0",
  profile: "IFC4-ADD2-TC1" as const,
  entries: [entry("IfcWall"), entry("IfcSlab")],
};

describe("IFC schema coverage", () => {
  it("strictly separates profiles and requires every operation", () => {
    expect(parseIfcSchemaCoverage(matrix).profile).toBe("IFC4-ADD2-TC1");
    expect(() =>
      parseIfcSchemaCoverage({ ...matrix, profile: "IFC4X3" }),
    ).toThrow("profile");
    const incomplete = {
      ...entry("IfcWall"),
      behavior: { import: "supported" },
    };
    expect(() =>
      parseIfcSchemaCoverage({ ...matrix, entries: [incomplete] }),
    ).toThrow("Every operation");
  });

  it("creates deterministic reports and qualification cases", () => {
    const report = createIfcCoverageReport({
      ...matrix,
      entries: [entry("IfcSlab"), entry("IfcWall")],
    });
    expect(report.valid).toBe(true);
    expect(report.totals.roundtrip.supported).toBe(2);
    expect(report.qualificationCases[0]).toBe(
      "IFC4-ADD2-TC1:IfcSlab:import:supported",
    );
  });

  it("fails validation for unsafe declared behavior", () => {
    const unsafe = {
      ...entry("IfcProxyLike"),
      representations: [],
      behavior: {
        import: "unsupported",
        edit: "supported",
        export: "preserved",
        roundtrip: "supported",
        proxy: "unsupported",
      } as const,
    };
    expect(
      createIfcCoverageReport({ ...matrix, entries: [unsafe] }).diagnostics.map(
        ({ code }) => code,
      ),
    ).toEqual(["NO_SAFE_IMPORT", "EDIT_WITHOUT_IMPORT", "INVALID_ROUNDTRIP"]);
  });
});
