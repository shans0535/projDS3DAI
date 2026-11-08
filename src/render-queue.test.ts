import { describe, expect, it } from "vitest";
import { createCameraAnimationManifest } from "./camera-animation";
import {
  createRenderQueueManifest,
  MAX_RENDER_QUEUE_JOBS,
} from "./render-queue";

const camera = {
  id: "front",
  name: "Front",
  position: [0, 2, 5] as [number, number, number],
  target: [0, 1, 0] as [number, number, number],
  fieldOfView: 45,
};
const animation = createCameraAnimationManifest(
  {
    cameras: [
      camera,
      { ...camera, id: "rear", name: "Rear", position: [0, 2, -5] },
    ],
  },
  { frameRate: 2, segmentDurationSeconds: 1 },
);
const requests = [
  {
    name: "Cover",
    source: { kind: "saved-camera" as const, camera },
    width: 1920,
    height: 1080,
    samples: 64,
    output: "png-sequence" as const,
  },
  {
    name: "Orbit",
    source: { kind: "camera-animation" as const, animation },
    width: 1280,
    height: 720,
    samples: 16,
    output: "exr-sequence" as const,
  },
];

describe("render queue manifest", () => {
  it("creates deterministic ordered jobs bound to source identities", () => {
    const first = createRenderQueueManifest(requests);
    expect(first).toEqual(createRenderQueueManifest(requests));
    expect(first).toMatchObject({
      schema: "formai.render-queue",
      version: 1,
      scheduling: "ordered-serial",
      deterministicFrames: true,
      codecQualified: false,
    });
    expect(
      first.jobs.map(({ index, frameCount }) => [index, frameCount]),
    ).toEqual([
      [0, 1],
      [1, 3],
    ]);
    expect(first.jobs[0].id).toMatch(/^render-1-[a-f0-9]{16}$/);
    expect(first.digest).toMatch(/^[a-f0-9]{64}$/);
  });

  it("changes identity when source or render settings change", () => {
    const original = createRenderQueueManifest(requests);
    const changed = createRenderQueueManifest([
      { ...requests[0], samples: 65 },
    ]);
    expect(changed.jobs[0].id).not.toBe(original.jobs[0].id);
    expect(changed.digest).not.toBe(original.digest);
  });

  it("rejects empty, excessive, codec, and invalid-dimension jobs", () => {
    expect(() => createRenderQueueManifest([])).toThrow(/1 to/);
    expect(() =>
      createRenderQueueManifest(
        Array(MAX_RENDER_QUEUE_JOBS + 1).fill(requests[0]),
      ),
    ).toThrow(/1 to/);
    expect(() =>
      createRenderQueueManifest([{ ...requests[0], output: "webm" as never }]),
    ).toThrow(/image sequence/);
    expect(() =>
      createRenderQueueManifest([{ ...requests[0], width: 1 }]),
    ).toThrow(/width/);
  });
});
