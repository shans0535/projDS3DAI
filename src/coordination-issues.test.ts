import { beforeEach, describe, expect, it } from "vitest";
import {
  createConstructionQualification,
  evaluateConstructionQualification,
} from "./construction-qualification";
import { createEmptyProject } from "./model";
import { createBcfPackage } from "./open-source-toolchain";
import { useEditorStore } from "./store";

const project = createEmptyProject("Issues");

describe("coordination issue workflow", () => {
  beforeEach(() => useEditorStore.getState().replaceProject(project));

  it("persists lifecycle, assignment, comments, and undo", () => {
    const timestamp = "2026-01-01T00:00:00.000Z";
    useEditorStore.getState().createCoordinationIssue({
      id: "issue-1",
      title: "Beam clash",
      description: "Beam intersects wall",
      status: "open",
      priority: "high",
      assignedTo: "",
      comments: [],
      createdAt: timestamp,
      updatedAt: timestamp,
    });
    useEditorStore
      .getState()
      .transitionCoordinationIssue(
        "issue-1",
        "in-progress",
        "coordinator",
        "Coordinator",
      );
    useEditorStore
      .getState()
      .updateCoordinationIssue("issue-1", { assignedTo: "Structural" });
    useEditorStore
      .getState()
      .addCoordinationComment(
        "issue-1",
        "Coordinator",
        "Please revise beam route",
      );
    expect(
      useEditorStore.getState().project.coordinationIssues[0],
    ).toMatchObject({
      status: "in-progress",
      assignedTo: "Structural",
      comments: [{ author: "Coordinator", text: "Please revise beam route" }],
    });
    useEditorStore.getState().undo();
    expect(
      useEditorStore.getState().project.coordinationIssues[0].comments,
    ).toEqual([]);
  });

  it("includes managed issues in BCF output", () => {
    const timestamp = "2026-01-01T00:00:00.000Z";
    const source = createEmptyProject("BCF");
    source.coordinationIssues.push({
      id: "issue-bcf",
      title: "Tracked issue",
      description: "Review required",
      status: "resolved",
      priority: "medium",
      assignedTo: "Architect",
      comments: [
        {
          id: "comment-1",
          author: "Lead",
          text: "Resolved",
          createdAt: timestamp,
        },
      ],
      createdAt: timestamp,
      updatedAt: timestamp,
    });
    const qualification = createConstructionQualification(source);
    const output = createBcfPackage(
      source,
      qualification,
      evaluateConstructionQualification(source, qualification),
    );
    expect(output.topics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          Guid: "issue-bcf",
          TopicStatus: "resolved",
          AssignedTo: "Architect",
          Comments: [expect.objectContaining({ Comment: "Resolved" })],
        }),
      ]),
    );
  });
});
