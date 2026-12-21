import type { Vec3 } from "./model";

export const LOCOMOTION_SCHEMA_VERSION = 1 as const;
export const MAX_LOCOMOTION_STEP_SECONDS = 0.1;

export type LocomotionMode = "walk" | "fly";
export type LocomotionInput = {
  moveX: number;
  moveY: number;
  moveZ: number;
  lookX: number;
  lookY: number;
  sprint: boolean;
};
export type LocomotionPose = { position: Vec3; yaw: number; pitch: number };
export type LocomotionConfig = {
  mode: LocomotionMode;
  speedMetersPerSecond: number;
  sprintMultiplier: number;
  eyeHeightMeters: number;
  lookRadiansPerSecond: number;
  reducedMotion: boolean;
};
export type LocomotionCollisionHook = (from: Vec3, desired: Vec3) => Vec3;
export type LocomotionGroundHook = (
  position: Vec3,
  eyeHeightMeters: number,
) => number | null;
export type LocomotionHooks = {
  resolveCollision?: LocomotionCollisionHook;
  groundHeight?: LocomotionGroundHook;
};
export type LocomotionState = {
  schema: "formai.locomotion-state";
  version: typeof LOCOMOTION_SCHEMA_VERSION;
  config: LocomotionConfig;
  pose: LocomotionPose;
  paused: boolean;
};

const finite = (value: number, label: string) => {
  if (!Number.isFinite(value)) throw new Error(`${label} must be finite`);
  return value;
};
const bounded = (value: number, min: number, max: number, label: string) =>
  Math.min(max, Math.max(min, finite(value, label)));
const round = (value: number) => Number(value.toFixed(9));
const vector = (value: Vec3, label: string): Vec3 => {
  if (!Array.isArray(value) || value.length !== 3)
    throw new Error(`${label} must contain exactly 3 coordinates`);
  return value.map((item, index) =>
    bounded(item, -1_000_000, 1_000_000, `${label}[${index}]`),
  ) as Vec3;
};

export const neutralLocomotionInput = (): LocomotionInput => ({
  moveX: 0,
  moveY: 0,
  moveZ: 0,
  lookX: 0,
  lookY: 0,
  sprint: false,
});

export function createLocomotionState(
  pose: LocomotionPose,
  config: Partial<LocomotionConfig> = {},
): LocomotionState {
  const resolved: LocomotionConfig = {
    mode: config.mode ?? "walk",
    speedMetersPerSecond: config.speedMetersPerSecond ?? 1.6,
    sprintMultiplier: config.sprintMultiplier ?? 2,
    eyeHeightMeters: config.eyeHeightMeters ?? 1.65,
    lookRadiansPerSecond: config.lookRadiansPerSecond ?? 1.8,
    reducedMotion: config.reducedMotion ?? false,
  };
  if (resolved.mode !== "walk" && resolved.mode !== "fly")
    throw new Error("Locomotion mode must be walk or fly");
  resolved.speedMetersPerSecond = bounded(
    resolved.speedMetersPerSecond,
    0.1,
    20,
    "Speed",
  );
  resolved.sprintMultiplier = bounded(
    resolved.sprintMultiplier,
    1,
    4,
    "Sprint multiplier",
  );
  resolved.eyeHeightMeters = bounded(
    resolved.eyeHeightMeters,
    0.5,
    2.5,
    "Eye height",
  );
  resolved.lookRadiansPerSecond = bounded(
    resolved.lookRadiansPerSecond,
    0.1,
    6,
    "Look speed",
  );
  return {
    schema: "formai.locomotion-state",
    version: LOCOMOTION_SCHEMA_VERSION,
    config: resolved,
    pose: {
      position: vector(pose.position, "Position"),
      yaw: bounded(pose.yaw, -Math.PI * 2, Math.PI * 2, "Yaw"),
      pitch: bounded(pose.pitch, -Math.PI / 2, Math.PI / 2, "Pitch"),
    },
    paused: false,
  };
}

export function stepLocomotion(
  state: LocomotionState,
  input: LocomotionInput,
  deltaSeconds: number,
  hooks: LocomotionHooks = {},
): LocomotionState {
  if (state.paused) return state;
  const delta = bounded(
    deltaSeconds,
    0,
    MAX_LOCOMOTION_STEP_SECONDS,
    "Delta time",
  );
  const axis = (value: number, label: string) => bounded(value, -1, 1, label);
  const moveX = axis(input.moveX, "Move X");
  const moveY = axis(input.moveY, "Move Y");
  const moveZ = axis(input.moveZ, "Move Z");
  const lookX = axis(input.lookX, "Look X");
  const lookY = axis(input.lookY, "Look Y");
  const motionScale = state.config.reducedMotion ? 0.5 : 1;
  const yaw = round(
    state.pose.yaw -
      lookX * state.config.lookRadiansPerSecond * delta * motionScale,
  );
  const nextPitch = round(
    Math.min(
      Math.PI / 2,
      Math.max(
        -Math.PI / 2,
        state.pose.pitch -
          lookY * state.config.lookRadiansPerSecond * delta * motionScale,
      ),
    ),
  );
  const length = Math.hypot(moveX, moveY, moveZ);
  const scale = length > 1 ? 1 / length : 1;
  const speed =
    state.config.speedMetersPerSecond *
    (input.sprint && !state.config.reducedMotion
      ? state.config.sprintMultiplier
      : 1) *
    delta *
    motionScale;
  const right = moveX * scale;
  const forward = moveZ * scale;
  const vertical = state.config.mode === "fly" ? moveY * scale : 0;
  const pitch = state.config.mode === "fly" ? nextPitch : 0;
  const climb = state.config.mode === "fly" ? -forward * Math.sin(pitch) : 0;
  const planar = state.config.mode === "fly" ? Math.cos(pitch) : 1;
  const desired: Vec3 = [
    round(
      state.pose.position[0] +
        (right * Math.cos(yaw) + forward * Math.sin(yaw) * planar) * speed,
    ),
    round(state.pose.position[1] + (vertical + climb) * speed),
    round(
      state.pose.position[2] +
        (forward * Math.cos(yaw) * planar - right * Math.sin(yaw)) * speed,
    ),
  ];
  let position = vector(
    hooks.resolveCollision?.([...state.pose.position], desired) ?? desired,
    "Collision result",
  );
  if (state.config.mode === "walk" && hooks.groundHeight) {
    const ground = hooks.groundHeight(position, state.config.eyeHeightMeters);
    if (ground !== null)
      position = [
        position[0],
        round(finite(ground, "Ground height") + state.config.eyeHeightMeters),
        position[2],
      ];
  }
  return { ...state, pose: { position, yaw, pitch: nextPitch } };
}

export const LOOK_RADIANS_PER_PIXEL = 0.0026;

export function applyLookDelta(
  pose: LocomotionPose,
  deltaX: number,
  deltaY: number,
  reducedMotion = false,
): LocomotionPose {
  const scale = reducedMotion ? 0.5 : 1;
  let yaw =
    pose.yaw - finite(deltaX, "Look X") * LOOK_RADIANS_PER_PIXEL * scale;
  while (yaw > Math.PI) yaw -= Math.PI * 2;
  while (yaw < -Math.PI) yaw += Math.PI * 2;
  const pitch = Math.min(
    Math.PI / 2,
    Math.max(
      -Math.PI / 2,
      pose.pitch - finite(deltaY, "Look Y") * LOOK_RADIANS_PER_PIXEL * scale,
    ),
  );
  return {
    position: [...pose.position],
    yaw: round(yaw),
    pitch: round(pitch),
  };
}

export const pauseLocomotion = (state: LocomotionState): LocomotionState =>
  state.paused ? state : { ...state, paused: true };
export const restoreLocomotion = (
  paused: LocomotionState,
  pose: LocomotionPose = paused.pose,
): LocomotionState => ({
  ...createLocomotionState(pose, paused.config),
  paused: false,
});
