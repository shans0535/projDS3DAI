import { describe, expect, it } from "vitest";
import {
  createCameraAnimationManifest,
  MAX_ANIMATION_FRAME_COUNT,
} from "./camera-animation";
import type { VisualizationCamera } from "./model";

const cameras: VisualizationCamera[] = [
  {
    id: "a",
    name: "Arrival",
    position: [0, 0, 10],
    target: [0, 0, 0],
    fieldOfView: 40,
  },
  {
    id: "b",
    name: "Court",
    position: [10, 10, 20],
    target: [2, 4, 0],
    fieldOfView: 60,
  },
  {
    id: "c",
    name: "Roof",
    position: [20, 0, 10],
    target: [4, 0, 0],
    fieldOfView: 50,
  },
];

const create = (
  overrides: Partial<Parameters<typeof createCameraAnimationManifest>[1]> = {},
) =>
  createCameraAnimationManifest(
    { cameras },
    { frameRate: 2, segmentDurationSeconds: 1, ...overrides },
  );

describe("camera animation manifest", () => {
  it("preserves ordered keyframes and exact sampled endpoints", () => {
    const manifest = create();
    expect(manifest).toMatchObject({
      schema: "formai.camera-animation",
      version: 1,
      frameRate: 2,
      durationSeconds: 2,
    });
    expect(
      manifest.keyframes.map(({ cameraId, timeSeconds }) => [
        cameraId,
        timeSeconds,
      ]),
    ).toEqual([
      ["a", 0],
      ["b", 1],
      ["c", 2],
    ]);
    expect(manifest.frames).toHaveLength(5);
    expect(manifest.frames[0]).toMatchObject({
      frame: 0,
      timeSeconds: 0,
      position: cameras[0].position,
      target: cameras[0].target,
      fieldOfView: 40,
    });
    expect(manifest.frames[manifest.frames.length - 1]).toMatchObject({
      frame: 4,
      timeSeconds: 2,
      position: cameras[2].position,
      target: cameras[2].target,
      fieldOfView: 50,
    });
  });

  it("samples linear values after deterministic smoothstep easing", () => {
    const manifest = create({ frameRate: 4 });
    expect(manifest.frames[1]).toMatchObject({
      timeSeconds: 0.25,
      position: [1.5625, 1.5625, 11.5625],
      target: [0.3125, 0.625, 0],
      fieldOfView: 43.125,
    });
    expect(manifest.frames[2]).toMatchObject({
      timeSeconds: 0.5,
      position: [5, 5, 15],
      target: [1, 2, 0],
      fieldOfView: 50,
    });
    expect(manifest.frames[4]).toMatchObject({
      timeSeconds: 1,
      position: cameras[1].position,
    });
  });

  it("supports bounded per-segment durations and deterministic serialization", () => {
    expect(JSON.stringify(create())).toBe(JSON.stringify(create()));
    const manifest = createCameraAnimationManifest(
      { cameras },
      { frameRate: 2, segmentDurationsSeconds: [0.5, 1.5] },
    );
    expect(
      manifest.keyframes.map(({ timeSeconds, durationToNextSeconds }) => [
        timeSeconds,
        durationToNextSeconds,
      ]),
    ).toEqual([
      [0, 0.5],
      [0.5, 1.5],
      [2, 0],
    ]);
    expect(manifest.frames.length).toBeLessThanOrEqual(
      MAX_ANIMATION_FRAME_COUNT,
    );
  });

  it("rejects invalid camera definitions, bounds, durations, and frame rates", () => {
    const cases: Array<
      [
        string,
        VisualizationCamera[],
        Partial<Parameters<typeof createCameraAnimationManifest>[1]>,
        RegExp,
      ]
    > = [
      ["fewer than two cameras", [cameras[0]], {}, /at least 2/],
      ["duplicate IDs", [cameras[0], { ...cameras[1], id: "a" }], {}, /unique/],
      [
        "non-finite coordinates",
        [cameras[0], { ...cameras[1], position: [Infinity, 0, 0] }],
        {},
        /finite/,
      ],
      [
        "out-of-bounds coordinates",
        [cameras[0], { ...cameras[1], position: [1_000_001, 0, 0] }],
        {},
        /coordinate bound/,
      ],
      [
        "invalid FOV",
        [cameras[0], { ...cameras[1], fieldOfView: 180 }],
        {},
        /field of view/,
      ],
      [
        "zero-length views",
        [cameras[0], { ...cameras[1], target: cameras[1].position }],
        {},
        /zero-length/,
      ],
      [
        "non-positive duration",
        cameras,
        { segmentDurationSeconds: 0 },
        /greater than zero/,
      ],
      [
        "excessive duration",
        cameras,
        { segmentDurationSeconds: 301 },
        /duration exceeds/,
      ],
      [
        "excessive frames",
        cameras.slice(0, 2),
        { segmentDurationSeconds: 200, frameRate: 60 },
        /frame count exceeds/,
      ],
      ["invalid frame rate", cameras, { frameRate: 61 }, /Frame rate/],
      [
        "wrong duration count",
        cameras,
        { segmentDurationsSeconds: [1] },
        /Exactly 2/,
      ],
    ];
    for (const [_label, input, options, message] of cases) {
      expect(() =>
        createCameraAnimationManifest({ cameras: input }, options),
      ).toThrow(message);
    }
  });
});
