import catalogJson from "./entourage-catalog.json";
import type { Vec3, VisualizationAssetInstance } from "./model";

export type EntourageLod = "low" | "medium" | "high";
export type EntourageMesh = {
  role: "bark" | "foliage";
  vertices: Vec3[];
  indices: number[];
};
export type EntourageAsset = {
  id: string;
  name: string;
  type: "vegetation";
  bounds: Vec3;
  lods: Array<{
    lod: EntourageLod;
    maximumDistance: number;
    path: string;
    bytes: number;
    sha256: string;
    vertices: number;
    triangles: number;
  }>;
};

export const ENTOURAGE_CATALOG = catalogJson as unknown as {
  schemaVersion: 1;
  assets: EntourageAsset[];
};
export const ENTOURAGE_ASSET_IDS = new Set(
  ENTOURAGE_CATALOG.assets.map(({ id }) => id),
);
export const MAX_ENTOURAGE_INSTANCES = 10_000;
export const MAX_ENTOURAGE_SCALE = 20;

export const entourageAsset = (assetId: string) =>
  ENTOURAGE_CATALOG.assets.find(({ id }) => id === assetId);

export const entourageLod = (
  asset: EntourageAsset,
  distance: number,
): EntourageLod =>
  distance <=
  (asset.lods.find(({ lod }) => lod === "high")?.maximumDistance ?? 6)
    ? "high"
    : distance <=
        (asset.lods.find(({ lod }) => lod === "medium")?.maximumDistance ?? 14)
      ? "medium"
      : "low";

export const entourageUrl = (assetId: string, lod: EntourageLod) => {
  const entry = entourageAsset(assetId)?.lods.find((item) => item.lod === lod);
  return entry ? `/${entry.path.replace(/^public\//, "")}` : undefined;
};

const box = (center: Vec3, size: Vec3): EntourageMesh => {
  const [cx, cy, cz] = center;
  const [sx, sy, sz] = size.map((value) => value / 2) as Vec3;
  return {
    role: "bark",
    vertices: [
      [cx - sx, cy - sy, cz - sz],
      [cx + sx, cy - sy, cz - sz],
      [cx + sx, cy + sy, cz - sz],
      [cx - sx, cy + sy, cz - sz],
      [cx - sx, cy - sy, cz + sz],
      [cx + sx, cy - sy, cz + sz],
      [cx + sx, cy + sy, cz + sz],
      [cx - sx, cy + sy, cz + sz],
    ],
    indices: [
      0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 3, 7, 6, 3, 6, 2, 1,
      2, 6, 1, 6, 5, 0, 4, 7, 0, 7, 3,
    ],
  };
};

const crown = (center: Vec3, radius: Vec3, segments: number): EntourageMesh => {
  const [cx, cy, cz] = center;
  const vertices: Vec3[] = [
    [cx, cy + radius[1], cz],
    [cx, cy - radius[1] * 0.75, cz],
  ];
  for (let ring = 0; ring < 2; ring += 1) {
    const y = cy + (ring === 0 ? radius[1] * 0.28 : -radius[1] * 0.2);
    const radiusScale = ring === 0 ? 0.78 : 1;
    for (let index = 0; index < segments; index += 1) {
      const angle = (index / segments) * Math.PI * 2 + ring * 0.21;
      vertices.push([
        cx + Math.cos(angle) * radius[0] * radiusScale,
        y,
        cz + Math.sin(angle) * radius[2] * radiusScale,
      ]);
    }
  }
  const indices: number[] = [];
  for (let index = 0; index < segments; index += 1) {
    const next = (index + 1) % segments;
    indices.push(0, 2 + index, 2 + next);
    indices.push(
      2 + index,
      2 + segments + index,
      2 + segments + next,
      2 + index,
      2 + segments + next,
      2 + next,
      1,
      2 + segments + next,
      2 + segments + index,
    );
  }
  return { role: "foliage", vertices, indices };
};

const combine = (
  role: EntourageMesh["role"],
  meshes: EntourageMesh[],
): EntourageMesh => {
  const vertices: Vec3[] = [];
  const indices: number[] = [];
  for (const mesh of meshes) {
    const offset = vertices.length;
    vertices.push(...mesh.vertices);
    indices.push(...mesh.indices.map((index) => index + offset));
  }
  return { role, vertices, indices };
};

export const createEntourageMeshes = (lod: EntourageLod): EntourageMesh[] => {
  const segments = lod === "high" ? 10 : lod === "medium" ? 7 : 5;
  const clusters = lod === "high" ? 9 : lod === "medium" ? 5 : 2;
  const bark = [box([0, 0.43, 0], [0.09, 0.86, 0.09])];
  if (segments >= 8)
    bark.push(
      box([-0.14, 0.7, 0.02], [0.24, 0.045, 0.045]),
      box([0.12, 0.57, -0.05], [0.2, 0.04, 0.04]),
    );
  const foliage = Array.from({ length: clusters }, (_, index) => {
    const angle = index * 2.399963229728653;
    const ring = index === 0 ? 0 : 0.12 + (index % 3) * 0.07;
    return crown(
      [
        Math.cos(angle) * ring,
        0.83 + (index % 4) * 0.1,
        Math.sin(angle) * ring,
      ],
      [0.3 - (index % 2) * 0.025, 0.32, 0.27],
      segments,
    );
  });
  return [combine("bark", bark), combine("foliage", foliage)];
};

export const transformEntourageMesh = (
  mesh: EntourageMesh,
  instance: VisualizationAssetInstance,
): EntourageMesh => {
  const [rotationX, rotationY, rotationZ] = instance.rotation;
  const cosineX = Math.cos(rotationX),
    sineX = Math.sin(rotationX);
  const cosineY = Math.cos(rotationY),
    sineY = Math.sin(rotationY);
  const cosineZ = Math.cos(rotationZ),
    sineZ = Math.sin(rotationZ);
  return {
    role: mesh.role,
    indices: [...mesh.indices],
    vertices: mesh.vertices.map((source) => {
      const scaled: Vec3 = [
        source[0] * instance.scale[0],
        source[1] * instance.scale[1],
        source[2] * instance.scale[2],
      ];
      const x1 = scaled[0];
      const y1 = scaled[1] * cosineX - scaled[2] * sineX;
      const z1 = scaled[1] * sineX + scaled[2] * cosineX;
      const x2 = x1 * cosineY + z1 * sineY;
      const y2 = y1;
      const z2 = -x1 * sineY + z1 * cosineY;
      return [
        instance.position[0] + x2 * cosineZ - y2 * sineZ,
        instance.position[1] + x2 * sineZ + y2 * cosineZ,
        instance.position[2] + z2,
      ];
    }),
  };
};
