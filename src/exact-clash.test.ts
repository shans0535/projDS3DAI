import { describe, expect, it, vi } from "vitest";
import { detectModelClashes } from "./clash-detection";
import { clashElementRecipe, qualifyClashesExactly } from "./exact-clash";
import { createEmptyProject } from "./model";

const project = createEmptyProject("Exact clash");
project.walls.push({
  id: "wall-1",
  name: "Wall",
  start: [-2, 0, 0],
  end: [2, 0, 0],
  height: 3,
  thickness: 0.2,
  material: "plaster",
  levelId: project.activeLevelId,
});
project.columns.push({
  id: "column-1",
  name: "Column",
  position: [0, 0, 0],
  width: 0.4,
  depth: 0.4,
  height: 3,
  material: "concrete",
  levelId: project.activeLevelId,
});

describe("exact clash qualification", () => {
  it("builds canonical wall and column B-rep recipes", () => {
    expect(clashElementRecipe(project, "wall-1")).toMatchObject({
      kind: "extrusion",
      height: 3,
    });
    expect(clashElementRecipe(project, "column-1")).toMatchObject({
      kind: "extrusion",
      height: 3,
    });
  });

  it("uses OCCT boolean intersection volume to confirm or clear candidates", async () => {
    const candidate = detectModelClashes(project)[0];
    const evaluator = vi
      .fn()
      .mockResolvedValue({ massProperties: { volume: 0.024 } });
    const confirmed = await qualifyClashesExactly(
      project,
      [candidate],
      evaluator,
    );
    expect(confirmed).toEqual([
      {
        candidateId: candidate.id,
        status: "confirmed",
        intersectionVolume: 0.024,
        kernel: "OCCT",
      },
    ]);
    expect(evaluator.mock.calls[0][2]).toMatchObject({
      kind: "boolean",
      operation: "intersect",
    });

    evaluator.mockResolvedValue({ massProperties: { volume: 0 } });
    expect(
      (await qualifyClashesExactly(project, [candidate], evaluator))[0].status,
    ).toBe("clear");
  });

  it("reports kernel failures without treating AABB candidates as exact clashes", async () => {
    const candidate = detectModelClashes(project)[0];
    const result = await qualifyClashesExactly(
      project,
      [candidate],
      async () => {
        throw new Error("worker unavailable");
      },
    );
    expect(result[0]).toMatchObject({
      status: "error",
      intersectionVolume: 0,
      kernel: "OCCT",
    });
  });
});
