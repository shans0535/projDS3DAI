import { invoke } from "@tauri-apps/api/core";
import type {
  ExactGeometryOperation,
  ExactGeometryOperationResult,
  GeometryDiagnostic,
  GeometryOperationBudget,
  GeometryRepresentation,
  GeometryTolerancePolicy,
} from "./geometry";
import {
  DEFAULT_GEOMETRY_BUDGET,
  DEFAULT_GEOMETRY_TOLERANCE,
  EXACT_GEOMETRY_OPERATION_VERSION,
  validateExactGeometryOperation,
} from "./geometry";
import type { GeometryIdentity, GeometryRecipe } from "./model";

export const GEOMETRY_RUNTIME_UNAVAILABLE = "GEOMETRY_RUNTIME_UNAVAILABLE";

export class GeometryRuntimeUnavailableError extends Error {
  readonly code = GEOMETRY_RUNTIME_UNAVAILABLE;

  constructor() {
    super(
      "Authoritative OCCT geometry requires the desktop app. Start it with npm run tauri dev.",
    );
    this.name = "GeometryRuntimeUnavailableError";
  }
}

/** The desktop app is running, but was packaged without its engine. */
export class GeometryEngineMissingError extends Error {
  readonly code = "GEOMETRY_ENGINE_MISSING";

  constructor() {
    super("The engine is missing. Install a complete build to edit solids.");
    this.name = "GeometryEngineMissingError";
  }
}

const requestGeometry = <T>(request: Record<string, unknown>): Promise<T> =>
  invoke<T>("geometry_request", { request }).catch((reason: unknown) => {
    throw String(reason).startsWith("GEOMETRY_ENGINE_MISSING")
      ? new GeometryEngineMissingError()
      : reason;
  });

export const isTauriRuntime = () => "__TAURI_INTERNALS__" in globalThis;

export const isGeometryRuntimeUnavailable = (
  error: unknown,
): error is GeometryRuntimeUnavailableError =>
  error instanceof GeometryRuntimeUnavailableError ||
  (typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === GEOMETRY_RUNTIME_UNAVAILABLE);

/** No engine can answer, so plain shapes are drawn without it. */
export const isGeometryEngineAbsent = (error: unknown) =>
  isGeometryRuntimeUnavailable(error) ||
  error instanceof GeometryEngineMissingError;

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
    stableTopologyId?: string;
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

export const geometryCacheKey = (
  geometry: Pick<GeometryIdentity, "bodyId" | "recipeHash">,
) => `${geometry.bodyId}:${geometry.recipeHash}`;

export type ExactGeometryRequest = {
  bodyId: string;
  operation: ExactGeometryOperation;
  representation: GeometryRepresentation;
  cancellationId: string;
};

export type ExactGeometryResponse = ExactGeometryOperationResult & {
  ok: true;
  protocolVersion: 2;
  requestId: string;
  bodyRevision: number;
};

export type GeometryCancellationResponse = {
  ok: true;
  protocolVersion: 2;
  requestId: string;
  cancellationId: string;
  cancelled: boolean;
};

export const createExactGeometryOperation = (
  operation: Omit<
    ExactGeometryOperation,
    "version" | "tolerance" | "budget"
  > & {
    tolerance?: Partial<GeometryTolerancePolicy>;
    budget?: Partial<GeometryOperationBudget>;
  },
): ExactGeometryOperation => ({
  ...operation,
  version: EXACT_GEOMETRY_OPERATION_VERSION,
  tolerance: { ...DEFAULT_GEOMETRY_TOLERANCE, ...operation.tolerance },
  budget: { ...DEFAULT_GEOMETRY_BUDGET, ...operation.budget },
});

export const runExactGeometryOperation = (
  request: ExactGeometryRequest,
): Promise<ExactGeometryResponse> => {
  const diagnostics: GeometryDiagnostic[] = validateExactGeometryOperation(
    request.operation,
  );
  if (diagnostics.some(({ severity }) => severity === "error"))
    return Promise.reject(
      new TypeError(
        diagnostics
          .map(({ code, message }) => `${code}: ${message}`)
          .join("; "),
      ),
    );
  if (!request.cancellationId.trim())
    return Promise.reject(new TypeError("A cancellation ID is required."));
  if (!isTauriRuntime())
    return Promise.reject(new GeometryRuntimeUnavailableError());
  return requestGeometry<ExactGeometryResponse>({
    protocolVersion: 2,
    requestId: crypto.randomUUID(),
    operation: "exactOperation",
    exactOperation: request.operation,
    bodyId: request.bodyId,
    representation: request.representation,
    cancellationId: request.cancellationId,
  });
};

export const cancelExactGeometryOperation = (
  cancellationId: string,
): Promise<GeometryCancellationResponse> => {
  if (!cancellationId.trim())
    return Promise.reject(new TypeError("A cancellation ID is required."));
  if (!isTauriRuntime())
    return Promise.reject(new GeometryRuntimeUnavailableError());
  return requestGeometry<GeometryCancellationResponse>({
    protocolVersion: 2,
    requestId: crypto.randomUUID(),
    operation: "cancel",
    cancellationId,
  });
};

export const evaluateGeometry = (
  bodyId: string,
  recipeHash: string,
  recipe: GeometryRecipe,
) => {
  if (!isTauriRuntime())
    return Promise.reject(new GeometryRuntimeUnavailableError());
  return requestGeometry<GeometryMesh>({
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
  });
};
