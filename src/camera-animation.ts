import type { ProjectVisualization, Vec3, VisualizationCamera } from "./model";

export const CAMERA_ANIMATION_SCHEMA_VERSION = 1 as const;
export const MAX_ANIMATION_DURATION_SECONDS = 600;
export const MAX_ANIMATION_FRAME_COUNT = 10_000;
export const MAX_CAMERA_COORDINATE = 1_000_000;
export const MIN_CAMERA_FIELD_OF_VIEW = 1;
export const MAX_CAMERA_FIELD_OF_VIEW = 179;

export type CameraAnimationEasing = "smoothstep";

export type CameraAnimationKeyframe = {
  cameraId: string;
  name: string;
  timeSeconds: number;
  durationToNextSeconds: number;
  easingToNext: CameraAnimationEasing | null;
  position: Vec3;
  target: Vec3;
  fieldOfView: number;
};

export type CameraAnimationFrame = {
  frame: number;
  timeSeconds: number;
  position: Vec3;
  target: Vec3;
  fieldOfView: number;
};

export type CameraAnimationManifest = {
  schema: "formai.camera-animation";
  version: typeof CAMERA_ANIMATION_SCHEMA_VERSION;
  units: { distance: "meter"; time: "second"; fieldOfView: "degree" };
  interpolation: {
    position: "linear";
    target: "linear";
    fieldOfView: "linear";
    easing: CameraAnimationEasing;
  };
  frameRate: number;
  durationSeconds: number;
  keyframes: CameraAnimationKeyframe[];
  frames: CameraAnimationFrame[];
};

export type CameraAnimationOptions = {
  frameRate?: number;
  segmentDurationSeconds?: number;
  segmentDurationsSeconds?: number[];
};

const finiteNumber = (value: number, label: string) => {
  if (!Number.isFinite(value)) throw new Error(`${label} must be finite`);
  return value;
};

const validateVector = (value: Vec3, label: string): Vec3 => {
  if (!Array.isArray(value) || value.length !== 3) {
    throw new Error(`${label} must contain exactly 3 coordinates`);
  }
  return value.map((coordinate, index) => {
    const finite = finiteNumber(coordinate, `${label}[${index}]`);
    if (Math.abs(finite) > MAX_CAMERA_COORDINATE) {
      throw new Error(`${label}[${index}] exceeds the coordinate bound`);
    }
    return finite;
  }) as Vec3;
};

const validateCamera = (camera: VisualizationCamera, index: number) => {
  const label = `Camera ${index + 1}`;
  if (typeof camera.id !== "string" || !camera.id.trim()) {
    throw new Error(`${label} must have a non-empty ID`);
  }
  if (typeof camera.name !== "string" || !camera.name.trim()) {
    throw new Error(`${label} must have a non-empty name`);
  }
  const position = validateVector(camera.position, `${label} position`);
  const target = validateVector(camera.target, `${label} target`);
  const fieldOfView = finiteNumber(
    camera.fieldOfView,
    `${label} field of view`,
  );
  if (
    fieldOfView < MIN_CAMERA_FIELD_OF_VIEW ||
    fieldOfView > MAX_CAMERA_FIELD_OF_VIEW
  ) {
    throw new Error(
      `${label} field of view must be between ${MIN_CAMERA_FIELD_OF_VIEW} and ${MAX_CAMERA_FIELD_OF_VIEW} degrees`,
    );
  }
  if (
    Math.hypot(
      ...position.map((coordinate, axis) => coordinate - target[axis]),
    ) <= 1e-9
  ) {
    throw new Error(`${label} has a zero-length view`);
  }
  return {
    ...camera,
    id: camera.id.trim(),
    name: camera.name.trim(),
    position,
    target,
    fieldOfView,
  };
};

const validatePositive = (value: number, label: string) => {
  const finite = finiteNumber(value, label);
  if (finite <= 0) throw new Error(`${label} must be greater than zero`);
  return finite;
};

const round = (value: number) => Number(value.toFixed(9));
const interpolateVector = (start: Vec3, end: Vec3, amount: number): Vec3 =>
  start.map((value, index) =>
    round(value + (end[index] - value) * amount),
  ) as Vec3;
const smoothstep = (amount: number) => amount * amount * (3 - 2 * amount);

export function createCameraAnimationManifest(
  visualization: Pick<ProjectVisualization, "cameras">,
  options: CameraAnimationOptions = {},
): CameraAnimationManifest {
  if (visualization.cameras.length < 2) {
    throw new Error("Camera animation requires at least 2 saved cameras");
  }
  const cameras = visualization.cameras.map(validateCamera);
  if (new Set(cameras.map(({ id }) => id)).size !== cameras.length) {
    throw new Error("Camera animation camera IDs must be unique");
  }

  const frameRate = options.frameRate ?? 30;
  if (!Number.isInteger(frameRate) || frameRate < 1 || frameRate > 60) {
    throw new Error("Frame rate must be an integer between 1 and 60");
  }
  const segmentCount = cameras.length - 1;
  const durations = options.segmentDurationsSeconds
    ? [...options.segmentDurationsSeconds]
    : Array(segmentCount).fill(options.segmentDurationSeconds ?? 2);
  if (durations.length !== segmentCount) {
    throw new Error(`Exactly ${segmentCount} segment durations are required`);
  }
  durations.forEach((duration, index) =>
    validatePositive(duration, `Segment ${index + 1} duration`),
  );
  const durationSeconds = durations.reduce(
    (sum, duration) => sum + duration,
    0,
  );
  if (durationSeconds > MAX_ANIMATION_DURATION_SECONDS) {
    throw new Error(
      `Animation duration exceeds ${MAX_ANIMATION_DURATION_SECONDS} seconds`,
    );
  }
  const frameCount = Math.ceil(durationSeconds * frameRate) + 1;
  if (frameCount > MAX_ANIMATION_FRAME_COUNT) {
    throw new Error(
      `Animation frame count exceeds ${MAX_ANIMATION_FRAME_COUNT}`,
    );
  }

  let keyframeTime = 0;
  const keyframes = cameras.map((camera, index): CameraAnimationKeyframe => {
    const keyframe = {
      cameraId: camera.id,
      name: camera.name,
      timeSeconds: round(keyframeTime),
      durationToNextSeconds: durations[index] ?? 0,
      easingToNext: index < segmentCount ? ("smoothstep" as const) : null,
      position: camera.position,
      target: camera.target,
      fieldOfView: camera.fieldOfView,
    };
    keyframeTime += durations[index] ?? 0;
    return keyframe;
  });

  const sampleTimes = Array.from({ length: frameCount }, (_, frame) =>
    frame === frameCount - 1
      ? durationSeconds
      : Math.min(frame / frameRate, durationSeconds),
  );
  const frames = sampleTimes.map((time, frame): CameraAnimationFrame => {
    let segment = durations.length - 1;
    while (segment > 0 && time < keyframes[segment].timeSeconds) segment -= 1;
    const local = Math.min(
      1,
      Math.max(0, (time - keyframes[segment].timeSeconds) / durations[segment]),
    );
    const amount = smoothstep(local);
    const start = cameras[segment];
    const end = cameras[segment + 1];
    return {
      frame,
      timeSeconds: round(time),
      position: interpolateVector(start.position, end.position, amount),
      target: interpolateVector(start.target, end.target, amount),
      fieldOfView: round(
        start.fieldOfView + (end.fieldOfView - start.fieldOfView) * amount,
      ),
    };
  });

  return {
    schema: "formai.camera-animation",
    version: CAMERA_ANIMATION_SCHEMA_VERSION,
    units: { distance: "meter", time: "second", fieldOfView: "degree" },
    interpolation: {
      position: "linear",
      target: "linear",
      fieldOfView: "linear",
      easing: "smoothstep",
    },
    frameRate,
    durationSeconds: round(durationSeconds),
    keyframes,
    frames,
  };
}
