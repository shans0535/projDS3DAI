import { describe, expect, it } from "vitest";
import { detectModelClashes } from "./clash-detection";
import { createCoordinationAdvice } from "./coordination-ai";
import { createEmptyProject } from "./model";
import { applyModelTransaction } from "./model-command";

const clashingProject = () => {
  const project = createEmptyProject("AI coordination");
  project.updatedAt = "revision-1";
  const levelId = project.activeLevelId;
  project.walls = [
    {
      id: "wall-a",
      name: "Partition",
      start: [-2, 0, 0],
      end: [2, 0, 0],
      height: 3,
      thickness: 0.2,
      material: "plaster",
      levelId,
    },
  ];
  project.columns = [
    {
      id: "column-a",
      name: "Column",
      position: [0, 0, 0],
      width: 0.5,
      depth: 0.5,
      height: 3,
      material: "concrete",
      levelId,
    },
  ];
  return project;
};

describe("AI coordination advice", () => {
  it("explains a clash and drafts a durable issue", () => {
    const project = clashingProject();
    const clash = detectModelClashes(project)[0];
    const advice = createCoordinationAdvice(
      project,
      clash,
      "2026-01-01T00:00:00.000Z",
    );

    expect(advice).toMatchObject({
      clashId: "clash-column-a-wall-a",
      confidence: "medium",
      issue: {
        id: "issue-clash-column-a-wall-a",
        priority: "high",
        assignedTo: "Structural",
        sourceClashId: "clash-column-a-wall-a",
      },
      resolution: {
        schemaVersion: 1,
        expectedUpdatedAt: "revision-1",
        source: "ai",
        commands: [
          { type: "move_entity", entityId: "column-a", delta: [0, 0, 0.4] },
        ],
      },
    });
    expect(advice.explanation).toContain("0.500 m × 3.000 m × 0.200 m");
    expect(advice.issue.comments[0].author).toBe("FORM AI Studio");
  });

  it("produces a bounded transaction that clears the detected clash", () => {
    const project = clashingProject();
    const advice = createCoordinationAdvice(
      project,
      detectModelClashes(project)[0],
    );
    expect(advice.resolution).not.toBeNull();
    const result = applyModelTransaction(project, advice.resolution!);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(detectModelClashes(result.project)).toEqual([]);
    expect(project.columns[0].position).toEqual([0, 0, 0]);
  });

  it("does not propose mutations for read-only federated elements", () => {
    const project = clashingProject();
    const clash = detectModelClashes(project)[0];
    clash.second.id = "federated-structure-column-a";
    const advice = createCoordinationAdvice(project, clash);
    expect(advice.resolution).toBeNull();
    expect(advice.resolutionBlockedReason).toContain(
      "read-only federated model",
    );
    expect(advice.recommendation).toContain("linked structural model owner");
  });
});
