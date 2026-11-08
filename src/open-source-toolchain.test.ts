import { describe, expect, it } from "vitest";
import {
  createBcfPackage,
  createCalculixPackage,
  createIdsDocument,
  createOpenSeesPackage,
  createPdalPipeline,
  OPEN_SOURCE_TOOLCHAIN,
} from "./open-source-toolchain";
import {
  createConstructionQualification,
  evaluateConstructionQualification,
} from "./construction-qualification";
import { createSupertallProject } from "./supertall-generator";

describe("open-source construction toolchain", () => {
  const project = createSupertallProject();

  it("registers license-aware commercial integration boundaries", () => {
    expect(OPEN_SOURCE_TOOLCHAIN.map((tool) => tool.id)).toEqual(
      expect.arrayContaining([
        "occt",
        "ifcopenshell",
        "openseespy",
        "calculix",
        "pdal",
        "ifcids",
        "bcf",
        "luxcore",
      ]),
    );
    expect(
      OPEN_SOURCE_TOOLCHAIN.every((tool) => tool.license && tool.homepage),
    ).toBe(true);
    expect(
      OPEN_SOURCE_TOOLCHAIN.find((tool) => tool.id === "calculix")?.integration,
    ).toBe("exchange");
  });

  it("creates bounded structural solver exchange packages", () => {
    const openSees = createOpenSeesPackage(project);
    const calculix = createCalculixPackage(project);
    expect(openSees.units.force).toBe("kN");
    expect(openSees.nodes).toHaveLength(12);
    expect(openSees.requiredAssignments).toContain("supports");
    expect(calculix.deckSections).toContain("*ELEMENT, TYPE=B31");
    expect(calculix.status).toContain("engineer-validation");
  });

  it("creates openBIM validation and coordination exchanges", () => {
    const qualification = createConstructionQualification(project);
    const result = evaluateConstructionQualification(project, qualification);
    const ids = createIdsDocument(project);
    const bcf = createBcfPackage(project, qualification, result);
    expect(ids).toContain("buildingsmart.org/IDS");
    expect(ids).toContain("IfcColumn");
    expect(bcf.version.VersionId).toBe("3.0");
    expect(bcf.topics.length).toBeGreaterThan(10);
  });

  it("creates a survey-controlled PDAL pipeline template", () => {
    const pipeline = createPdalPipeline(project);
    expect(pipeline.pipeline.map((stage) => stage.type)).toEqual([
      "readers.las",
      "filters.reprojection",
      "filters.outlier",
      "filters.smrf",
      "filters.voxelcenternearestneighbor",
      "writers.las",
    ]);
    expect(pipeline.surveyControl.horizontalDatum).toBe("SURVEYOR_REQUIRED");
  });
});
