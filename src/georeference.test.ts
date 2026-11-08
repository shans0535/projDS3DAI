import { describe, expect, it } from "vitest";
import type { Georeference } from "./model";
import {
  GeoreferenceError,
  localToProjected,
  projectedToLocal,
  solveControlPointRegistration,
  validateGeoreference,
} from "./georeference";

const georeference: Georeference = {
  localOrigin: [10, 2, -5],
  easting: 500_000,
  northing: 4_500_000,
  elevation: 125,
  rotationToTrueNorth: 30,
  crs: { authority: "EPSG", code: "32631" },
  units: "metres",
  provenance: {
    source: "Survey control report",
    importedAt: "2026-01-01T00:00:00.000Z",
  },
  confidence: 0.95,
  horizontalAccuracy: 0.02,
};

describe("bounded project georeferencing", () => {
  it("round-trips deterministic local and projected coordinates", () => {
    const local: [number, number, number] = [123.25, 18.5, -91.75];
    const projected = localToProjected(local, georeference);
    expect(projected).toEqual([500141.4523769786, 141.5, 4499981.497296222]);
    const roundTrip = projectedToLocal(projected, georeference);
    roundTrip.forEach((value, index) =>
      expect(value).toBeCloseTo(local[index], 9),
    );
  });

  it("supports explicitly declared international feet", () => {
    const feet = {
      ...georeference,
      units: "international-feet" as const,
      rotationToTrueNorth: 0,
    };
    expect(localToProjected([11, 3, -4], feet)).toEqual([
      500000.3048, 125.3048, 4500000.3048,
    ]);
  });

  it("requires explicit axis order and units for supported reprojection CRSs", () => {
    expect(
      validateGeoreference({
        ...georeference,
        crs: { authority: "EPSG", code: "4326" },
      }),
    ).toContain(
      "EPSG:4326 requires explicit longitude-latitude axis order and degree units",
    );
    expect(
      validateGeoreference({
        ...georeference,
        crs: {
          authority: "EPSG",
          code: "3857",
          axisOrder: "easting-northing",
          horizontalUnit: "metres",
        },
      }),
    ).toEqual([]);
  });

  it("rejects invalid CRS strings, confidence, and coordinate bounds", () => {
    expect(
      validateGeoreference({ ...georeference, crs: {}, confidence: 2 }),
    ).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/CRS/),
        expect.stringMatching(/Confidence/),
      ]),
    );
    expect(() => localToProjected([Infinity, 0, 0], georeference)).toThrow(
      GeoreferenceError,
    );
    expect(() => projectedToLocal([100_000_001, 0, 0], georeference)).toThrow(
      /within/,
    );
  });
});

describe("bounded control-point registration", () => {
  it("solves a deterministic rigid registration and residual", () => {
    const pairs = [
      [0, 0],
      [10, 0],
      [0, 10],
    ].map(([x, y]) => ({
      source: [x, y] as [number, number],
      target: [100 - y, 200 + x] as [number, number],
    }));
    const result = solveControlPointRegistration(pairs, {
      source: "Survey controls",
    });
    expect(result).toMatchObject({
      method: "control-points-rigid",
      translation: [100, 0, 200],
      rotationY: -90,
      scale: 1,
      controlPointCount: 3,
      source: "Survey controls",
    });
    expect(result.rmsResidual).toBeLessThan(1e-12);
    expect(result.confidence).toBeCloseTo(1);
  });

  it("solves optional uniform scale only when requested", () => {
    const pairs = [
      {
        source: [0, 0] as [number, number],
        target: [5, 8] as [number, number],
      },
      {
        source: [2, 0] as [number, number],
        target: [9, 8] as [number, number],
      },
    ];
    expect(solveControlPointRegistration(pairs).scale).toBe(1);
    expect(
      solveControlPointRegistration(pairs, { allowUniformScale: true }),
    ).toMatchObject({
      method: "control-points-uniform-scale",
      scale: 2,
      translation: [5, 0, 8],
    });
  });

  it("rejects insufficient, degenerate, non-finite, and excessive inputs", () => {
    expect(() => solveControlPointRegistration([])).toThrow(/requires/);
    expect(() =>
      solveControlPointRegistration([
        { source: [1, 1], target: [2, 2] },
        { source: [1, 1], target: [3, 3] },
      ]),
    ).toThrow(/degenerate/);
    expect(() =>
      solveControlPointRegistration([
        { source: [0, 0], target: [0, 0] },
        { source: [1, 0], target: [Infinity, 0] },
      ]),
    ).toThrow(/finite/);
  });
});
