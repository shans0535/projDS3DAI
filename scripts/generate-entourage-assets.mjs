import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const outputRoot = resolve(root, "public/assets/visual/entourage");
const sourceCatalogPath = resolve(root, "src/entourage-catalog.json");
mkdirSync(outputRoot, { recursive: true });

const box = (center, size) => {
  const [cx, cy, cz] = center;
  const [sx, sy, sz] = size.map((value) => value / 2);
  const vertices = [
    [cx - sx, cy - sy, cz - sz],
    [cx + sx, cy - sy, cz - sz],
    [cx + sx, cy + sy, cz - sz],
    [cx - sx, cy + sy, cz - sz],
    [cx - sx, cy - sy, cz + sz],
    [cx + sx, cy - sy, cz + sz],
    [cx + sx, cy + sy, cz + sz],
    [cx - sx, cy + sy, cz + sz],
  ];
  const indices = [
    0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 3, 7, 6, 3, 6, 2, 1,
    2, 6, 1, 6, 5, 0, 4, 7, 0, 7, 3,
  ];
  return { vertices, indices };
};

const crown = (center, radius, segments) => {
  const [cx, cy, cz] = center;
  const vertices = [
    [cx, cy + radius[1], cz],
    [cx, cy - radius[1] * 0.75, cz],
  ];
  for (let ring = 0; ring < 2; ring += 1) {
    const y = cy + (ring === 0 ? radius[1] * 0.28 : -radius[1] * 0.2);
    const scale = ring === 0 ? 0.78 : 1;
    for (let index = 0; index < segments; index += 1) {
      const angle = (index / segments) * Math.PI * 2 + ring * 0.21;
      vertices.push([
        cx + Math.cos(angle) * radius[0] * scale,
        y,
        cz + Math.sin(angle) * radius[2] * scale,
      ]);
    }
  }
  const indices = [];
  for (let index = 0; index < segments; index += 1) {
    const next = (index + 1) % segments;
    indices.push(0, 2 + index, 2 + next);
    indices.push(2 + index, 2 + segments + index, 2 + segments + next);
    indices.push(2 + index, 2 + segments + next, 2 + next);
    indices.push(1, 2 + segments + next, 2 + segments + index);
  }
  return { vertices, indices };
};

const combine = (meshes) => {
  const vertices = [];
  const indices = [];
  for (const mesh of meshes) {
    const offset = vertices.length;
    vertices.push(...mesh.vertices);
    indices.push(...mesh.indices.map((index) => index + offset));
  }
  return { vertices, indices };
};

const recipe = (segments, clusters) => ({
  bark: combine([
    box([0, 0.43, 0], [0.09, 0.86, 0.09]),
    ...(segments >= 8
      ? [
          box([-0.14, 0.7, 0.02], [0.24, 0.045, 0.045]),
          box([0.12, 0.57, -0.05], [0.2, 0.04, 0.04]),
        ]
      : []),
  ]),
  foliage: combine(
    Array.from({ length: clusters }, (_, index) => {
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
    }),
  ),
});

const encodeGlb = (parts) => {
  const chunks = [];
  const bufferViews = [];
  const accessors = [];
  const primitives = [];
  let byteOffset = 0;
  const align = () => {
    const padding = (4 - (byteOffset % 4)) % 4;
    if (padding) {
      chunks.push(Buffer.alloc(padding));
      byteOffset += padding;
    }
  };
  for (const [materialIndex, part] of parts.entries()) {
    align();
    const positions = Buffer.alloc(part.vertices.length * 12);
    part.vertices.forEach((vertex, index) =>
      vertex.forEach((value, axis) =>
        positions.writeFloatLE(value, index * 12 + axis * 4),
      ),
    );
    const positionView = bufferViews.length;
    bufferViews.push({
      buffer: 0,
      byteOffset,
      byteLength: positions.length,
      target: 34962,
    });
    chunks.push(positions);
    byteOffset += positions.length;
    const positionAccessor = accessors.length;
    const dimensions = [0, 1, 2].map((axis) =>
      part.vertices.map((vertex) => vertex[axis]),
    );
    accessors.push({
      bufferView: positionView,
      componentType: 5126,
      count: part.vertices.length,
      type: "VEC3",
      min: dimensions.map((values) => Math.min(...values)),
      max: dimensions.map((values) => Math.max(...values)),
    });
    align();
    const indices = Buffer.alloc(part.indices.length * 4);
    part.indices.forEach((value, index) =>
      indices.writeUInt32LE(value, index * 4),
    );
    const indexView = bufferViews.length;
    bufferViews.push({
      buffer: 0,
      byteOffset,
      byteLength: indices.length,
      target: 34963,
    });
    chunks.push(indices);
    byteOffset += indices.length;
    const indexAccessor = accessors.length;
    accessors.push({
      bufferView: indexView,
      componentType: 5125,
      count: part.indices.length,
      type: "SCALAR",
      min: [Math.min(...part.indices)],
      max: [Math.max(...part.indices)],
    });
    primitives.push({
      attributes: { POSITION: positionAccessor },
      indices: indexAccessor,
      material: materialIndex,
    });
  }
  const binary = Buffer.concat(chunks);
  const document = {
    asset: {
      version: "2.0",
      generator: "FORM AI Studio deterministic entourage generator",
    },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ name: "FORM AI courtyard shrub", primitives }],
    materials: [
      {
        name: "Bark",
        pbrMetallicRoughness: {
          baseColorFactor: [0.22, 0.1, 0.035, 1],
          metallicFactor: 0,
          roughnessFactor: 0.9,
        },
      },
      {
        name: "Foliage",
        doubleSided: true,
        pbrMetallicRoughness: {
          baseColorFactor: [0.12, 0.42, 0.1, 1],
          metallicFactor: 0,
          roughnessFactor: 0.82,
        },
      },
    ],
    buffers: [{ byteLength: binary.length }],
    bufferViews,
    accessors,
  };
  let json = Buffer.from(JSON.stringify(document));
  json = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)]);
  const bin = Buffer.concat([
    binary,
    Buffer.alloc((4 - (binary.length % 4)) % 4),
  ]);
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(12 + 8 + json.length + 8 + bin.length, 8);
  const jsonHeader = Buffer.alloc(8);
  jsonHeader.writeUInt32LE(json.length, 0);
  jsonHeader.writeUInt32LE(0x4e4f534a, 4);
  const binHeader = Buffer.alloc(8);
  binHeader.writeUInt32LE(bin.length, 0);
  binHeader.writeUInt32LE(0x004e4942, 4);
  return Buffer.concat([header, jsonHeader, json, binHeader, bin]);
};

const lods = [
  { id: "low", segments: 5, clusters: 2, maximumDistance: 35 },
  { id: "medium", segments: 7, clusters: 5, maximumDistance: 14 },
  { id: "high", segments: 10, clusters: 9, maximumDistance: 6 },
];
const files = [];
for (const lod of lods) {
  const geometry = recipe(lod.segments, lod.clusters);
  const bytes = encodeGlb([geometry.bark, geometry.foliage]);
  const name = `formai_courtyard_shrub_${lod.id}.glb`;
  writeFileSync(resolve(outputRoot, name), bytes);
  files.push({
    lod: lod.id,
    maximumDistance: lod.maximumDistance,
    path: `public/assets/visual/entourage/${name}`,
    bytes: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    vertices: geometry.bark.vertices.length + geometry.foliage.vertices.length,
    triangles:
      (geometry.bark.indices.length + geometry.foliage.indices.length) / 3,
  });
}
const catalog = {
  schemaVersion: 1,
  generator: "scripts/generate-entourage-assets.mjs",
  assets: [
    {
      id: "formai-courtyard-shrub",
      name: "FORM AI courtyard shrub",
      type: "vegetation",
      format: "glb",
      source: "FORM AI Studio deterministic first-party asset",
      author: "FORM AI Studio",
      license: "LicenseRef-FORM-AI-First-Party",
      redistribution: "bundled",
      units: "meter",
      upAxis: "Y",
      bounds: [0.75, 1.5, 0.75],
      materials: ["bark", "foliage"],
      lods: files,
    },
  ],
};
const catalogContents = `${JSON.stringify(catalog, null, 2)}\n`;
writeFileSync(resolve(outputRoot, "catalog.json"), catalogContents);
writeFileSync(sourceCatalogPath, catalogContents);
console.log(`Generated ${files.length} deterministic entourage LODs.`);
