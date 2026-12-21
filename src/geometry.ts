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

const interiorPointOnSegment = (point: Vec3, start: Vec3, end: Vec3) =>
  pointOnSegment(point, start, end) &&
  !samePoint(point, start) &&
  !samePoint(point, end);

const crossingPoint = (a: Vec3, b: Vec3, c: Vec3, d: Vec3): Vec3 | null => {
  const rx = b[0] - a[0],
    rz = b[2] - a[2],
    sx = d[0] - c[0],
    sz = d[2] - c[2];
  const denom = rx * sz - rz * sx;
  if (Math.abs(denom) <= 1e-12) return null;
  const t = ((c[0] - a[0]) * sz - (c[2] - a[2]) * sx) / denom;
  const u = ((c[0] - a[0]) * rz - (c[2] - a[2]) * rx) / denom;
  if (t <= EPSILON || t >= 1 - EPSILON || u <= EPSILON || u >= 1 - EPSILON)
    return null;
  return [a[0] + t * rx, 0, a[2] + t * rz];
};

const roomCentroid = (boundary: Vec3[]): Vec3 => [
  boundary.reduce((sum, point) => sum + point[0], 0) / boundary.length,
  0,
  boundary.reduce((sum, point) => sum + point[2], 0) / boundary.length,
];

const pointInBoundary = (point: Vec3, boundary: Vec3[]) => {
  let inside = false;
  for (let i = 0, j = boundary.length - 1; i < boundary.length; j = i++) {
    const zi = boundary[i][2],
      zj = boundary[j][2];
    if (
      zi > point[2] !== zj > point[2] &&
      point[0] <
        ((boundary[j][0] - boundary[i][0]) * (point[2] - zi)) / (zj - zi) +
          boundary[i][0]
    )
      inside = !inside;
  }
  return inside;
};

export const roomsMatchDetection = (rooms: Room[], detected: Room[]) =>
  rooms.length > 0 &&
  rooms.length === detected.length &&
  rooms.every((room) =>
    detected.some((candidate) =>
      pointInBoundary(roomCentroid(room.boundary), candidate.boundary),
    ),
  );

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

export type DraftAxis = "Free" | "Ortho" | "X" | "Z";

export function snapPoint(
  raw: Vec3,
  walls: Wall[],
  origin?: Vec3,
  tolerance = 0.28,
  grids: GridAxis[] = [],
  profilePoints: Vec3[] = [],
  gridStep = 0.5,
  axis: DraftAxis = "Free",
): SnapResult {
  // Keep the locked coordinate exact, even when the origin is off grid.
  const fixed =
    !origin || axis === "Free"
      ? null
      : axis === "X" ||
          (axis === "Ortho" &&
            Math.abs(raw[0] - origin[0]) >= Math.abs(raw[2] - origin[2]))
        ? 2
        : 0;
  if (fixed !== null && origin) {
    raw = [...raw];
    raw[fixed] = origin[fixed];
  }
  // Keep the first candidate on exact ties, matching stable priority order.
  const toleranceSq = tolerance * tolerance;
  let best: SnapResult | undefined;
  let priority = Infinity;
  let nearestSq = Infinity;
  function consider(point: Vec3, mode: SnapMode, rank: number) {
    if (
      rank > priority ||
      (fixed !== null && Math.abs(point[fixed] - raw[fixed]) > 1e-8)
    )
      return;
    const dx = raw[0] - point[0];
    const dz = raw[2] - point[2];
    const gapSq = dx * dx + dz * dz;
    if (gapSq <= toleranceSq && (rank < priority || gapSq < nearestSq)) {
      best = { point, mode };
      priority = rank;
      nearestSq = gapSq;
    }
  }
  for (const point of profilePoints) consider(point, "endpoint", 0);

  // Only lines within the cursor radius can contribute an intersection.
  // Walls are finite segments. Construction grids extend in both directions.
  type Line = {
    start: Vec3;
    dx: number;
    dz: number;
    length: number;
    grid: boolean;
  };
  const local: Line[] = [];
  function visit({ start, end }: Wall | GridAxis, grid: boolean) {
    if (!grid) {
      if (
        raw[0] < Math.min(start[0], end[0]) - tolerance ||
        raw[0] > Math.max(start[0], end[0]) + tolerance ||
        raw[2] < Math.min(start[2], end[2]) - tolerance ||
        raw[2] > Math.max(start[2], end[2]) + tolerance
      )
        return;
      consider(start, "endpoint", 0);
      consider(end, "endpoint", 0);
    }
    const dx = end[0] - start[0],
      dz = end[2] - start[2];
    const lengthSq = dx * dx + dz * dz;
    if (!lengthSq) return;
    const project = (p: Vec3) =>
      ((p[0] - start[0]) * dx + (p[2] - start[2]) * dz) / lengthSq;
    const at = (t: number): Vec3 => [start[0] + t * dx, 0, start[2] + t * dz];
    const t = project(raw);
    const clampedT = grid ? t : Math.max(0, Math.min(1, t));
    const cx = start[0] + clampedT * dx;
    const cz = start[2] + clampedT * dz;
    const rx = raw[0] - cx;
    const rz = raw[2] - cz;
    if (rx * rx + rz * rz > toleranceSq) return;
    if (fixed !== null) {
      const span = end[fixed] - start[fixed];
      if (Math.abs(span) > 1e-12) {
        const hit = (raw[fixed] - start[fixed]) / span;
        if (grid || (hit >= 0 && hit <= 1))
          consider(at(hit), "intersection", 0);
      }
    } else local.push({ start, dx, dz, length: Math.sqrt(lengthSq), grid });
    if (grid) {
      consider([cx, 0, cz], "grid", 1);
      return;
    }
    consider(at(0.5), "midpoint", 1);
    if (t > 0 && t < 1) consider([cx, 0, cz], "edge", 3);
    if (origin) {
      const foot = project(origin);
      if (foot >= 0 && foot <= 1) consider(at(foot), "perpendicular", 1);
    }
  }
  for (const wall of walls) visit(wall, false);
  for (const grid of grids) visit(grid, true);
  for (let i = 0; i < local.length; i++) {
    const a = local[i];
    for (let j = i + 1; j < local.length; j++) {
      const b = local[j];
      const det = a.dx * b.dz - a.dz * b.dx;
      // Angular tolerance independent of segment length and model units.
      if (Math.abs(det) <= 1e-12 * a.length * b.length) continue;
      const x = b.start[0] - a.start[0],
        z = b.start[2] - a.start[2];
      const t = (x * b.dz - z * b.dx) / det;
      const u = (x * a.dz - z * a.dx) / det;
      if ((!a.grid && (t < 0 || t > 1)) || (!b.grid && (u < 0 || u > 1)))
        continue;
      consider(
        [a.start[0] + t * a.dx, 0, a.start[2] + t * a.dz],
        a.grid && b.grid ? "grid" : "intersection",
        0,
      );
    }
  }
  if (origin && fixed === null) {
    consider([origin[0], 0, raw[2]], "axis", 2);
    consider([raw[0], 0, origin[2]], "axis", 2);
    const radius = distance(origin, raw);
    if (radius > EPSILON) {
      const step = Math.PI / 12;
      const angle =
        Math.round(Math.atan2(raw[2] - origin[2], raw[0] - origin[0]) / step) *
        step;
      consider(
        [
          origin[0] + Math.cos(angle) * radius,
          0,
          origin[2] + Math.sin(angle) * radius,
        ],
        "angle",
        4,
      );
    }
  }
  if (best) {
    const point: Vec3 = [...best.point];
    if (fixed !== null) point[fixed] = raw[fixed];
    return { point, mode: best.mode };
  }
  const fallbackStep =
    Number.isFinite(gridStep) && gridStep > 0 ? gridStep : 0.5;
  const round = (value: number) =>
    Math.round(value / fallbackStep) * fallbackStep || 0;
  const point: Vec3 = [round(raw[0]), 0, round(raw[2])];
  if (fixed !== null) point[fixed] = raw[fixed];
  return { point, mode: fixed === null ? "grid" : "axis" };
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

// Split and join can change the list of vertices without moving any corner.
// Use the simplified outline only as a fallback for saved room identities.
function cornerSignature(points: Vec3[]) {
  return canonicalBoundary(
    points.filter((p, i) => {
      const prev = points[(i + points.length - 1) % points.length];
      const next = points[(i + 1) % points.length];
      return (
        Math.abs(orientation(prev, p, next)) > 1e-8 ||
        (p[0] - prev[0]) * (next[0] - p[0]) +
          (p[2] - prev[2]) * (next[2] - p[2]) <=
          0
      );
    }),
  );
}

export function detectRooms(walls: Wall[], previous: Room[] = []): Room[] {
  const points = new Map<string, Vec3>();
  const neighbors = new Map<string, Set<string>>();
  const addEdge = (start: Vec3, end: Vec3) => {
    const a = keyOf(start),
      b = keyOf(end);
    if (a === b) return;
    points.set(a, start);
    points.set(b, end);
    if (!neighbors.has(a)) neighbors.set(a, new Set());
    if (!neighbors.has(b)) neighbors.set(b, new Set());
    neighbors.get(a)!.add(b);
    neighbors.get(b)!.add(a);
  };
  for (const wall of walls) {
    const splits = [wall.start, wall.end];
    for (const other of walls) {
      if (other === wall) continue;
      for (const point of [other.start, other.end])
        if (interiorPointOnSegment(point, wall.start, wall.end))
          splits.push(point);
      const crossing = crossingPoint(
        wall.start,
        wall.end,
        other.start,
        other.end,
      );
      if (crossing) splits.push(crossing);
    }
    splits.sort(
      (left, right) => distance(wall.start, left) - distance(wall.start, right),
    );
    for (let index = 1; index < splits.length; index++)
      addEdge(splits[index - 1], splits[index]);
  }
  let pruned = true;
  while (pruned) {
    pruned = false;
    for (const [key, adjacent] of neighbors) {
      if (adjacent.size > 1) continue;
      for (const next of adjacent) neighbors.get(next)?.delete(key);
      neighbors.delete(key);
      points.delete(key);
      pruned = true;
    }
  }
  const visited = new Set<string>();
  const faces: Vec3[][] = [];
  const edgeCount = [...neighbors.values()].reduce(
    (sum, adjacent) => sum + adjacent.size,
    0,
  );
  for (const [from, adjacent] of neighbors)
    for (const to of adjacent) {
      if (visited.has(`${from}>${to}`)) continue;
      const face: Vec3[] = [];
      let a = from,
        b = to;
      for (let guard = 0; guard < edgeCount + 4; guard++) {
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
  const saved = new Map(previous.map((room) => [room.signature, room]));
  const usedPrevious = new Set<string>();
  let outlines: Map<string, Room> | undefined;
  return [...unique.entries()].map(([signature, boundary], index) => {
    let existing = saved.get(signature);
    if (existing && usedPrevious.has(existing.id)) existing = undefined;
    if (!existing && previous.length) {
      outlines ??= new Map(
        previous
          .filter((room) => !unique.has(room.signature))
          .map((room) => [cornerSignature(room.boundary), room]),
      );
      const key = cornerSignature(boundary);
      existing = outlines.get(key);
      outlines.delete(key);
    }
    if (!existing && previous.length) {
      existing = previous.find(
        (room) =>
          !usedPrevious.has(room.id) &&
          pointInBoundary(roomCentroid(room.boundary), boundary),
      );
    }
    if (existing) usedPrevious.add(existing.id);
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
