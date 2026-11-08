import type {
  RoadCorridor,
  RoadProfilePoint,
  TerrainPoint,
  Vec3,
} from "./model";

export const ROAD_LIMITS = {
  alignments: 256,
  points: 2048,
  stations: 4096,
  alignmentLength: 100_000,
  coordinate: 1_000_000,
  width: 100,
  catchWidth: 500,
  stationStep: 100,
} as const;
export class RoadCorridorError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RoadCorridorError";
  }
}
export type RoadStation = {
  station: number;
  center: Vec3;
  left: Vec3;
  right: Vec3;
};
export type RoadMesh = {
  positions: number[];
  indices: number[];
  stations: RoadStation[];
};
export type RoadGradingPreview = {
  roadId: string;
  projectRevision: string;
  terrainHash: string;
  roadHash: string;
  outputHash: string;
  points: TerrainPoint[];
  affectedPointIds: string[];
  cutVolume: number;
  fillVolume: number;
  warnings: string[];
  daylight: Array<{
    pointId: string;
    side: "left" | "right";
    distance: number;
  }>;
};

const canonical = (value: unknown): string =>
  Array.isArray(value)
    ? `[${value.map(canonical).join(",")}]`
    : value && typeof value === "object"
      ? `{${Object.entries(value)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`)
          .join(",")}}`
      : JSON.stringify(value);
export const stableRoadHash = (value: unknown) => {
  let hash = 2166136261;
  for (const char of canonical(value)) {
    hash ^= char.charCodeAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return `fnv1a-${(hash >>> 0).toString(16).padStart(8, "0")}`;
};
export const terrainRevisionHash = (points: TerrainPoint[]) =>
  stableRoadHash(points);
export const roadRevisionHash = (road: RoadCorridor) => stableRoadHash(road);

export function validateRoadCorridor(value: unknown): string[] {
  const errors: string[] = [];
  if (!value || typeof value !== "object" || Array.isArray(value))
    return ["Road corridor must be an object"];
  const road = value as Partial<RoadCorridor>;
  const finite = (n: unknown): n is number =>
    typeof n === "number" &&
    Number.isFinite(n) &&
    Math.abs(n) <= ROAD_LIMITS.coordinate;
  if (
    typeof road.id !== "string" ||
    !road.id.trim() ||
    typeof road.name !== "string" ||
    !road.name.trim()
  )
    errors.push("Road ID and name are required");
  const alignment = Array.isArray(road.alignment) ? road.alignment : [];
  const alignmentValid =
    alignment.length >= 2 &&
    alignment.length <= ROAD_LIMITS.points &&
    alignment.every(
      (p) => Array.isArray(p) && p.length === 2 && p.every(finite),
    );
  if (!alignmentValid)
    errors.push("Alignment requires 2..2048 bounded XZ points");
  const length = alignmentValid
    ? alignmentLength(alignment as Array<[number, number]>)
    : Number.NaN;
  if (
    alignmentValid &&
    alignment.some(
      (p, i) =>
        i > 0 &&
        Math.hypot(p[0] - alignment[i - 1][0], p[1] - alignment[i - 1][1]) <
          0.001,
    )
  )
    errors.push("Alignment segments must be non-zero");
  if (
    alignmentValid &&
    (!Number.isFinite(length) || length > ROAD_LIMITS.alignmentLength)
  )
    errors.push(
      `Alignment length must not exceed ${ROAD_LIMITS.alignmentLength} m`,
    );
  const profile = Array.isArray(road.profile) ? road.profile : [];
  const profileValid =
    profile.length > 0 &&
    profile.length <= ROAD_LIMITS.points &&
    profile.every(
      (p, i) =>
        p &&
        typeof p === "object" &&
        finite(p.station) &&
        finite(p.elevation) &&
        p.station >= 0 &&
        p.station <= length &&
        (i === 0 || p.station > profile[i - 1].station),
    );
  if (!profileValid)
    errors.push(
      "Profile stations must be finite, within the alignment, and strictly increasing",
    );
  if (
    profileValid &&
    (profile[0].station !== 0 ||
      Math.abs(profile[profile.length - 1].station - length) > 1e-6)
  )
    errors.push("Profile must cover the alignment from station 0 to its end");
  if (!finite(road.width) || road.width <= 0 || road.width > ROAD_LIMITS.width)
    errors.push("Road width is out of bounds");
  if (!finite(road.crossfall) || Math.abs(road.crossfall) > 0.25)
    errors.push("Crossfall must be within +/-25%");
  if (
    !road.sideSlopes ||
    !finite(road.sideSlopes.cut) ||
    road.sideSlopes.cut <= 0 ||
    road.sideSlopes.cut > 10 ||
    !finite(road.sideSlopes.fill) ||
    road.sideSlopes.fill <= 0 ||
    road.sideSlopes.fill > 10
  )
    errors.push("Side slopes must be in (0, 10]");
  if (
    !finite(road.catchWidth) ||
    road.catchWidth <= (typeof road.width === "number" ? road.width / 2 : 0) ||
    road.catchWidth > ROAD_LIMITS.catchWidth
  )
    errors.push("Catch width must exceed half width and remain bounded");
  if (
    typeof road.material !== "string" ||
    !road.material.trim() ||
    !road.provenance ||
    typeof road.provenance.source !== "string" ||
    !road.provenance.source.trim() ||
    typeof road.provenance.createdAt !== "string" ||
    !Number.isFinite(Date.parse(road.provenance.createdAt))
  )
    errors.push("Material and dated provenance are required");
  return errors;
}

export const alignmentLength = (alignment: Array<[number, number]>) =>
  alignment
    .slice(1)
    .reduce(
      (sum, p, i) =>
        sum + Math.hypot(p[0] - alignment[i][0], p[1] - alignment[i][1]),
      0,
    );
export function interpolateProfile(
  profile: RoadProfilePoint[],
  station: number,
) {
  if (station <= profile[0].station) return profile[0].elevation;
  const next = profile.findIndex((p) => p.station >= station);
  if (next < 0) return profile[profile.length - 1].elevation;
  const a = profile[next - 1],
    b = profile[next],
    t = (station - a.station) / (b.station - a.station);
  return a.elevation + (b.elevation - a.elevation) * t;
}
export function pointAtStation(
  alignment: Array<[number, number]>,
  station: number,
) {
  let remaining = Math.max(0, station);
  for (let i = 1; i < alignment.length; i++) {
    const a = alignment[i - 1],
      b = alignment[i],
      length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (remaining <= length || i === alignment.length - 1) {
      const t = Math.min(1, remaining / length);
      return {
        x: a[0] + (b[0] - a[0]) * t,
        z: a[1] + (b[1] - a[1]) * t,
        tx: (b[0] - a[0]) / length,
        tz: (b[1] - a[1]) / length,
      };
    }
    remaining -= length;
  }
  throw new RoadCorridorError("Alignment is empty");
}
export function stationRoad(road: RoadCorridor, step = 5): RoadStation[] {
  const errors = validateRoadCorridor(road);
  if (errors.length) throw new RoadCorridorError(errors.join("; "));
  if (!Number.isFinite(step) || step <= 0 || step > ROAD_LIMITS.stationStep)
    throw new RoadCorridorError("Station step is out of bounds");
  const length = alignmentLength(road.alignment),
    stationCount = Math.floor(length / step) + 1;
  if (stationCount > ROAD_LIMITS.stations)
    throw new RoadCorridorError(
      `Stationing is limited to ${ROAD_LIMITS.stations} samples`,
    );
  const values = Array.from({ length: stationCount }, (_, i) => i * step);
  if (values[values.length - 1] !== length) values.push(length);
  return values.map((station) => {
    const p = pointAtStation(road.alignment, station),
      y = interpolateProfile(road.profile, station),
      nx = -p.tz,
      nz = p.tx,
      half = road.width / 2;
    return {
      station,
      center: [p.x, y, p.z],
      left: [p.x + nx * half, y + road.crossfall * half, p.z + nz * half],
      right: [p.x - nx * half, y - road.crossfall * half, p.z - nz * half],
    };
  });
}
export function roadMesh(road: RoadCorridor, step = 5): RoadMesh {
  const stations = stationRoad(road, step),
    positions = stations.flatMap((s) => [...s.left, ...s.right]),
    indices: number[] = [];
  for (let i = 0; i < stations.length - 1; i++)
    indices.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
  return { positions, indices, stations };
}

export function previewRoadGrading(
  road: RoadCorridor,
  terrain: TerrainPoint[],
  projectRevision: string,
): RoadGradingPreview {
  const stations = stationRoad(
      road,
      Math.min(5, Math.max(0.5, alignmentLength(road.alignment) / 200)),
    ),
    affected: string[] = [],
    daylight: RoadGradingPreview["daylight"] = [],
    warnings: string[] = [];
  let cutVolume = 0,
    fillVolume = 0;
  const points = terrain.map((point) => {
    let best:
      | { s: RoadStation; d: number; side: "left" | "right"; signed: number }
      | undefined;
    for (const s of stations) {
      const dx = point.position[0] - s.center[0],
        dz = point.position[2] - s.center[2],
        lateral = Math.hypot(dx, dz);
      if (!best || lateral < best.d) {
        const cross =
          (s.right[0] - s.left[0]) * dz - (s.right[2] - s.left[2]) * dx;
        best = {
          s,
          d: lateral,
          side: cross >= 0 ? "left" : "right",
          signed: cross >= 0 ? -lateral : lateral,
        };
      }
    }
    if (!best || best.d > road.catchWidth) return point;
    const edge = best.side === "left" ? best.s.left : best.s.right,
      inside = best.d <= road.width / 2,
      slope =
        point.position[1] > edge[1]
          ? road.sideSlopes.cut
          : road.sideSlopes.fill,
      target = inside
        ? best.s.center[1] - road.crossfall * best.signed
        : edge[1] +
          ((point.position[1] >= edge[1] ? 1 : -1) *
            (best.d - road.width / 2)) /
            slope;
    const delta = target - point.position[1];
    if (!inside && Math.abs(delta) < 0.25)
      daylight.push({ pointId: point.id, side: best.side, distance: best.d });
    affected.push(point.id);
    const area = Math.max(1, road.width / stations.length);
    if (delta < 0) cutVolume += -delta * area;
    else fillVolume += delta * area;
    return {
      ...point,
      position: [point.position[0], target, point.position[2]] as Vec3,
    };
  });
  if (!affected.length)
    warnings.push("No terrain points fall within the catch bounds");
  if (!daylight.length)
    warnings.push("No daylight catch was resolved from sampled terrain");
  if (stations.length >= 202)
    warnings.push("Station sampling was capped for preview performance");
  return {
    roadId: road.id,
    projectRevision,
    terrainHash: terrainRevisionHash(terrain),
    roadHash: roadRevisionHash(road),
    outputHash: terrainRevisionHash(points),
    points,
    affectedPointIds: affected,
    cutVolume,
    fillVolume,
    warnings,
    daylight,
  };
}

export function applyRoadGradingPreview(
  projectRevision: string,
  road: RoadCorridor,
  terrain: TerrainPoint[],
  preview: RoadGradingPreview,
) {
  if (preview.projectRevision !== projectRevision)
    throw new RoadCorridorError(
      "Road grading preview is stale: project revision changed",
    );
  if (preview.terrainHash !== terrainRevisionHash(terrain))
    throw new RoadCorridorError(
      "Road grading preview is stale: terrain changed",
    );
  if (preview.roadHash !== roadRevisionHash(road))
    throw new RoadCorridorError("Road grading preview is stale: road changed");
  if (preview.outputHash !== terrainRevisionHash(preview.points))
    throw new RoadCorridorError("Road grading preview output was modified");
  return structuredClone(preview.points);
}
