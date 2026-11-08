import { describe, expect, it } from "vitest";
import { createEmptyProject, normalizeProject } from "./model";
import {
  applyModelingWorkflow,
  previewModelingWorkflow,
} from "./modeling-workflow";

describe("sweep and loft production workflow", () => {
  it("persists a revision-bound sweep through the undoable project value", () => {
    const project = createEmptyProject("Sweep");
    const preview = previewModelingWorkflow(
      project,
      "sweep",
      "[[-1,0,-1],[1,0,-1],[1,0,1],[-1,0,1]]",
      "[[0,0,0],[0,3,0]]",
      "timber",
    );
    const applied = applyModelingWorkflow(project, preview);
    expect(applied.directSolids[0]).toMatchObject({
      material: "timber",
      geometry: { recipe: { kind: "sweep" } },
    });
    expect(applied.directSolids[0].geometry.bodyId).toBe(
      applied.directSolids[0].id,
    );
    expect(project.directSolids).toHaveLength(0);
    const persisted = normalizeProject(JSON.parse(JSON.stringify(applied)));
    expect(persisted.directSolids[0].geometry).toEqual(
      applied.directSolids[0].geometry,
    );
    expect(() => applyModelingWorkflow(applied, preview)).toThrow(
      /stale|already/,
    );
  });

  it("rejects malformed, incompatible, oversized, and stale loft input", () => {
    const project = createEmptyProject("Loft");
    expect(() =>
      previewModelingWorkflow(project, "loft", "not-json", "", "plaster"),
    ).toThrow(/valid JSON/);
    expect(() =>
      previewModelingWorkflow(
        project,
        "loft",
        "[[[0,0,0],[1,0,0],[0,0,1]],[[0,1,0],[1,1,0],[1,1,1],[0,1,1]]]",
        "",
        "plaster",
      ),
    ).toThrow(/matching vertex counts/);
    expect(() =>
      previewModelingWorkflow(
        project,
        "loft",
        " ".repeat(1_000_001),
        "",
        "plaster",
      ),
    ).toThrow(/input limit/);
    const preview = previewModelingWorkflow(
      project,
      "loft",
      "[[[0,0,0],[1,0,0],[0,0,1]],[[0,2,0],[1,2,0],[0,2,1]]]",
      "",
      "concrete",
    );
    expect(() =>
      applyModelingWorkflow({ ...project, updatedAt: "changed" }, preview),
    ).toThrow(/stale/);
  });
});
