import { describe, expect, it } from "vitest";
import { createEmptyProject } from "./model";
import { analyzeProposal } from "./ai-proposal";

describe("AI proposal impact review", () => {
  it("summarizes created, changed, and deleted elements without mutation", () => {
    const project = createEmptyProject("Proposal review");
    project.updatedAt = "r1";
    project.walls = [
      {
        id: "wall-existing",
        name: "Existing wall",
        start: [0, 0, 0],
        end: [4, 0, 0],
        height: 3,
        thickness: 0.2,
        material: "plaster",
        levelId: project.activeLevelId,
      },
    ];
    const impact = analyzeProposal(project, {
      schemaVersion: 1,
      expectedUpdatedAt: "r1",
      commands: [
        {
          schemaVersion: 1,
          type: "set_material",
          entityId: "wall-existing",
          material: "timber",
        },
        {
          schemaVersion: 1,
          type: "create_wall",
          id: "wall-new",
          start: [0, 0, 2],
          end: [4, 0, 2],
        },
      ],
    });
    expect(impact).toMatchObject({
      valid: true,
      created: ["Wall 2"],
      changed: ["Existing wall"],
      deleted: [],
    });
    expect(project.walls).toHaveLength(1);
    expect(project.walls[0].material).toBe("plaster");
  });

  it("reports stale and destructive proposals", () => {
    const project = createEmptyProject("Proposal review");
    project.updatedAt = "r1";
    const stale = analyzeProposal(project, {
      schemaVersion: 1,
      expectedUpdatedAt: "old",
      commands: [
        {
          schemaVersion: 1,
          type: "create_wall",
          start: [0, 0, 0],
          end: [3, 0, 0],
        },
      ],
    });
    expect(stale).toMatchObject({
      valid: false,
      error: "Project changed after this transaction was prepared",
    });
  });
});
