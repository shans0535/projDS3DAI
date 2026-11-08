import { describe, expect, it } from "vitest";
import {
  analyzeDaylight,
  calculateSolarPath,
  calculateSolarPosition,
} from "./daylight-analysis";
import { createEmptyProject } from "./model";

describe("daylight analysis", () => {
  it("computes bounded solar position for a known equinox noon", () => {
    const solar = calculateSolarPosition(
      0,
      0,
      new Date("2026-03-20T12:00:00.000Z"),
    );
    expect(solar.aboveHorizon).toBe(true);
    expect(solar.altitude).toBeGreaterThan(85);
    expect(solar.direction.every(Number.isFinite)).toBe(true);
  });

  it("reports the sun below the horizon at equatorial midnight", () => {
    expect(
      calculateSolarPosition(0, 0, new Date("2026-03-20T00:00:00.000Z"))
        .aboveHorizon,
    ).toBe(false);
  });

  it("builds a bounded daily solar path with sunrise, noon, and sunset", () => {
    const path = calculateSolarPath(
      51.5074,
      -0.1278,
      new Date("2026-06-21T12:00:00.000Z"),
    );
    expect(path.samples).toHaveLength(49);
    expect(path.sunrise).not.toBeNull();
    expect(path.sunset).not.toBeNull();
    expect(path.daylightHours).toBeGreaterThan(15);
    expect(new Date(path.solarNoon).valueOf()).toBeGreaterThan(
      new Date(path.sunrise!).valueOf(),
    );
    expect(new Date(path.solarNoon).valueOf()).toBeLessThan(
      new Date(path.sunset!).valueOf(),
    );
  });

  it("scores room daylight potential from windows and floor area", () => {
    const project = createEmptyProject("Daylight test");
    const levelId = project.activeLevelId;
    project.site!.location = {
      latitude: 40,
      longitude: 0,
      elevation: 0,
      trueNorth: 0,
      timeZone: "UTC",
    };
    project.walls = [
      {
        id: "wall",
        name: "Wall",
        start: [0, 0, 0],
        end: [10, 0, 0],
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
        offset: 2,
        width: 4,
        height: 2,
        sillHeight: 0.8,
        levelId,
      },
    ];
    project.rooms = [
      {
        id: "room",
        signature: "room",
        name: "Studio",
        boundary: [
          [0, 0, 0],
          [10, 0, 0],
          [10, 0, 5],
          [0, 0, 5],
        ],
        area: 50,
        perimeter: 30,
        finish: "plaster",
        levelId,
      },
    ];

    const analysis = analyzeDaylight(
      project,
      new Date("2026-03-20T12:00:00.000Z"),
    );
    expect(analysis.rooms[0].windowArea).toBe(8);
    expect(analysis.rooms[0].windowToFloorRatio).toBeCloseTo(0.16);
    expect(analysis.rooms[0].daylightPotential).not.toBe("low");
    expect(analysis.assumptions).toHaveLength(3);
  });

  it("associates windows only with rooms whose boundaries touch the opening", () => {
    const project = createEmptyProject("Two rooms");
    const levelId = project.activeLevelId;
    project.walls = [
      {
        id: "wall",
        name: "Facade",
        start: [0, 0, 0],
        end: [10, 0, 0],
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
        offset: 2,
        width: 2,
        height: 2,
        sillHeight: 0.8,
        levelId,
      },
    ];
    project.rooms = [
      {
        id: "left",
        signature: "left",
        name: "Left",
        boundary: [
          [0, 0, 0],
          [5, 0, 0],
          [5, 0, 5],
          [0, 0, 5],
        ],
        area: 25,
        perimeter: 20,
        finish: "plaster",
        levelId,
      },
      {
        id: "right",
        signature: "right",
        name: "Right",
        boundary: [
          [5, 0, 0],
          [10, 0, 0],
          [10, 0, 5],
          [5, 0, 5],
        ],
        area: 25,
        perimeter: 20,
        finish: "plaster",
        levelId,
      },
    ];

    const rooms = analyzeDaylight(
      project,
      new Date("2026-03-20T12:00:00.000Z"),
    ).rooms;
    expect(rooms.find(({ roomId }) => roomId === "left")?.windowArea).toBe(4);
    expect(rooms.find(({ roomId }) => roomId === "right")?.windowArea).toBe(0);
  });

  it("returns low potential for rooms without windows", () => {
    const project = createEmptyProject("Dark room");
    project.rooms = [
      {
        id: "room",
        signature: "room",
        name: "Store",
        boundary: [],
        area: 20,
        perimeter: 18,
        finish: "plaster",
        levelId: project.activeLevelId,
      },
    ];
    expect(
      analyzeDaylight(project, new Date("2026-03-20T12:00:00.000Z")).rooms[0]
        .daylightPotential,
    ).toBe("low");
  });
});
