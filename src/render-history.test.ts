import { describe, expect, it } from "vitest";
import {
  createRenderJob,
  loadRenderHistory,
  prependRenderJob,
  saveRenderHistory,
  updateRenderJob,
} from "./render-history";

const memoryStorage = (initial: string | null = null) => {
  let value = initial;
  return {
    getItem: () => value,
    setItem: (_key: string, next: string) => {
      value = next;
    },
    value: () => value,
  };
};

describe("render history", () => {
  it("recovers queued and running jobs as interrupted failures", () => {
    const queued = createRenderJob(
      "queued",
      "project",
      "preview",
      () => "2026-01-01T00:00:00.000Z",
    );
    const running = { ...queued, id: "running", status: "running" as const };
    const completed = {
      ...queued,
      id: "complete",
      status: "completed" as const,
    };
    const storage = memoryStorage(JSON.stringify([queued, running, completed]));

    const jobs = loadRenderHistory(storage, () => "2026-01-02T00:00:00.000Z");
    expect(jobs.map(({ status }) => status)).toEqual([
      "failed",
      "failed",
      "completed",
    ]);
    expect(jobs[0].message).toContain("restart");
  });

  it("ignores malformed storage and invalid records", () => {
    expect(loadRenderHistory(memoryStorage("not-json"))).toEqual([]);
    expect(
      loadRenderHistory(memoryStorage(JSON.stringify([{}, null]))),
    ).toEqual([]);
  });

  it("updates jobs most-recent-first and bounds persisted history", () => {
    let jobs = Array.from({ length: 30 }, (_, index) =>
      createRenderJob(`job-${index}`, "project", "preview", () => `${index}`),
    );
    jobs = updateRenderJob(jobs, "job-4", {
      status: "completed",
      updatedAt: "complete",
      progress: 1,
      message: "Complete",
    });
    expect(jobs[0].id).toBe("job-4");
    expect(jobs).toHaveLength(24);

    const storage = memoryStorage();
    expect(saveRenderHistory(storage, jobs)).toBe(true);
    expect(JSON.parse(storage.value()!)).toHaveLength(24);
    expect(
      prependRenderJob(jobs, createRenderJob("new", "project", "final")),
    ).toHaveLength(24);
  });

  it("does not throw when persistence is unavailable", () => {
    const storage = {
      getItem: () => null,
      setItem: () => {
        throw new Error("quota exceeded");
      },
    };
    expect(saveRenderHistory(storage, [])).toBe(false);
  });
});
