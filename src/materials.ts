import type {
  Material,
  ProjectVisualization,
  StructuralMaterial,
} from "./model";

export type MaterialId = Material | StructuralMaterial;
export type VisualMaterialId =
  | MaterialId
  | "paint-interior"
  | "paint-exterior"
  | "brick"
  | "limestone"
  | "ceramic-tile"
  | "stone-tile"
  | "roofing"
  | "aluminum"
  | "glass"
  | "frame"
  | "fabric"
  | "landscape"
  | "water"
  | "soil"
  | "bark"
  | "foliage"
  | "foliage-light"
  | "shadow-gap"
  | "emissive-fixture"
  | "asphalt"
  | "hospital-accent";
export type TextureSet = {
  id: string;
  albedo: string;
  normal: string;
  roughness: string;
  ambientOcclusion?: string;
  height?: string;
  opacity?: string;
  emissive?: string;
  scaleMeters: number;
  rotation: number;
  offset: [number, number];
  resolutionTier: "1k" | "2k" | "4k";
};
export type PbrMaterial = {
  id: VisualMaterialId;
  label: string;
  category:
    | "finish"
    | "masonry"
    | "wood"
    | "metal"
    | "glass"
    | "fabric"
    | "landscape"
    | "special";
  baseColor: [number, number, number];
  roughness: number;
  metallic: number;
  normalStrength: number;
  ambientOcclusionStrength: number;
  displacementScale: number;
  opacity: number;
  transmission: number;
  ior: number;
  clearcoat: number;
  clearcoatRoughness: number;
  sheen: number;
  sheenColor: [number, number, number];
  emissiveColor: [number, number, number];
  emissiveIntensity: number;
  doubleSided: boolean;
  densityKgM3: number;
  textures?: TextureSet;
};

const textureSet = (id: string, scaleMeters: number): TextureSet => ({
  id,
  albedo: `/assets/visual/${id}/albedo.jpg`,
  normal: `/assets/visual/${id}/normal.jpg`,
  roughness: `/assets/visual/${id}/roughness.jpg`,
  scaleMeters,
  rotation: 0,
  offset: [0, 0],
  resolutionTier: "1k",
});

const material = (
  definition: Pick<
    PbrMaterial,
    "id" | "label" | "category" | "baseColor" | "roughness" | "densityKgM3"
  > &
    Partial<
      Omit<
        PbrMaterial,
        "id" | "label" | "category" | "baseColor" | "roughness" | "densityKgM3"
      >
    >,
): PbrMaterial => ({
  metallic: 0,
  normalStrength: 1,
  ambientOcclusionStrength: 1,
  displacementScale: 0,
  opacity: 1,
  transmission: 0,
  ior: 1.5,
  clearcoat: 0,
  clearcoatRoughness: 0.5,
  sheen: 0,
  sheenColor: [1, 1, 1],
  emissiveColor: [0, 0, 0],
  emissiveIntensity: 0,
  doubleSided: false,
  ...definition,
});

export const MATERIAL_CATALOG: Record<VisualMaterialId, PbrMaterial> = {
  plaster: material({
    id: "plaster",
    label: "Warm plaster",
    category: "finish",
    baseColor: [0.69, 0.64, 0.56],
    roughness: 0.84,
    densityKgM3: 900,
    textures: textureSet("plaster", 2),
  }),
  "paint-interior": material({
    id: "paint-interior",
    label: "Interior eggshell paint",
    category: "finish",
    baseColor: [0.83, 0.81, 0.75],
    roughness: 0.62,
    densityKgM3: 1250,
    clearcoat: 0.04,
  }),
  "paint-exterior": material({
    id: "paint-exterior",
    label: "Exterior mineral paint",
    category: "finish",
    baseColor: [0.72, 0.7, 0.64],
    roughness: 0.78,
    densityKgM3: 1350,
  }),
  concrete: material({
    id: "concrete",
    label: "Architectural concrete",
    category: "masonry",
    baseColor: [0.38, 0.36, 0.33],
    roughness: 0.9,
    densityKgM3: 2400,
    textures: textureSet("concrete", 2),
    displacementScale: 0.006,
  }),
  brick: material({
    id: "brick",
    label: "Fired clay brick",
    category: "masonry",
    baseColor: [0.48, 0.19, 0.105],
    roughness: 0.9,
    densityKgM3: 1900,
    normalStrength: 1.2,
    displacementScale: 0.008,
  }),
  limestone: material({
    id: "limestone",
    label: "Honed limestone",
    category: "masonry",
    baseColor: [0.64, 0.59, 0.49],
    roughness: 0.58,
    densityKgM3: 2550,
    clearcoat: 0.03,
  }),
  timber: material({
    id: "timber",
    label: "Natural oak planks",
    category: "wood",
    baseColor: [0.55, 0.36, 0.21],
    roughness: 0.68,
    densityKgM3: 650,
    textures: textureSet("timber", 1.2),
    clearcoat: 0.18,
    clearcoatRoughness: 0.42,
    sheen: 0.12,
    sheenColor: [0.28, 0.12, 0.04],
  }),
  "ceramic-tile": material({
    id: "ceramic-tile",
    label: "Glazed ceramic tile",
    category: "finish",
    baseColor: [0.72, 0.76, 0.75],
    roughness: 0.24,
    densityKgM3: 2200,
    clearcoat: 0.72,
    clearcoatRoughness: 0.16,
  }),
  "stone-tile": material({
    id: "stone-tile",
    label: "Natural stone tile",
    category: "masonry",
    baseColor: [0.45, 0.43, 0.39],
    roughness: 0.54,
    densityKgM3: 2650,
    clearcoat: 0.08,
  }),
  roofing: material({
    id: "roofing",
    label: "Standing-seam roofing",
    category: "metal",
    baseColor: [0.12, 0.14, 0.15],
    roughness: 0.38,
    densityKgM3: 7850,
    metallic: 0.82,
    clearcoat: 0.12,
  }),
  steel: material({
    id: "steel",
    label: "Structural steel",
    category: "metal",
    baseColor: [0.32, 0.35, 0.38],
    roughness: 0.38,
    densityKgM3: 7850,
    metallic: 0.82,
    clearcoat: 0.28,
    clearcoatRoughness: 0.24,
  }),
  aluminum: material({
    id: "aluminum",
    label: "Brushed aluminum",
    category: "metal",
    baseColor: [0.62, 0.64, 0.65],
    roughness: 0.27,
    densityKgM3: 2700,
    metallic: 0.94,
    clearcoat: 0.18,
  }),
  glass: material({
    id: "glass",
    label: "Low-iron architectural glass",
    category: "glass",
    baseColor: [0.9, 0.975, 0.985],
    roughness: 0.018,
    densityKgM3: 2500,
    opacity: 0.98,
    transmission: 0.985,
    ior: 1.52,
    clearcoat: 1,
    clearcoatRoughness: 0.018,
    doubleSided: true,
  }),
  frame: material({
    id: "frame",
    label: "Powder-coated window frame",
    category: "metal",
    baseColor: [0.055, 0.065, 0.07],
    roughness: 0.24,
    densityKgM3: 2700,
    metallic: 0.78,
    clearcoat: 0.18,
  }),
  fabric: material({
    id: "fabric",
    label: "Woven upholstery",
    category: "fabric",
    baseColor: [0.31, 0.28, 0.24],
    roughness: 0.88,
    densityKgM3: 420,
    sheen: 0.72,
    sheenColor: [0.46, 0.4, 0.32],
    doubleSided: true,
  }),
  landscape: material({
    id: "landscape",
    label: "Landscaped ground",
    category: "landscape",
    baseColor: [0.24, 0.3, 0.2],
    roughness: 0.96,
    densityKgM3: 1500,
    textures: textureSet("landscape", 2.51),
  }),
  water: material({
    id: "water",
    label: "Reflecting pool water",
    category: "special",
    baseColor: [0.82, 0.94, 0.95],
    roughness: 0.028,
    densityKgM3: 1000,
    opacity: 0.97,
    transmission: 0.97,
    ior: 1.333,
    clearcoat: 1,
    clearcoatRoughness: 0.025,
    doubleSided: true,
  }),
  soil: material({
    id: "soil",
    label: "Planter soil",
    category: "landscape",
    baseColor: [0.12, 0.075, 0.04],
    roughness: 0.98,
    densityKgM3: 1300,
  }),
  bark: material({
    id: "bark",
    label: "Plant stems",
    category: "landscape",
    baseColor: [0.2, 0.11, 0.045],
    roughness: 0.92,
    densityKgM3: 650,
  }),
  foliage: material({
    id: "foliage",
    label: "Deep green foliage",
    category: "landscape",
    baseColor: [0.08, 0.24, 0.07],
    roughness: 0.78,
    densityKgM3: 450,
    sheen: 0.24,
    sheenColor: [0.35, 0.58, 0.2],
    doubleSided: true,
  }),
  "foliage-light": material({
    id: "foliage-light",
    label: "Sunlit foliage",
    category: "landscape",
    baseColor: [0.18, 0.38, 0.1],
    roughness: 0.74,
    densityKgM3: 450,
    sheen: 0.28,
    sheenColor: [0.42, 0.64, 0.24],
    doubleSided: true,
  }),
  "shadow-gap": material({
    id: "shadow-gap",
    label: "Architectural shadow gap",
    category: "special",
    baseColor: [0.025, 0.028, 0.026],
    roughness: 0.72,
    densityKgM3: 1200,
  }),
  "emissive-fixture": material({
    id: "emissive-fixture",
    label: "Warm emissive diffuser",
    category: "special",
    baseColor: [0.88, 0.78, 0.58],
    roughness: 0.36,
    densityKgM3: 1100,
    emissiveColor: [1, 0.72, 0.38],
    emissiveIntensity: 8,
    doubleSided: true,
  }),
  asphalt: material({
    id: "asphalt",
    label: "Campus asphalt",
    category: "special",
    baseColor: [0.075, 0.085, 0.09],
    roughness: 0.94,
    densityKgM3: 2350,
  }),
  "hospital-accent": material({
    id: "hospital-accent",
    label: "Hospital emergency red",
    category: "finish",
    baseColor: [0.68, 0.025, 0.035],
    roughness: 0.4,
    densityKgM3: 1250,
    clearcoat: 0.22,
  }),
};

export const materialDefinition = (id: string): PbrMaterial =>
  MATERIAL_CATALOG[id as VisualMaterialId] ?? MATERIAL_CATALOG.plaster;

export const visualMaterialIdFor = (
  visualization: Pick<ProjectVisualization, "materialBindings">,
  sourceMaterial: string,
): VisualMaterialId => {
  const bound = visualization.materialBindings.find(
    (binding) => binding.sourceMaterial === sourceMaterial,
  )?.visualMaterialId;
  return bound && bound in MATERIAL_CATALOG
    ? (bound as VisualMaterialId)
    : sourceMaterial in MATERIAL_CATALOG
      ? (sourceMaterial as VisualMaterialId)
      : "plaster";
};
