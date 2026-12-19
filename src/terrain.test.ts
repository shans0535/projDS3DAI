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
  it("imports bounded LandXML TIN, ESRI ASCII Grid DEM, and elevated GeoJSON with deterministic IDs", () => {
    const xml = `<?xml version="1.0"?><LandXML><Units linearUnit="meter"/><Surfaces><Surface><Definition surfType="TIN"><Pnts><P id="3">10 0 3</P><P id="1">0 0 1</P><P id="2">0 10 2</P></Pnts><Faces><F>1 2 3</F></Faces></Definition></Surface></Surfaces></LandXML>`;
    const tin = importLandXmlTerrain(xml, "EPSG:3857", georeference, "tin");
    expect(tin).toMatchObject({
      sourceUnits: "metres",
      faceCount: 1,
      importedCount: 3,
    });
    expect(tin.points).toEqual([
      { id: "tin-000001", position: [0, 1, 0] },
      { id: "tin-000002", position: [10, 2, 0] },
      { id: "tin-000003", position: [0, 3, 10] },
    ]);
    const feet = `<LandXML><Units linearUnit="foot"/><Pnts><P id="1">0 0 10</P><P id="2">0 10 20</P><P id="3">10 0 30</P></Pnts><Faces><F>1 2 3</F></Faces></LandXML>`;
    expect(
      importLandXmlTerrain(feet, "EPSG:3857", georeference).points[0]
        .position[1],
    ).toBeCloseTo(3.048);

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
    const grid = importEsriAsciiGrid(dem, "EPSG:3857", georeference, "dem");
    expect(grid).toMatchObject({
      columns: 2,
      rows: 2,
      importedCount: 3,
      skippedNoData: 1,
      cellSize: 10,
    });
    expect(grid.points).toEqual([
      { id: "dem-000001", position: [5, 1, 15] },
      { id: "dem-000002", position: [15, 2, 15] },
      { id: "dem-000003", position: [5, 3, 5] },
    ]);

    const geojson = importTerrainGeoJson(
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
    expect(geojson).toMatchObject({
      sourceCrs: "EPSG:3857",
      importedCount: 3,
    });
    expect(geojson.points).toEqual([
      { id: "survey-000001", position: [0, 2, 0] },
      { id: "survey-000002", position: [10, 3, 0] },
      { id: "survey-000003", position: [10, 4, 10] },
    ]);
  });

  it("rejects unsafe or malformed LandXML, DEM grids, and GeoJSON terrain imports", () => {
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

  it("builds triangles, contours, and cut/fill volumes deterministically with bounded empty fallbacks", () => {
    expect(terrainTriangles(points)).toHaveLength(2);
    expect(
      terrainTriangles(points)
        .flat()
        .map(({ id }) => id),
    ).toEqual(["a", "b", "c", "a", "c", "d"]);

    const contours = generateTerrainContours(points, 5);
    expect(contours.map(({ elevation }) => elevation)).toEqual([0, 5, 10]);
    expect(
      contours.find(({ elevation }) => elevation === 5)?.segments,
    ).toHaveLength(2);

    const earthwork = analyzeEarthwork(points, 5);
    expect(earthwork.cutVolume).toBeCloseTo(125, 6);
    expect(earthwork.fillVolume).toBeCloseTo(125, 6);
    expect(earthwork.netVolume).toBeCloseTo(0, 6);

    expect(generateTerrainContours(points.slice(0, 2), 1)).toEqual([]);
    expect(analyzeEarthwork(points.slice(0, 2), 0)).toEqual({
      cutVolume: 0,
      fillVolume: 0,
      netVolume: 0,
    });
  });

  it("supports stable-ID point CRUD, flattening, raise/lower, smoothing, and corridor grading", () => {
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

    const flattened = flattenTerrainRegion(points, [0, 0], 10, 10, "linear", 2);
    expect(flattened.affectedCount).toBe(3);
    expect(flattened.points.map(({ id }) => id)).toEqual(
      points.map(({ id }) => id),
    );
    expect(flattened.points[0].position[1]).toBe(10);
    expect(flattened.points[1].position[1]).toBe(0);
    expect(flattened.points[2]).toBe(points[2]);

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

    const corridor: TerrainPoint[] = [
      { id: "before", position: [-1, 7, 0] },
      { id: "start", position: [0, 7, 1] },
      { id: "middle", position: [5, 7, -1] },
      { id: "end", position: [10, 7, 0] },
      { id: "outside", position: [5, 7, 1.01] },
    ];
    const graded = gradeTerrainCorridor(corridor, [0, 0], [10, 0], 2, 12, 2, 3);
    expect(graded.affectedCount).toBe(3);
    expect(graded.points.map(({ position }) => position[1])).toEqual([
      7, 2, 7, 12, 7,
    ]);
    expect(graded.points.map(({ id }) => id)).toEqual(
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
});
