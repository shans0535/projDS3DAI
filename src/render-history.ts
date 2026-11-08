import type { RenderQuality } from "./render-scene";

export type RenderJobStatus =
  "queued" | "running" | "completed" | "failed" | "cancelled";

export type RenderJobRecord = {
  id: string;
  projectId: string;
  quality: RenderQuality;
  status: RenderJobStatus;
  createdAt: string;
  updatedAt: string;
  progress: number;
  message: string;
  outputPath?: string;
  jobPath?: string;
  elapsedMs?: number;
  renderer?: string;
  preset?: string;
  aovs?: string[];
  aovPaths?: Record<string, string>;
  actualBackend?: "gpu" | "cpu";
  fallbackReason?: string;
};

type StorageLike = Pick<Storage, "getItem" | "setItem">;

const STORAGE_KEY = "formai.render-history.v1";
const MAX_JOBS = 24;
const validStatus = (value: unknown): value is RenderJobStatus =>
  ["queued", "running", "completed", "failed", "cancelled"].includes(
    value as string,
  );

const validJob = (value: unknown): value is RenderJobRecord => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const job = value as Partial<RenderJobRecord>;
  return (
    typeof job.id === "string" &&
    typeof job.projectId === "string" &&
    (job.quality === "preview" || job.quality === "final") &&
    validStatus(job.status) &&
    typeof job.createdAt === "string" &&
    typeof job.updatedAt === "string" &&
    typeof job.progress === "number" &&
    Number.isFinite(job.progress) &&
    typeof job.message === "string"
  );
};

export const loadRenderHistory = (
  storage: StorageLike,
  now = () => new Date().toISOString(),
): RenderJobRecord[] => {
  try {
    const parsed: unknown = JSON.parse(storage.getItem(STORAGE_KEY) ?? "[]");
    if (!Array.isArray(parsed)) return [];
    const recoveredAt = now();
    return parsed
      .filter(validJob)
      .map((job) =>
        job.status === "queued" || job.status === "running"
          ? {
              ...job,
              status: "failed" as const,
              updatedAt: recoveredAt,
              message: "Render interrupted by application restart",
            }
          : job,
      )
      .slice(0, MAX_JOBS);
  } catch {
    return [];
  }
};

export const saveRenderHistory = (
  storage: StorageLike,
  jobs: RenderJobRecord[],
): boolean => {
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(jobs.slice(0, MAX_JOBS)));
    return true;
  } catch {
    return false;
  }
};

export const prependRenderJob = (
  jobs: RenderJobRecord[],
  job: RenderJobRecord,
): RenderJobRecord[] =>
  [job, ...jobs.filter(({ id }) => id !== job.id)].slice(0, MAX_JOBS);

export const updateRenderJob = (
  jobs: RenderJobRecord[],
  id: string,
  patch: Partial<
    Omit<RenderJobRecord, "id" | "projectId" | "quality" | "createdAt">
  >,
): RenderJobRecord[] => {
  const index = jobs.findIndex((job) => job.id === id);
  if (index < 0) return jobs;
  const updated = { ...jobs[index], ...patch };
  return [updated, ...jobs.filter((job) => job.id !== id)].slice(0, MAX_JOBS);
};

export const createRenderJob = (
  id: string,
  projectId: string,
  quality: RenderQuality,
  now = () => new Date().toISOString(),
): RenderJobRecord => {
  const timestamp = now();
  return {
    id,
    projectId,
    quality,
    status: "queued",
    createdAt: timestamp,
    updatedAt: timestamp,
    progress: 0,
    message: "Queued",
  };
};
