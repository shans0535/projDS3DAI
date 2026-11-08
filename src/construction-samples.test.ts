import { describe, expect, it } from "vitest";
import { validateProjectDocument } from "./project-document";
import { createConstructionPackage } from "./construction-systems";
import {
  createConstructionQualification,
  evaluateConstructionQualification,
} from "./construction-qualification";
import {
  createConstructionSample,
  type ConstructionSampleId,
} from "./construction-samples";

const samples: Array<[ConstructionSampleId, string, number]> = [
  ["civic-hospital", "Northlight Civic Hospital", 9],
  ["metro-interchange", "Meridian Metro Interchange", 4],
  ["stadium-bowl", "Horizon Stadium Bowl", 6],
  ["industrial-plant", "Atlas Process Plant", 5],
  ["timber-campus", "Cedar Mass-Timber Campus", 12],
];

describe("construction coordination sample templates", () => {
  it.each(samples)("creates valid %s sample", (id, name, levelCount) => {
    const project = createConstructionSample(id);
    expect(project.name).toBe(name);
    expect(project.levels).toHaveLength(levelCount);
    expect(validateProjectDocument(project)).toEqual([]);
    expect(project.sheets.length).toBeGreaterThan(0);
    expect(project.annotations[0].text.length).toBeGreaterThan(20);
  });

  it.each(samples)(
    "keeps %s fail-closed until professional evidence exists",
    (id) => {
      const project = createConstructionSample(id);
      const qualification = createConstructionQualification(project);
      expect(
        evaluateConstructionQualification(project, qualification).qualified,
      ).toBe(false);
      expect(
        createConstructionPackage(project).documents.drawingRegister.length,
      ).toBe(project.sheets.length);
    },
  );

  it("creates independent project instances", () => {
    const first = createConstructionSample("civic-hospital");
    const second = createConstructionSample("civic-hospital");
    expect(first.id).not.toBe(second.id);
    first.directSolids[0].name = "Changed";
    expect(second.directSolids[0].name).not.toBe("Changed");
  });
});
