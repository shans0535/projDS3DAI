import type {
  CameraAnimationFrame,
  CameraAnimationManifest,
} from "./camera-animation";

export const MAX_ENCODED_BYTES = 256 * 1024 * 1024;
export const WEBM_MIME_CANDIDATES = [
  "video/webm;codecs=vp9",
  "video/webm;codecs=vp8",
  "video/webm",
] as const;

export type PlaybackProgress = {
  state: "playing" | "paused" | "completed" | "cancelled" | "error";
  frame: number;
  frameCount: number;
  timeSeconds: number;
};

export type AnimationCommand = {
  id: number;
  action: "play" | "pause" | "resume" | "cancel" | "record";
  manifest?: CameraAnimationManifest;
};

export type AnimationEvent =
  | { kind: "progress"; progress: PlaybackProgress }
  | { kind: "unsupported"; message: string }
  | { kind: "error"; message: string }
  | { kind: "video"; result: EncodedVideoResult };

export type PlaybackClock = {
  now: () => number;
  request: (callback: (time: number) => void) => number;
  cancel: (id: number) => void;
};

export type CameraPlaybackTarget = {
  snapshot: () => CameraAnimationFrame;
  apply: (frame: CameraAnimationFrame) => void;
  restore: (frame: CameraAnimationFrame) => void;
};

const validatePlayableManifest = (manifest: CameraAnimationManifest) => {
  if (
    !Number.isInteger(manifest.frameRate) ||
    manifest.frameRate < 1 ||
    manifest.frameRate > 60
  )
    throw new Error("Playback frame rate must be an integer between 1 and 60");
  if (
    !Number.isFinite(manifest.durationSeconds) ||
    manifest.durationSeconds <= 0 ||
    manifest.durationSeconds > 600
  )
    throw new Error(
      "Playback duration must be greater than zero and at most 600 seconds",
    );
  const expected = Math.ceil(manifest.durationSeconds * manifest.frameRate) + 1;
  if (manifest.frames.length !== expected || expected > 10_000)
    throw new Error(
      "Playback frame sequence is invalid or exceeds 10000 frames",
    );
  manifest.frames.forEach((frame, index) => {
    if (frame.frame !== index || !Number.isFinite(frame.timeSeconds))
      throw new Error("Playback frames must be ordered and finite");
  });
};

export const frameIndexAtTime = (
  manifest: CameraAnimationManifest,
  elapsedSeconds: number,
) => {
  validatePlayableManifest(manifest);
  if (!Number.isFinite(elapsedSeconds))
    throw new Error("Playback time must be finite");
  const time = Math.max(0, Math.min(manifest.durationSeconds, elapsedSeconds));
  let low = 0;
  let high = manifest.frames.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (manifest.frames[middle].timeSeconds <= time) low = middle;
    else high = middle - 1;
  }
  return low;
};

export class CameraPlaybackController {
  private requestId: number | null = null;
  private startedAt = 0;
  private pausedAt = 0;
  private pausedDuration = 0;
  private lastFrame = -1;
  private original: CameraAnimationFrame | null = null;
  private settled = false;
  private resolve: (() => void) | null = null;
  private reject: ((error: unknown) => void) | null = null;

  constructor(
    private readonly manifest: CameraAnimationManifest,
    private readonly target: CameraPlaybackTarget,
    private readonly clock: PlaybackClock,
    private readonly onProgress: (
      progress: PlaybackProgress,
    ) => void = () => {},
  ) {
    validatePlayableManifest(manifest);
  }

  play() {
    if (this.resolve || this.settled)
      throw new Error("Playback controller is single-use");
    this.original = this.target.snapshot();
    this.startedAt = this.clock.now();
    return new Promise<void>((resolve, reject) => {
      this.resolve = resolve;
      this.reject = reject;
      this.tick(this.startedAt);
    });
  }

  pause() {
    if (this.settled || this.pausedAt) return;
    this.pausedAt = this.clock.now();
    if (this.requestId !== null) this.clock.cancel(this.requestId);
    this.requestId = null;
    this.emit("paused", Math.max(this.lastFrame, 0));
  }

  resume() {
    if (this.settled || !this.pausedAt) return;
    this.pausedDuration += this.clock.now() - this.pausedAt;
    this.pausedAt = 0;
    this.requestId = this.clock.request(this.tick);
    this.emit("playing", Math.max(this.lastFrame, 0));
  }

  cancel() {
    if (this.settled) return;
    this.finish("cancelled");
  }

  private tick = (time: number) => {
    if (this.settled || this.pausedAt) return;
    try {
      const elapsed = Math.max(
        0,
        (time - this.startedAt - this.pausedDuration) / 1000,
      );
      const index = frameIndexAtTime(this.manifest, elapsed);
      if (index !== this.lastFrame) {
        this.target.apply(this.manifest.frames[index]);
        this.lastFrame = index;
        this.emit("playing", index);
      }
      if (elapsed >= this.manifest.durationSeconds) this.finish("completed");
      else this.requestId = this.clock.request(this.tick);
    } catch (error) {
      this.finish("error", error);
    }
  };

  private emit(state: PlaybackProgress["state"], frame: number) {
    const sampled =
      this.manifest.frames[Math.min(frame, this.manifest.frames.length - 1)];
    this.onProgress({
      state,
      frame,
      frameCount: this.manifest.frames.length,
      timeSeconds: sampled?.timeSeconds ?? 0,
    });
  }

  private finish(state: PlaybackProgress["state"], error?: unknown) {
    if (this.settled) return;
    this.settled = true;
    if (this.requestId !== null) this.clock.cancel(this.requestId);
    this.requestId = null;
    try {
      if (this.original) this.target.restore(this.original);
      this.emit(state, Math.max(this.lastFrame, 0));
      if (error) this.reject?.(error);
      else this.resolve?.();
    } catch (restoreError) {
      this.reject?.(restoreError);
    }
  }
}

export type RecorderEnvironment = {
  MediaRecorder?: typeof MediaRecorder;
  createObjectURL: (blob: Blob) => string;
  revokeObjectURL: (url: string) => void;
  nowIso: () => string;
  digest: (bytes: Uint8Array) => Promise<ArrayBuffer>;
};

export type EncodedVideoProvenance = {
  schema: "formai.camera-animation-video-provenance";
  version: 1;
  manifestSha256: string;
  requestedMimeType: string;
  actualMimeType: string;
  requestedFps: number;
  actualFps: number | null;
  frameCount: number;
  frameCountBasis: "manifest-scheduled";
  startedAt: string;
  completedAt: string;
  deterministicCodecBytes: false;
};

export type EncodedVideoResult = {
  blob: Blob;
  url: string;
  provenance: EncodedVideoProvenance;
  revoke: () => void;
};

export function detectWebmMime(MediaRecorderApi?: typeof MediaRecorder) {
  if (
    !MediaRecorderApi ||
    typeof MediaRecorderApi.isTypeSupported !== "function"
  )
    return null;
  return (
    WEBM_MIME_CANDIDATES.find((mime) =>
      MediaRecorderApi.isTypeSupported(mime),
    ) ?? null
  );
}

const hex = (bytes: ArrayBuffer) =>
  [...new Uint8Array(bytes)]
    .map((value) => value.toString(16).padStart(2, "0"))
    .join("");

export async function hashAnimationManifest(
  manifest: CameraAnimationManifest,
  digest: RecorderEnvironment["digest"],
) {
  return hex(await digest(new TextEncoder().encode(JSON.stringify(manifest))));
}

export async function recordCanvasWebm(options: {
  canvas: HTMLCanvasElement;
  manifest: CameraAnimationManifest;
  play: () => Promise<void>;
  environment: RecorderEnvironment;
  requestedMimeType?: string;
  maxBytes?: number;
}): Promise<EncodedVideoResult> {
  validatePlayableManifest(options.manifest);
  const MediaRecorderApi = options.environment.MediaRecorder;
  const captureStream = options.canvas.captureStream;
  if (!MediaRecorderApi || typeof captureStream !== "function")
    throw new Error(
      "Encoded video is unsupported: canvas capture or MediaRecorder is unavailable",
    );
  const detected = detectWebmMime(MediaRecorderApi);
  const requestedMimeType = options.requestedMimeType ?? detected;
  if (
    !detected ||
    !requestedMimeType ||
    !MediaRecorderApi.isTypeSupported(requestedMimeType)
  )
    throw new Error("Encoded video is unsupported: no WebM codec is available");

  const startedAt = options.environment.nowIso();
  const stream = captureStream.call(options.canvas, options.manifest.frameRate);
  let recorder: MediaRecorder | null = null;
  const chunks: Blob[] = [];
  let bytes = 0;
  let objectUrl = "";
  const maxBytes = options.maxBytes ?? MAX_ENCODED_BYTES;
  try {
    recorder = new MediaRecorderApi(stream, { mimeType: requestedMimeType });
    const stopped = new Promise<void>((resolve, reject) => {
      recorder!.ondataavailable = (event) => {
        if (!event.data.size) return;
        bytes += event.data.size;
        if (bytes > maxBytes) {
          reject(new Error(`Encoded video exceeded ${maxBytes} bytes`));
          if (recorder!.state !== "inactive") recorder!.stop();
          return;
        }
        chunks.push(event.data);
      };
      recorder!.onstop = () => resolve();
      recorder!.onerror = (event) =>
        reject(
          new Error(
            `MediaRecorder failed: ${"error" in event ? String(event.error) : "unknown error"}`,
          ),
        );
    });
    recorder.start(1000);
    try {
      await options.play();
    } finally {
      if (recorder.state !== "inactive") recorder.stop();
    }
    await stopped;
    const actualMimeType = recorder.mimeType || requestedMimeType;
    const blob = new Blob(chunks, { type: actualMimeType });
    objectUrl = options.environment.createObjectURL(blob);
    const provenance: EncodedVideoProvenance = {
      schema: "formai.camera-animation-video-provenance",
      version: 1,
      manifestSha256: await hashAnimationManifest(
        options.manifest,
        options.environment.digest,
      ),
      requestedMimeType,
      actualMimeType,
      requestedFps: options.manifest.frameRate,
      actualFps: null,
      frameCount: options.manifest.frames.length,
      frameCountBasis: "manifest-scheduled",
      startedAt,
      completedAt: options.environment.nowIso(),
      deterministicCodecBytes: false,
    };
    let revoked = false;
    return {
      blob,
      url: objectUrl,
      provenance,
      revoke: () => {
        if (!revoked) options.environment.revokeObjectURL(objectUrl);
        revoked = true;
      },
    };
  } catch (error) {
    if (objectUrl) options.environment.revokeObjectURL(objectUrl);
    throw error;
  } finally {
    stream.getTracks().forEach((track) => track.stop());
    if (recorder) {
      recorder.ondataavailable = null;
      recorder.onstop = null;
      recorder.onerror = null;
    }
  }
}

export const browserPlaybackClock: PlaybackClock = {
  now: () => performance.now(),
  request: (callback) => requestAnimationFrame(callback),
  cancel: (id) => cancelAnimationFrame(id),
};
