import { describe, expect, it, vi } from "vitest";
import {
  applyLookDelta,
  createLocomotionState,
  LOOK_RADIANS_PER_PIXEL,
  neutralLocomotionInput,
  pauseLocomotion,
  restoreLocomotion,
  stepLocomotion,
} from "./locomotion";

const pose = {
  position: [0, 1.65, 0] as [number, number, number],
  yaw: 0,
  pitch: 0,
};

describe("locomotion contract", () => {
  it("provides device-neutral input and deterministic bounded walk stepping", () => {
    const state = createLocomotionState(pose, { speedMetersPerSecond: 2 });
    const input = { ...neutralLocomotionInput(), moveZ: -1 };
    expect(stepLocomotion(state, input, 0.1)).toEqual(
      stepLocomotion(state, input, 0.1),
    );
    expect(stepLocomotion(state, input, 9).pose.position).toEqual([
      0, 1.65, -0.2,
    ]);
  });

  it("uses collision and walk-ground hooks while fly permits vertical motion", () => {
    const collision = vi.fn(
      (_from, desired) =>
        [desired[0], desired[1], 0] as [number, number, number],
    );
    const ground = vi.fn(() => 3);
    const walked = stepLocomotion(
      createLocomotionState(pose),
      { ...neutralLocomotionInput(), moveY: 1, moveZ: 1 },
      0.1,
      { resolveCollision: collision, groundHeight: ground },
    );
    expect(walked.pose.position).toEqual([0, 4.65, 0]);
    expect(collision).toHaveBeenCalledOnce();
    const flown = stepLocomotion(
      createLocomotionState(pose, { mode: "fly", speedMetersPerSecond: 2 }),
      { ...neutralLocomotionInput(), moveY: 1 },
      0.1,
      { groundHeight: ground },
    );
    expect(flown.pose.position).toEqual([0, 1.85, 0]);
    expect(ground).toHaveBeenCalledOnce();
  });

  it("pauses without mutation and explicitly restores pose", () => {
    const paused = pauseLocomotion(createLocomotionState(pose));
    expect(
      stepLocomotion(paused, { ...neutralLocomotionInput(), moveZ: 1 }, 0.1),
    ).toBe(paused);
    expect(
      restoreLocomotion(paused, { ...pose, position: [2, 3, 4] }),
    ).toMatchObject({
      paused: false,
      pose: { position: [2, 3, 4] },
    });
  });

  it("reduces translation/look and disables sprint acceleration", () => {
    const input = {
      ...neutralLocomotionInput(),
      moveZ: 1,
      lookX: 1,
      sprint: true,
    };
    const normal = stepLocomotion(createLocomotionState(pose), input, 0.1);
    const reduced = stepLocomotion(
      createLocomotionState(pose, { reducedMotion: true }),
      input,
      0.1,
    );
    expect(Math.abs(reduced.pose.yaw)).toBe(Math.abs(normal.pose.yaw) / 2);
    expect(
      Math.hypot(reduced.pose.position[0], reduced.pose.position[2]),
    ).toBeCloseTo(0.08);
    expect(
      Math.hypot(normal.pose.position[0], normal.pose.position[2]),
    ).toBeCloseTo(0.32);
  });

  it("keeps forward and strafe aligned with look yaw", () => {
    const facingSide = createLocomotionState(
      { ...pose, yaw: Math.PI / 2 },
      { speedMetersPerSecond: 2 },
    );
    expect(
      stepLocomotion(
        facingSide,
        { ...neutralLocomotionInput(), moveZ: -1 },
        0.1,
      ).pose.position,
    ).toEqual([expect.closeTo(-0.2), 1.65, expect.closeTo(0)]);
    expect(
      stepLocomotion(facingSide, { ...neutralLocomotionInput(), moveX: 1 }, 0.1)
        .pose.position,
    ).toEqual([expect.closeTo(0), 1.65, expect.closeTo(-0.2)]);
  });

  it("flies forward along pitch while walk stays level", () => {
    const lookingUp = {
      ...pose,
      pitch: Math.PI / 6,
    };
    const flown = stepLocomotion(
      createLocomotionState(lookingUp, {
        mode: "fly",
        speedMetersPerSecond: 2,
      }),
      { ...neutralLocomotionInput(), moveZ: -1 },
      0.1,
    );
    expect(flown.pose.position[1]).toBeCloseTo(1.65 + 0.1);
    expect(flown.pose.position[2]).toBeCloseTo(-0.2 * Math.cos(Math.PI / 6));
    expect(
      stepLocomotion(
        createLocomotionState(lookingUp, { speedMetersPerSecond: 2 }),
        { ...neutralLocomotionInput(), moveZ: -1 },
        0.1,
      ).pose.position,
    ).toEqual([0, 1.65, -0.2]);
  });

  it("turns pointer pixels into a direct look delta", () => {
    const looked = applyLookDelta(pose, 40, -20);
    expect(looked.yaw).toBeCloseTo(-40 * LOOK_RADIANS_PER_PIXEL);
    expect(looked.pitch).toBeCloseTo(20 * LOOK_RADIANS_PER_PIXEL);
    expect(applyLookDelta(pose, 40, 0, true).yaw).toBeCloseTo(
      -20 * LOOK_RADIANS_PER_PIXEL,
    );
  });

  it("rejects non-finite input and bounds configuration", () => {
    expect(() =>
      createLocomotionState(pose, { speedMetersPerSecond: Infinity }),
    ).toThrow(/finite/);
    expect(() =>
      stepLocomotion(
        createLocomotionState(pose),
        { ...neutralLocomotionInput(), moveX: NaN },
        0.1,
      ),
    ).toThrow(/finite/);
  });
});
