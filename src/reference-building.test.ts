import { describe, expect, it } from "vitest";
import { detectRooms } from "./geometry";
import {
  prepareProjectDocument,
  validateProjectDocument,
} from "./project-document";
import {
  assessReferenceOffice,
  createReferenceOfficeProject,
  REFERENCE_BUILDING_REQUIREMENTS,
} from "./reference-building";

describe("Reference Office 01", () => {
  it("creates a valid deterministic project meeting structural acceptance", () => {
    const project = createReferenceOfficeProject();
    expect(validateProjectDocument(project)).toEqual([]);
    expect(assessReferenceOffice(project)).toMatchObject({ passed: true });
    expect(project.levels.map(({ elevation }) => elevation)).toEqual([0, 3, 6]);
    expect(project.rooms).toHaveLength(
      REFERENCE_BUILDING_REQUIREMENTS.minimums.rooms,
    );
    for (const level of project.levels.filter((item) => item.elevation < 6)) {
      expect(
        detectRooms(project.walls.filter((wall) => wall.levelId === level.id)),
      ).toHaveLength(4);
    }
  });

  it("survives a native save and reopen round trip", () => {
    const saved = JSON.stringify(createReferenceOfficeProject());
    const reopened = prepareProjectDocument(JSON.parse(saved));
    expect(reopened).toEqual(createReferenceOfficeProject());
    expect(assessReferenceOffice(reopened).passed).toBe(true);
  });

  it("fails closed when a required building element is removed", () => {
    const project = createReferenceOfficeProject();
    project.roofs = [];
    const result = assessReferenceOffice(project);
    expect(result.passed).toBe(false);
    expect(result.checks).toContainEqual({
      id: "model.roofs",
      status: "fail",
      expected: "at least 1",
      actual: "0",
    });
  });
});
