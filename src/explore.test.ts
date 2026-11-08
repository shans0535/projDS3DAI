import { describe, expect, it } from "vitest";
import { createExploreStops, roomCameraView, roomCenter } from "./explore";
import { createInitialProject } from "./initial-project";

describe("Explore viewpoints", () => {
  it("provides exterior and room stops for every modeled room", () => {
    const project = createInitialProject();
    const stops = createExploreStops(project);

    expect(stops.slice(0, 3).map((stop) => stop.id)).toEqual([
      "arrival",
      "garden",
      "aerial",
    ]);
    expect(stops).toHaveLength(project.rooms.length + 3);
    expect(stops.filter((stop) => stop.roomId)).toHaveLength(
      project.rooms.length,
    );
  });

  it("places room cameras at eye height on their referenced levels", () => {
    const project = createInitialProject();
    for (const room of project.rooms) {
      const center = roomCenter(room);
      const level = project.levels.find((item) => item.id === room.levelId)!;
      const view = roomCameraView(project, room);

      expect(view.position[1]).toBeCloseTo(level.elevation + 1.65);
      expect(view.target[0]).toBeCloseTo(center[0] + 1.2);
      expect(view.levelId).toBe(room.levelId);
      expect(view.showRoofs).toBe(false);
      expect(view.isolateLevel).toBe(true);
    }
  });
});
