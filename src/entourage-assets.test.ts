import { describe, expect, it } from "vitest";
import {
  createEntourageMeshes,
  ENTOURAGE_CATALOG,
  entourageAsset,
  entourageLod,
  entourageUrl,
  transformEntourageMesh,
} from "./entourage-assets";
import type { VisualizationAssetInstance } from "./model";

const instance: VisualizationAssetInstance = {
  id: "shrub-1",
  name: "Shrub",
  assetId: "formai-courtyard-shrub",
  position: [2, 0.5, -3],
  rotation: [0, Math.PI / 2, 0],
  scale: [2, 2, 2],
};

describe("entourage asset catalog", () => {
  it("contains bounded low, medium, and high GLB LODs", () => {
    const asset = entourageAsset("formai-courtyard-shrub");
    expect(ENTOURAGE_CATALOG.schemaVersion).toBe(1);
    expect(asset?.lods.map(({ lod }) => lod)).toEqual([
      "low",
      "medium",
      "high",
    ]);
    expect(asset?.lods.every(({ vertices }) => vertices <= 100_000)).toBe(true);
    expect(entourageUrl(asset!.id, "high")).toBe(
      "/assets/visual/entourage/formai_courtyard_shrub_high.glb",
    );
  });

  it("selects deterministic distance LODs", () => {
    const asset = entourageAsset("formai-courtyard-shrub");
    if (!asset) throw new Error("Fixture asset is missing");
    expect(entourageLod(asset, 5)).toBe("high");
    expect(entourageLod(asset, 10)).toBe("medium");
    expect(entourageLod(asset, 30)).toBe("low");
  });

  it("generates increasing geometry detail and applies project transforms", () => {
    const low = createEntourageMeshes("low");
    const high = createEntourageMeshes("high");
    expect(low.map(({ role }) => role)).toEqual(["bark", "foliage"]);
    expect(
      high.reduce((sum, mesh) => sum + mesh.vertices.length, 0),
    ).toBeGreaterThan(low.reduce((sum, mesh) => sum + mesh.vertices.length, 0));

    const transformed = transformEntourageMesh(low[0], instance);
    expect(transformed.indices).toEqual(low[0].indices);
    expect(transformed.vertices[0]).not.toEqual(low[0].vertices[0]);
    expect(transformed.vertices.flat().every(Number.isFinite)).toBe(true);
  });
});
