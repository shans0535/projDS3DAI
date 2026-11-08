import { describe, expect, it } from "vitest";
import {
  CrsReprojectionError,
  exportGeoJson,
  importGeoJson,
  MAX_GEOJSON_COORDINATES,
  projectSiteOrigin,
  reprojectCoordinate,
  reprojectCoordinates,
  reprojectPointCloud,
  WEB_MERCATOR_HALF_WORLD,
  WEB_MERCATOR_MAX_LATITUDE,
} from "./crs-reprojection";
import type { PointCloudDataset } from "./model";

describe("bounded EPSG reprojection", () => {
  it("matches known EPSG:4326/Web Mercator reference values and declares axis order/units", () => {
    const result = reprojectCoordinate([12, 55, 42], "EPSG:4326", "EPSG:3857");
    expect(result.value[0]).toBeCloseTo(1335833.8895192828, 7);
    expect(result.value[1]).toBeCloseTo(7361866.113051185, 7);
    expect(result.value[2]).toBe(42);
    expect(result.metadata).toMatchObject({
      sourceAxisOrder: "longitude-latitude",
      targetAxisOrder: "easting-northing",
      sourceUnit: "degrees",
      targetUnit: "metres",
    });
  });

  it("handles anti-meridian and clamps valid polar latitude to the Web Mercator domain", () => {
    expect(
      reprojectCoordinate([180, 0], "epsg:4326", "EPSG:3857").value[0],
    ).toBeCloseTo(WEB_MERCATOR_HALF_WORLD, 8);
    const polar = reprojectCoordinate([-180, 90], "EPSG:4326", "EPSG:3857");
    expect(polar.value[1]).toBeCloseTo(WEB_MERCATOR_HALF_WORLD, 7);
    expect(polar.metadata.latitudeClamp).toEqual({
      minimum: -WEB_MERCATOR_MAX_LATITUDE,
      maximum: WEB_MERCATOR_MAX_LATITUDE,
      applied: true,
    });
    expect(() =>
      reprojectCoordinate([180.0001, 0], "EPSG:4326", "EPSG:3857"),
    ).toThrow(/Longitude/);
    expect(() =>
      reprojectCoordinate([0, 90.1], "EPSG:4326", "EPSG:3857"),
    ).toThrow(/Latitude/);
  });

  it("round trips deterministically and rejects unsupported or oversized input", () => {
    const source: [number, number, number] = [-73.9857, 40.7484, 15];
    const projected = reprojectCoordinate(source, "EPSG:4326", "EPSG:3857");
    const restored = reprojectCoordinate(
      projected.value,
      "EPSG:3857",
      "EPSG:4326",
    );
    restored.value.forEach((value, index) =>
      expect(value).toBeCloseTo(source[index], 10),
    );
    expect(() =>
      reprojectCoordinate([0, 0], "EPSG:27700", "EPSG:3857"),
    ).toThrow(CrsReprojectionError);
    expect(() =>
      reprojectCoordinates(
        Array.from({ length: 100_001 }, () => [0, 0]),
        "EPSG:4326",
        "EPSG:3857",
      ),
    ).toThrow(/100000/);
  });

  it("creates a persisted site-origin preset with round-trip operation metadata", () => {
    const value = projectSiteOrigin(12, 55, 8, 15);
    expect(value.crs).toMatchObject({
      authority: "EPSG",
      code: "3857",
      axisOrder: "easting-northing",
      horizontalUnit: "metres",
    });
    expect(value.provenance.operation).toMatchObject({
      sourceCrs: "EPSG:4326",
      targetCrs: "EPSG:3857",
    });
  });
});

describe("bounded GeoJSON and point-cloud conversion", () => {
  it("imports and exports deterministic Point, LineString, and Polygon geometry", () => {
    const point = importGeoJson(
      '{"type":"Point","coordinates":[12,55]}',
      "EPSG:4326",
      "EPSG:3857",
    );
    expect(point.value.type).toBe("Point");
    const line = exportGeoJson({
      type: "LineString",
      coordinates: [
        [0, 0],
        [1, 1],
      ],
    });
    expect(line.value).toBe(
      '{"type":"Feature","properties":{},"geometry":{"type":"LineString","coordinates":[[0,0],[1,1]]}}',
    );
    const polygon = importGeoJson(
      '{"type":"Polygon","coordinates":[[[0,0],[1,0],[0,0]]]}',
    );
    expect(polygon.value).toEqual({
      type: "Polygon",
      coordinates: [
        [
          [0, 0],
          [1, 0],
          [0, 0],
        ],
      ],
    });
  });

  it("rejects hostile depth, coordinate count, strings, and unsupported geometries", () => {
    let nested: unknown = 0;
    for (let index = 0; index < 18; index += 1) nested = [nested];
    expect(() => importGeoJson(JSON.stringify(nested))).toThrow(/depth/);
    const coordinates = Array.from(
      { length: MAX_GEOJSON_COORDINATES + 1 },
      () => [0, 0],
    );
    expect(() =>
      importGeoJson(JSON.stringify({ type: "LineString", coordinates })),
    ).toThrow(/coordinates/);
    expect(() =>
      importGeoJson(
        JSON.stringify({
          type: "Feature",
          properties: { hostile: "x".repeat(4097) },
          geometry: { type: "Point", coordinates: [0, 0] },
        }),
      ),
    ).toThrow(/string/);
    expect(() =>
      importGeoJson('{"type":"GeometryCollection","geometries":[]}'),
    ).toThrow(/Only GeoJSON/);
  });

  it("converts only point clouds with explicit supported source CRS and preserves provenance", () => {
    const cloud: PointCloudDataset = {
      id: "cloud",
      name: "WGS84",
      sourceName: "wgs.xyz",
      format: "xyz",
      importedAt: "2026-01-01T00:00:00.000Z",
      visible: true,
      translation: [0, 0, 0],
      coordinateReferenceSystem: "EPSG:4326",
      pointCount: 2,
      positions: [0, 4, 0, 1, 5, 1],
      bounds: { minimum: [0, 4, 0], maximum: [1, 5, 1] },
    };
    const converted = reprojectPointCloud(cloud, "EPSG:3857");
    expect(converted.coordinateReferenceSystem).toBe("EPSG:3857");
    expect(converted.positions.slice(0, 3)).toEqual([
      0, 4, -7.081154551613622e-10,
    ]);
    expect(converted.positions[3]).toBeCloseTo(111319.49079327357, 9);
    expect(converted.positions[4]).toBe(5);
    expect(converted.positions[5]).toBeCloseTo(111325.14286638486, 9);
    expect(converted.reprojection).toMatchObject({
      sourceCrs: "EPSG:4326",
      targetCrs: "EPSG:3857",
    });
    expect(() =>
      reprojectPointCloud(
        { ...cloud, coordinateReferenceSystem: undefined },
        "EPSG:3857",
      ),
    ).toThrow(/explicitly declared/);
  });
});
