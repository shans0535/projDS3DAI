import type { Material, StructuralMaterial } from "./model";

export type MaterialId = Material | StructuralMaterial;
export type PbrMaterial = {
  id: MaterialId;
  label: string;
  baseColor: [number, number, number];
  roughness: number;
  metallic: number;
  densityKgM3: number;
};

export const MATERIAL_CATALOG: Record<MaterialId, PbrMaterial> = {
  plaster: {
    id: "plaster",
    label: "Warm plaster",
    baseColor: [0.69, 0.64, 0.56],
    roughness: 0.84,
    metallic: 0,
    densityKgM3: 900,
  },
  concrete: {
    id: "concrete",
    label: "Architectural concrete",
    baseColor: [0.38, 0.36, 0.33],
    roughness: 0.9,
    metallic: 0,
    densityKgM3: 2400,
  },
  timber: {
    id: "timber",
    label: "Natural timber",
    baseColor: [0.55, 0.36, 0.21],
    roughness: 0.68,
    metallic: 0,
    densityKgM3: 650,
  },
  steel: {
    id: "steel",
    label: "Structural steel",
    baseColor: [0.32, 0.35, 0.38],
    roughness: 0.38,
    metallic: 0.82,
    densityKgM3: 7850,
  },
};

export const materialDefinition = (id: string): PbrMaterial =>
  MATERIAL_CATALOG[id as MaterialId] ?? MATERIAL_CATALOG.plaster;
