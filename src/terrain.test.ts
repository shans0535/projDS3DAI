import { describe, expect, it } from "vitest";
import {
  addTerrainPoint,
  analyzeEarthwork,
  flattenTerrainRegion,
  generateTerrainContours,
  gradeTerrainCorridor,
  importEsriAsciiGrid,
  importLandXmlTerrain,
  importTerrainGeoJson,
  MAX_TERRAIN_COORDINATE,
  MAX_TERRAIN_POINTS,
  raiseLowerTerrain,
  removeTerrainPoint,
  smoothTerrain,
  terrainTriangles,
  updateTerrainPoint,
} from "./terrain";
import type { Georeference, TerrainPoint } from "./model";

const georeference: Georeference = {
  localOrigin: [0, 0, 0],
  easting: 0,
  northing: 0,
  elevation: 0,
  rotationToTrueNorth: 0,
  crs: {
    authority: "EPSG",
    code: "3857",
    axisOrder: "easting-northing",
    horizontalUnit: "metres",
  },
  units: "metres",
  provenance: { source: "Test survey", importedAt: "2026-01-01T00:00:00.000Z" },
};

const points: TerrainPoint[] = [
  { id: "a", position: [0, 0, 0] },
  { id: "b", position: [10, 0, 0] },
  { id: "c", position: [10, 10, 10] },
  { id: "d", position: [0, 10, 10] },
];

describe("terrain operations", () => {
  it("imports bounded LandXML TIN points, units, and referenced faces", () => {
    const xml = `<?xml version="1.0"?><LandXML><Units linearUnit="meter"/><Surfaces><Surface><Definition surfType="TIN"><Pnts><P id="3">10 0 3</P><P id="1">0 0 1</P><P id="2">0 10 2</P></Pnts><Faces><F>1 2 3</F></Faces></Definition></Surface></Surfaces></LandXML>`;
    const result = importLandXmlTerrain(xml, "EPSG:3857", georeference, "tin");
    expect(result).toMatchObject({
      sourceUnits: "metres",
      faceCount: 1,
      importedCount: 3,
    });
    expect(result.points).toEqual([
      { id: "tin-000001", position: [0, 1, 0] },
      { id: "tin-000002", position: [10, 2, 0] },
      { id: "tin-000003", position: [0, 3, 10] },
    ]);
  });

  it("converts LandXML feet and rejects unsafe or malformed surfaces", () => {
    const feet = `<LandXML><Units linearUnit="foot"/><Pnts><P id="1">0 0 10</P><P id="2">0 10 20</P><P id="3">10 0 30</P></Pnts><Faces><F>1 2 3</F></Faces></LandXML>`;
    expect(
      importLandXmlTerrain(feet, "EPSG:3857", georeference).points[0]
        .position[1],
    ).toBeCloseTo(3.048);
    expect(() =>
      importLandXmlTerrain("<!DOCTYPE x><LandXML/>", "EPSG:3857", georeference),
    ).toThrow(/entities/);
    expect(() =>
      importLandXmlTerrain(
        `<LandXML><Units linearUnit="meter"/><Pnts><P id="1">0 0 1</P><P id="2">0 1 1</P><P id="3">1 0 1</P></Pnts><Faces><F>1 2 4</F></Faces></LandXML>`,
        "EPSG:3857",
        georeference,
      ),
    ).toThrow(/existing points/);
  });

  it("imports bounded ESRI ASCII Grid elevation cells with deterministic IDs", () => {
    const dem = [
      "ncols 2",
      "nrows 2",
      "xllcorner 0",
      "yllcorner 0",
      "cellsize 10",
      "NODATA_value -9999",
      "1 2",
      "3 -9999",
    ].join("\n");
    const result = importEsriAsciiGrid(dem, "EPSG:3857", georeference, "dem");
    expect(result).toMatchObject({
      columns: 2,
      rows: 2,
      importedCount: 3,
      skippedNoData: 1,
      cellSize: 10,
    });
    expect(result.points).toEqual([
      { id: "dem-000001", position: [5, 1, 15] },
      { id: "dem-000002", position: [15, 2, 15] },
      { id: "dem-000003", position: [5, 3, 5] },
    ]);
  });

  it("rejects malformed, oversized, or insufficient DEM grids", () => {
    expect(() =>
      importEsriAsciiGrid("ncols 2", "EPSG:3857", georeference),
    ).toThrow(/incomplete/);
    const malformed = [
      "ncols 2",
      "nrows 2",
      "xllcorner 0",
      "yllcorner 0",
      "cellsize 1",
      "NODATA_value -9",
      "1 2",
      "3",
    ].join("\n");
    expect(() =>
      importEsriAsciiGrid(malformed, "EPSG:3857", georeference),
    ).toThrow(/malformed/);
    const insufficient = [
      "ncols 2",
      "nrows 2",
      "xllcorner 0",
      "yllcorner 0",
      "cellsize 1",
      "NODATA_value -9",
      "1 -9",
      "-9 2",
    ].join("\n");
    expect(() =>
      importEsriAsciiGrid(insufficient, "EPSG:3857", georeference),
    ).toThrow(/at least three/);
  });

  it("imports elevated GeoJSON coordinates as stable local terrain points", () => {
    const result = importTerrainGeoJson(
      JSON.stringify({
        type: "LineString",
        coordinates: [
          [0, 0, 2],
          [10, 0, 3],
          [10, 10, 4],
        ],
      }),
      "EPSG:3857",
      georeference,
      "survey",
    );
    expect(result).toMatchObject({ sourceCrs: "EPSG:3857", importedCount: 3 });
    expect(result.points).toEqual([
      { id: "survey-000001", position: [0, 2, 0] },
      { id: "survey-000002", position: [10, 3, 0] },
      { id: "survey-000003", position: [10, 4, 10] },
    ]);
  });

  it("rejects terrain GeoJSON without elevations, enough points, or safe IDs", () => {
    expect(() =>
      importTerrainGeoJson(
        '{"type":"Point","coordinates":[0,0]}',
        "EPSG:3857",
        georeference,
      ),
    ).toThrow(/elevation/);
    expect(() =>
      importTerrainGeoJson(
        '{"type":"LineString","coordinates":[[0,0,1],[1,0,2]]}',
        "EPSG:3857",
        georeference,
      ),
    ).toThrow(/at least three/);
    expect(() =>
      importTerrainGeoJson(
        '{"type":"LineString","coordinates":[[0,0,1],[1,0,2],[0,1,3]]}',
        "EPSG:3857",
        georeference,
        "bad prefix",
      ),
    ).toThrow(/prefix/);
  });

  it("builds deterministic terrain triangles", () => {
    expect(terrainTriangles(points)).toHaveLength(2);
    expect(
      terrainTriangles(points)
        .flat()
        .map(({ id }) => id),
    ).toEqual(["a", "b", "c", "a", "c", "d"]);
  });

  it("generates contour segments at requested elevations", () => {
    const contours = generateTerrainContours(points, 5);
    expect(contours.map(({ elevation }) => elevation)).toEqual([0, 5, 10]);
    expect(
      contours.find(({ elevation }) => elevation === 5)?.segments,
    ).toHaveLength(2);
  });

  it("computes cut and fill volumes against a formation plane", () => {
    const result = analyzeEarthwork(points, 5);
    expect(result.cutVolume).toBeCloseTo(125, 6);
    expect(result.fillVolume).toBeCloseTo(125, 6);
    expect(result.netVolume).toBeCloseTo(0, 6);
  });

  it("adds, updates, and removes points without reordering stable IDs", () => {
    const added = addTerrainPoint(points, { id: "e", position: [5, 2, 5] });
    expect(added.points.map(({ id }) => id)).toEqual(["a", "b", "c", "d", "e"]);
    const updated = updateTerrainPoint(added.points, "b", [10, 4, 0]);
    expect(updated.points.map(({ id }) => id)).toEqual([
      "a",
      "b",
      "c",
      "d",
      "e",
    ]);
    expect(updated.points[1].position).toEqual([10, 4, 0]);
    expect(
      removeTerrainPoint(updated.points, "c").points.map(({ id }) => id),
    ).toEqual(["a", "b", "d", "e"]);
    expect(points[1].position).toEqual([10, 0, 0]);
  });

  it("flattens a circular region with deterministic linear falloff", () => {
    const result = flattenTerrainRegion(points, [0, 0], 10, 10, "linear", 2);
    expect(result.affectedCount).toBe(3);
    expect(result.points.map(({ id }) => id)).toEqual(
      points.map(({ id }) => id),
    );
    expect(result.points[0].position[1]).toBe(10);
    expect(result.points[1].position[1]).toBe(0);
    expect(result.points[2]).toBe(points[2]);
  });

  it("raises and lowers terrain with deterministic bounded brush falloff", () => {
    const raised = raiseLowerTerrain(points, {
      center: [0, 0],
      radius: 10,
      strength: 4,
      falloff: "linear",
      minimumAffected: 3,
    });
    expect(raised.affectedCount).toBe(3);
    expect(raised.points.map(({ id }) => id)).toEqual(
      points.map(({ id }) => id),
    );
    expect(raised.points[0].position[1]).toBe(4);
    expect(raised.points[1].position[1]).toBe(0);
    expect(raised.points[2]).toBe(points[2]);
    expect(
      raiseLowerTerrain(points, { center: [0, 0], radius: 1, strength: -2 })
        .points[0].position[1],
    ).toBe(-2);
  });

  it("smooths selected elevations toward their immutable source mean", () => {
    const uneven: TerrainPoint[] = [
      { id: "low", position: [0, 0, 0] },
      { id: "high", position: [1, 10, 0] },
      { id: "outside", position: [10, 50, 0] },
    ];
    const smoothed = smoothTerrain(uneven, {
      center: [0, 0],
      radius: 2,
      strength: 1,
      falloff: "linear",
      minimumAffected: 2,
    });
    expect(smoothed.affectedCount).toBe(2);
    expect(smoothed.points[0].position[1]).toBe(5);
    expect(smoothed.points[1].position[1]).toBe(7.5);
    expect(smoothed.points[2]).toBe(uneven[2]);
  });

  it("grades only points projected inside a bounded corridor", () => {
    const corridor: TerrainPoint[] = [
      { id: "before", position: [-1, 7, 0] },
      { id: "start", position: [0, 7, 1] },
      { id: "middle", position: [5, 7, -1] },
      { id: "end", position: [10, 7, 0] },
      { id: "outside", position: [5, 7, 1.01] },
    ];
    const result = gradeTerrainCorridor(corridor, [0, 0], [10, 0], 2, 12, 2, 3);
    expect(result.affectedCount).toBe(3);
    expect(result.points.map(({ position }) => position[1])).toEqual([
      7, 2, 7, 12, 7,
    ]);
    expect(result.points.map(({ id }) => id)).toEqual(
      corridor.map(({ id }) => id),
    );
  });

  it("fails closed for invalid identifiers, limits, parameters, and insufficient selections", () => {
    expect(() =>
      addTerrainPoint(points, { id: "a", position: [0, 0, 0] }),
    ).toThrow(/already exists/);
    expect(() => updateTerrainPoint(points, "missing", [0, 0, 0])).toThrow(
      /not found/,
    );
    expect(() => removeTerrainPoint(points, "missing")).toThrow(/not found/);
    expect(() => flattenTerrainRegion(points, [0, 0], -1, 0)).toThrow(
      /invalid/,
    );
    expect(() =>
      flattenTerrainRegion(points, [100, 100], 1, 0, "none", 1),
    ).toThrow(/at least 1/);
    expect(() => gradeTerrainCorridor(points, [0, 0], [0, 0], 0, 1, 2)).toThrow(
      /invalid/,
    );
    expect(() =>
      gradeTerrainCorridor(points, [0, 0], [1, 0], 0, 1, 1, 2),
    ).toThrow(/at least 2/);
    expect(() =>
      raiseLowerTerrain(points, { center: [0, 0], radius: 0, strength: 1 }),
    ).toThrow(/invalid/);
    expect(() =>
      raiseLowerTerrain(points, { center: [100, 100], radius: 1, strength: 1 }),
    ).toThrow(/at least 1/);
    expect(() =>
      smoothTerrain(points, { center: [0, 0], radius: 10, strength: 1.1 }),
    ).toThrow(/between 0 and 1/);
    expect(() =>
      addTerrainPoint(points, {
        id: "far",
        position: [MAX_TERRAIN_COORDINATE + 1, 0, 0],
      }),
    ).toThrow(/invalid/);
    const capped = Array.from({ length: MAX_TERRAIN_POINTS }, (_, index) => ({
      id: `point-${index}`,
      position: [index, 0, 0] as [number, number, number],
    }));
    expect(() =>
      addTerrainPoint(capped, { id: "overflow", position: [0, 0, 0] }),
    ).toThrow(/limited/);
  });

  it("returns bounded empty results for insufficient inputs", () => {
    expect(generateTerrainContours(points.slice(0, 2), 1)).toEqual([]);
    expect(analyzeEarthwork(points.slice(0, 2), 0)).toEqual({
      cutVolume: 0,
      fillVolume: 0,
      netVolume: 0,
    });
  });
});
