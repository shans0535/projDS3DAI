import { describe, expect, it } from "vitest";
import { MATERIAL_CATALOG } from "./materials";
import {
  proceduralMaterialMaps,
  supportsProceduralMaterial,
} from "./procedural-materials";

describe("procedural viewport materials", () => {
  it("covers opaque catalog materials that have no packaged maps", () => {
    expect(supportsProceduralMaterial(MATERIAL_CATALOG.brick)).toBe(true);
    expect(supportsProceduralMaterial(MATERIAL_CATALOG.roofing)).toBe(true);
    expect(supportsProceduralMaterial(MATERIAL_CATALOG.glass)).toBe(false);
    expect(supportsProceduralMaterial(MATERIAL_CATALOG.concrete)).toBe(false);
  });

  it("creates deterministic albedo, normal, and roughness maps", () => {
    const first = proceduralMaterialMaps(MATERIAL_CATALOG.brick, 8);
    const second = proceduralMaterialMaps(MATERIAL_CATALOG.brick, 8);

    const firstAlbedo = first.map.image as {
      width: number;
      data: Uint8Array;
    };
    const secondAlbedo = second.map.image as { data: Uint8Array };
    const firstNormal = first.normalMap.image as {
      height: number;
      data: Uint8Array;
    };
    expect(firstAlbedo.width).toBe(128);
    expect(firstNormal.height).toBe(128);
    expect(first.roughnessMap.anisotropy).toBe(8);
    expect(Array.from(firstAlbedo.data)).toEqual(Array.from(secondAlbedo.data));
    expect(new Set(firstNormal.data).size).toBeGreaterThan(2);

    Object.values(first).forEach((map) => map.dispose());
    Object.values(second).forEach((map) => map.dispose());
  });
});
