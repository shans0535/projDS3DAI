import type { Vec3 } from "./model";

export const INFERENCE_TYPES = [
  "endpoint",
  "midpoint",
  "center",
  "quadrant",
  "intersection",
  "perpendicular",
  "tangent",
  "parallel",
  "axis",
  "face",
  "edge",
  "angle",
  "grid",
] as const;

export type InferenceType = (typeof INFERENCE_TYPES)[number];
export type InferenceLock = "x" | "y" | "z" | "plane-xz" | null;

export type InferenceCandidate = {
  id: string;
  type: InferenceType;
  point: Vec3;
  screenDistance: number;
  modelDistance: number;
  planeDistance?: number;
  locked?: boolean;
};

export type InferenceResolution = {
  candidate: InferenceCandidate;
  ordered: InferenceCandidate[];
  cycleIndex: number;
};

const TYPE_RANK: Record<InferenceType, number> = {
  endpoint: 0,
  intersection: 1,
  center: 2,
  quadrant: 3,
  midpoint: 4,
  perpendicular: 5,
  tangent: 6,
  parallel: 7,
  axis: 8,
  face: 9,
  edge: 10,
  angle: 11,
  grid: 12,
};

const finitePoint = (point: Vec3) => point.every(Number.isFinite);

export function rankInferenceCandidates(
  candidates: InferenceCandidate[],
  options: {
    modelTolerance: number;
    screenTolerance?: number;
    activePlaneTolerance?: number;
    cycleIndex?: number;
  },
): InferenceResolution | null {
  const screenTolerance = options.screenTolerance ?? 12;
  const planeTolerance = options.activePlaneTolerance ?? options.modelTolerance;
  const ordered = candidates
    .filter(
      (candidate) =>
        finitePoint(candidate.point) &&
        Number.isFinite(candidate.screenDistance) &&
        Number.isFinite(candidate.modelDistance) &&
        candidate.screenDistance <= screenTolerance &&
        candidate.modelDistance <= options.modelTolerance &&
        (candidate.planeDistance ?? 0) <= planeTolerance,
    )
    .sort(
      (a, b) =>
        Number(Boolean(b.locked)) - Number(Boolean(a.locked)) ||
        (a.planeDistance ?? 0) - (b.planeDistance ?? 0) ||
        a.screenDistance - b.screenDistance ||
        a.modelDistance - b.modelDistance ||
        TYPE_RANK[a.type] - TYPE_RANK[b.type] ||
        a.point[0] - b.point[0] ||
        a.point[1] - b.point[1] ||
        a.point[2] - b.point[2] ||
        a.id.localeCompare(b.id),
    );
  if (!ordered.length) return null;
  const cycleIndex =
    (((options.cycleIndex ?? 0) % ordered.length) + ordered.length) %
    ordered.length;
  return { candidate: ordered[cycleIndex], ordered, cycleIndex };
}

export function constrainPointToLock(
  point: Vec3,
  origin: Vec3,
  lock: InferenceLock,
): Vec3 {
  if (lock === "x") return [point[0], origin[1], origin[2]];
  if (lock === "y") return [origin[0], point[1], origin[2]];
  if (lock === "z") return [origin[0], origin[1], point[2]];
  if (lock === "plane-xz") return [point[0], origin[1], point[2]];
  return [...point];
}

export type InferenceKeyboardState = {
  lock: InferenceLock;
  cycleIndex: number;
  cancelled: boolean;
};

export const initialInferenceKeyboardState = (): InferenceKeyboardState => ({
  lock: null,
  cycleIndex: 0,
  cancelled: false,
});

export function handleInferenceKey(
  state: InferenceKeyboardState,
  key: string,
  candidateCount: number,
): InferenceKeyboardState {
  const normalized = key.toLowerCase();
  if (normalized === "escape")
    return state.lock
      ? { ...state, lock: null, cycleIndex: 0 }
      : { ...state, cancelled: true, cycleIndex: 0 };
  if (normalized === "tab" && candidateCount > 0)
    return {
      ...state,
      cycleIndex: (state.cycleIndex + 1) % candidateCount,
      cancelled: false,
    };
  const lock =
    normalized === "x" || normalized === "y" || normalized === "z"
      ? normalized
      : null;
  if (lock)
    return {
      lock: state.lock === lock ? null : lock,
      cycleIndex: 0,
      cancelled: false,
    };
  return state;
}

export type LengthUnit = "m" | "cm" | "mm" | "ft" | "in";
export type TypedMeasurement =
  | { kind: "length" | "radius"; meters: number; displayUnit: LengthUnit }
  | { kind: "angle"; radians: number; displayUnit: "deg" | "rad" };

const LENGTH_FACTORS: Record<LengthUnit, number> = {
  m: 1,
  cm: 0.01,
  mm: 0.001,
  ft: 0.3048,
  in: 0.0254,
};

export function parseTypedMeasurement(
  text: string,
  kind: TypedMeasurement["kind"] = "length",
  defaultLengthUnit: LengthUnit = "m",
): TypedMeasurement | null {
  const normalized = text.trim().toLowerCase().replace(/\s+/g, "");
  if (kind === "angle") {
    const match = normalized.match(/^([+-]?\d+(?:\.\d+)?)(deg|°|rad)?$/);
    if (!match) return null;
    const value = Number(match[1]);
    const unit = match[2] === "rad" ? "rad" : "deg";
    const radians = unit === "rad" ? value : (value * Math.PI) / 180;
    return Number.isFinite(radians)
      ? { kind, radians, displayUnit: unit }
      : null;
  }
  const feetInches = normalized.match(
    /^([+-]?\d+(?:\.\d+)?)'(?:([0-9]+(?:\.\d+)?)")?$/,
  );
  if (feetInches) {
    const sign = feetInches[1].startsWith("-") ? -1 : 1;
    const meters =
      Number(feetInches[1]) * LENGTH_FACTORS.ft +
      sign * Number(feetInches[2] ?? 0) * LENGTH_FACTORS.in;
    return Number.isFinite(meters) && meters > 0
      ? { kind, meters, displayUnit: "ft" }
      : null;
  }
  const match = normalized.match(/^([+-]?\d+(?:\.\d+)?)(m|cm|mm|ft|in)?$/);
  if (!match) return null;
  const unit = (match[2] as LengthUnit | undefined) ?? defaultLengthUnit;
  const meters = Number(match[1]) * LENGTH_FACTORS[unit];
  return Number.isFinite(meters) && meters > 0
    ? { kind, meters, displayUnit: unit }
    : null;
}

export function formatLength(
  meters: number,
  unit: LengthUnit,
  locale = "en-US",
): string {
  const value = meters / LENGTH_FACTORS[unit];
  return `${new Intl.NumberFormat(locale, { maximumFractionDigits: 4 }).format(value)} ${unit}`;
}

export function inferenceAnnouncement(
  resolution: InferenceResolution | null,
  lock: InferenceLock,
): string {
  if (!resolution)
    return lock
      ? `Inference lock ${lock}; no snap candidate`
      : "No snap candidate";
  const { candidate, ordered, cycleIndex } = resolution;
  const coordinates = candidate.point
    .map((value) => Number(value.toFixed(4)))
    .join(", ");
  const ambiguity =
    ordered.length > 1 ? `, option ${cycleIndex + 1} of ${ordered.length}` : "";
  const lockText = lock ? `, ${lock} locked` : "";
  return `${candidate.type} inference at ${coordinates}${ambiguity}${lockText}`;
}
