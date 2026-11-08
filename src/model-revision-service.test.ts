import { describe, expect, it } from "vitest";
import { LocalDurableCdeProvider } from "./cde-durable-local";
import {
  LocalModelRevisionAdapter,
  ModelRevisionError,
  computeModelDelta,
  mergeSnapshots,
  migrateModelSnapshot,
  snapshotAddress,
  type ModelSnapshot,
} from "./model-revision-service";

const snapshot = (entities: ModelSnapshot["entities"]): ModelSnapshot => ({
  schemaVersion: 1,
  entities,
});

describe("deterministic model revisions", () => {
  it("content-addresses canonical snapshots and round trips through the CDE adapter", async () => {
    const provider = await LocalDurableCdeProvider.open({
      rootDirectory: `.vitest-model-revision/${crypto.randomUUID()}`,
    });
    const adapter = new LocalModelRevisionAdapter(provider);
    const unordered = snapshot([
      { id: "b", relationships: ["z", "a"] },
      { id: "a", properties: { width: 2 } },
    ]);
    const ordered = snapshot([
      { id: "a", properties: { width: 2 } },
      { id: "b", relationships: ["a", "z"] },
    ]);
    expect(await snapshotAddress(unordered)).toBe(
      await snapshotAddress(ordered),
    );
    const digest = await adapter.writeSnapshot(unordered, "write-1");
    await expect(adapter.readSnapshot(digest)).resolves.toEqual(ordered);
    const revision = await adapter.createRevision(ordered, {
      parentHashes: ["b", "a"],
      authorId: "author",
      createdAt: "2026-10-26T00:00:00.000Z",
      message: "initial",
    });
    expect(revision.snapshotHash).toBe(digest);
    expect(revision.hash).toMatch(/^[a-f0-9]{64}$/);
  });

  it("classifies every required delta category deterministically", async () => {
    const before = snapshot([
      {
        id: "x",
        properties: { p: 1 },
        geometryHash: "g1",
        placement: [0],
        relationships: ["a"],
        classifications: ["old"],
      },
      { id: "removed" },
    ]);
    const after = snapshot([
      {
        id: "x",
        properties: { p: 2 },
        geometryHash: "g2",
        placement: [1],
        relationships: ["b"],
        classifications: ["new"],
      },
      { id: "added" },
    ]);
    expect(
      (await computeModelDelta(before, after)).map(({ kind }) => kind),
    ).toEqual([
      "entity",
      "entity",
      "property",
      "geometry",
      "placement",
      "relationship",
      "classification",
    ]);
  });

  it("auto-merges only safe changes and requires reviewed decisions for conflicts", async () => {
    const base = snapshot([
      { id: "x", properties: { width: 1, height: 2 }, geometryHash: "g1" },
    ]);
    const left = snapshot([
      { id: "x", properties: { width: 3, height: 2 }, geometryHash: "left" },
    ]);
    const right = snapshot([
      { id: "x", properties: { width: 1, height: 4 }, geometryHash: "right" },
    ]);
    const pending = await mergeSnapshots(base, left, right);
    expect(pending).toMatchObject({
      requiresReview: true,
      conflicts: [{ id: "x:geometry", class: "geometry" }],
    });
    expect(pending.snapshot).toBeUndefined();
    const reviewed = await mergeSnapshots(base, left, right, [
      {
        conflictId: "x:geometry",
        reviewerId: "reviewer",
        decision: "left",
        decidedAt: "2026-10-26T02:00:00.000Z",
      },
    ]);
    expect(reviewed.snapshot?.entities[0]).toMatchObject({
      properties: { width: 3, height: 4 },
      geometryHash: "left",
    });
  });

  it("fails strictly for unknown migrations", () => {
    expect(() =>
      migrateModelSnapshot({ schemaVersion: 2, entities: [] }),
    ).toThrowError(ModelRevisionError);
  });
});
