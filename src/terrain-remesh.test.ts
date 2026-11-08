import { describe, expect, it } from "vitest";
import {
  applyAdaptiveTerrainRemesh,
  previewAdaptiveTerrainRemesh,
} from "./terrain-remesh";
import type { TerrainPoint } from "./model";

const terrain: TerrainPoint[] = [
  { id: "a", position: [0, 0, 0] },
  { id: "b", position: [20, 2, 0] },
  { id: "c", position: [20, 4, 20] },
  { id: "d", position: [0, 2, 20] },
];

describe("adaptive terrain remeshing proposals", () => {
  it("is deterministic, preserves source identities, and creates stable midpoint identities", () => {
    const first = previewAdaptiveTerrainRemesh("revision-a", terrain, 10, 2);
    expect(previewAdaptiveTerrainRemesh("revision-a", terrain, 10, 2)).toEqual(
      first,
    );
    expect(first.terrain.slice(0, terrain.length)).toEqual(terrain);
    expect(
      first.addedPointIds.every((id) => id.startsWith("terrain-remesh-")),
    ).toBe(true);
    expect(applyAdaptiveTerrainRemesh("revision-a", terrain, first)).toEqual(
      first.terrain,
    );
  });

  it("rejects unsafe limits, stale terrain, and tampered output", () => {
    expect(() =>
      previewAdaptiveTerrainRemesh("revision-a", terrain, 0, 2),
    ).toThrow(/strict limits/);
    expect(() =>
      previewAdaptiveTerrainRemesh("revision-a", terrain, 10, 7),
    ).toThrow(/strict limits/);
    const preview = previewAdaptiveTerrainRemesh("revision-a", terrain, 10);
    expect(() =>
      applyAdaptiveTerrainRemesh("revision-b", terrain, preview),
    ).toThrow(/stale/);
    const changed = terrain.map((point, index) =>
      index
        ? point
        : { ...point, position: [1, 0, 0] as [number, number, number] },
    );
    expect(() =>
      applyAdaptiveTerrainRemesh("revision-a", changed, preview),
    ).toThrow(/stale/);
    const tampered = structuredClone(preview);
    tampered.terrain[0].position[1] = 999;
    expect(() =>
      applyAdaptiveTerrainRemesh("revision-a", terrain, tampered),
    ).toThrow(/tamper/);
  });
});
