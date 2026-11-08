import { describe, expect, it } from "vitest";
import { detectModelClashes } from "./clash-detection";
import { createEmptyProject } from "./model";

describe("model clash detection", () => {
  it("detects stable architecture-structure intersections", () => {
    const project = createEmptyProject("Clash test");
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

    const clashes = detectModelClashes(project);
    expect(clashes).toHaveLength(1);
    expect(clashes[0]).toMatchObject({
      id: "clash-column-a-wall-a",
      levelId,
      first: { id: "wall-a", discipline: "architecture" },
      second: { id: "column-a", discipline: "structure" },
    });
    expect(clashes[0].overlap.every((value) => value > 0)).toBe(true);
  });

  it("ignores separated elements", () => {
    const project = createEmptyProject("Clear model");
    const levelId = project.activeLevelId;
    project.walls = [
      {
        id: "wall",
        name: "Wall",
        start: [0, 0, 0],
        end: [5, 0, 0],
        height: 3,
        thickness: 0.2,
        material: "plaster",
        levelId,
      },
    ];
    project.columns = [
      {
        id: "column",
        name: "Column",
        position: [10, 0, 10],
        width: 0.5,
        depth: 0.5,
        height: 3,
        material: "steel",
        levelId,
      },
    ];
    expect(detectModelClashes(project)).toEqual([]);
  });
});
