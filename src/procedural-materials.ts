import * as THREE from "three";
import type { PbrMaterial } from "./materials";
import type { MaterialTextureMaps } from "./visual-assets";

const SIZE = 128;

const hash = (x: number, y: number, seed: number) => {
  let value = Math.imul(x + seed * 374761393, 668265263);
  value = Math.imul(value ^ (value >>> 13), y + 1274126177);
  return ((value ^ (value >>> 16)) >>> 0) / 4294967295;
};

const texture = (data: Uint8Array, color = false) => {
  const result = new THREE.DataTexture(data, SIZE, SIZE, THREE.RGBAFormat);
  result.wrapS = result.wrapT = THREE.RepeatWrapping;
  result.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  result.needsUpdate = true;
  return result;
};

const pattern = (id: string, x: number, y: number) => {
  if (id === "brick") {
    const course = Math.floor(y / 16);
    const offsetX = (x + (course % 2) * 16) % 32;
    const mortar = y % 16 < 2 || offsetX < 2;
    return {
      height: mortar ? 0.25 : 0.58 + hash(x >> 2, y >> 2, 3) * 0.2,
      tint: mortar ? 0.78 : 0.78 + hash(x, y, 5) * 0.2,
    };
  }
  if (id === "roofing") {
    const seam = x % 24 < 2;
    return {
      height: seam ? 0.82 : 0.5,
      tint: 0.82 + hash(x >> 2, y >> 2, 7) * 0.16,
    };
  }
  if (id.includes("tile") || id === "limestone") {
    const grid = x % 32 < 2 || y % 32 < 2;
    return {
      height: grid ? 0.3 : 0.52 + hash(x >> 3, y >> 3, 11) * 0.08,
      tint: grid ? 0.72 : 0.9 + hash(x >> 2, y >> 2, 13) * 0.1,
    };
  }
  if (id === "fabric") {
    const weave =
      ((x + y) % 4 < 2 ? 0.08 : -0.08) + ((x - y + 256) % 6 < 3 ? 0.05 : -0.05);
    return { height: 0.5 + weave, tint: 0.9 + hash(x >> 2, y >> 2, 17) * 0.1 };
  }
  const noise = hash(x >> 2, y >> 2, 19);
  return { height: 0.46 + noise * 0.08, tint: 0.9 + noise * 0.1 };
};

export const supportsProceduralMaterial = (definition: PbrMaterial) =>
  !definition.textures &&
  !["glass", "water", "shadow-gap", "emissive-fixture"].includes(definition.id);

export const proceduralMaterialMaps = (
  definition: PbrMaterial,
  anisotropy = 1,
): MaterialTextureMaps => {
  const albedo = new Uint8Array(SIZE * SIZE * 4);
  const normal = new Uint8Array(SIZE * SIZE * 4);
  const roughness = new Uint8Array(SIZE * SIZE * 4);
  const heights = new Float32Array(SIZE * SIZE);
  const seed = [...definition.id].reduce(
    (sum, char) => sum + char.charCodeAt(0),
    0,
  );

  for (let y = 0; y < SIZE; y += 1)
    for (let x = 0; x < SIZE; x += 1) {
      const index = y * SIZE + x;
      const sample = pattern(definition.id, x, y);
      heights[index] = sample.height;
      const grain = 0.94 + hash(x, y, seed) * 0.12;
      const color = definition.baseColor.map((value) =>
        Math.round(
          THREE.MathUtils.clamp(value * sample.tint * grain, 0, 1) * 255,
        ),
      );
      albedo.set([color[0], color[1], color[2], 255], index * 4);
      const r = Math.round(
        THREE.MathUtils.clamp(
          definition.roughness * (0.88 + hash(x, y, seed + 23) * 0.24),
          0,
          1,
        ) * 255,
      );
      roughness.set([r, r, r, 255], index * 4);
    }

  for (let y = 0; y < SIZE; y += 1)
    for (let x = 0; x < SIZE; x += 1) {
      const index = y * SIZE + x;
      const left = heights[y * SIZE + ((x - 1 + SIZE) % SIZE)];
      const right = heights[y * SIZE + ((x + 1) % SIZE)];
      const down = heights[((y - 1 + SIZE) % SIZE) * SIZE + x];
      const up = heights[((y + 1) % SIZE) * SIZE + x];
      const nx = THREE.MathUtils.clamp(
        (left - right) * definition.normalStrength,
        -1,
        1,
      );
      const ny = THREE.MathUtils.clamp(
        (down - up) * definition.normalStrength,
        -1,
        1,
      );
      normal.set(
        [
          Math.round((nx * 0.5 + 0.5) * 255),
          Math.round((ny * 0.5 + 0.5) * 255),
          255,
          255,
        ],
        index * 4,
      );
    }

  const maps = {
    map: texture(albedo, true),
    normalMap: texture(normal),
    roughnessMap: texture(roughness),
  };
  Object.values(maps).forEach((map) => {
    map.repeat.set(0.5, 0.5);
    map.anisotropy = Math.max(1, anisotropy);
  });
  return maps;
};
