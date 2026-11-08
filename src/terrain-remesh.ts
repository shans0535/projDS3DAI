import type { TerrainPoint } from "./model";
import { sha256CanonicalSync } from "./deterministic-hash";
import { MAX_TERRAIN_POINTS } from "./terrain";

export const ADAPTIVE_REMESH_LIMITS = {
  maximumPasses: 6,
  maximumOutputPoints: MAX_TERRAIN_POINTS,
  minimumEdgeLength: 0.001,
  maximumEdgeLength: 100_000,
} as const;

export type AdaptiveTerrainRemeshPreview = {
  id: string;
  baseRevision: string;
  baseTerrainHash: string;
  options: { maximumEdgeLength: number; maximumPasses: number };
  terrain: TerrainPoint[];
  addedPointIds: string[];
  outputHash: string;
  proposalHash: string;
  provenance: {
    algorithm: "deterministic-long-edge-midpoint-v1";
    sourcePointCount: number;
    outputPointCount: number;
  };
};

export class AdaptiveTerrainRemeshError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AdaptiveTerrainRemeshError";
  }
}

const terrainHash = (terrain: TerrainPoint[]) => sha256CanonicalSync(terrain);
const proposalInput = (
  preview:
    | Omit<AdaptiveTerrainRemeshPreview, "proposalHash">
    | AdaptiveTerrainRemeshPreview,
) => {
  const { proposalHash: _proposalHash, ...input } =
    preview as AdaptiveTerrainRemeshPreview;
  return input;
};

const validate = (
  revision: string,
  terrain: TerrainPoint[],
  maximumEdgeLength: number,
  maximumPasses: number,
) => {
  if (!revision.trim())
    throw new AdaptiveTerrainRemeshError("Terrain revision is required");
  if (terrain.length < 3 || terrain.length > MAX_TERRAIN_POINTS)
    throw new AdaptiveTerrainRemeshError(
      "Adaptive remeshing requires a bounded terrain",
    );
  if (
    !Number.isFinite(maximumEdgeLength) ||
    maximumEdgeLength < ADAPTIVE_REMESH_LIMITS.minimumEdgeLength ||
    maximumEdgeLength > ADAPTIVE_REMESH_LIMITS.maximumEdgeLength
  )
    throw new AdaptiveTerrainRemeshError(
      "Maximum edge length is outside strict limits",
    );
  if (
    !Number.isInteger(maximumPasses) ||
    maximumPasses < 1 ||
    maximumPasses > ADAPTIVE_REMESH_LIMITS.maximumPasses
  )
    throw new AdaptiveTerrainRemeshError(
      "Remesh pass count is outside strict limits",
    );
  if (
    new Set(terrain.map(({ id }) => id)).size !== terrain.length ||
    terrain.some(
      ({ id, position }) =>
        !id.trim() || position.some((value) => !Number.isFinite(value)),
    )
  )
    throw new AdaptiveTerrainRemeshError(
      "Terrain identity or coordinates are invalid",
    );
};

export function previewAdaptiveTerrainRemesh(
  revision: string,
  terrainInput: TerrainPoint[],
  maximumEdgeLength: number,
  maximumPasses = 2,
): AdaptiveTerrainRemeshPreview {
  validate(revision, terrainInput, maximumEdgeLength, maximumPasses);
  const baseTerrainHash = terrainHash(terrainInput);
  let terrain = structuredClone(terrainInput);
  const addedPointIds: string[] = [];
  for (let pass = 0; pass < maximumPasses; pass += 1) {
    const ordered = [...terrain].sort((a, b) => a.id.localeCompare(b.id));
    const additions: TerrainPoint[] = [];
    for (let index = 0; index < ordered.length; index += 1) {
      const a = ordered[index];
      const b = ordered[(index + 1) % ordered.length];
      const distance = Math.hypot(
        a.position[0] - b.position[0],
        a.position[2] - b.position[2],
      );
      if (distance <= maximumEdgeLength) continue;
      const id = `terrain-remesh-${sha256CanonicalSync({ baseTerrainHash, pass, a: a.id, b: b.id }).slice(0, 20)}`;
      additions.push({
        id,
        position: [
          (a.position[0] + b.position[0]) / 2,
          (a.position[1] + b.position[1]) / 2,
          (a.position[2] + b.position[2]) / 2,
        ],
      });
      if (
        terrain.length + additions.length >
        ADAPTIVE_REMESH_LIMITS.maximumOutputPoints
      )
        throw new AdaptiveTerrainRemeshError(
          "Adaptive remesh output exceeds the point limit",
        );
    }
    if (!additions.length) break;
    terrain = [...terrain, ...additions];
    addedPointIds.push(...additions.map(({ id }) => id));
  }
  const outputHash = terrainHash(terrain);
  const base = {
    id: `terrain-remesh-preview-${sha256CanonicalSync({ revision, baseTerrainHash, maximumEdgeLength, maximumPasses }).slice(0, 20)}`,
    baseRevision: revision,
    baseTerrainHash,
    options: { maximumEdgeLength, maximumPasses },
    terrain,
    addedPointIds,
    outputHash,
    provenance: {
      algorithm: "deterministic-long-edge-midpoint-v1" as const,
      sourcePointCount: terrainInput.length,
      outputPointCount: terrain.length,
    },
  };
  return { ...base, proposalHash: sha256CanonicalSync(proposalInput(base)) };
}

export function applyAdaptiveTerrainRemesh(
  revision: string,
  terrain: TerrainPoint[],
  preview: AdaptiveTerrainRemeshPreview,
): TerrainPoint[] {
  if (
    preview.proposalHash !== sha256CanonicalSync(proposalInput(preview)) ||
    preview.outputHash !== terrainHash(preview.terrain)
  )
    throw new AdaptiveTerrainRemeshError(
      "Adaptive remesh proposal failed tamper verification",
    );
  if (
    preview.baseRevision !== revision ||
    preview.baseTerrainHash !== terrainHash(terrain)
  )
    throw new AdaptiveTerrainRemeshError(
      "Adaptive remesh proposal is stale because terrain changed",
    );
  validate(
    revision,
    preview.terrain,
    preview.options.maximumEdgeLength,
    preview.options.maximumPasses,
  );
  return structuredClone(preview.terrain);
}
