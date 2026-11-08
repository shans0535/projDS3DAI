import { describe, expect, it } from "vitest";
import {
  INFERENCE_TYPES,
  constrainPointToLock,
  formatLength,
  handleInferenceKey,
  inferenceAnnouncement,
  initialInferenceKeyboardState,
  parseTypedMeasurement,
  rankInferenceCandidates,
  type InferenceCandidate,
} from "./snapping";

const candidate = (
  id: string,
  type: InferenceCandidate["type"],
  point: InferenceCandidate["point"],
  screenDistance = 4,
  modelDistance = 0.04,
): InferenceCandidate => ({ id, type, point, screenDistance, modelDistance });

const resolve = (candidates: InferenceCandidate[], cycleIndex = 0) =>
  rankInferenceCandidates(candidates, {
    modelTolerance: 0.5,
    screenTolerance: 12,
    activePlaneTolerance: 0.1,
    cycleIndex,
  });

describe("inference foundations", () => {
  it("defines the complete inference matrix", () => {
    expect(INFERENCE_TYPES).toEqual([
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
    ]);
  });

  it("breaks overlapping ties deterministically and cycles ambiguity", () => {
    const tied = [
      candidate("z", "midpoint", [10, 0, 10]),
      candidate("b", "endpoint", [10, 0, 10]),
      candidate("a", "endpoint", [10, 0, 10]),
    ];
    expect(resolve(tied)?.ordered.map(({ id }) => id)).toEqual(["a", "b", "z"]);
    expect(resolve(tied, 1)?.candidate.id).toBe("b");
    expect(resolve(tied, 4)?.candidate.id).toBe("b");
  });

  it("prioritizes lock and active plane before distance", () => {
    const result = resolve([
      {
        ...candidate("near", "endpoint", [0, 0, 0], 1, 0.01),
        planeDistance: 0.02,
      },
      {
        ...candidate("locked", "axis", [1, 0, 0], 9, 0.4),
        planeDistance: 0.08,
        locked: true,
      },
    ]);
    expect(result?.candidate.id).toBe("locked");
  });

  it("remains precise at large coordinates and rejects non-finite candidates", () => {
    const point: [number, number, number] = [
      1_000_000_000.125, 0, -1_000_000_000.25,
    ];
    const result = resolve([
      candidate("bad", "face", [Number.NaN, 0, 0]),
      candidate("large", "intersection", point, 3, 0.001),
    ]);
    expect(result?.candidate.point).toEqual(point);
  });

  it("uses screen tolerance so identical pixel proximity wins at any zoom", () => {
    const nearZoom = resolve([
      candidate("target", "endpoint", [2, 0, 3], 5, 0.005),
    ]);
    const farZoom = resolve([
      candidate("target", "endpoint", [2, 0, 3], 5, 0.4),
    ]);
    expect(nearZoom?.candidate.id).toBe("target");
    expect(farZoom?.candidate.id).toBe("target");
  });

  it("applies axis and plane constraints without changing the input", () => {
    const point: [number, number, number] = [4, 5, 6];
    expect(constrainPointToLock(point, [1, 2, 3], "x")).toEqual([4, 2, 3]);
    expect(constrainPointToLock(point, [1, 2, 3], "y")).toEqual([1, 5, 3]);
    expect(constrainPointToLock(point, [1, 2, 3], "z")).toEqual([1, 2, 6]);
    expect(constrainPointToLock(point, [1, 2, 3], "plane-xz")).toEqual([
      4, 2, 6,
    ]);
    expect(point).toEqual([4, 5, 6]);
  });
});

describe("typed units and keyboard accessibility", () => {
  it("round trips metric and imperial input through canonical meters", () => {
    expect(parseTypedMeasurement("2500mm")).toMatchObject({
      meters: 2.5,
      displayUnit: "mm",
    });
    const imperial = parseTypedMeasurement(`6'6"`);
    expect(imperial && "meters" in imperial ? imperial.meters : 0).toBeCloseTo(
      1.9812,
    );
    expect(formatLength(2.5, "mm", "en-US")).toBe("2,500 mm");
    expect(formatLength(2.5, "m", "de-DE")).toBe("2,5 m");
  });

  it("parses radius and angle without locale-dependent storage", () => {
    expect(parseTypedMeasurement("30cm", "radius")).toMatchObject({
      kind: "radius",
      meters: 0.3,
    });
    const angle = parseTypedMeasurement("90deg", "angle");
    expect(angle && "radians" in angle ? angle.radians : 0).toBeCloseTo(
      Math.PI / 2,
    );
    expect(parseTypedMeasurement("1,5m")).toBeNull();
  });

  it("supports keyboard lock, deterministic cycling, unlock, then cancellation", () => {
    let state = initialInferenceKeyboardState();
    state = handleInferenceKey(state, "x", 3);
    expect(state.lock).toBe("x");
    state = handleInferenceKey(state, "Tab", 3);
    expect(state.cycleIndex).toBe(1);
    state = handleInferenceKey(state, "Escape", 3);
    expect(state).toMatchObject({
      lock: null,
      cancelled: false,
      cycleIndex: 0,
    });
    state = handleInferenceKey(state, "Escape", 3);
    expect(state.cancelled).toBe(true);
  });

  it("announces type, coordinates, ambiguity position, and lock", () => {
    const resolution = resolve(
      [
        candidate("a", "endpoint", [1.25, 0, -3.5]),
        candidate("b", "midpoint", [1.25, 0, -3.5]),
      ],
      1,
    );
    expect(inferenceAnnouncement(resolution, "x")).toBe(
      "midpoint inference at 1.25, 0, -3.5, option 2 of 2, x locked",
    );
  });
});
