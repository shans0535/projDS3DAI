import type { Georeference, PointCloudRegistration, Vec3 } from "./model";

export const MAX_GEOREFERENCE_COORDINATE = 100_000_000;
export const MAX_GEOREFERENCE_TEXT = 256;
export const MAX_CONTROL_POINTS = 100;
export const MIN_CONTROL_BASELINE = 0.001;
export const MAX_REGISTRATION_SCALE = 100;

export type ControlPointPair = {
  source: [number, number];
  target: [number, number];
};

export class GeoreferenceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GeoreferenceError";
  }
}

const finiteCoordinate = (value: number, label: string) => {
  if (!Number.isFinite(value) || Math.abs(value) > MAX_GEOREFERENCE_COORDINATE)
    throw new GeoreferenceError(
      `${label} must be finite and within +/-${MAX_GEOREFERENCE_COORDINATE}`,
    );
  return value;
};

const unitMetres = (units: Georeference["units"]) =>
  units === "metres" ? 1 : 0.3048;

export function validateGeoreference(georeference: Georeference): string[] {
  const errors: string[] = [];
  const coordinates = [
    ...georeference.localOrigin,
    georeference.easting,
    georeference.northing,
    georeference.elevation,
  ];
  if (
    coordinates.some(
      (value) =>
        !Number.isFinite(value) ||
        Math.abs(value) > MAX_GEOREFERENCE_COORDINATE,
    )
  )
    errors.push(
      "Origins must contain finite coordinates within supported limits",
    );
  if (
    !Number.isFinite(georeference.rotationToTrueNorth) ||
    georeference.rotationToTrueNorth < -180 ||
    georeference.rotationToTrueNorth > 180
  )
    errors.push("True-north rotation must be between -180 and 180 degrees");
  for (const [label, value] of Object.entries({
    authority: georeference.crs.authority,
    code: georeference.crs.code,
    wktIdentifier: georeference.crs.wktIdentifier,
    source: georeference.provenance.source,
  })) {
    if (
      value !== undefined &&
      (typeof value !== "string" ||
        !value.trim() ||
        value.length > MAX_GEOREFERENCE_TEXT)
    )
      errors.push(
        `${label} must be a non-empty string no longer than ${MAX_GEOREFERENCE_TEXT} characters`,
      );
  }
  if (
    (!georeference.crs.authority || !georeference.crs.code) &&
    !georeference.crs.wktIdentifier
  )
    errors.push("CRS authority/code or WKT identifier is required");
  if (
    (georeference.crs.authority && !georeference.crs.code) ||
    (!georeference.crs.authority && georeference.crs.code)
  )
    errors.push("CRS authority and code must be supplied together");
  if (
    georeference.crs.axisOrder !== undefined &&
    !["longitude-latitude", "easting-northing"].includes(
      georeference.crs.axisOrder,
    )
  )
    errors.push("CRS axis order is unsupported");
  if (
    georeference.crs.horizontalUnit !== undefined &&
    !["degrees", "metres"].includes(georeference.crs.horizontalUnit)
  )
    errors.push("CRS horizontal unit is unsupported");
  if (
    georeference.crs.authority?.toUpperCase() === "EPSG" &&
    georeference.crs.code === "4326" &&
    (georeference.crs.axisOrder !== "longitude-latitude" ||
      georeference.crs.horizontalUnit !== "degrees")
  )
    errors.push(
      "EPSG:4326 requires explicit longitude-latitude axis order and degree units",
    );
  if (
    georeference.crs.authority?.toUpperCase() === "EPSG" &&
    georeference.crs.code === "3857" &&
    (georeference.crs.axisOrder !== "easting-northing" ||
      georeference.crs.horizontalUnit !== "metres")
  )
    errors.push(
      "EPSG:3857 requires explicit easting-northing axis order and metre units",
    );
  if (!georeference.provenance.source?.trim())
    errors.push("Georeference provenance is required");
  if (
    georeference.confidence !== undefined &&
    (!Number.isFinite(georeference.confidence) ||
      georeference.confidence < 0 ||
      georeference.confidence > 1)
  )
    errors.push("Confidence must be between 0 and 1");
  if (
    georeference.horizontalAccuracy !== undefined &&
    (!Number.isFinite(georeference.horizontalAccuracy) ||
      georeference.horizontalAccuracy < 0 ||
      georeference.horizontalAccuracy > MAX_GEOREFERENCE_COORDINATE)
  )
    errors.push("Horizontal accuracy must be finite and non-negative");
  return errors;
}

export function localToProjected(
  local: Vec3,
  georeference: Georeference,
): Vec3 {
  const errors = validateGeoreference(georeference);
  if (errors.length) throw new GeoreferenceError(errors[0]);
  local.forEach((value, index) =>
    finiteCoordinate(value, `Local coordinate ${index}`),
  );
  const scale = unitMetres(georeference.units);
  const x = (local[0] - georeference.localOrigin[0]) * scale;
  const north = (local[2] - georeference.localOrigin[2]) * scale;
  const angle = (georeference.rotationToTrueNorth * Math.PI) / 180;
  const cosine = Math.cos(angle);
  const sine = Math.sin(angle);
  return [
    finiteCoordinate(
      georeference.easting + x * cosine - north * sine,
      "Projected easting",
    ),
    finiteCoordinate(
      georeference.elevation + (local[1] - georeference.localOrigin[1]) * scale,
      "Projected elevation",
    ),
    finiteCoordinate(
      georeference.northing + x * sine + north * cosine,
      "Projected northing",
    ),
  ];
}

export function projectedToLocal(
  projected: Vec3,
  georeference: Georeference,
): Vec3 {
  const errors = validateGeoreference(georeference);
  if (errors.length) throw new GeoreferenceError(errors[0]);
  projected.forEach((value, index) =>
    finiteCoordinate(value, `Projected coordinate ${index}`),
  );
  const x = projected[0] - georeference.easting;
  const north = projected[2] - georeference.northing;
  const angle = (georeference.rotationToTrueNorth * Math.PI) / 180;
  const cosine = Math.cos(angle);
  const sine = Math.sin(angle);
  const scale = unitMetres(georeference.units);
  return [
    finiteCoordinate(
      georeference.localOrigin[0] + (x * cosine + north * sine) / scale,
      "Local X",
    ),
    finiteCoordinate(
      georeference.localOrigin[1] +
        (projected[1] - georeference.elevation) / scale,
      "Local elevation",
    ),
    finiteCoordinate(
      georeference.localOrigin[2] + (-x * sine + north * cosine) / scale,
      "Local Z",
    ),
  ];
}

export function solveControlPointRegistration(
  pairs: ControlPointPair[],
  options: { allowUniformScale?: boolean; source?: string } = {},
): PointCloudRegistration {
  if (
    !Array.isArray(pairs) ||
    pairs.length < 2 ||
    pairs.length > MAX_CONTROL_POINTS
  )
    throw new GeoreferenceError(
      `Registration requires 2-${MAX_CONTROL_POINTS} control-point pairs`,
    );
  const values = pairs.flatMap((pair) => [...pair.source, ...pair.target]);
  values.forEach((value) =>
    finiteCoordinate(value, "Control-point coordinate"),
  );
  const mean = (key: "source" | "target", axis: 0 | 1) =>
    pairs.reduce((sum, pair) => sum + pair[key][axis], 0) / pairs.length;
  const sourceMean: [number, number] = [mean("source", 0), mean("source", 1)];
  const targetMean: [number, number] = [mean("target", 0), mean("target", 1)];
  let dot = 0;
  let cross = 0;
  let sourceEnergy = 0;
  let targetEnergy = 0;
  for (const pair of pairs) {
    const sx = pair.source[0] - sourceMean[0];
    const sy = pair.source[1] - sourceMean[1];
    const tx = pair.target[0] - targetMean[0];
    const ty = pair.target[1] - targetMean[1];
    dot += sx * tx + sy * ty;
    cross += sx * ty - sy * tx;
    sourceEnergy += sx * sx + sy * sy;
    targetEnergy += tx * tx + ty * ty;
  }
  if (
    sourceEnergy < MIN_CONTROL_BASELINE ** 2 ||
    targetEnergy < MIN_CONTROL_BASELINE ** 2
  )
    throw new GeoreferenceError(
      "Control points are degenerate; use separated source and target points",
    );
  const rotation = Math.atan2(cross, dot);
  const scale = options.allowUniformScale
    ? Math.hypot(dot, cross) / sourceEnergy
    : 1;
  if (
    !Number.isFinite(scale) ||
    scale <= 0 ||
    scale > MAX_REGISTRATION_SCALE ||
    scale < 1 / MAX_REGISTRATION_SCALE
  )
    throw new GeoreferenceError(
      `Uniform scale must be between ${1 / MAX_REGISTRATION_SCALE} and ${MAX_REGISTRATION_SCALE}`,
    );
  const cosine = Math.cos(rotation);
  const sine = Math.sin(rotation);
  const translation: [number, number] = [
    targetMean[0] - scale * (sourceMean[0] * cosine - sourceMean[1] * sine),
    targetMean[1] - scale * (sourceMean[0] * sine + sourceMean[1] * cosine),
  ];
  translation.forEach((value) =>
    finiteCoordinate(value, "Registration translation"),
  );
  const squaredResidual = pairs.reduce((sum, pair) => {
    const x =
      translation[0] +
      scale * (pair.source[0] * cosine - pair.source[1] * sine);
    const y =
      translation[1] +
      scale * (pair.source[0] * sine + pair.source[1] * cosine);
    return sum + (x - pair.target[0]) ** 2 + (y - pair.target[1]) ** 2;
  }, 0);
  const rmsResidual = Math.sqrt(squaredResidual / pairs.length);
  const baseline = Math.sqrt(targetEnergy / pairs.length);
  return {
    method: options.allowUniformScale
      ? "control-points-uniform-scale"
      : "control-points-rigid",
    translation: [translation[0], 0, translation[1]],
    rotationY: (-rotation * 180) / Math.PI,
    scale,
    controlPointCount: pairs.length,
    rmsResidual,
    confidence: Math.max(
      0,
      Math.min(1, 1 - rmsResidual / Math.max(baseline, MIN_CONTROL_BASELINE)),
    ),
    source: (options.source?.trim() || "Control-point pairs").slice(
      0,
      MAX_GEOREFERENCE_TEXT,
    ),
  };
}
