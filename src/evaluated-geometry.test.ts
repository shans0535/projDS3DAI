import { describe, expect, it, vi } from "vitest";
import { EvaluatedGeometryCache } from "./evaluated-geometry";
import type { GeometryMesh } from "./geometry-client";
import {
  extrusionRecipe,
  hashGeometryRecipe,
  type GeometryIdentity,
} from "./model";

const identity = (bodyId = "body-1"): GeometryIdentity => {
  const recipe = extrusionRecipe(
    [
      [0, 0, 0],
      [1, 0, 0],
      [0, 0, 1],
    ],
    [],
    1,
  );
  return {
    bodyId,
    revision: 1,
    recipeHash: hashGeometryRecipe(recipe),
    recipe,
  };
};

const meshFor = (geometry: GeometryIdentity): GeometryMesh =>
  ({
    ok: true,
    protocolVersion: 2,
    requestId: "request",
    bodyId: geometry.bodyId,
    recipeHash: geometry.recipeHash,
    bodyRevision: 1,
    cacheHit: false,
    positions: [0, 0, 0, 1, 0, 0, 0, 1, 0],
    normals: [0, 0, 1, 0, 0, 1, 0, 0, 1],
    indices: [0, 1, 2],
    bounds: [0, 0, 0, 1, 1, 0],
    faceRanges: [{ topologyToken: "r1:f0", indexStart: 0, indexCount: 3 }],
    massProperties: {
      volume: 1,
      surfaceArea: 1,
      centerOfMass: [0, 0, 0],
      bounds: [0, 0, 0, 1, 1, 0],
      faceCount: 1,
    },
    stats: { vertices: 3, triangles: 1, faces: 1 },
  }) as GeometryMesh;

describe("evaluated geometry cache", () => {
  it("deduplicates concurrent evaluation and retains successful meshes", async () => {
    const geometry = identity();
    const evaluator = vi.fn(async () => meshFor(geometry));
    const cache = new EvaluatedGeometryCache(evaluator);

    const [first, second] = await Promise.all([
      cache.resolve(geometry),
      cache.resolve(geometry),
    ]);

    expect(evaluator).toHaveBeenCalledTimes(1);
    expect(first).toBe(second);
    expect(cache.get(geometry)).toMatchObject({ status: "ready" });
    expect(await cache.resolve(geometry)).toBe(first);
    expect(evaluator).toHaveBeenCalledTimes(1);
  });

  it("exposes failures and retries explicitly", async () => {
    const geometry = identity();
    const evaluator = vi
      .fn()
      .mockRejectedValueOnce(new Error("OCCT unavailable"))
      .mockResolvedValueOnce(meshFor(geometry));
    const cache = new EvaluatedGeometryCache(evaluator);

    await expect(cache.resolve(geometry)).rejects.toThrow("OCCT unavailable");
    expect(cache.get(geometry)).toMatchObject({ status: "error" });
    await expect(cache.retry(geometry)).resolves.toMatchObject({
      bodyId: geometry.bodyId,
    });
    expect(evaluator).toHaveBeenCalledTimes(2);
  });

  it("rejects stale identities and prunes unreferenced entries", async () => {
    const geometry = identity();
    const other = identity("body-2");
    const stale = { ...meshFor(geometry), recipeHash: "stale" };
    const staleCache = new EvaluatedGeometryCache(async () => stale);
    await expect(staleCache.resolve(geometry)).rejects.toThrow(
      "stale geometry",
    );

    const cache = new EvaluatedGeometryCache(async (bodyId) =>
      meshFor(bodyId === geometry.bodyId ? geometry : other),
    );
    await cache.resolve(geometry);
    await cache.resolve(other);
    cache.prune([other]);
    expect(cache.get(geometry).status).toBe("missing");
    expect(cache.get(other).status).toBe("ready");
  });

  it("does not restore an in-flight entry after it is pruned", async () => {
    const geometry = identity();
    let finish!: (mesh: GeometryMesh) => void;
    const cache = new EvaluatedGeometryCache(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );

    const pending = cache.resolve(geometry);
    cache.prune([]);
    finish(meshFor(geometry));

    await expect(pending).resolves.toMatchObject({ bodyId: geometry.bodyId });
    expect(cache.get(geometry).status).toBe("missing");
  });
});
