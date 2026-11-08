import { describe, expect, it } from "vitest";
import { analyzeEarlyEnergy } from "./energy-analysis";
import { createEmptyProject, type ClimateSummary } from "./model";

const climate: ClimateSummary = {
  sourceName: "test.epw",
  locationName: "Test climate",
  recordCount: 8760,
  dryBulbMean: 12,
  dryBulbMinimum: -5,
  dryBulbMaximum: 32,
  relativeHumidityMean: 65,
  globalHorizontalRadiation: 1_000_000,
  directNormalRadiation: 800_000,
  diffuseHorizontalRadiation: 400_000,
  heatingDegreeHours: 40_000,
  coolingDegreeHours: 5_000,
};

describe("early energy analysis", () => {
  const populatedProject = () => {
    const project = createEmptyProject("Energy test");
    const levelId = project.activeLevelId;
    project.walls = [
      {
        id: "north-wall",
        name: "North",
        start: [0, 0, 0],
        end: [10, 0, 0],
        height: 3,
        thickness: 0.2,
        material: "concrete",
        levelId,
      },
      {
        id: "south-wall",
        name: "South",
        start: [10, 0, 10],
        end: [0, 0, 10],
        height: 3,
        thickness: 0.2,
        material: "concrete",
        levelId,
      },
    ];
    project.openings = [
      {
        id: "north-window",
        name: "North window",
        type: "window",
        hostWallId: "north-wall",
        offset: 5,
        width: 2,
        height: 2,
        sillHeight: 0.8,
        levelId,
      },
      {
        id: "south-window",
        name: "South window",
        type: "window",
        hostWallId: "south-wall",
        offset: 5,
        width: 2,
        height: 2,
        sillHeight: 0.8,
        levelId,
      },
    ];
    project.rooms = [
      {
        id: "room",
        signature: "room",
        name: "Room",
        boundary: [],
        area: 100,
        perimeter: 40,
        finish: "plaster",
        levelId,
      },
    ];
    project.slabs = [
      {
        id: "ground",
        name: "Ground",
        start: [0, 0, 0],
        end: [10, 0, 10],
        thickness: 0.2,
        material: "concrete",
        levelId,
      },
      {
        id: "upper",
        name: "Upper",
        start: [0, 3, 0],
        end: [10, 3, 10],
        thickness: 0.2,
        material: "concrete",
        levelId,
      },
    ];
    project.roofs = [
      {
        id: "roof",
        name: "Roof",
        start: [0, 0, 0],
        end: [10, 0, 10],
        baseElevation: 3,
        thickness: 0.2,
        rise: 2,
        gableAxis: "x",
        material: "concrete",
        levelId,
      },
    ];
    return project;
  };

  it("reports envelope, air, gain, units, and provenance components", () => {
    const result = analyzeEarlyEnergy(populatedProject(), climate);
    expect(result.floorArea).toBe(100);
    expect(result.wallArea).toBe(60);
    expect(result.windowArea).toBe(8);
    expect(result.opaqueWallArea).toBe(52);
    expect(result.groundFloorArea).toBe(100);
    expect(result.exposedFloorArea).toBe(100);
    expect(result.roofArea).toBeCloseTo(10 * 2 * Math.hypot(5, 2));
    expect(result.breakdown.envelopeConductance.roofs).toBeGreaterThan(0);
    expect(result.breakdown.heating.infiltrationVentilation).toBeGreaterThan(0);
    expect(result.breakdown.cooling.internalGains).toBeGreaterThan(0);
    expect(result.units.demand).toBe("kWh");
    expect(result.provenance.method).toContain("degree-hour");
    expect(result.totalDemand).toBeCloseTo(
      result.heatingDemand + result.coolingDemand,
    );
  });

  it("derives glazing orientation from host walls and applies deterministic factors", () => {
    const result = analyzeEarlyEnergy(populatedProject(), climate);
    const north = result.orientedGlazing.find(
      ({ openingId }) => openingId === "north-window",
    )!;
    const south = result.orientedGlazing.find(
      ({ openingId }) => openingId === "south-window",
    )!;
    expect(north.orientation).toBe("north");
    expect(south.orientation).toBe("south");
    expect(south.solarGain).toBeGreaterThan(north.solarGain);
    expect(south.shadingFactor).toBe(0.85);
    expect(analyzeEarlyEnergy(populatedProject(), climate)).toEqual(result);
  });

  it("fails closed for zero and invalid geometry and climate inputs", () => {
    const project = createEmptyProject();
    const levelId = project.activeLevelId;
    project.walls = [
      {
        id: "bad-wall",
        name: "Bad",
        start: [0, 0, 0],
        end: [0, 0, 0],
        height: Number.NaN,
        thickness: 0.2,
        material: "concrete",
        levelId,
      },
    ];
    project.openings = [
      {
        id: "bad-window",
        name: "Bad",
        type: "window",
        hostWallId: "missing",
        offset: 0,
        width: Number.POSITIVE_INFINITY,
        height: -2,
        sillHeight: 0,
        levelId,
      },
    ];
    project.slabs = [
      {
        id: "bad-slab",
        name: "Bad",
        start: [0, 0, 0],
        end: [0, 0, 1],
        thickness: 0.2,
        material: "concrete",
        levelId,
      },
    ];
    const result = analyzeEarlyEnergy(project, {
      ...climate,
      heatingDegreeHours: Number.NaN,
      coolingDegreeHours: -1,
      globalHorizontalRadiation: Number.POSITIVE_INFINITY,
    });
    expect(result.windowToWallRatio).toBe(0);
    expect(result.totalDemand).toBe(0);
    expect(result.warnings).toHaveLength(3);
    expect(JSON.stringify(result)).not.toMatch(/null/);
  });

  it("returns a zero, bounded result for an empty project", () => {
    const result = analyzeEarlyEnergy(createEmptyProject(), climate);
    expect(result.windowToWallRatio).toBe(0);
    expect(result.totalDemand).toBe(0);
    expect(result.warnings).toEqual([]);
  });
});
