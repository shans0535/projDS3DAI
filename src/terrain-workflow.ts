import type {
  Georeference,
  RoadCorridor,
  RoadProfilePoint,
  TerrainPoint,
} from "./model";
import {
  flattenTerrainRegion,
  importEsriAsciiGrid,
  importLandXmlTerrain,
  importTerrainGeoJson,
  MAX_TERRAIN_DEM_BYTES,
  MAX_TERRAIN_LANDXML_BYTES,
  MAX_TERRAIN_POINTS,
  raiseLowerTerrain,
  smoothTerrain,
  type TerrainBrushOptions,
  type TerrainFalloff,
} from "./terrain";
import {
  alignmentLength,
  ROAD_LIMITS,
  roadRevisionHash,
  stableRoadHash,
  terrainRevisionHash,
  validateRoadCorridor,
} from "./road-corridor";

export const TERRAIN_WORKFLOW_LIMITS = {
  sourceBytes: Math.min(MAX_TERRAIN_DEM_BYTES, MAX_TERRAIN_LANDXML_BYTES),
  diagnostics: 32,
  maximumProfileGrade: 0.5,
} as const;

type ImportOperation = {
  kind: "import";
  format: "geojson" | "esri-ascii-grid" | "landxml";
  text: string;
  sourceCrs: string;
  georeference: Georeference;
  idPrefix?: string;
  mode: "replace" | "append";
};
type SculptOperation =
  | ({ kind: "raise-lower" } & TerrainBrushOptions)
  | ({ kind: "smooth" } & TerrainBrushOptions)
  | {
      kind: "flatten";
      center: [number, number];
      radius: number;
      targetElevation: number;
      falloff?: TerrainFalloff;
      minimumAffected?: number;
    };
type RoadProfileOperation = {
  kind: "road-profile";
  roadId: string;
  profile: RoadProfilePoint[];
};
export type TerrainWorkflowOperation =
  ImportOperation | SculptOperation | RoadProfileOperation;
export type TerrainWorkflowDocument = {
  revision: string;
  terrain: TerrainPoint[];
  roads: RoadCorridor[];
};
export type TerrainWorkflowDiagnostic = {
  id: string;
  severity: "info" | "warning" | "error";
  code: string;
  message: string;
};
export type TerrainWorkflowPreview = {
  id: string;
  baseRevision: string;
  baseTerrainHash: string;
  baseRoadsHash: string;
  operationHash: string;
  outputHash: string;
  terrain: TerrainPoint[];
  roads: RoadCorridor[];
  affectedPointIds: string[];
  diagnostics: TerrainWorkflowDiagnostic[];
};
export type TerrainWorkflowUndo = {
  expectedRevision: string;
  restoreRevision: string;
  terrain: TerrainPoint[];
  roads: RoadCorridor[];
  payloadHash: string;
};
export type TerrainWorkflowCommit = {
  document: TerrainWorkflowDocument;
  undo: TerrainWorkflowUndo;
  previewId: string;
};

export class TerrainWorkflowError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TerrainWorkflowError";
  }
}

const cloneDocument = (
  document: TerrainWorkflowDocument,
): TerrainWorkflowDocument => structuredClone(document);
const documentOutputHash = (terrain: TerrainPoint[], roads: RoadCorridor[]) =>
  stableRoadHash({ terrain, roads });
const diagnostic = (
  previewSeed: string,
  severity: TerrainWorkflowDiagnostic["severity"],
  code: string,
  message: string,
): TerrainWorkflowDiagnostic => ({
  id: `terrain-diagnostic-${stableRoadHash({ previewSeed, severity, code, message }).slice(6)}`,
  severity,
  code,
  message,
});

const assertDocument = (document: TerrainWorkflowDocument) => {
  if (!document.revision.trim())
    throw new TerrainWorkflowError("Document revision is required");
  if (document.terrain.length > MAX_TERRAIN_POINTS)
    throw new TerrainWorkflowError(
      `Terrain is limited to ${MAX_TERRAIN_POINTS} points`,
    );
  if (document.roads.length > ROAD_LIMITS.alignments)
    throw new TerrainWorkflowError(
      `Roads are limited to ${ROAD_LIMITS.alignments}`,
    );
  const terrainHash = terrainRevisionHash(document.terrain);
  if (!terrainHash) throw new TerrainWorkflowError("Terrain is invalid");
  const roadErrors = document.roads.flatMap(validateRoadCorridor);
  if (roadErrors.length)
    throw new TerrainWorkflowError(
      roadErrors.slice(0, TERRAIN_WORKFLOW_LIMITS.diagnostics).join("; "),
    );
  if (
    new Set(document.roads.map(({ id }) => id)).size !== document.roads.length
  )
    throw new TerrainWorkflowError("Road IDs must be unique");
};

const validateProfile = (road: RoadCorridor, profile: RoadProfilePoint[]) => {
  const candidate = { ...road, profile: structuredClone(profile) };
  const errors = validateRoadCorridor(candidate);
  if (errors.length) throw new TerrainWorkflowError(errors.join("; "));
  for (let index = 1; index < profile.length; index += 1) {
    const run = profile[index].station - profile[index - 1].station;
    const grade = Math.abs(
      (profile[index].elevation - profile[index - 1].elevation) / run,
    );
    if (grade > TERRAIN_WORKFLOW_LIMITS.maximumProfileGrade)
      throw new TerrainWorkflowError(
        `Road profile grade must not exceed ${TERRAIN_WORKFLOW_LIMITS.maximumProfileGrade * 100}%`,
      );
  }
  if (
    Math.abs(
      profile[profile.length - 1].station - alignmentLength(road.alignment),
    ) > 1e-6
  )
    throw new TerrainWorkflowError(
      "Road profile must end at the alignment length",
    );
  return candidate;
};

export class TerrainWorkflowController {
  private previews = new Map<string, TerrainWorkflowPreview>();

  preview(
    documentInput: TerrainWorkflowDocument,
    operationInput: TerrainWorkflowOperation,
  ): TerrainWorkflowPreview {
    const document = cloneDocument(documentInput);
    const operation = structuredClone(operationInput);
    assertDocument(document);
    const operationHash = stableRoadHash(operation);
    const seed = stableRoadHash({
      revision: document.revision,
      terrain: terrainRevisionHash(document.terrain),
      roads: document.roads.map(roadRevisionHash),
      operationHash,
    });
    let terrain = document.terrain;
    let roads = document.roads;
    let affectedPointIds: string[] = [];
    const diagnostics: TerrainWorkflowDiagnostic[] = [];

    try {
      if (operation.kind === "import") {
        const bytes = new TextEncoder().encode(operation.text).byteLength;
        if (!bytes || bytes > TERRAIN_WORKFLOW_LIMITS.sourceBytes)
          throw new TerrainWorkflowError(
            `Import source must be 1-${TERRAIN_WORKFLOW_LIMITS.sourceBytes} bytes`,
          );
        const result =
          operation.format === "geojson"
            ? importTerrainGeoJson(
                operation.text,
                operation.sourceCrs,
                operation.georeference,
                operation.idPrefix,
              )
            : operation.format === "esri-ascii-grid"
              ? importEsriAsciiGrid(
                  operation.text,
                  operation.sourceCrs,
                  operation.georeference,
                  operation.idPrefix,
                )
              : importLandXmlTerrain(
                  operation.text,
                  operation.sourceCrs,
                  operation.georeference,
                  operation.idPrefix,
                );
        terrain =
          operation.mode === "replace"
            ? result.points
            : [...terrain, ...result.points];
        if (terrain.length > MAX_TERRAIN_POINTS)
          throw new TerrainWorkflowError(
            `Terrain is limited to ${MAX_TERRAIN_POINTS} points`,
          );
        if (new Set(terrain.map(({ id }) => id)).size !== terrain.length)
          throw new TerrainWorkflowError(
            "Imported terrain point IDs collide with existing points",
          );
        affectedPointIds = result.points.map(({ id }) => id);
        diagnostics.push(
          diagnostic(
            seed,
            "info",
            "IMPORT_READY",
            `${result.importedCount} terrain points are ready to ${operation.mode}`,
          ),
        );
      } else if (operation.kind === "road-profile") {
        const index = roads.findIndex(({ id }) => id === operation.roadId);
        if (index < 0)
          throw new TerrainWorkflowError(`Road not found: ${operation.roadId}`);
        const updated = validateProfile(roads[index], operation.profile);
        roads = roads.map((road, roadIndex) =>
          roadIndex === index ? updated : road,
        );
        diagnostics.push(
          diagnostic(
            seed,
            "info",
            "PROFILE_READY",
            `${operation.profile.length} vertical-profile points are valid`,
          ),
        );
      } else {
        const result =
          operation.kind === "raise-lower"
            ? raiseLowerTerrain(terrain, operation)
            : operation.kind === "smooth"
              ? smoothTerrain(terrain, operation)
              : flattenTerrainRegion(
                  terrain,
                  operation.center,
                  operation.radius,
                  operation.targetElevation,
                  operation.falloff,
                  operation.minimumAffected,
                );
        terrain = result.points;
        const before = new Map(
          document.terrain.map((point) => [point.id, point.position]),
        );
        affectedPointIds = terrain
          .filter(
            (point) =>
              stableRoadHash(before.get(point.id)) !==
              stableRoadHash(point.position),
          )
          .map(({ id }) => id);
        diagnostics.push(
          diagnostic(
            seed,
            "info",
            "SCULPT_READY",
            `${result.affectedCount} terrain points are in the sculpt region`,
          ),
        );
      }
    } catch (error) {
      throw error instanceof TerrainWorkflowError
        ? error
        : new TerrainWorkflowError(
            error instanceof Error
              ? error.message
              : "Terrain workflow preview failed",
          );
    }

    const outputHash = documentOutputHash(terrain, roads);
    const preview: TerrainWorkflowPreview = {
      id: `terrain-preview-${stableRoadHash({ seed, outputHash }).slice(6)}`,
      baseRevision: document.revision,
      baseTerrainHash: terrainRevisionHash(document.terrain),
      baseRoadsHash: stableRoadHash(document.roads),
      operationHash,
      outputHash,
      terrain: structuredClone(terrain),
      roads: structuredClone(roads),
      affectedPointIds: [...affectedPointIds].sort((a, b) =>
        a.localeCompare(b, "en"),
      ),
      diagnostics,
    };
    this.previews.set(preview.id, structuredClone(preview));
    return structuredClone(preview);
  }

  cancel(previewId: string): boolean {
    return this.previews.delete(previewId);
  }

  apply(
    currentInput: TerrainWorkflowDocument,
    previewInput: TerrainWorkflowPreview,
    nextRevision: string,
  ): TerrainWorkflowCommit {
    const current = cloneDocument(currentInput);
    assertDocument(current);
    if (!nextRevision.trim() || nextRevision === current.revision)
      throw new TerrainWorkflowError("Apply requires a new non-empty revision");
    const stored = this.previews.get(previewInput.id);
    if (!stored)
      throw new TerrainWorkflowError(
        "Terrain workflow preview is missing or cancelled",
      );
    if (stableRoadHash(stored) !== stableRoadHash(previewInput))
      throw new TerrainWorkflowError("Terrain workflow preview was modified");
    if (previewInput.baseRevision !== current.revision)
      throw new TerrainWorkflowError(
        "Terrain workflow preview is stale: revision changed",
      );
    if (previewInput.baseTerrainHash !== terrainRevisionHash(current.terrain))
      throw new TerrainWorkflowError(
        "Terrain workflow preview is stale: terrain changed",
      );
    if (previewInput.baseRoadsHash !== stableRoadHash(current.roads))
      throw new TerrainWorkflowError(
        "Terrain workflow preview is stale: roads changed",
      );
    if (
      previewInput.outputHash !==
      documentOutputHash(previewInput.terrain, previewInput.roads)
    )
      throw new TerrainWorkflowError(
        "Terrain workflow preview output was modified",
      );
    const document = {
      revision: nextRevision,
      terrain: structuredClone(previewInput.terrain),
      roads: structuredClone(previewInput.roads),
    };
    assertDocument(document);
    const undoBase = {
      expectedRevision: nextRevision,
      restoreRevision: current.revision,
      terrain: current.terrain,
      roads: current.roads,
    };
    const undo = { ...undoBase, payloadHash: stableRoadHash(undoBase) };
    this.previews.clear();
    return { document, undo, previewId: previewInput.id };
  }

  undo(
    currentInput: TerrainWorkflowDocument,
    payloadInput: TerrainWorkflowUndo,
  ): TerrainWorkflowDocument {
    const payload = structuredClone(payloadInput);
    const { payloadHash, ...base } = payload;
    if (payloadHash !== stableRoadHash(base))
      throw new TerrainWorkflowError(
        "Terrain workflow undo payload was modified",
      );
    if (currentInput.revision !== payload.expectedRevision)
      throw new TerrainWorkflowError(
        "Terrain workflow undo is stale: revision changed",
      );
    const restored = {
      revision: payload.restoreRevision,
      terrain: payload.terrain,
      roads: payload.roads,
    };
    assertDocument(restored);
    this.previews.clear();
    return structuredClone(restored);
  }
}
