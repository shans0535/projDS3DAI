import { crsToLocal } from "./crs-reprojection";
import { sha256Canonical } from "./crs-sidecar";
import type { Georeference, PointCloudDataset, Vec3 } from "./model";
import {
  MAX_POINT_CLOUD_COORDINATE,
  MAX_POINT_CLOUD_POINTS,
  PointCloudImportError,
} from "./point-cloud";

export const BINARY_POINT_CLOUD_PROTOCOL =
  "formai.binary-point-cloud/1" as const;
export const BINARY_POINT_CLOUD_LIMITS = Object.freeze({
  timeoutMs: 120_000,
  memoryBytes: 1024 * 1024 * 1024,
  sourceBytes: 2 * 1024 * 1024 * 1024,
  diagnostics: 32,
  diagnosticLength: 512,
});
export type BinaryPointCloudFormat = "LAS" | "LAZ" | "E57";

export interface BinaryPointCloudCapabilities {
  protocol: typeof BINARY_POINT_CLOUD_PROTOCOL;
  providerId: string;
  version: string;
  license: { state: "licensed"; name: string };
  formats: BinaryPointCloudFormat[];
  maxPoints: number;
  maxSourceBytes: number;
  supportsCrsMetadata: boolean;
}

export interface BinaryPointCloudRequest {
  protocol: typeof BINARY_POINT_CLOUD_PROTOCOL;
  jobId: string;
  source: {
    path: string;
    name: string;
    sha256: string;
    bytes: number;
    format: BinaryPointCloudFormat;
  };
  coordinates: { space: "project-local" } | { space: "crs"; sourceCrs: string };
  selection: { maximumPoints: number };
  limits: { timeoutMs: number; memoryBytes: number };
}

export interface BinaryPointCloudResponse {
  protocol: typeof BINARY_POINT_CLOUD_PROTOCOL;
  jobId: string;
  requestSha256: string;
  sourceSha256: string;
  outputSha256: string;
  sourceCrs: string | null;
  pointCount: number;
  positions: Array<[number, number, number]>;
  bounds: {
    minimum: [number, number, number];
    maximum: [number, number, number];
  };
  provenance: {
    providerId: string;
    version: string;
    license: string;
    completedAt: string;
    diagnostics: string[];
  };
}

export interface BinaryPointCloudTransport {
  advertise(signal: AbortSignal): Promise<unknown>;
  decode(
    request: BinaryPointCloudRequest,
    signal: AbortSignal,
  ): Promise<unknown>;
}

const identifier = (value: unknown) =>
  typeof value === "string" &&
  /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value);
const sha = (value: unknown) =>
  typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const format = (value: unknown): value is BinaryPointCloudFormat =>
  value === "LAS" || value === "LAZ" || value === "E57";
const record = (value: unknown, label: string): Record<string, unknown> => {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new PointCloudImportError(`${label} must be an object`);
  return value as Record<string, unknown>;
};
const exactKeys = (
  value: Record<string, unknown>,
  keys: string[],
  label: string,
) => {
  if (
    Object.keys(value).length !== keys.length ||
    Object.keys(value).some((key) => !keys.includes(key))
  )
    throw new PointCloudImportError(`${label} schema is invalid`);
};
const coordinate = (value: unknown): value is [number, number, number] =>
  Array.isArray(value) &&
  value.length === 3 &&
  value.every(
    (item) =>
      Number.isFinite(item) && Math.abs(item) <= MAX_POINT_CLOUD_COORDINATE,
  );

export class BinaryPointCloudAdapter {
  constructor(private readonly transport: BinaryPointCloudTransport) {}

  async import(
    request: BinaryPointCloudRequest,
    options: { signal?: AbortSignal; georeference?: Georeference } = {},
  ): Promise<PointCloudDataset> {
    validateRequest(request);
    if (request.coordinates.space === "crs" && !options.georeference)
      throw new PointCloudImportError(
        "Binary point-cloud CRS import requires project georeferencing",
      );
    const controller = new AbortController();
    const timeout = setTimeout(
      () => controller.abort(new Error("Binary point-cloud adapter timed out")),
      request.limits.timeoutMs,
    );
    const abort = () => controller.abort(options.signal?.reason);
    options.signal?.addEventListener("abort", abort, { once: true });
    if (options.signal?.aborted) controller.abort(options.signal.reason);
    try {
      const capabilities = validateBinaryPointCloudCapabilities(
        await this.transport.advertise(controller.signal),
      );
      if (controller.signal.aborted) throw controller.signal.reason;
      if (
        !capabilities.formats.includes(request.source.format) ||
        request.selection.maximumPoints > capabilities.maxPoints ||
        request.source.bytes > capabilities.maxSourceBytes ||
        (request.coordinates.space === "crs" &&
          !capabilities.supportsCrsMetadata)
      )
        throw new PointCloudImportError(
          "Binary point-cloud request exceeds advertised capabilities",
        );
      const response = await validateResponse(
        await this.transport.decode(request, controller.signal),
        request,
        capabilities,
      );
      const positions = response.positions.flatMap((point) => {
        const converted =
          request.coordinates.space === "crs"
            ? crsToLocal(
                point,
                request.coordinates.sourceCrs,
                options.georeference!,
              ).value
            : point;
        if (!coordinate(converted))
          throw new PointCloudImportError(
            "Converted point-cloud coordinate exceeds supported limits",
          );
        return converted;
      });
      const bounds = boundsOf(positions);
      return {
        id: `point-cloud-${request.source.format.toLowerCase()}-${request.source.sha256}`,
        name: request.source.name,
        sourceName: request.source.name,
        format: request.source.format.toLowerCase() as "las" | "laz" | "e57",
        importedAt: response.provenance.completedAt,
        visible: true,
        translation: [0, 0, 0],
        coordinateReferenceSystem:
          request.coordinates.space === "crs"
            ? request.coordinates.sourceCrs
            : undefined,
        binaryAdapterProvenance: {
          protocol: response.protocol,
          providerId: response.provenance.providerId,
          providerVersion: response.provenance.version,
          license: response.provenance.license,
          jobId: response.jobId,
          requestSha256: response.requestSha256,
          sourceSha256: response.sourceSha256,
          outputSha256: response.outputSha256,
          sourceCrs: response.sourceCrs,
          completedAt: response.provenance.completedAt,
          diagnostics: [...response.provenance.diagnostics],
        },
        pointCount: response.pointCount,
        positions,
        bounds,
      };
    } catch (error) {
      if (controller.signal.aborted)
        throw new PointCloudImportError(
          options.signal?.aborted
            ? "Binary point-cloud import cancelled"
            : "Binary point-cloud adapter timed out",
        );
      throw error;
    } finally {
      clearTimeout(timeout);
      options.signal?.removeEventListener("abort", abort);
    }
  }
}

export function validateBinaryPointCloudCapabilities(
  value: unknown,
): BinaryPointCloudCapabilities {
  const item = record(value, "Binary point-cloud capabilities");
  exactKeys(
    item,
    [
      "protocol",
      "providerId",
      "version",
      "license",
      "formats",
      "maxPoints",
      "maxSourceBytes",
      "supportsCrsMetadata",
    ],
    "Binary point-cloud capabilities",
  );
  const license = record(item.license, "Binary point-cloud license");
  exactKeys(license, ["state", "name"], "Binary point-cloud license");
  if (
    item.protocol !== BINARY_POINT_CLOUD_PROTOCOL ||
    !identifier(item.providerId) ||
    !identifier(item.version) ||
    license.state !== "licensed" ||
    typeof license.name !== "string" ||
    !license.name.trim()
  )
    throw new PointCloudImportError(
      "Binary point-cloud adapter capability or license is invalid",
    );
  if (
    !Array.isArray(item.formats) ||
    item.formats.length < 1 ||
    item.formats.length > 3 ||
    new Set(item.formats).size !== item.formats.length ||
    !item.formats.every(format) ||
    !Number.isInteger(item.maxPoints) ||
    (item.maxPoints as number) < 1 ||
    (item.maxPoints as number) > MAX_POINT_CLOUD_POINTS ||
    !Number.isInteger(item.maxSourceBytes) ||
    (item.maxSourceBytes as number) < 1 ||
    (item.maxSourceBytes as number) > BINARY_POINT_CLOUD_LIMITS.sourceBytes ||
    typeof item.supportsCrsMetadata !== "boolean"
  )
    throw new PointCloudImportError(
      "Binary point-cloud adapter bounds are invalid",
    );
  return item as unknown as BinaryPointCloudCapabilities;
}

function validateRequest(request: BinaryPointCloudRequest) {
  const item = record(request, "Binary point-cloud request");
  exactKeys(
    item,
    ["protocol", "jobId", "source", "coordinates", "selection", "limits"],
    "Binary point-cloud request",
  );
  const source = record(request.source, "Binary point-cloud source");
  exactKeys(
    source,
    ["path", "name", "sha256", "bytes", "format"],
    "Binary point-cloud source",
  );
  const coordinates = record(
    request.coordinates,
    "Binary point-cloud coordinates",
  );
  exactKeys(
    coordinates,
    request.coordinates.space === "crs" ? ["space", "sourceCrs"] : ["space"],
    "Binary point-cloud coordinates",
  );
  const selection = record(request.selection, "Binary point-cloud selection");
  const limits = record(request.limits, "Binary point-cloud limits");
  exactKeys(selection, ["maximumPoints"], "Binary point-cloud selection");
  exactKeys(limits, ["timeoutMs", "memoryBytes"], "Binary point-cloud limits");
  if (
    request.protocol !== BINARY_POINT_CLOUD_PROTOCOL ||
    !identifier(request.jobId) ||
    typeof request.source.path !== "string" ||
    !request.source.path.trim() ||
    request.source.path.length > 4096 ||
    typeof request.source.name !== "string" ||
    !request.source.name.trim() ||
    request.source.name.length > 255 ||
    !sha(request.source.sha256) ||
    !format(request.source.format) ||
    !Number.isSafeInteger(request.source.bytes) ||
    request.source.bytes < 1 ||
    request.source.bytes > BINARY_POINT_CLOUD_LIMITS.sourceBytes
  )
    throw new PointCloudImportError("Binary point-cloud request is invalid");
  if (
    (request.coordinates.space !== "project-local" &&
      request.coordinates.space !== "crs") ||
    (request.coordinates.space === "crs" &&
      (typeof request.coordinates.sourceCrs !== "string" ||
        !/^EPSG:[1-9][0-9]{0,7}$/.test(request.coordinates.sourceCrs)))
  )
    throw new PointCloudImportError(
      "Binary point-cloud coordinate declaration is invalid",
    );
  if (
    !Number.isInteger(request.selection.maximumPoints) ||
    request.selection.maximumPoints < 1 ||
    request.selection.maximumPoints > MAX_POINT_CLOUD_POINTS ||
    !Number.isInteger(request.limits.timeoutMs) ||
    request.limits.timeoutMs < 1 ||
    request.limits.timeoutMs > BINARY_POINT_CLOUD_LIMITS.timeoutMs ||
    !Number.isInteger(request.limits.memoryBytes) ||
    request.limits.memoryBytes < 1 ||
    request.limits.memoryBytes > BINARY_POINT_CLOUD_LIMITS.memoryBytes
  )
    throw new PointCloudImportError(
      "Binary point-cloud request limits are invalid",
    );
}

async function validateResponse(
  value: unknown,
  request: BinaryPointCloudRequest,
  capabilities: BinaryPointCloudCapabilities,
): Promise<BinaryPointCloudResponse> {
  const item = record(value, "Binary point-cloud response");
  exactKeys(
    item,
    [
      "protocol",
      "jobId",
      "requestSha256",
      "sourceSha256",
      "outputSha256",
      "sourceCrs",
      "pointCount",
      "positions",
      "bounds",
      "provenance",
    ],
    "Binary point-cloud response",
  );
  const bounds = record(item.bounds, "Binary point-cloud bounds");
  const provenance = record(item.provenance, "Binary point-cloud provenance");
  exactKeys(bounds, ["minimum", "maximum"], "Binary point-cloud bounds");
  exactKeys(
    provenance,
    ["providerId", "version", "license", "completedAt", "diagnostics"],
    "Binary point-cloud provenance",
  );
  const expectedRequestHash = await sha256Canonical(request);
  const expectedSourceCrs =
    request.coordinates.space === "crs" ? request.coordinates.sourceCrs : null;
  if (
    item.protocol !== BINARY_POINT_CLOUD_PROTOCOL ||
    item.jobId !== request.jobId ||
    item.requestSha256 !== expectedRequestHash ||
    item.sourceSha256 !== request.source.sha256 ||
    !sha(item.outputSha256) ||
    item.sourceCrs !== expectedSourceCrs ||
    provenance.providerId !== capabilities.providerId ||
    provenance.version !== capabilities.version ||
    provenance.license !== capabilities.license.name ||
    typeof provenance.completedAt !== "string" ||
    !Number.isFinite(Date.parse(provenance.completedAt))
  )
    throw new PointCloudImportError(
      "Binary point-cloud response binding or provenance is invalid",
    );
  if (
    !Number.isInteger(item.pointCount) ||
    (item.pointCount as number) < 1 ||
    (item.pointCount as number) > request.selection.maximumPoints ||
    !Array.isArray(item.positions) ||
    item.positions.length !== item.pointCount ||
    !item.positions.every(coordinate) ||
    !coordinate(bounds.minimum) ||
    !coordinate(bounds.maximum) ||
    !Array.isArray(provenance.diagnostics) ||
    provenance.diagnostics.length > BINARY_POINT_CLOUD_LIMITS.diagnostics ||
    !provenance.diagnostics.every(
      (entry) =>
        typeof entry === "string" &&
        entry.length <= BINARY_POINT_CLOUD_LIMITS.diagnosticLength,
    )
  )
    throw new PointCloudImportError(
      "Binary point-cloud output is malformed or exceeds bounds",
    );
  const calculatedBounds = boundsOf(
    (item.positions as Array<[number, number, number]>).flat(),
  );
  if (
    JSON.stringify(calculatedBounds) !== JSON.stringify(bounds) ||
    item.outputSha256 !== (await sha256Canonical(item.positions))
  )
    throw new PointCloudImportError(
      "Binary point-cloud output hash or bounds is invalid",
    );
  return value as BinaryPointCloudResponse;
}

function boundsOf(positions: number[]): { minimum: Vec3; maximum: Vec3 } {
  const minimum = positions.slice(0, 3) as Vec3;
  const maximum = [...minimum] as Vec3;
  for (let index = 3; index < positions.length; index += 3)
    for (let axis = 0; axis < 3; axis += 1) {
      minimum[axis] = Math.min(minimum[axis], positions[index + axis]);
      maximum[axis] = Math.max(maximum[axis], positions[index + axis]);
    }
  return { minimum, maximum };
}
