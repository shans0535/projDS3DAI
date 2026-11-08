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

  it("deterministically summarizes expanded BIM and documentation creation", () => {
    const project = createEmptyProject("Expanded review");
    project.updatedAt = "r1";
    project.rooms.push({
      id: "room-1",
      signature: "room",
      name: "Office",
      boundary: [
        [0, 0, 0],
        [4, 0, 0],
        [4, 0, 4],
      ],
      area: 8,
      perimeter: 12,
      finish: "plaster",
      levelId: project.activeLevelId,
    });
    const transaction = {
      schemaVersion: 1 as const,
      expectedUpdatedAt: "r1",
      commands: [
        {
          schemaVersion: 1 as const,
          type: "create_column" as const,
          id: "column-1",
          position: [1, 0, 1] as [number, number, number],
        },
        {
          schemaVersion: 1 as const,
          type: "create_dimension" as const,
          id: "dimension-1",
          start: [0, 0, 0] as [number, number, number],
          end: [4, 0, 0] as [number, number, number],
        },
        {
          schemaVersion: 1 as const,
          type: "create_annotation" as const,
          id: "note-1",
          position: [2, 0, 2] as [number, number, number],
          text: "Review",
        },
        {
          schemaVersion: 1 as const,
          type: "create_room_tag" as const,
          id: "tag-1",
          roomId: "room-1",
          position: [2, 0, 2] as [number, number, number],
        },
      ],
    };
    expect(analyzeProposal(project, transaction)).toMatchObject({
      valid: true,
      created: ["Column 1", "Dimension 1", "Note 1", "Room Tag 1"],
      changed: [],
      deleted: [],
    });
    expect(analyzeProposal(project, transaction)).toEqual(
      analyzeProposal(project, transaction),
    );
    expect(project.columns).toEqual([]);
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
