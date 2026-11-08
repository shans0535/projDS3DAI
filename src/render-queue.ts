import type { CameraAnimationManifest } from "./camera-animation";
import { sha256CanonicalSync } from "./deterministic-hash";
import type { VisualizationCamera } from "./model";

export const RENDER_QUEUE_SCHEMA_VERSION = 1 as const;
export const MAX_RENDER_QUEUE_JOBS = 256;
export type RenderQueueSource =
  | { kind: "saved-camera"; camera: VisualizationCamera }
  | { kind: "camera-animation"; animation: CameraAnimationManifest };
export type RenderQueueRequest = {
  name: string;
  source: RenderQueueSource;
  width: number;
  height: number;
  samples: number;
  output: "png-sequence" | "exr-sequence";
};
export type RenderQueueJob = RenderQueueRequest & {
  index: number;
  id: string;
  sourceDigest: string;
  frameCount: number;
};
export type RenderQueueManifest = {
  schema: "formai.render-queue";
  version: typeof RENDER_QUEUE_SCHEMA_VERSION;
  scheduling: "ordered-serial";
  deterministicFrames: true;
  codecQualified: false;
  jobs: RenderQueueJob[];
  digest: string;
};

const integer = (value: number, min: number, max: number, label: string) => {
  if (!Number.isInteger(value) || value < min || value > max)
    throw new Error(`${label} must be an integer between ${min} and ${max}`);
  return value;
};

export function createRenderQueueManifest(
  requests: RenderQueueRequest[],
): RenderQueueManifest {
  if (
    !Array.isArray(requests) ||
    requests.length < 1 ||
    requests.length > MAX_RENDER_QUEUE_JOBS
  )
    throw new Error(`Render queue requires 1 to ${MAX_RENDER_QUEUE_JOBS} jobs`);
  const jobs = requests.map((request, index): RenderQueueJob => {
    const name = request.name.trim();
    if (!name || name.length > 120)
      throw new Error(`Job ${index + 1} name must contain 1 to 120 characters`);
    integer(request.width, 16, 16_384, `Job ${index + 1} width`);
    integer(request.height, 16, 16_384, `Job ${index + 1} height`);
    integer(request.samples, 1, 16_384, `Job ${index + 1} samples`);
    if (request.output !== "png-sequence" && request.output !== "exr-sequence")
      throw new Error(
        `Job ${index + 1} output must be a deterministic image sequence`,
      );
    const sourceDigest = sha256CanonicalSync(request.source);
    const frameCount =
      request.source.kind === "camera-animation"
        ? request.source.animation.frames.length
        : 1;
    if (frameCount < 1 || frameCount > 10_000)
      throw new Error(`Job ${index + 1} frame count is out of bounds`);
    const normalized = { ...request, name, index, sourceDigest, frameCount };
    return {
      ...normalized,
      id: `render-${index + 1}-${sha256CanonicalSync(normalized).slice(0, 16)}`,
    };
  });
  if (new Set(jobs.map(({ id }) => id)).size !== jobs.length)
    throw new Error("Render queue jobs must be unique");
  const core = {
    schema: "formai.render-queue" as const,
    version: RENDER_QUEUE_SCHEMA_VERSION,
    scheduling: "ordered-serial" as const,
    deterministicFrames: true as const,
    codecQualified: false as const,
    jobs,
  };
  return { ...core, digest: sha256CanonicalSync(core) };
}
