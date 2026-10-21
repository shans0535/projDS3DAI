import { describe, expect, it } from "vitest";
import { createEmptyProject } from "./model";
import { createRenderScene } from "./render-scene";

describe("render scene export", () => {
  it("exports hosted wall cuts as deterministic box segments", () => {
    const project = createEmptyProject("Render test");
    project.updatedAt = "revision-1";
    project.walls = [
      {
        id: "wall",
        name: "Wall",
        start: [0, 0, 0],
        end: [6, 0, 0],
        height: 3,
        thickness: 0.2,
        material: "plaster",
        levelId: project.activeLevelId,
      },
    ];
    project.openings = [
      {
        id: "door",
        name: "Door",
        type: "door",
        hostWallId: "wall",
        offset: 3,
        width: 1,
        height: 2.1,
        sillHeight: 0,
        levelId: project.activeLevelId,
      },
    ];
    const scene = createRenderScene(project);
    expect(scene.projectRevision).toBe("revision-1");
    expect(scene.primitives).toHaveLength(3);
    expect(scene.primitives[0].size).toEqual([2.5, 3, 0.2]);
    expect(scene.primitives[1].size[0]).toBe(1);
    expect(scene.primitives[1].size[1]).toBeCloseTo(0.9);
    expect(scene.primitives[1].size[2]).toBe(0.2);
    expect(scene.primitives[2].size).toEqual([2.5, 3, 0.2]);
    expect(scene.materials.plaster.roughness).toBeGreaterThan(0.8);
  });
});
