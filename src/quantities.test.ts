import { describe, expect, it } from "vitest";
import { createEmptyProject } from "./model";
import { createQuantitySchedule } from "./quantities";

describe("BIM quantity schedule", () => {
  it("groups quantities and deducts hosted openings", () => {
    const project = createEmptyProject("Takeoff");
    const levelId = project.activeLevelId;
    project.walls = [
      {
        id: "wall",
        name: "Wall",
        start: [0, 0, 0],
        end: [5, 0, 0],
        height: 3,
        thickness: 0.2,
        material: "concrete",
        levelId,
      },
    ];
    project.openings = [
      {
        id: "window",
        name: "Window",
        type: "window",
        hostWallId: "wall",
        offset: 2.5,
        width: 1,
        height: 1.2,
        sillHeight: 0.9,
        levelId,
      },
    ];
    project.slabs = [
      {
        id: "slab",
        name: "Slab",
        start: [0, 0, 0],
        end: [5, 0, 4],
        thickness: 0.2,
        material: "concrete",
        levelId,
      },
    ];
    const rows = createQuantitySchedule(project);
    expect(rows.find((row) => row.category === "Walls")).toMatchObject({
      count: 1,
      lengthM: 5,
      areaM2: 13.8,
      volumeM3: 2.76,
      massKg: 6624,
    });
    expect(rows.find((row) => row.category === "Slabs")).toMatchObject({
      areaM2: 20,
      volumeM3: 4,
      massKg: 9600,
    });
    expect(rows.find((row) => row.category === "Openings")).toMatchObject({
      count: 1,
      areaM2: 1.2,
      massKg: 0,
    });
  });
});
