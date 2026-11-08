import type {
  DirectSolid,
  GridAxis,
  HostedOpening,
  Room,
  Vec3,
  Wall,
} from "./model";

const EPSILON = 0.01;

export const EXACT_GEOMETRY_OPERATION_VERSION = 1 as const;
export const EXACT_GEOMETRY_OPERATIONS = [
  "offset",
  "shell",
  "chamfer",
  "fillet",
  "split",
  "trim",
  "intersect",
  "repair",
] as const;

export type ExactGeometryOperationKind =
  (typeof EXACT_GEOMETRY_OPERATIONS)[number];
export type GeometryRepresentation = "exact" | "preview";
export type GeometryTolerancePolicy = {
  model: number;
  angular: number;
  relative: number;
  sewing: number;
};
export type GeometryOperationBudget = {
  maxDurationMs: number;
  maxOutputBytes: number;
  maxSubshapes: number;
};
export type GeometryDiagnostic = {
  severity: "error" | "warning" | "info";
  code: string;
  message: string;
  path?: string;
  subshapeId?: string;
};
export type StableSubshapeMapping = {
  sourceIds: string[];
  resultIds: string[];
  status: "preserved" | "modified" | "generated" | "deleted";
};
export type GeometryHealingReport = {
  attempted: boolean;
  changed: boolean;
  actions: string[];
  remainingDefects: string[];
};
export type GeometryOperationParameters = {
  distance?: number;
  radius?: number;
  angle?: number;
  removeFaceIds?: string[];
  edgeIds?: string[];
  toolBodyId?: string;
  targetFaceId?: string;
  mode?: "inside" | "outside" | "both";
};
export type ExactGeometryOperation = {
  id: string;
  version: typeof EXACT_GEOMETRY_OPERATION_VERSION;
  kind: ExactGeometryOperationKind;
  inputBodyIds: string[];
  parameters: GeometryOperationParameters;
  tolerance: GeometryTolerancePolicy;
  budget: GeometryOperationBudget;
};
export type ExactGeometryOperationResult = {
  operationId: string;
  operationVersion: typeof EXACT_GEOMETRY_OPERATION_VERSION;
  representation: GeometryRepresentation;
  bodyId: string;
  stableSubshapeMap: StableSubshapeMapping[];
  warnings: GeometryDiagnostic[];
  healingReport: GeometryHealingReport;
  diagnostics: GeometryDiagnostic[];
};
export type GeometryHistoryStep = ExactGeometryOperation & {
  enabled?: boolean;
};
export type GeometryHistoryState<T> = {
  status: "complete" | "recovered" | "cancelled";
  value: T;
  completedOperationIds: string[];
  failedOperationId?: string;
  lastValidOperationId?: string;
  diagnostics: GeometryDiagnostic[];
  deterministicKey: string;
};

export const DEFAULT_GEOMETRY_TOLERANCE: GeometryTolerancePolicy =
  Object.freeze({
    model: 1e-6,
    angular: 1e-9,
    relative: 1e-9,
    sewing: 1e-5,
  });
export const DEFAULT_GEOMETRY_BUDGET: GeometryOperationBudget = Object.freeze({
  maxDurationMs: 30_000,
  maxOutputBytes: 64 * 1024 * 1024,
  maxSubshapes: 100_000,
});

const keyOf = (point: Vec3) => `${point[0].toFixed(2)},${point[2].toFixed(2)}`;
const distance = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[2] - b[2]);

export type SnapMode =
  | "endpoint"
  | "midpoint"
  | "intersection"
  | "edge"
  | "perpendicular"
  | "angle"
  | "axis"
  | "grid";
export type SnapResult = { point: Vec3; mode: SnapMode };

export const solidProfileSnapPoints = (solids: DirectSolid[]): Vec3[] =>
  solids.flatMap((solid) => [...solid.profile, ...solid.holes.flat()]);

const samePoint = (a: Vec3, b: Vec3, tolerance = EPSILON) =>
  distance(a, b) <= tolerance;

const orientation = (a: Vec3, b: Vec3, c: Vec3) =>
  (b[0] - a[0]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[0] - a[0]);

const pointOnSegment = (point: Vec3, start: Vec3, end: Vec3) =>
  Math.abs(orientation(start, end, point)) <= EPSILON &&
  point[0] >= Math.min(start[0], end[0]) - EPSILON &&
  point[0] <= Math.max(start[0], end[0]) + EPSILON &&
  point[2] >= Math.min(start[2], end[2]) - EPSILON &&
  point[2] <= Math.max(start[2], end[2]) + EPSILON;

const segmentsIntersect = (a: Vec3, b: Vec3, c: Vec3, d: Vec3) => {
  const abC = orientation(a, b, c);
  const abD = orientation(a, b, d);
  const cdA = orientation(c, d, a);
  const cdB = orientation(c, d, b);
  if (
    ((abC > EPSILON && abD < -EPSILON) || (abC < -EPSILON && abD > EPSILON)) &&
    ((cdA > EPSILON && cdB < -EPSILON) || (cdA < -EPSILON && cdB > EPSILON))
  )
    return true;
  return (
    pointOnSegment(c, a, b) ||
    pointOnSegment(d, a, b) ||
    pointOnSegment(a, c, d) ||
    pointOnSegment(b, c, d)
  );
};

export type CompoundProfile = { profile: Vec3[]; holes: Vec3[][] };

export function circleProfile(center: Vec3, edge: Vec3, segments = 32): Vec3[] {
  const radius = Math.hypot(edge[0] - center[0], edge[2] - center[2]);
  if (!Number.isFinite(radius) || radius < 0.05) return [];
  const count = Math.max(12, Math.min(96, Math.round(segments)));
  return Array.from({ length: count }, (_, index): Vec3 => {
    const angle = (index / count) * Math.PI * 2;
    return [
      center[0] + Math.cos(angle) * radius,
      0,
      center[2] + Math.sin(angle) * radius,
    ];
  });
}

export function semicircleProfile(
  start: Vec3,
  end: Vec3,
  segments = 24,
): Vec3[] {
  const dx = end[0] - start[0];
  const dz = end[2] - start[2];
  const length = Math.hypot(dx, dz);
  if (!Number.isFinite(length) || length < 0.1) return [];
  const count = Math.max(8, Math.min(64, Math.round(segments)));
  const centerX = (start[0] + end[0]) / 2;
  const centerZ = (start[2] + end[2]) / 2;
  const radius = length / 2;
  const base = Math.atan2(dz, dx);
  const arc = Array.from({ length: count + 1 }, (_, index): Vec3 => {
    const angle = base + Math.PI - (index / count) * Math.PI;
    return [
      centerX + Math.cos(angle) * radius,
      0,
      centerZ + Math.sin(angle) * radius,
    ];
  });
  return [...arc, end];
}

const loopsIntersect = (first: Vec3[], second: Vec3[]) =>
  first.some((point, index) => {
    const next = first[(index + 1) % first.length];
    return second.some((other, otherIndex) =>
      segmentsIntersect(
        point,
        next,
        other,
        second[(otherIndex + 1) % second.length],
      ),
    );
  });

const pointInProfile = (point: Vec3, profile: Vec3[]) => {
  let inside = false;
  for (
    let index = 0, previous = profile.length - 1;
    index < profile.length;
    previous = index++
  ) {
    const current = profile[index];
    const prior = profile[previous];
    if (pointOnSegment(point, prior, current)) return false;
    if (
      current[2] > point[2] !== prior[2] > point[2] &&
      point[0] <
        ((prior[0] - current[0]) * (point[2] - current[2])) /
          (prior[2] - current[2]) +
          current[0]
    )
      inside = !inside;
  }
  return inside;
};

export function normalizeProfile(points: Vec3[]): Vec3[] | null {
  const profile = points.reduce<Vec3[]>((result, point) => {
    const normalized: Vec3 = [point[0], 0, point[2]];
    if (!result.length || !samePoint(result[result.length - 1], normalized))
      result.push(normalized);
    return result;
  }, []);
  if (profile.length > 1 && samePoint(profile[0], profile[profile.length - 1]))
    profile.pop();
  if (profile.length < 3 || Math.abs(signedArea(profile)) < 0.01) return null;
  if (
    profile.some(
      (point, index) =>
        distance(point, profile[(index + 1) % profile.length]) <= EPSILON,
    )
  )
    return null;
  for (let index = 0; index < profile.length; index++) {
    const next = (index + 1) % profile.length;
    for (let other = index + 1; other < profile.length; other++) {
      const otherNext = (other + 1) % profile.length;
      if (
        index === other ||
        next === other ||
        otherNext === index ||
        (index === 0 && otherNext === 0)
      )
        continue;
      if (
        segmentsIntersect(
          profile[index],
          profile[next],
          profile[other],
          profile[otherNext],
        )
      )
        return null;
    }
  }
  return signedArea(profile) < 0 ? [...profile].reverse() : profile;
}

export function normalizeCompoundProfile(
  points: Vec3[],
  holePoints: Vec3[][] = [],
): CompoundProfile | null {
  const profile = normalizeProfile(points);
  if (!profile) return null;
  const holes: Vec3[][] = [];
  for (const points of holePoints) {
    const hole = normalizeProfile(points);
    if (!hole || loopsIntersect(profile, hole)) return null;
    if (!hole.every((point) => pointInProfile(point, profile))) return null;
    if (
      holes.some(
        (existing) =>
          loopsIntersect(existing, hole) ||
          pointInProfile(hole[0], existing) ||
          pointInProfile(existing[0], hole),
      )
    )
      return null;
    holes.push([...hole].reverse());
  }
  return { profile, holes };
}

export function snapPoint(
  raw: Vec3,
  walls: Wall[],
  origin?: Vec3,
  tolerance = 0.28,
  grids: GridAxis[] = [],
  profilePoints: Vec3[] = [],
): SnapResult {
  const candidates: Array<SnapResult & { priority?: number }> =
    profilePoints.map((point) => ({ point, mode: "endpoint", priority: 0 }));
  const wallSegments = walls.map((wall) => [wall.start, wall.end] as const);
  for (const wall of walls) {
    candidates.push(
      { point: wall.start, mode: "endpoint", priority: 0 },
      { point: wall.end, mode: "endpoint", priority: 0 },
    );
    candidates.push({
      point: [
        (wall.start[0] + wall.end[0]) / 2,
        0,
        (wall.start[2] + wall.end[2]) / 2,
      ],
      mode: "midpoint",
      priority: 1,
    });
    const dx = wall.end[0] - wall.start[0];
    const dz = wall.end[2] - wall.start[2];
    const denominator = dx * dx + dz * dz;
    if (denominator > EPSILON) {
      const rawT =
        ((raw[0] - wall.start[0]) * dx + (raw[2] - wall.start[2]) * dz) /
        denominator;
      if (rawT > 0 && rawT < 1)
        candidates.push({
          point: [wall.start[0] + rawT * dx, 0, wall.start[2] + rawT * dz],
          mode: "edge",
          priority: 3,
        });
      if (origin) {
        const perpendicularT =
          ((origin[0] - wall.start[0]) * dx +
            (origin[2] - wall.start[2]) * dz) /
          denominator;
        if (perpendicularT >= 0 && perpendicularT <= 1)
          candidates.push({
            point: [
              wall.start[0] + perpendicularT * dx,
              0,
              wall.start[2] + perpendicularT * dz,
            ],
            mode: "perpendicular",
            priority: 1,
          });
      }
    }
  }
  for (let index = 0; index < wallSegments.length; index++)
    for (let other = index + 1; other < wallSegments.length; other++) {
      const [a, b] = wallSegments[index];
      const [c, d] = wallSegments[other];
      const abx = b[0] - a[0];
      const abz = b[2] - a[2];
      const cdx = d[0] - c[0];
      const cdz = d[2] - c[2];
      const denominator = abx * cdz - abz * cdx;
      if (Math.abs(denominator) <= EPSILON) continue;
      const t = ((c[0] - a[0]) * cdz - (c[2] - a[2]) * cdx) / denominator;
      const u = ((c[0] - a[0]) * abz - (c[2] - a[2]) * abx) / denominator;
      if (t < 0 || t > 1 || u < 0 || u > 1) continue;
      candidates.push({
        point: [a[0] + t * abx, 0, a[2] + t * abz],
        mode: "intersection",
        priority: 0,
      });
    }
  for (const grid of grids) {
    const dx = grid.end[0] - grid.start[0];
    const dz = grid.end[2] - grid.start[2];
    const denominator = dx * dx + dz * dz;
    if (denominator <= EPSILON) continue;
    const t =
      ((raw[0] - grid.start[0]) * dx + (raw[2] - grid.start[2]) * dz) /
      denominator;
    candidates.push({
      point: [grid.start[0] + t * dx, 0, grid.start[2] + t * dz],
      mode: "grid",
    });
  }
  for (let index = 0; index < grids.length; index++)
    for (let other = index + 1; other < grids.length; other++) {
      const a = grids[index];
      const b = grids[other];
      const adx = a.end[0] - a.start[0];
      const adz = a.end[2] - a.start[2];
      const bdx = b.end[0] - b.start[0];
      const bdz = b.end[2] - b.start[2];
      const denominator = adx * bdz - adz * bdx;
      if (Math.abs(denominator) <= EPSILON) continue;
      const t =
        ((b.start[0] - a.start[0]) * bdz - (b.start[2] - a.start[2]) * bdx) /
        denominator;
      candidates.push({
        point: [a.start[0] + t * adx, 0, a.start[2] + t * adz],
        mode: "grid",
        priority: 0,
      });
    }
  if (origin) {
    candidates.push(
      { point: [origin[0], 0, raw[2]], mode: "axis", priority: 2 },
      { point: [raw[0], 0, origin[2]], mode: "axis", priority: 2 },
    );
    const radius = distance(origin, raw);
    if (radius > EPSILON) {
      const angleStep = Math.PI / 12;
      const snappedAngle =
        Math.round(
          Math.atan2(raw[2] - origin[2], raw[0] - origin[0]) / angleStep,
        ) * angleStep;
      candidates.push({
        point: [
          origin[0] + Math.cos(snappedAngle) * radius,
          0,
          origin[2] + Math.sin(snappedAngle) * radius,
        ],
        mode: "angle",
        priority: 4,
      });
    }
  }
  const nearby = candidates
    .map((candidate) => ({
      ...candidate,
      distance: distance(raw, candidate.point),
    }))
    .filter((candidate) => candidate.distance <= tolerance)
    .sort(
      (a, b) =>
        (a.priority ?? 1) - (b.priority ?? 1) || a.distance - b.distance,
    )[0];
  if (nearby) return { point: [...nearby.point] as Vec3, mode: nearby.mode };
  return {
    point: [Math.round(raw[0] * 2) / 2, 0, Math.round(raw[2] * 2) / 2],
    mode: "grid",
  };
}

const finitePositive = (value: number) => Number.isFinite(value) && value > 0;

export function validateExactGeometryOperation(
  operation: ExactGeometryOperation,
): GeometryDiagnostic[] {
  const diagnostics: GeometryDiagnostic[] = [];
  const error = (code: string, message: string, path: string) =>
    diagnostics.push({ severity: "error", code, message, path });
  if (!operation.id.trim())
    error("operation.id", "Operation ID is required.", "/id");
  if (operation.version !== EXACT_GEOMETRY_OPERATION_VERSION)
    error("operation.version", "Unsupported operation version.", "/version");
  if (
    !(EXACT_GEOMETRY_OPERATIONS as readonly string[]).includes(operation.kind)
  )
    error("operation.kind", "Unsupported exact geometry operation.", "/kind");
  if (
    !operation.inputBodyIds.length ||
    operation.inputBodyIds.some((id) => !id.trim())
  )
    error(
      "operation.inputs",
      "At least one valid input body ID is required.",
      "/inputBodyIds",
    );
  for (const [name, value] of Object.entries(operation.tolerance))
    if (!finitePositive(value))
      error(
        "tolerance.invalid",
        `${name} tolerance must be finite and positive.`,
        `/tolerance/${name}`,
      );
  for (const [name, value] of Object.entries(operation.budget))
    if (!Number.isSafeInteger(value) || value <= 0)
      error(
        "budget.invalid",
        `${name} must be a positive safe integer.`,
        `/budget/${name}`,
      );
  const needsDistance =
    operation.kind === "offset" || operation.kind === "shell";
  const needsRadius =
    operation.kind === "chamfer" || operation.kind === "fillet";
  if (
    needsDistance &&
    !finitePositive(Math.abs(operation.parameters.distance ?? 0))
  )
    error(
      "parameter.distance",
      "A non-zero finite distance is required.",
      "/parameters/distance",
    );
  if (needsRadius && !finitePositive(operation.parameters.radius ?? 0))
    error(
      "parameter.radius",
      "A positive finite radius is required.",
      "/parameters/radius",
    );
  if (
    ["split", "trim", "intersect"].includes(operation.kind) &&
    operation.inputBodyIds.length < 2 &&
    !operation.parameters.toolBodyId
  )
    error(
      "parameter.tool",
      "A second input or tool body is required.",
      "/inputBodyIds",
    );
  return diagnostics;
}

const canonicalOperation = (operation: GeometryHistoryStep) => ({
  id: operation.id,
  version: operation.version,
  kind: operation.kind,
  inputBodyIds: [...operation.inputBodyIds],
  parameters: Object.fromEntries(
    Object.entries(operation.parameters)
      .filter(([, value]) => value !== undefined)
      .sort(([left], [right]) => left.localeCompare(right)),
  ),
  tolerance: operation.tolerance,
  budget: operation.budget,
  enabled: operation.enabled !== false,
});

export function geometryHistoryKey(history: GeometryHistoryStep[]): string {
  const value = JSON.stringify(history.map(canonicalOperation));
  let hash = 2166136261;
  for (let index = 0; index < value.length; index++) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return `geometry-history-v1:${(hash >>> 0).toString(16).padStart(8, "0")}`;
}

export async function regenerateGeometryHistory<T>(
  initial: T,
  history: GeometryHistoryStep[],
  apply: (
    value: T,
    operation: ExactGeometryOperation,
    signal?: AbortSignal,
  ) => Promise<T> | T,
  signal?: AbortSignal,
): Promise<GeometryHistoryState<T>> {
  let value = initial;
  const completedOperationIds: string[] = [];
  const diagnostics: GeometryDiagnostic[] = [];
  for (const step of history) {
    if (step.enabled === false) continue;
    if (signal?.aborted)
      return {
        status: "cancelled",
        value,
        completedOperationIds,
        lastValidOperationId:
          completedOperationIds[completedOperationIds.length - 1],
        diagnostics: [
          {
            severity: "warning",
            code: "operation.cancelled",
            message: "Regeneration was cancelled.",
          },
        ],
        deterministicKey: geometryHistoryKey(history),
      };
    const validation = validateExactGeometryOperation(step);
    diagnostics.push(...validation);
    if (validation.some(({ severity }) => severity === "error"))
      return {
        status: "recovered",
        value,
        completedOperationIds,
        failedOperationId: step.id,
        lastValidOperationId:
          completedOperationIds[completedOperationIds.length - 1],
        diagnostics,
        deterministicKey: geometryHistoryKey(history),
      };
    try {
      value = await apply(value, step, signal);
      completedOperationIds.push(step.id);
    } catch (cause) {
      diagnostics.push({
        severity: "error",
        code: "operation.failed",
        message:
          cause instanceof Error
            ? cause.message
            : "Exact geometry operation failed.",
        path: `/operations/${step.id}`,
      });
      return {
        status: signal?.aborted ? "cancelled" : "recovered",
        value,
        completedOperationIds,
        failedOperationId: step.id,
        lastValidOperationId:
          completedOperationIds[completedOperationIds.length - 1],
        diagnostics,
        deterministicKey: geometryHistoryKey(history),
      };
    }
  }
  return {
    status: "complete",
    value,
    completedOperationIds,
    lastValidOperationId:
      completedOperationIds[completedOperationIds.length - 1],
    diagnostics,
    deterministicKey: geometryHistoryKey(history),
  };
}

export function constrainOpenings(
  walls: Wall[],
  openings: HostedOpening[],
): HostedOpening[] {
  const accepted: HostedOpening[] = [];
  for (const candidate of openings) {
    const wall = walls.find((item) => item.id === candidate.hostWallId);
    if (!wall) continue;
    const length = distance(wall.start, wall.end);
    const width = Math.max(
      0.2,
      Math.min(candidate.width, Math.max(0.2, length - 0.3)),
    );
    const height = Math.max(0.2, Math.min(candidate.height, wall.height));
    const sillHeight = Math.max(
      0,
      Math.min(candidate.sillHeight, wall.height - height),
    );
    const offset = Math.max(
      width / 2 + 0.15,
      Math.min(candidate.offset, length - width / 2 - 0.15),
    );
    const conflict = accepted.some(
      (item) =>
        item.hostWallId === wall.id &&
        Math.abs(item.offset - offset) < (item.width + width) / 2 + 0.1,
    );
    if (!conflict)
      accepted.push({ ...candidate, width, height, sillHeight, offset });
  }
  return accepted;
}

const signedArea = (points: Vec3[]) =>
  points.reduce((sum, point, index) => {
    const next = points[(index + 1) % points.length];
    return sum + point[0] * next[2] - next[0] * point[2];
  }, 0) / 2;

function canonicalBoundary(points: Vec3[]) {
  const forward = points.map(keyOf);
  const reverse = [...forward].reverse();
  const rotations = (items: string[]) =>
    items.map((_, index) =>
      [...items.slice(index), ...items.slice(0, index)].join("|"),
    );
  return [...rotations(forward), ...rotations(reverse)].sort()[0];
}

export function detectRooms(walls: Wall[], previous: Room[] = []): Room[] {
  const points = new Map<string, Vec3>();
  const neighbors = new Map<string, Set<string>>();
  for (const wall of walls) {
    const a = keyOf(wall.start),
      b = keyOf(wall.end);
    if (a === b) continue;
    points.set(a, wall.start);
    points.set(b, wall.end);
    if (!neighbors.has(a)) neighbors.set(a, new Set());
    if (!neighbors.has(b)) neighbors.set(b, new Set());
    neighbors.get(a)!.add(b);
    neighbors.get(b)!.add(a);
  }
  const visited = new Set<string>();
  const faces: Vec3[][] = [];
  for (const [from, adjacent] of neighbors)
    for (const to of adjacent) {
      if (visited.has(`${from}>${to}`)) continue;
      const face: Vec3[] = [];
      let a = from,
        b = to;
      for (let guard = 0; guard < walls.length * 4 + 4; guard++) {
        const edge = `${a}>${b}`;
        if (visited.has(edge)) break;
        visited.add(edge);
        face.push(points.get(a)!);
        const options = [...(neighbors.get(b) ?? [])].sort((left, right) => {
          const center = points.get(b)!,
            lp = points.get(left)!,
            rp = points.get(right)!;
          return (
            Math.atan2(lp[2] - center[2], lp[0] - center[0]) -
            Math.atan2(rp[2] - center[2], rp[0] - center[0])
          );
        });
        const incoming = options.indexOf(a);
        const next = options[(incoming - 1 + options.length) % options.length];
        a = b;
        b = next;
        if (a === from && b === to) break;
      }
      const area = signedArea(face);
      if (face.length >= 3 && area > EPSILON) faces.push(face);
    }
  const unique = new Map<string, Vec3[]>();
  for (const face of faces) unique.set(canonicalBoundary(face), face);
  return [...unique.entries()].map(([signature, boundary], index) => {
    const existing = previous.find((room) => room.signature === signature);
    const area = Math.abs(signedArea(boundary));
    const perimeter = boundary.reduce(
      (sum, point, i) =>
        sum + distance(point, boundary[(i + 1) % boundary.length]),
      0,
    );
    return {
      id: existing?.id ?? `room-${signature}`,
      signature,
      name: existing?.name ?? `Room ${index + 1}`,
      boundary,
      area,
      perimeter,
      finish: existing?.finish ?? "timber",
      levelId: existing?.levelId ?? walls[0]?.levelId ?? "level-ground",
    };
  });
}
