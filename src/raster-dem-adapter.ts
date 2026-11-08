import type { Georeference, TerrainPoint } from "./model";
import { crsToLocal } from "./crs-reprojection";
import { MAX_TERRAIN_POINTS, TerrainAuthoringError } from "./terrain";

export const RASTER_DEM_PROTOCOL = "formai.raster-dem/1" as const;
export const RASTER_DEM_LIMITS = Object.freeze({
  timeoutMs: 120_000,
  memoryBytes: 512 * 1024 * 1024,
  sourceBytes: 2 * 1024 * 1024 * 1024,
});

export interface RasterDemCapabilities {
  protocol: typeof RASTER_DEM_PROTOCOL;
  providerId: string;
  version: string;
  license: { state: "licensed" | "unlicensed"; name: string };
  formats: Array<"GeoTIFF" | "COG" | "IMG">;
  maxPoints: number;
  maxSourceBytes: number;
}

export interface RasterDemRequest {
  protocol: typeof RASTER_DEM_PROTOCOL;
  jobId: string;
  source: {
    path: string;
    sha256: string;
    bytes: number;
    format: "GeoTIFF" | "COG" | "IMG";
  };
  sourceCrs: string;
  sampling: { maximumPoints: number; band: number; noData?: number };
  limits: { timeoutMs: number; memoryBytes: number };
}

export interface RasterDemResponse {
  protocol: typeof RASTER_DEM_PROTOCOL;
  jobId: string;
  sourceSha256: string;
  outputSha256: string;
  points: Array<[number, number, number]>;
  skippedNoData: number;
  provenance: {
    providerId: string;
    version: string;
    license: string;
    completedAt: string;
  };
}

export interface RasterDemTransport {
  advertise(signal: AbortSignal): Promise<unknown>;
  sample(request: RasterDemRequest, signal: AbortSignal): Promise<unknown>;
}

const identifier = (value: unknown) =>
  typeof value === "string" &&
  /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value);
const sha = (value: unknown) =>
  typeof value === "string" && /^[a-f0-9]{64}$/.test(value);

export class RasterDemAdapter {
  constructor(private readonly transport: RasterDemTransport) {}

  async import(
    request: RasterDemRequest,
    georeference: Georeference,
    options: { signal?: AbortSignal; idPrefix?: string } = {},
  ): Promise<{
    points: TerrainPoint[];
    skippedNoData: number;
    provenance: RasterDemResponse["provenance"];
  }> {
    validateRequest(request);
    const controller = new AbortController();
    const timeout = setTimeout(
      () => controller.abort(new Error("Raster DEM adapter timed out")),
      request.limits.timeoutMs,
    );
    const abort = () => controller.abort(options.signal?.reason);
    options.signal?.addEventListener("abort", abort, { once: true });
    try {
      const capabilities = validateCapabilities(
        await this.transport.advertise(controller.signal),
      );
      if (controller.signal.aborted) throw controller.signal.reason;
      if (
        !capabilities.formats.includes(request.source.format) ||
        request.sampling.maximumPoints > capabilities.maxPoints ||
        request.source.bytes > capabilities.maxSourceBytes
      )
        throw new TerrainAuthoringError(
          "Raster DEM request exceeds advertised capabilities",
        );
      const response = validateResponse(
        await this.transport.sample(request, controller.signal),
        request,
        capabilities,
      );
      const prefix = options.idPrefix ?? "terrain-raster";
      if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/.test(prefix))
        throw new TerrainAuthoringError("Raster DEM ID prefix is invalid");
      const points = response.points.map((coordinate, index) => ({
        id: `${prefix}-${String(index + 1).padStart(6, "0")}`,
        position: crsToLocal(coordinate, request.sourceCrs, georeference).value,
      }));
      return {
        points,
        skippedNoData: response.skippedNoData,
        provenance: structuredClone(response.provenance),
      };
    } catch (error) {
      if (controller.signal.aborted)
        throw new TerrainAuthoringError(
          options.signal?.aborted
            ? "Raster DEM import cancelled"
            : "Raster DEM adapter timed out",
        );
      throw error;
    } finally {
      clearTimeout(timeout);
      options.signal?.removeEventListener("abort", abort);
    }
  }
}

export function validateCapabilities(value: unknown): RasterDemCapabilities {
  const item = value as RasterDemCapabilities;
  if (
    !item ||
    item.protocol !== RASTER_DEM_PROTOCOL ||
    !identifier(item.providerId) ||
    !identifier(item.version) ||
    item.license?.state !== "licensed" ||
    typeof item.license.name !== "string" ||
    !item.license.name.trim()
  )
    throw new TerrainAuthoringError(
      "Raster DEM adapter capability or license is invalid",
    );
  if (
    !Array.isArray(item.formats) ||
    !item.formats.length ||
    !item.formats.every((format) =>
      ["GeoTIFF", "COG", "IMG"].includes(format),
    ) ||
    !Number.isInteger(item.maxPoints) ||
    item.maxPoints < 3 ||
    item.maxPoints > MAX_TERRAIN_POINTS ||
    !Number.isInteger(item.maxSourceBytes) ||
    item.maxSourceBytes < 1 ||
    item.maxSourceBytes > RASTER_DEM_LIMITS.sourceBytes
  )
    throw new TerrainAuthoringError("Raster DEM adapter bounds are invalid");
  return item;
}

function validateRequest(request: RasterDemRequest) {
  if (
    request.protocol !== RASTER_DEM_PROTOCOL ||
    !identifier(request.jobId) ||
    !sha(request.source.sha256) ||
    !request.source.path ||
    !["GeoTIFF", "COG", "IMG"].includes(request.source.format) ||
    !Number.isInteger(request.source.bytes) ||
    request.source.bytes < 1 ||
    request.source.bytes > RASTER_DEM_LIMITS.sourceBytes ||
    !request.sourceCrs.trim()
  )
    throw new TerrainAuthoringError("Raster DEM request is invalid");
  if (
    !Number.isInteger(request.sampling.maximumPoints) ||
    request.sampling.maximumPoints < 3 ||
    request.sampling.maximumPoints > MAX_TERRAIN_POINTS ||
    !Number.isInteger(request.sampling.band) ||
    request.sampling.band < 1 ||
    !Number.isInteger(request.limits.timeoutMs) ||
    request.limits.timeoutMs < 1 ||
    request.limits.timeoutMs > RASTER_DEM_LIMITS.timeoutMs ||
    !Number.isInteger(request.limits.memoryBytes) ||
    request.limits.memoryBytes < 1 ||
    request.limits.memoryBytes > RASTER_DEM_LIMITS.memoryBytes
  )
    throw new TerrainAuthoringError("Raster DEM request limits are invalid");
}

function validateResponse(
  value: unknown,
  request: RasterDemRequest,
  capabilities: RasterDemCapabilities,
): RasterDemResponse {
  const item = value as RasterDemResponse;
  if (
    !item ||
    item.protocol !== RASTER_DEM_PROTOCOL ||
    item.jobId !== request.jobId ||
    item.sourceSha256 !== request.source.sha256 ||
    !sha(item.outputSha256) ||
    item.provenance?.providerId !== capabilities.providerId ||
    item.provenance?.version !== capabilities.version ||
    item.provenance?.license !== capabilities.license.name ||
    !Number.isFinite(Date.parse(item.provenance?.completedAt))
  )
    throw new TerrainAuthoringError(
      "Raster DEM response binding or provenance is invalid",
    );
  if (
    !Array.isArray(item.points) ||
    item.points.length < 3 ||
    item.points.length > request.sampling.maximumPoints ||
    !item.points.every(
      (point) =>
        Array.isArray(point) &&
        point.length === 3 &&
        point.every(Number.isFinite),
    ) ||
    !Number.isInteger(item.skippedNoData) ||
    item.skippedNoData < 0
  )
    throw new TerrainAuthoringError(
      "Raster DEM output is malformed or exceeds bounds",
    );
  return item;
}
