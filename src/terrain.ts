import type { Georeference, TerrainPoint, Vec3 } from "./model";
import {
  importGeoJson,
  crsToLocal,
  type CrsCoordinate,
} from "./crs-reprojection";

export type TerrainContour = {
  elevation: number;
  segments: Array<[Vec3, Vec3]>;
};

export type EarthworkResult = {
  cutVolume: number;
  fillVolume: number;
  netVolume: number;
};

export const MAX_TERRAIN_POINTS = 100_000;
export const MAX_TERRAIN_COORDINATE = 1_000_000;

export type TerrainEditResult = {
  points: TerrainPoint[];
  affectedCount: number;
};

export type TerrainFalloff = "none" | "linear";
export type TerrainBrushFalloff = "linear" | "smooth";

export type TerrainBrushOptions = {
  center: [number, number];
  radius: number;
  strength: number;
  falloff?: TerrainBrushFalloff;
  minimumAffected?: number;
};

export type TerrainGeoJsonImport = {
  points: TerrainPoint[];
  sourceCrs: string;
  importedCount: number;
};

export type TerrainDemImport = TerrainGeoJsonImport & {
  columns: number;
  rows: number;
  skippedNoData: number;
  cellSize: number;
};

export const MAX_TERRAIN_DEM_BYTES = 10 * 1024 * 1024;
export const MAX_TERRAIN_LANDXML_BYTES = 10 * 1024 * 1024;

export type TerrainLandXmlImport = TerrainGeoJsonImport & {
  sourceUnits: "metres" | "international-feet";
  faceCount: number;
};

export class TerrainAuthoringError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TerrainAuthoringError";
  }
}

const validPoint = (point: TerrainPoint) =>
  typeof point.id === "string" &&
  point.id.trim().length > 0 &&
  point.position.length === 3 &&
  point.position.every(
    (coordinate) =>
      Number.isFinite(coordinate) &&
      Math.abs(coordinate) <= MAX_TERRAIN_COORDINATE,
  );

const validatePoints = (points: TerrainPoint[]) => {
  if (points.length > MAX_TERRAIN_POINTS)
    throw new TerrainAuthoringError(
      `Terrain is limited to ${MAX_TERRAIN_POINTS} points`,
    );
  if (points.some((point) => !validPoint(point)))
    throw new TerrainAuthoringError(
      "Terrain points require non-empty IDs and bounded finite coordinates",
    );
  if (new Set(points.map(({ id }) => id)).size !== points.length)
    throw new TerrainAuthoringError("Terrain point IDs must be unique");
};

const validMinimum = (minimumAffected: number) =>
  Number.isInteger(minimumAffected) && minimumAffected > 0;

export const importLandXmlTerrain = (
  text: string,
  sourceCrs: string,
  georeference: Georeference,
  idPrefix = "terrain-landxml",
): TerrainLandXmlImport => {
  const bytes = new TextEncoder().encode(text).byteLength;
  if (!bytes || bytes > MAX_TERRAIN_LANDXML_BYTES)
    throw new TerrainAuthoringError(
      `LandXML must be 1-${MAX_TERRAIN_LANDXML_BYTES} bytes`,
    );
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/.test(idPrefix))
    throw new TerrainAuthoringError("Terrain LandXML ID prefix is invalid");
  if (/<!DOCTYPE|<!ENTITY/i.test(text))
    throw new TerrainAuthoringError(
      "LandXML document types and entities are not supported",
    );
  const unitMatch =
    /<(?:\w+:)?Units\b[^>]*\b(?:linearUnit|linearunit)\s*=\s*["']([^"']+)["'][^>]*>/i.exec(
      text,
    );
  const rawUnit = unitMatch?.[1]?.toLowerCase();
  const sourceUnits =
    rawUnit === "meter" ||
    rawUnit === "metre" ||
    rawUnit === "meters" ||
    rawUnit === "metres"
      ? ("metres" as const)
      : rawUnit === "foot" ||
          rawUnit === "feet" ||
          rawUnit === "internationalfoot" ||
          rawUnit === "international-feet"
        ? ("international-feet" as const)
        : undefined;
  if (!sourceUnits)
    throw new TerrainAuthoringError(
      "LandXML requires supported explicit linear units",
    );
  const scale = sourceUnits === "metres" ? 1 : 0.3048;
  const pointPattern =
    /<(?:\w+:)?P\b[^>]*\bid\s*=\s*["']([^"']+)["'][^>]*>\s*([^<]+?)\s*<\/(?:\w+:)?P>/gi;
  const rawPoints = new Map<string, [number, number, number]>();
  let match: RegExpExecArray | null;
  while ((match = pointPattern.exec(text)) !== null) {
    if (
      !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/.test(match[1]) ||
      rawPoints.has(match[1])
    )
      throw new TerrainAuthoringError(
        "LandXML point IDs must be unique bounded identifiers",
      );
    const ordinates = match[2].trim().split(/\s+/).map(Number);
    if (
      ordinates.length !== 3 ||
      ordinates.some((value) => !Number.isFinite(value))
    )
      throw new TerrainAuthoringError(
        `LandXML point ${match[1]} must contain northing easting elevation`,
      );
    rawPoints.set(match[1], [
      ordinates[1] * scale,
      ordinates[0] * scale,
      ordinates[2] * scale,
    ]);
    if (rawPoints.size > MAX_TERRAIN_POINTS)
      throw new TerrainAuthoringError(
        `LandXML exceeds ${MAX_TERRAIN_POINTS} points`,
      );
  }
  if (rawPoints.size < 3)
    throw new TerrainAuthoringError(
      "LandXML requires at least three surface points",
    );
  const facePattern = /<(?:\w+:)?F\b[^>]*>\s*([^<]+?)\s*<\/(?:\w+:)?F>/gi;
  const usedIds = new Set<string>();
  let faceCount = 0;
  while ((match = facePattern.exec(text)) !== null) {
    const ids = match[1].trim().split(/\s+/);
    if (ids.length !== 3 || ids.some((id) => !rawPoints.has(id)))
      throw new TerrainAuthoringError(
        "LandXML faces must reference exactly three existing points",
      );
    ids.forEach((id) => usedIds.add(id));
    faceCount += 1;
    if (faceCount > MAX_TERRAIN_POINTS * 2)
      throw new TerrainAuthoringError("LandXML contains too many faces");
  }
  if (!faceCount)
    throw new TerrainAuthoringError(
      "LandXML requires a triangulated surface face set",
    );
  const orderedIds = [...usedIds].sort((a, b) => a.localeCompare(b, "en"));
  const points = orderedIds.map((sourceId, index) => {
    const projected = rawPoints.get(sourceId)!;
    try {
      return {
        id: `${idPrefix}-${String(index + 1).padStart(6, "0")}`,
        position: crsToLocal(projected, sourceCrs, georeference).value,
      };
    } catch (error) {
      throw new TerrainAuthoringError(
        error instanceof Error
          ? error.message
          : "LandXML coordinate conversion failed",
      );
    }
  });
  validatePoints(points);
  return {
    points,
    sourceCrs: sourceCrs.trim().toUpperCase(),
    importedCount: points.length,
    sourceUnits,
    faceCount,
  };
};

export const importEsriAsciiGrid = (
  text: string,
  sourceCrs: string,
  georeference: Georeference,
  idPrefix = "terrain-dem",
): TerrainDemImport => {
  const bytes = new TextEncoder().encode(text).byteLength;
  if (!bytes || bytes > MAX_TERRAIN_DEM_BYTES)
    throw new TerrainAuthoringError(
      `DEM must be 1-${MAX_TERRAIN_DEM_BYTES} bytes`,
    );
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/.test(idPrefix))
    throw new TerrainAuthoringError("Terrain DEM ID prefix is invalid");
  const lines = text
    .trim()
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length < 7)
    throw new TerrainAuthoringError("DEM header or grid data is incomplete");
  const header = new Map<string, number>();
  let dataStart = 0;
  for (; dataStart < Math.min(lines.length, 8); dataStart += 1) {
    const match =
      /^(ncols|nrows|xllcorner|xllcenter|yllcorner|yllcenter|cellsize|nodata_value)\s+([^\s]+)$/i.exec(
        lines[dataStart],
      );
    if (!match) break;
    const value = Number(match[2]);
    if (!Number.isFinite(value))
      throw new TerrainAuthoringError(`DEM header ${match[1]} must be finite`);
    header.set(match[1].toLowerCase(), value);
  }
  const columns = header.get("ncols");
  const rows = header.get("nrows");
  const cellSize = header.get("cellsize");
  const originX = header.get("xllcorner") ?? header.get("xllcenter");
  const originY = header.get("yllcorner") ?? header.get("yllcenter");
  if (
    !Number.isInteger(columns) ||
    !Number.isInteger(rows) ||
    !columns ||
    !rows ||
    columns < 1 ||
    rows < 1 ||
    columns * rows > MAX_TERRAIN_POINTS ||
    !cellSize ||
    cellSize <= 0 ||
    originX === undefined ||
    originY === undefined
  )
    throw new TerrainAuthoringError(
      "DEM dimensions, origin, or cell size are invalid or out of bounds",
    );
  if (lines.length - dataStart !== rows)
    throw new TerrainAuthoringError("DEM row count does not match nrows");
  const cornerX = header.has("xllcenter") ? originX - cellSize / 2 : originX;
  const cornerY = header.has("yllcenter") ? originY - cellSize / 2 : originY;
  const noData = header.get("nodata_value");
  const points: TerrainPoint[] = [];
  let skippedNoData = 0;
  for (let row = 0; row < rows; row += 1) {
    const values = lines[dataStart + row].split(/\s+/).map(Number);
    if (
      values.length !== columns ||
      values.some((value) => !Number.isFinite(value))
    )
      throw new TerrainAuthoringError(`DEM row ${row + 1} is malformed`);
    for (let column = 0; column < columns; column += 1) {
      const elevation = values[column];
      if (noData !== undefined && elevation === noData) {
        skippedNoData += 1;
        continue;
      }
      const projected: CrsCoordinate = [
        cornerX + (column + 0.5) * cellSize,
        cornerY + (rows - row - 0.5) * cellSize,
        elevation,
      ];
      try {
        points.push({
          id: `${idPrefix}-${String(row * columns + column + 1).padStart(6, "0")}`,
          position: crsToLocal(projected, sourceCrs, georeference).value,
        });
      } catch (error) {
        throw new TerrainAuthoringError(
          error instanceof Error
            ? error.message
            : "DEM coordinate conversion failed",
        );
      }
    }
  }
  if (points.length < 3)
    throw new TerrainAuthoringError(
      "DEM requires at least three valid elevation cells",
    );
  validatePoints(points);
  return {
    points,
    sourceCrs: sourceCrs.trim().toUpperCase(),
    importedCount: points.length,
    columns,
    rows,
    skippedNoData,
    cellSize,
  };
};

export const importTerrainGeoJson = (
  text: string,
  sourceCrs: string,
  georeference: Georeference,
  idPrefix = "terrain-import",
): TerrainGeoJsonImport => {
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/.test(idPrefix))
    throw new TerrainAuthoringError("Terrain import ID prefix is invalid");
  let geometry;
  try {
    geometry = importGeoJson(text, sourceCrs, sourceCrs).value;
  } catch (error) {
    throw new TerrainAuthoringError(
      error instanceof Error ? error.message : "Terrain GeoJSON import failed",
    );
  }
  const coordinates: CrsCoordinate[] =
    geometry.type === "Point"
      ? [geometry.coordinates]
      : geometry.type === "LineString"
        ? geometry.coordinates
        : geometry.coordinates.flat();
  if (coordinates.some((coordinate) => coordinate.length !== 3))
    throw new TerrainAuthoringError(
      "Terrain GeoJSON coordinates require explicit elevation",
    );
  if (coordinates.length < 3)
    throw new TerrainAuthoringError(
      "Terrain GeoJSON requires at least three elevated coordinates",
    );
  const points = coordinates.map((coordinate, index) => {
    try {
      const local = crsToLocal(coordinate, sourceCrs, georeference).value;
      return {
        id: `${idPrefix}-${String(index + 1).padStart(6, "0")}`,
        position: local,
      };
    } catch (error) {
      throw new TerrainAuthoringError(
        error instanceof Error
          ? error.message
          : "Terrain coordinate conversion failed",
      );
    }
  });
  validatePoints(points);
  return {
    points,
    sourceCrs: sourceCrs.trim().toUpperCase(),
    importedCount: points.length,
  };
};

export const addTerrainPoint = (
  points: TerrainPoint[],
  point: TerrainPoint,
): TerrainEditResult => {
  validatePoints(points);
  if (!validPoint(point))
    throw new TerrainAuthoringError("New terrain point is invalid");
  if (points.length >= MAX_TERRAIN_POINTS)
    throw new TerrainAuthoringError(
      `Terrain is limited to ${MAX_TERRAIN_POINTS} points`,
    );
  if (points.some(({ id }) => id === point.id))
    throw new TerrainAuthoringError(
      `Terrain point ID already exists: ${point.id}`,
    );
  return { points: [...points, structuredClone(point)], affectedCount: 1 };
};

export const updateTerrainPoint = (
  points: TerrainPoint[],
  id: string,
  position: Vec3,
): TerrainEditResult => {
  validatePoints(points);
  const index = points.findIndex((point) => point.id === id);
  if (index < 0)
    throw new TerrainAuthoringError(`Terrain point not found: ${id}`);
  const replacement = { id, position };
  if (!validPoint(replacement))
    throw new TerrainAuthoringError("Terrain point update is invalid");
  return {
    points: points.map((point, pointIndex) =>
      pointIndex === index ? structuredClone(replacement) : point,
    ),
    affectedCount: 1,
  };
};

export const removeTerrainPoint = (
  points: TerrainPoint[],
  id: string,
): TerrainEditResult => {
  validatePoints(points);
  if (!points.some((point) => point.id === id))
    throw new TerrainAuthoringError(`Terrain point not found: ${id}`);
  return {
    points: points.filter((point) => point.id !== id),
    affectedCount: 1,
  };
};

export const flattenTerrainRegion = (
  points: TerrainPoint[],
  center: [number, number],
  radius: number,
  targetElevation: number,
  falloff: TerrainFalloff = "none",
  minimumAffected = 1,
): TerrainEditResult => {
  validatePoints(points);
  if (
    center.some(
      (value) =>
        !Number.isFinite(value) || Math.abs(value) > MAX_TERRAIN_COORDINATE,
    ) ||
    !Number.isFinite(radius) ||
    radius <= 0 ||
    radius > MAX_TERRAIN_COORDINATE ||
    !Number.isFinite(targetElevation) ||
    Math.abs(targetElevation) > MAX_TERRAIN_COORDINATE ||
    !["none", "linear"].includes(falloff) ||
    !validMinimum(minimumAffected)
  )
    throw new TerrainAuthoringError(
      "Flatten parameters are invalid or out of bounds",
    );

  let affectedCount = 0;
  const edited = points.map((point) => {
    const distance = Math.hypot(
      point.position[0] - center[0],
      point.position[2] - center[1],
    );
    if (distance > radius) return point;
    affectedCount += 1;
    const weight = falloff === "linear" ? 1 - distance / radius : 1;
    return {
      ...point,
      position: [
        point.position[0],
        point.position[1] + (targetElevation - point.position[1]) * weight,
        point.position[2],
      ] as Vec3,
    };
  });
  if (affectedCount < minimumAffected)
    throw new TerrainAuthoringError(
      `Flatten requires at least ${minimumAffected} affected points`,
    );
  return { points: edited, affectedCount };
};

const validateBrush = (options: TerrainBrushOptions) => {
  const {
    center,
    radius,
    strength,
    falloff = "smooth",
    minimumAffected = 1,
  } = options;
  if (
    center.length !== 2 ||
    center.some(
      (value) =>
        !Number.isFinite(value) || Math.abs(value) > MAX_TERRAIN_COORDINATE,
    ) ||
    !Number.isFinite(radius) ||
    radius <= 0 ||
    radius > MAX_TERRAIN_COORDINATE ||
    !Number.isFinite(strength) ||
    Math.abs(strength) > MAX_TERRAIN_COORDINATE ||
    !["linear", "smooth"].includes(falloff) ||
    !validMinimum(minimumAffected)
  )
    throw new TerrainAuthoringError(
      "Terrain brush parameters are invalid or out of bounds",
    );
  return { center, radius, strength, falloff, minimumAffected };
};

const brushWeight = (
  distance: number,
  radius: number,
  falloff: TerrainBrushFalloff,
) => {
  const linear = Math.max(0, 1 - distance / radius);
  return falloff === "smooth" ? linear * linear * (3 - 2 * linear) : linear;
};

export const raiseLowerTerrain = (
  points: TerrainPoint[],
  options: TerrainBrushOptions,
): TerrainEditResult => {
  validatePoints(points);
  const { center, radius, strength, falloff, minimumAffected } =
    validateBrush(options);
  let affectedCount = 0;
  const edited = points.map((point) => {
    const distance = Math.hypot(
      point.position[0] - center[0],
      point.position[2] - center[1],
    );
    if (distance > radius) return point;
    affectedCount += 1;
    const elevation =
      point.position[1] + strength * brushWeight(distance, radius, falloff);
    if (
      !Number.isFinite(elevation) ||
      Math.abs(elevation) > MAX_TERRAIN_COORDINATE
    )
      throw new TerrainAuthoringError(
        "Terrain brush result exceeds coordinate bounds",
      );
    return {
      ...point,
      position: [point.position[0], elevation, point.position[2]] as Vec3,
    };
  });
  if (affectedCount < minimumAffected)
    throw new TerrainAuthoringError(
      `Terrain brush requires at least ${minimumAffected} affected points`,
    );
  return { points: edited, affectedCount };
};

export const smoothTerrain = (
  points: TerrainPoint[],
  options: TerrainBrushOptions,
): TerrainEditResult => {
  validatePoints(points);
  const { center, radius, strength, falloff, minimumAffected } =
    validateBrush(options);
  if (strength < 0 || strength > 1)
    throw new TerrainAuthoringError(
      "Smoothing strength must be between 0 and 1",
    );
  const selected = points.filter(
    (point) =>
      Math.hypot(
        point.position[0] - center[0],
        point.position[2] - center[1],
      ) <= radius,
  );
  if (selected.length < minimumAffected)
    throw new TerrainAuthoringError(
      `Terrain brush requires at least ${minimumAffected} affected points`,
    );
  const meanElevation =
    selected.reduce((sum, point) => sum + point.position[1], 0) /
    selected.length;
  return {
    points: points.map((point) => {
      const distance = Math.hypot(
        point.position[0] - center[0],
        point.position[2] - center[1],
      );
      if (distance > radius) return point;
      const blend = strength * brushWeight(distance, radius, falloff);
      return {
        ...point,
        position: [
          point.position[0],
          point.position[1] + (meanElevation - point.position[1]) * blend,
          point.position[2],
        ] as Vec3,
      };
    }),
    affectedCount: selected.length,
  };
};

export const gradeTerrainCorridor = (
  points: TerrainPoint[],
  start: [number, number],
  end: [number, number],
  startElevation: number,
  endElevation: number,
  width: number,
  minimumAffected = 1,
): TerrainEditResult => {
  validatePoints(points);
  const parameters = [...start, ...end, startElevation, endElevation, width];
  const dx = end[0] - start[0];
  const dz = end[1] - start[1];
  const lengthSquared = dx * dx + dz * dz;
  if (
    parameters.some(
      (value) =>
        !Number.isFinite(value) || Math.abs(value) > MAX_TERRAIN_COORDINATE,
    ) ||
    width <= 0 ||
    lengthSquared <= 0 ||
    !validMinimum(minimumAffected)
  )
    throw new TerrainAuthoringError(
      "Corridor parameters are invalid or out of bounds",
    );

  let affectedCount = 0;
  const halfWidth = width / 2;
  const edited = points.map((point) => {
    const projection =
      ((point.position[0] - start[0]) * dx +
        (point.position[2] - start[1]) * dz) /
      lengthSquared;
    if (projection < 0 || projection > 1) return point;
    const projectedX = start[0] + projection * dx;
    const projectedZ = start[1] + projection * dz;
    if (
      Math.hypot(
        point.position[0] - projectedX,
        point.position[2] - projectedZ,
      ) > halfWidth
    )
      return point;
    affectedCount += 1;
    return {
      ...point,
      position: [
        point.position[0],
        startElevation + (endElevation - startElevation) * projection,
        point.position[2],
      ] as Vec3,
    };
  });
  if (affectedCount < minimumAffected)
    throw new TerrainAuthoringError(
      `Corridor grading requires at least ${minimumAffected} affected points`,
    );
  return { points: edited, affectedCount };
};

const triangleAreaXZ = (a: Vec3, b: Vec3, c: Vec3) =>
  Math.abs((b[0] - a[0]) * (c[2] - a[2]) - (c[0] - a[0]) * (b[2] - a[2])) / 2;

const interpolate = (a: Vec3, b: Vec3, elevation: number): Vec3 | null => {
  if (
    (a[1] < elevation && b[1] < elevation) ||
    (a[1] > elevation && b[1] > elevation)
  )
    return null;
  if (a[1] === b[1]) return null;
  const ratio = (elevation - a[1]) / (b[1] - a[1]);
  if (ratio < 0 || ratio > 1) return null;
  return [
    a[0] + (b[0] - a[0]) * ratio,
    elevation,
    a[2] + (b[2] - a[2]) * ratio,
  ];
};

export const terrainTriangles = (
  points: TerrainPoint[],
): Array<[TerrainPoint, TerrainPoint, TerrainPoint]> => {
  if (points.length < 3) return [];
  const center = points.reduce(
    (sum, point) =>
      [sum[0] + point.position[0], 0, sum[2] + point.position[2]] as Vec3,
    [0, 0, 0] as Vec3,
  );
  center[0] /= points.length;
  center[2] /= points.length;
  const ordered = [...points].sort(
    (a, b) =>
      Math.atan2(a.position[2] - center[2], a.position[0] - center[0]) -
      Math.atan2(b.position[2] - center[2], b.position[0] - center[0]),
  );
  return ordered
    .slice(1, -1)
    .map((point, index) => [ordered[0], point, ordered[index + 2]]);
};

export const generateTerrainContours = (
  points: TerrainPoint[],
  interval: number,
): TerrainContour[] => {
  if (interval <= 0 || points.length < 3) return [];
  const triangles = terrainTriangles(points);
  const minimum = Math.min(...points.map(({ position }) => position[1]));
  const maximum = Math.max(...points.map(({ position }) => position[1]));
  const contours: TerrainContour[] = [];
  for (
    let elevation = Math.ceil(minimum / interval) * interval;
    elevation <= maximum;
    elevation += interval
  ) {
    const segments: Array<[Vec3, Vec3]> = [];
    triangles.forEach(([a, b, c]) => {
      const intersections = [
        interpolate(a.position, b.position, elevation),
        interpolate(b.position, c.position, elevation),
        interpolate(c.position, a.position, elevation),
      ].filter((point): point is Vec3 => point !== null);
      const unique = intersections.filter(
        (point, index) =>
          intersections.findIndex(
            (candidate) =>
              Math.hypot(candidate[0] - point[0], candidate[2] - point[2]) <
              1e-8,
          ) === index,
      );
      if (unique.length === 2) segments.push([unique[0], unique[1]]);
    });
    if (segments.length) contours.push({ elevation, segments });
  }
  return contours;
};

const clippedVolume = (
  vertices: Vec3[],
  keepCut: boolean,
  formationElevation: number,
) => {
  const clipped: Vec3[] = [];
  vertices.forEach((current, index) => {
    const previous = vertices[(index + vertices.length - 1) % vertices.length];
    const currentDelta = current[1] - formationElevation;
    const previousDelta = previous[1] - formationElevation;
    const currentInside = keepCut ? currentDelta >= 0 : currentDelta <= 0;
    const previousInside = keepCut ? previousDelta >= 0 : previousDelta <= 0;
    if (currentInside !== previousInside) {
      const ratio = previousDelta / (previousDelta - currentDelta);
      clipped.push([
        previous[0] + (current[0] - previous[0]) * ratio,
        formationElevation,
        previous[2] + (current[2] - previous[2]) * ratio,
      ]);
    }
    if (currentInside) clipped.push(current);
  });
  if (clipped.length < 3) return 0;
  return clipped.slice(1, -1).reduce((volume, point, index) => {
    const triangle = [clipped[0], point, clipped[index + 2]];
    const area = triangleAreaXZ(triangle[0], triangle[1], triangle[2]);
    const averageDepth =
      triangle.reduce(
        (sum, vertex) => sum + Math.abs(vertex[1] - formationElevation),
        0,
      ) / 3;
    return volume + area * averageDepth;
  }, 0);
};

export const analyzeEarthwork = (
  points: TerrainPoint[],
  formationElevation: number,
): EarthworkResult => {
  let cutVolume = 0;
  let fillVolume = 0;
  terrainTriangles(points).forEach(([a, b, c]) => {
    const vertices = [a.position, b.position, c.position];
    cutVolume += clippedVolume(vertices, true, formationElevation);
    fillVolume += clippedVolume(vertices, false, formationElevation);
  });
  return { cutVolume, fillVolume, netVolume: cutVolume - fillVolume };
};
