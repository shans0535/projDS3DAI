import { invoke } from "@tauri-apps/api/core";
import type { GeometryIdentity, GeometryRecipe } from "./model";

export type GeometryMesh = {
  ok: true;
  protocolVersion: 2;
  requestId: string;
  bodyId: string;
  recipeHash: string;
  bodyRevision: number;
  cacheHit: boolean;
  positions: number[];
  normals: number[];
  indices: number[];
  bounds: [number, number, number, number, number, number];
  faceRanges: Array<{
    topologyToken: string;
    indexStart: number;
    indexCount: number;
  }>;
  massProperties: {
    volume: number;
    surfaceArea: number;
    centerOfMass: [number, number, number];
    bounds: [number, number, number, number, number, number];
    faceCount: number;
  };
  stats: { vertices: number; triangles: number; faces: number };
  timingsMs?: { evaluate?: number; tessellate?: number };
};

export const geometryCacheKey = (geometry: GeometryIdentity) =>
  `${geometry.bodyId}:${geometry.recipeHash}`;

export const evaluateGeometry = (
  bodyId: string,
  recipeHash: string,
  recipe: GeometryRecipe,
) =>
  invoke<GeometryMesh>("geometry_request", {
    request: {
      protocolVersion: 2,
      requestId: crypto.randomUUID(),
      operation: "evaluate",
      bodyId,
      recipeHash,
      recipe,
      tessellation: {
        linearDeflection: 0.004,
        angularDeflection: 0.35,
      },
    },
  });
