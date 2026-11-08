import type { RenderPrimitive, RenderScene } from "./render-scene";

export const RENDER_QUALIFICATION_LIMITS = {
  maximumPrimitives: 250_000,
  maximumVertices: 2_000_000,
  maximumTriangles: 2_000_000,
  maximumMaterials: 4_096,
  maximumLights: 4_096,
  maximumTextureSets: 256,
  maximumEntourageInstances: 10_000,
  maximumSerializedBytes: 32 * 1024 * 1024,
} as const;

export type RenderFeatureCoverage = {
  exteriorDaylight: boolean;
  interiorDaylight: boolean;
  artificialInterior: boolean;
  duskEmissive: boolean;
  glass: boolean;
  metals: boolean;
  vegetation: boolean;
  displacement: boolean;
  highContrast: boolean;
};

export type RenderQualificationSummary = {
  schemaVersion: 1;
  rendererContract: `render-scene-v${RenderScene["schemaVersion"]}`;
  quality: RenderScene["quality"];
  dimensions: [number, number];
  primitiveCount: number;
  boxCount: number;
  meshCount: number;
  vertexCount: number;
  triangleCount: number;
  materialCount: number;
  textureSetCount: number;
  lightCount: number;
  enabledLightCount: number;
  entourageInstanceCount: number;
  serializedBytes: number;
  features: RenderFeatureCoverage;
  signature: string;
};

const primitiveCounts = (primitive: RenderPrimitive) =>
  primitive.kind === "box"
    ? { vertices: 24, triangles: 12 }
    : {
        vertices: primitive.vertices.length,
        triangles: primitive.indices.length / 3,
      };

const canonicalJson = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object")
    return `{${Object.entries(value)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, child]) => `${JSON.stringify(key)}:${canonicalJson(child)}`)
      .join(",")}}`;
  return JSON.stringify(value);
};

const signatureFor = (value: unknown): string => {
  const input = canonicalJson(value);
  let hash = 0xcbf29ce484222325n;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= BigInt(input.charCodeAt(index));
    hash = BigInt.asUintN(64, hash * 0x100000001b3n);
  }
  return `fnv1a64-${hash.toString(16).padStart(16, "0")}`;
};

export const summarizeRenderScene = (
  scene: RenderScene,
): RenderQualificationSummary => {
  const counts = scene.primitives.map(primitiveCounts);
  const materials = Object.values(scene.materials);
  const materialIds = new Set(scene.primitives.map(({ material }) => material));
  const enabledLights = scene.lights.filter(
    ({ enabled, luminousPower }) => enabled && luminousPower > 0,
  );
  const entourageInstances = new Set(
    scene.primitives
      .filter(({ assetId }) => Boolean(assetId))
      .map(({ ownerId, id }) => ownerId ?? id),
  );
  const features: RenderFeatureCoverage = {
    exteriorDaylight:
      scene.environment.sunIntensity > 0 && scene.environment.skyIntensity > 0,
    interiorDaylight:
      scene.environment.skyIntensity > 0 && materialIds.has("glass"),
    artificialInterior: enabledLights.length > 0,
    duskEmissive:
      scene.colorManagement.exposure <= 1 &&
      materials.some(({ emissiveIntensity }) => emissiveIntensity > 0),
    glass: materials.some(({ transmission }) => transmission >= 0.5),
    metals: materials.some(({ metallic }) => metallic >= 0.5),
    vegetation:
      entourageInstances.size > 0 ||
      scene.primitives.some(({ material }) => material === "foliage"),
    displacement: materials.some(
      ({ displacementScale }) => displacementScale > 0,
    ),
    highContrast:
      (scene.environment.sunIntensity >= 2 || enabledLights.length > 0) &&
      materials.some(({ baseColor }) => Math.max(...baseColor) <= 0.15) &&
      materials.some(({ baseColor }) => Math.min(...baseColor) >= 0.65),
  };
  const unsigned = {
    schemaVersion: 1 as const,
    rendererContract: `render-scene-v${scene.schemaVersion}` as const,
    quality: scene.quality,
    dimensions: [scene.width, scene.height] as [number, number],
    primitiveCount: scene.primitives.length,
    boxCount: scene.primitives.filter(({ kind }) => kind === "box").length,
    meshCount: scene.primitives.filter(({ kind }) => kind === "mesh").length,
    vertexCount: counts.reduce((sum, count) => sum + count.vertices, 0),
    triangleCount: counts.reduce((sum, count) => sum + count.triangles, 0),
    materialCount: materials.length,
    textureSetCount: materials.filter(({ textures }) => Boolean(textures))
      .length,
    lightCount: scene.lights.length,
    enabledLightCount: enabledLights.length,
    entourageInstanceCount: entourageInstances.size,
    serializedBytes: new TextEncoder().encode(JSON.stringify(scene)).byteLength,
    features,
  };
  return { ...unsigned, signature: signatureFor(unsigned) };
};

export const validateRenderQualification = (
  summary: RenderQualificationSummary,
): string[] => {
  const checks: Array<[number, number, string]> = [
    [
      summary.primitiveCount,
      RENDER_QUALIFICATION_LIMITS.maximumPrimitives,
      "primitives",
    ],
    [
      summary.vertexCount,
      RENDER_QUALIFICATION_LIMITS.maximumVertices,
      "vertices",
    ],
    [
      summary.triangleCount,
      RENDER_QUALIFICATION_LIMITS.maximumTriangles,
      "triangles",
    ],
    [
      summary.materialCount,
      RENDER_QUALIFICATION_LIMITS.maximumMaterials,
      "materials",
    ],
    [summary.lightCount, RENDER_QUALIFICATION_LIMITS.maximumLights, "lights"],
    [
      summary.textureSetCount,
      RENDER_QUALIFICATION_LIMITS.maximumTextureSets,
      "texture sets",
    ],
    [
      summary.entourageInstanceCount,
      RENDER_QUALIFICATION_LIMITS.maximumEntourageInstances,
      "entourage instances",
    ],
    [
      summary.serializedBytes,
      RENDER_QUALIFICATION_LIMITS.maximumSerializedBytes,
      "serialized bytes",
    ],
  ];
  return checks
    .filter(([actual, maximum]) => actual > maximum)
    .map(
      ([actual, maximum, label]) =>
        `Render scene ${label} exceed the qualification budget (${actual} > ${maximum})`,
    );
};
