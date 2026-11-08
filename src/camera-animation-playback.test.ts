import { describe, expect, it, vi } from "vitest";
import { createCameraAnimationManifest } from "./camera-animation";
import {
  CameraPlaybackController,
  detectWebmMime,
  frameIndexAtTime,
  recordCanvasWebm,
  type PlaybackClock,
} from "./camera-animation-playback";

const manifest = createCameraAnimationManifest(
  {
    cameras: [
      {
        id: "a",
        name: "A",
        position: [0, 0, 10],
        target: [0, 0, 0],
        fieldOfView: 40,
      },
      {
        id: "b",
        name: "B",
        position: [10, 0, 10],
        target: [2, 0, 0],
        fieldOfView: 50,
      },
    ],
  },
  { frameRate: 2, segmentDurationSeconds: 1 },
);

class TestClock implements PlaybackClock {
  time = 0;
  callback?: (time: number) => void;
  now = () => this.time;
  request = (callback: (time: number) => void) => {
    this.callback = callback;
    return 1;
  };
  cancel = vi.fn();
  advance(time: number) {
    this.time = time;
    const callback = this.callback;
    this.callback = undefined;
    callback?.(time);
  }
}

const target = () => {
  const original = {
    frame: 0,
    timeSeconds: 0,
    position: [4, 4, 4] as [number, number, number],
    target: [0, 0, 0] as [number, number, number],
    fieldOfView: 44,
  };
  return {
    original,
    snapshot: vi.fn(() => original),
    apply: vi.fn(),
    restore: vi.fn(),
  };
};

describe("camera playback", () => {
  it("samples deterministic frame boundaries", () => {
    expect(
      [0, 0.49, 0.5, 0.99, 1].map((time) => frameIndexAtTime(manifest, time)),
    ).toEqual([0, 0, 1, 1, 2]);
  });

  it("plays, reports progress, and restores the camera", async () => {
    const clock = new TestClock();
    const view = target();
    const progress = vi.fn();
    const controller = new CameraPlaybackController(
      manifest,
      view,
      clock,
      progress,
    );
    const done = controller.play();
    clock.advance(500);
    clock.advance(1000);
    await done;
    expect(view.apply.mock.calls.map(([frame]) => frame.frame)).toEqual([
      0, 1, 2,
    ]);
    expect(view.restore).toHaveBeenCalledWith(view.original);
    expect(progress.mock.calls[progress.mock.calls.length - 1]?.[0].state).toBe(
      "completed",
    );
  });

  it("pauses without advancing and resumes from deterministic elapsed time", async () => {
    const clock = new TestClock();
    const view = target();
    const controller = new CameraPlaybackController(manifest, view, clock);
    const done = controller.play();
    clock.advance(250);
    controller.pause();
    clock.advance(750);
    expect(view.apply).toHaveBeenCalledTimes(1);
    controller.resume();
    clock.advance(1250);
    clock.advance(1750);
    await done;
    expect(view.apply.mock.calls.map(([frame]) => frame.frame)).toEqual([
      0, 1, 2,
    ]);
  });

  it("cancels and restores immediately", async () => {
    const view = target();
    const controller = new CameraPlaybackController(
      manifest,
      view,
      new TestClock(),
    );
    const done = controller.play();
    controller.cancel();
    await done;
    expect(view.restore).toHaveBeenCalledTimes(1);
  });

  it("rejects invalid duration, FPS, and frame limits", () => {
    expect(() => frameIndexAtTime({ ...manifest, frameRate: 0 }, 0)).toThrow(
      /frame rate/,
    );
    expect(() =>
      frameIndexAtTime({ ...manifest, durationSeconds: 601 }, 0),
    ).toThrow(/duration/);
    expect(() =>
      frameIndexAtTime(
        { ...manifest, frames: Array(10_001).fill(manifest.frames[0]) },
        0,
      ),
    ).toThrow(/frame sequence/);
  });
});

class FakeRecorder {
  static supported = true;
  static isTypeSupported = vi.fn(() => FakeRecorder.supported);
  state: RecordingState = "inactive";
  mimeType: string;
  ondataavailable: ((event: BlobEvent) => void) | null = null;
  onstop: (() => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  constructor(_stream: MediaStream, options?: MediaRecorderOptions) {
    this.mimeType = options?.mimeType ?? "video/webm";
  }
  start() {
    this.state = "recording";
  }
  stop() {
    this.state = "inactive";
    this.ondataavailable?.({ data: new Blob(["video"]) } as BlobEvent);
    queueMicrotask(() => this.onstop?.());
  }
}

const recorderSetup = () => {
  const stop = vi.fn();
  const stream = { getTracks: () => [{ stop }] } as unknown as MediaStream;
  const canvas = {
    captureStream: vi.fn(() => stream),
  } as unknown as HTMLCanvasElement;
  const revokeObjectURL = vi.fn();
  return {
    stop,
    canvas,
    environment: {
      MediaRecorder: FakeRecorder as unknown as typeof MediaRecorder,
      createObjectURL: vi.fn(() => "blob:video"),
      revokeObjectURL,
      nowIso: vi
        .fn()
        .mockReturnValueOnce("2026-01-01T00:00:00Z")
        .mockReturnValue("2026-01-01T00:00:01Z"),
      digest: vi.fn(async () => new Uint8Array(32).fill(1).buffer),
    },
  };
};

describe("WebM recorder abstraction", () => {
  it("fails closed when APIs or codecs are unsupported", async () => {
    expect(detectWebmMime(undefined)).toBeNull();
    const setup = recorderSetup();
    await expect(
      recordCanvasWebm({
        canvas: {} as HTMLCanvasElement,
        manifest,
        play: async () => {},
        environment: { ...setup.environment, MediaRecorder: undefined },
      }),
    ).rejects.toThrow(/unsupported/);
    FakeRecorder.supported = false;
    expect(
      detectWebmMime(FakeRecorder as unknown as typeof MediaRecorder),
    ).toBeNull();
    FakeRecorder.supported = true;
  });

  it("records bounded chunks, emits provenance, and exposes idempotent cleanup", async () => {
    const setup = recorderSetup();
    const result = await recordCanvasWebm({
      canvas: setup.canvas,
      manifest,
      play: async () => {},
      environment: setup.environment,
    });
    expect(result.provenance).toMatchObject({
      requestedFps: 2,
      actualFps: null,
      frameCount: 3,
      frameCountBasis: "manifest-scheduled",
      deterministicCodecBytes: false,
    });
    expect(result.provenance.manifestSha256).toHaveLength(64);
    expect(setup.stop).toHaveBeenCalledTimes(1);
    result.revoke();
    result.revoke();
    expect(setup.environment.revokeObjectURL).toHaveBeenCalledTimes(1);
  });

  it("stops streams and reports recorder errors or chunk limits", async () => {
    const setup = recorderSetup();
    await expect(
      recordCanvasWebm({
        canvas: setup.canvas,
        manifest,
        play: async () => {},
        environment: setup.environment,
        maxBytes: 1,
      }),
    ).rejects.toThrow(/exceeded/);
    expect(setup.stop).toHaveBeenCalledTimes(1);

    class ErrorRecorder extends FakeRecorder {
      override stop() {
        this.state = "inactive";
        queueMicrotask(() =>
          this.onerror?.({ error: new Error("codec") } as unknown as Event),
        );
      }
    }
    const failed = recorderSetup();
    await expect(
      recordCanvasWebm({
        canvas: failed.canvas,
        manifest,
        play: async () => {},
        environment: {
          ...failed.environment,
          MediaRecorder: ErrorRecorder as unknown as typeof MediaRecorder,
        },
      }),
    ).rejects.toThrow(/MediaRecorder failed/);
    expect(failed.stop).toHaveBeenCalledTimes(1);
  });
});
