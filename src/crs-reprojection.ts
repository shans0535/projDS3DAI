import type { Georeference, PointCloudDataset, Vec3 } from "./model";
import { localToProjected, projectedToLocal } from "./georeference";

export const WEB_MERCATOR_MAX_LATITUDE = 85.0511287798066;
export const WEB_MERCATOR_HALF_WORLD = 20_037_508.342789244;
export const MAX_REPROJECTION_BATCH = 100_000;
export const MAX_GEOJSON_BYTES = 5 * 1024 * 1024;
export const MAX_GEOJSON_DEPTH = 16;
export const MAX_GEOJSON_COORDINATES = 100_000;
export const MAX_GEOJSON_STRING = 4_096;
const EARTH_RADIUS = 6_378_137;

type SupportedCrsCode = "EPSG:4326" | "EPSG:3857";
export type CrsCoordinate = [number, number] | [number, number, number];
export type AxisOrder = "longitude-latitude" | "easting-northing";
export type CrsDefinition = {
  code: SupportedCrsCode;
  name: string;
  axisOrder: AxisOrder;
  horizontalUnit: "degrees" | "metres";
};
export type ReprojectionOperation = {
  operation:
    | "EPSG:4326-to-EPSG:3857"
    | "EPSG:3857-to-EPSG:4326"
    | "identity"
    | "project-local-affine";
  sourceCrs: string;
  targetCrs: string;
  sourceAxisOrder: AxisOrder | "local-x-z";
  targetAxisOrder: AxisOrder | "local-x-z";
  sourceUnit: "degrees" | "metres" | "international-feet";
  targetUnit: "degrees" | "metres" | "international-feet";
  formula: string;
  latitudeClamp?: { minimum: number; maximum: number; applied: boolean };
};
export type ReprojectionResult<T> = {
  value: T;
  metadata: ReprojectionOperation;
};
export type GeoJsonGeometry =
  | { type: "Point"; coordinates: CrsCoordinate }
  | { type: "LineString"; coordinates: CrsCoordinate[] }
  | { type: "Polygon"; coordinates: CrsCoordinate[][] };

export class CrsReprojectionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CrsReprojectionError";
  }
}

export function getCrsDefinition(
  value: string | { authority?: string; code?: string },
): CrsDefinition {
  const code =
    typeof value === "string"
      ? value.trim().toUpperCase()
      : `${value.authority ?? ""}:${value.code ?? ""}`.toUpperCase();
  if (code === "EPSG:4326")
    return {
      code,
      name: "WGS 84",
      axisOrder: "longitude-latitude",
      horizontalUnit: "degrees",
    };
  if (code === "EPSG:3857")
    return {
      code,
      name: "WGS 84 / Pseudo-Mercator",
      axisOrder: "easting-northing",
      horizontalUnit: "metres",
    };
  throw new CrsReprojectionError(
    `Unsupported CRS ${code || "(missing)"}; only EPSG:4326 and EPSG:3857 reprojection is implemented`,
  );
}

const finite = (value: number, label: string) => {
  if (!Number.isFinite(value))
    throw new CrsReprojectionError(`${label} must be finite`);
  return value;
};

function validateCoordinate(coordinate: CrsCoordinate, crs: CrsDefinition) {
  if (
    !Array.isArray(coordinate) ||
    (coordinate.length !== 2 && coordinate.length !== 3)
  )
    throw new CrsReprojectionError(
      "Coordinate must contain two or three ordinates",
    );
  coordinate.forEach((value, index) => finite(value, `Coordinate ${index}`));
  if (crs.code === "EPSG:4326") {
    if (coordinate[0] < -180 || coordinate[0] > 180)
      throw new CrsReprojectionError(
        "Longitude must be within [-180, 180] degrees",
      );
    if (coordinate[1] < -90 || coordinate[1] > 90)
      throw new CrsReprojectionError(
        "Latitude must be within [-90, 90] degrees",
      );
  } else if (
    Math.abs(coordinate[0]) > WEB_MERCATOR_HALF_WORLD ||
    Math.abs(coordinate[1]) > WEB_MERCATOR_HALF_WORLD
  ) {
    throw new CrsReprojectionError(
      `Web Mercator coordinates must be within +/-${WEB_MERCATOR_HALF_WORLD} metres`,
    );
  }
}

export function reprojectCoordinate(
  coordinate: CrsCoordinate,
  source: string,
  target: string,
): ReprojectionResult<CrsCoordinate> {
  const sourceDefinition = getCrsDefinition(source);
  const targetDefinition = getCrsDefinition(target);
  validateCoordinate(coordinate, sourceDefinition);
  const height = coordinate.length === 3 ? coordinate[2] : undefined;
  if (sourceDefinition.code === targetDefinition.code)
    return {
      value: [...coordinate] as CrsCoordinate,
      metadata: {
        operation: "identity",
        sourceCrs: sourceDefinition.code,
        targetCrs: targetDefinition.code,
        sourceAxisOrder: sourceDefinition.axisOrder,
        targetAxisOrder: targetDefinition.axisOrder,
        sourceUnit: sourceDefinition.horizontalUnit,
        targetUnit: targetDefinition.horizontalUnit,
        formula: "identity; ordinates unchanged",
      },
    };
  if (sourceDefinition.code === "EPSG:4326") {
    const longitude = coordinate[0];
    const latitude = Math.max(
      -WEB_MERCATOR_MAX_LATITUDE,
      Math.min(WEB_MERCATOR_MAX_LATITUDE, coordinate[1]),
    );
    const x = (EARTH_RADIUS * longitude * Math.PI) / 180;
    const y =
      EARTH_RADIUS *
      Math.log(Math.tan(Math.PI / 4 + (latitude * Math.PI) / 360));
    return {
      value: height === undefined ? [x, y] : [x, y, height],
      metadata: {
        operation: "EPSG:4326-to-EPSG:3857",
        sourceCrs: sourceDefinition.code,
        targetCrs: targetDefinition.code,
        sourceAxisOrder: sourceDefinition.axisOrder,
        targetAxisOrder: targetDefinition.axisOrder,
        sourceUnit: "degrees",
        targetUnit: "metres",
        formula:
          "x=6378137*lon*pi/180; y=6378137*ln(tan(pi/4+clamp(lat)*pi/360))",
        latitudeClamp: {
          minimum: -WEB_MERCATOR_MAX_LATITUDE,
          maximum: WEB_MERCATOR_MAX_LATITUDE,
          applied: latitude !== coordinate[1],
        },
      },
    };
  }
  const longitude = ((coordinate[0] / EARTH_RADIUS) * 180) / Math.PI;
  const latitude =
    ((2 * Math.atan(Math.exp(coordinate[1] / EARTH_RADIUS)) - Math.PI / 2) *
      180) /
    Math.PI;
  return {
    value:
      height === undefined
        ? [longitude, latitude]
        : [longitude, latitude, height],
    metadata: {
      operation: "EPSG:3857-to-EPSG:4326",
      sourceCrs: sourceDefinition.code,
      targetCrs: targetDefinition.code,
      sourceAxisOrder: sourceDefinition.axisOrder,
      targetAxisOrder: targetDefinition.axisOrder,
      sourceUnit: "metres",
      targetUnit: "degrees",
      formula: "lon=x/6378137*180/pi; lat=(2*atan(exp(y/6378137))-pi/2)*180/pi",
    },
  };
}

export function reprojectCoordinates(
  coordinates: CrsCoordinate[],
  source: string,
  target: string,
): ReprojectionResult<CrsCoordinate[]> {
  if (
    !Array.isArray(coordinates) ||
    coordinates.length > MAX_REPROJECTION_BATCH
  )
    throw new CrsReprojectionError(
      `Coordinate batch must contain at most ${MAX_REPROJECTION_BATCH} coordinates`,
    );
  const values = coordinates.map((coordinate) =>
    reprojectCoordinate(coordinate, source, target),
  );
  const fallback = reprojectCoordinate([0, 0], source, target).metadata;
  return {
    value: values.map(({ value }) => value),
    metadata: values[0]?.metadata ?? fallback,
  };
}

export function projectSiteOrigin(
  longitude: number,
  latitude: number,
  elevation: number,
  trueNorth: number,
): Georeference {
  finite(elevation, "Elevation");
  const result = reprojectCoordinate(
    [longitude, latitude],
    "EPSG:4326",
    "EPSG:3857",
  );
  return {
    localOrigin: [0, 0, 0],
    easting: result.value[0],
    northing: result.value[1],
    elevation,
    rotationToTrueNorth: trueNorth,
    crs: {
      authority: "EPSG",
      code: "3857",
      axisOrder: "easting-northing",
      horizontalUnit: "metres",
    },
    units: "metres",
    provenance: {
      source: "Site WGS84 origin converted with bounded EPSG:4326-to-EPSG:3857",
      operation: result.metadata,
    },
    confidence: 0.5,
  };
}

export function localToCrs(
  local: Vec3,
  georeference: Georeference,
  targetCrs: string,
): ReprojectionResult<Vec3> {
  const projected = localToProjected(local, georeference);
  const source = getCrsDefinition(georeference.crs);
  const converted = reprojectCoordinate(
    [projected[0], projected[2], projected[1]],
    source.code,
    targetCrs,
  );
  return {
    value: [
      converted.value[0],
      converted.value[2] ?? projected[1],
      converted.value[1],
    ],
    metadata: converted.metadata,
  };
}

export function crsToLocal(
  coordinate: CrsCoordinate,
  sourceCrs: string,
  georeference: Georeference,
): ReprojectionResult<Vec3> {
  const target = getCrsDefinition(georeference.crs);
  const converted = reprojectCoordinate(coordinate, sourceCrs, target.code);
  const projected: Vec3 = [
    converted.value[0],
    converted.value[2] ?? georeference.elevation,
    converted.value[1],
  ];
  return {
    value: projectedToLocal(projected, georeference),
    metadata: converted.metadata,
  };
}

export function reprojectPointCloud(
  dataset: PointCloudDataset,
  targetCrs: string,
): PointCloudDataset {
  const sourceCrs = dataset.coordinateReferenceSystem;
  if (!sourceCrs)
    throw new CrsReprojectionError(
      "Point cloud source CRS must be explicitly declared before reprojection",
    );
  if (
    dataset.pointCount > MAX_REPROJECTION_BATCH ||
    dataset.positions.length !== dataset.pointCount * 3
  )
    throw new CrsReprojectionError(
      `Point cloud reprojection is limited to ${MAX_REPROJECTION_BATCH} valid points`,
    );
  const input = Array.from(
    { length: dataset.pointCount },
    (_, index) =>
      [
        dataset.positions[index * 3],
        dataset.positions[index * 3 + 2],
        dataset.positions[index * 3 + 1],
      ] as CrsCoordinate,
  );
  const result = reprojectCoordinates(input, sourceCrs, targetCrs);
  const positions = result.value.flatMap((point) => [
    point[0],
    point[2] ?? 0,
    point[1],
  ]);
  const minimum: Vec3 = [positions[0], positions[1], positions[2]];
  const maximum: Vec3 = [...minimum];
  for (let index = 3; index < positions.length; index += 3)
    for (let axis = 0; axis < 3; axis += 1) {
      minimum[axis] = Math.min(minimum[axis], positions[index + axis]);
      maximum[axis] = Math.max(maximum[axis], positions[index + axis]);
    }
  return {
    ...dataset,
    positions,
    bounds: { minimum, maximum },
    coordinateReferenceSystem: getCrsDefinition(targetCrs).code,
    reprojection: result.metadata,
  };
}

const inspectJson = (value: unknown, depth = 0): number => {
  if (depth > MAX_GEOJSON_DEPTH)
    throw new CrsReprojectionError(
      `GeoJSON depth exceeds ${MAX_GEOJSON_DEPTH}`,
    );
  if (typeof value === "string" && value.length > MAX_GEOJSON_STRING)
    throw new CrsReprojectionError(
      `GeoJSON string exceeds ${MAX_GEOJSON_STRING} characters`,
    );
  if (Array.isArray(value))
    return value.reduce(
      (count, item) => count + inspectJson(item, depth + 1),
      0,
    );
  if (value && typeof value === "object")
    return Object.entries(value).reduce((count, [key, item]) => {
      if (key.length > MAX_GEOJSON_STRING)
        throw new CrsReprojectionError("GeoJSON key exceeds string limit");
      return count + inspectJson(item, depth + 1);
    }, 0);
  return 0;
};

const geometryCoordinates = (value: unknown): CrsCoordinate[] => {
  if (!value || typeof value !== "object")
    throw new CrsReprojectionError("GeoJSON geometry must be an object");
  const geometry = value as { type?: unknown; coordinates?: unknown };
  if (!["Point", "LineString", "Polygon"].includes(String(geometry.type)))
    throw new CrsReprojectionError(
      "Only GeoJSON Point, LineString, and Polygon are supported",
    );
  const nested =
    geometry.type === "Point"
      ? [geometry.coordinates]
      : geometry.type === "LineString"
        ? geometry.coordinates
        : (geometry.coordinates as unknown[])?.flat(1);
  if (!Array.isArray(nested))
    throw new CrsReprojectionError("GeoJSON coordinates are malformed");
  return nested as CrsCoordinate[];
};

export function importGeoJson(
  text: string,
  sourceCrs = "EPSG:4326",
  targetCrs = sourceCrs,
): ReprojectionResult<GeoJsonGeometry> {
  const bytes = new TextEncoder().encode(text).byteLength;
  if (!bytes || bytes > MAX_GEOJSON_BYTES)
    throw new CrsReprojectionError(
      `GeoJSON must be 1-${MAX_GEOJSON_BYTES} bytes`,
    );
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new CrsReprojectionError("GeoJSON is not valid JSON");
  }
  inspectJson(value);
  const root = value as {
    type?: unknown;
    geometry?: unknown;
    properties?: unknown;
  };
  const geometry = root.type === "Feature" ? root.geometry : root;
  if (
    root.type === "Feature" &&
    root.properties !== null &&
    (typeof root.properties !== "object" || Array.isArray(root.properties))
  )
    throw new CrsReprojectionError(
      "GeoJSON Feature properties must be an object or null",
    );
  const coordinates = geometryCoordinates(geometry);
  if (coordinates.length > MAX_GEOJSON_COORDINATES)
    throw new CrsReprojectionError(
      `GeoJSON exceeds ${MAX_GEOJSON_COORDINATES} coordinates`,
    );
  const result = reprojectCoordinates(coordinates, sourceCrs, targetCrs);
  const typed = geometry as GeoJsonGeometry;
  let offset = 0;
  const take = () => result.value[offset++];
  const output: GeoJsonGeometry =
    typed.type === "Point"
      ? { type: "Point", coordinates: take() }
      : typed.type === "LineString"
        ? { type: "LineString", coordinates: typed.coordinates.map(take) }
        : {
            type: "Polygon",
            coordinates: typed.coordinates.map((ring) => ring.map(take)),
          };
  return { value: output, metadata: result.metadata };
}

export function exportGeoJson(
  geometry: GeoJsonGeometry,
  sourceCrs = "EPSG:4326",
  targetCrs = sourceCrs,
): ReprojectionResult<string> {
  const imported = importGeoJson(
    JSON.stringify(geometry),
    sourceCrs,
    targetCrs,
  );
  return {
    value: JSON.stringify({
      type: "Feature",
      properties: {},
      geometry: imported.value,
    }),
    metadata: imported.metadata,
  };
}
