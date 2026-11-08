export const CRS_PROTOCOL_VERSION = 1 as const;
export const MAX_CRS_POINTS = 100_000;
export const MAX_CRS_GEOJSON_DEPTH = 16;
export const MAX_CRS_TIMEOUT_MS = 120_000;

export type AxisOrder = "xy" | "yx";
export type CrsUnit = "degree" | "metre" | "foot" | "us-survey-foot";
export type Position = [number, number] | [number, number, number];
export type AreaOfUse = {
  west: number;
  south: number;
  east: number;
  north: number;
};
export type CrsReference = {
  authority: string;
  code: string;
  axisOrder: AxisOrder;
  horizontalUnit: CrsUnit;
  areaOfUse: AreaOfUse;
  epoch?: number;
  verticalDatum?: string;
};
export type GridRequirement = { name: string; license: string; sha256: string };
export type GridManifestV1 = {
  schemaVersion: 1;
  grids: Array<GridRequirement & { available: boolean }>;
};
export type GeoJsonCoordinates = {
  type:
    | "Point"
    | "MultiPoint"
    | "LineString"
    | "MultiLineString"
    | "Polygon"
    | "MultiPolygon";
  coordinates: unknown;
};
export type CrsInput =
  | { kind: "points"; coordinates: Position[] }
  | { kind: "geojson"; geometry: GeoJsonCoordinates };
export type CrsTransformRequestV1 = {
  protocolVersion: 1;
  requestId: string;
  operation: "transform";
  source: CrsReference;
  target: CrsReference;
  input: CrsInput;
  grids?: GridRequirement[];
  limits: { maxPoints: number; timeoutMs: number; maxMemoryBytes: number };
  inputSha256: string;
  requestSha256: string;
};
export type CrsDiagnostic = {
  severity: "info" | "warning" | "error";
  code: string;
  message: string;
};
export type CrsTransformResponseV1 = {
  protocolVersion: 1;
  requestId: string;
  requestSha256: string;
  inputSha256: string;
  outputSha256: string;
  ok: true;
  output: CrsInput;
  operation: {
    id: string;
    description: string;
    accuracyMetres: number | null;
    ballpark: boolean;
    areaOfUse: AreaOfUse;
    grids: GridRequirement[];
  };
  diagnostics: CrsDiagnostic[];
  provenance: {
    engine: string;
    engineVersion: string;
    engineLicense: string;
    operationId: string;
    source: string;
    target: string;
  };
};
export type CrsEngineAdvertisementV1 = {
  protocolVersion: 1;
  engine: string;
  version: string;
  license: string;
  supportedAuthorities: string[];
  maxPoints: number;
  maxMemoryBytes: number;
  grids: GridManifestV1;
};
export interface CrsSidecarTransport {
  advertise(signal: AbortSignal): Promise<unknown>;
  transform(
    request: CrsTransformRequestV1,
    signal: AbortSignal,
  ): Promise<unknown>;
}
export type CrsAdapterOptions = {
  timeoutMs?: number;
  maxPoints?: number;
  maxMemoryBytes?: number;
  grids?: GridRequirement[];
  signal?: AbortSignal;
};

export class CrsSidecarError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "CrsSidecarError";
  }
}

const fail = (code: string, message: string): never => {
  throw new CrsSidecarError(code, message);
};
const object = (value: unknown, label: string): Record<string, unknown> => {
  if (!value || typeof value !== "object" || Array.isArray(value))
    fail("MALFORMED", `${label} must be an object`);
  return value as Record<string, unknown>;
};
const exactKeys = (
  value: Record<string, unknown>,
  allowed: string[],
  required: string[],
  label: string,
) => {
  for (const key of Object.keys(value))
    if (!allowed.includes(key))
      fail("MALFORMED", `${label} contains unsupported property ${key}`);
  for (const key of required)
    if (!(key in value)) fail("MALFORMED", `${label} is missing ${key}`);
};
const text = (value: unknown, label: string, max = 256): string => {
  if (
    typeof value !== "string" ||
    value.length < 1 ||
    value.length > max ||
    /[\u0000-\u001f\u007f]/.test(value)
  )
    fail("MALFORMED", `${label} is invalid`);
  return value as string;
};
const finite = (value: unknown, label: string): number => {
  if (typeof value !== "number" || !Number.isFinite(value))
    fail("NONFINITE", `${label} must be finite`);
  return value as number;
};
const integer = (
  value: unknown,
  label: string,
  minimum: number,
  maximum: number,
): number => {
  const result = finite(value, label);
  if (!Number.isInteger(result) || result < minimum || result > maximum)
    fail("RESOURCE_LIMIT", `${label} is outside supported bounds`);
  return result;
};
const sha = (value: unknown, label: string): string => {
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/.test(value))
    fail("MALFORMED", `${label} must be lowercase SHA-256`);
  return value as string;
};
const id = (value: unknown, label: string): string => {
  const result = text(value, label, 128);
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(result))
    fail("MALFORMED", `${label} is invalid`);
  return result;
};
const canonicalJson = (value: unknown): string => {
  if (value === null || typeof value === "boolean" || typeof value === "string")
    return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isFinite(value))
      fail("NONFINITE", "Hash input contains a non-finite number");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const record = object(value, "Hash input");
  return `{${Object.keys(record)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
    .join(",")}}`;
};
export async function sha256Canonical(value: unknown): Promise<string> {
  const bytes = new TextEncoder().encode(canonicalJson(value));
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

function validateArea(value: unknown, label: string): AreaOfUse {
  const area = object(value, label);
  exactKeys(
    area,
    ["west", "south", "east", "north"],
    ["west", "south", "east", "north"],
    label,
  );
  const result = {
    west: finite(area.west, `${label}.west`),
    south: finite(area.south, `${label}.south`),
    east: finite(area.east, `${label}.east`),
    north: finite(area.north, `${label}.north`),
  };
  if (result.west > result.east || result.south > result.north)
    fail("MALFORMED", `${label} has inverted bounds`);
  return result;
}
function validateReference(value: unknown, label: string): CrsReference {
  const item = object(value, label);
  exactKeys(
    item,
    [
      "authority",
      "code",
      "axisOrder",
      "horizontalUnit",
      "areaOfUse",
      "epoch",
      "verticalDatum",
    ],
    ["authority", "code", "axisOrder", "horizontalUnit", "areaOfUse"],
    label,
  );
  const authority = text(
    item.authority,
    `${label}.authority`,
    32,
  ).toUpperCase();
  if (!/^[A-Z][A-Z0-9_]*$/.test(authority))
    fail("MALFORMED", `${label}.authority is invalid`);
  const code = text(item.code, `${label}.code`, 64);
  if (!/^[A-Za-z0-9._-]+$/.test(code))
    fail("MALFORMED", `${label}.code is invalid`);
  if (item.axisOrder !== "xy" && item.axisOrder !== "yx")
    fail("MALFORMED", `${label}.axisOrder is invalid`);
  if (
    !["degree", "metre", "foot", "us-survey-foot"].includes(
      String(item.horizontalUnit),
    )
  )
    fail("MALFORMED", `${label}.horizontalUnit is invalid`);
  return {
    authority,
    code,
    axisOrder: item.axisOrder as AxisOrder,
    horizontalUnit: item.horizontalUnit as CrsUnit,
    areaOfUse: validateArea(item.areaOfUse, `${label}.areaOfUse`),
    ...(item.epoch === undefined
      ? {}
      : { epoch: finite(item.epoch, `${label}.epoch`) }),
    ...(item.verticalDatum === undefined
      ? {}
      : { verticalDatum: text(item.verticalDatum, `${label}.verticalDatum`) }),
  };
}
function validateGrid(value: unknown, label: string): GridRequirement {
  const grid = object(value, label);
  exactKeys(
    grid,
    ["name", "license", "sha256"],
    ["name", "license", "sha256"],
    label,
  );
  return {
    name: id(grid.name, `${label}.name`),
    license: text(grid.license, `${label}.license`),
    sha256: sha(grid.sha256, `${label}.sha256`),
  };
}
function position(value: unknown, label: string): Position {
  if (!Array.isArray(value) || (value.length !== 2 && value.length !== 3))
    fail("MALFORMED", `${label} must have two or three ordinates`);
  return (value as unknown[]).map((item, index) =>
    finite(item, `${label}[${index}]`),
  ) as Position;
}
const GEOJSON_DEPTH: Record<GeoJsonCoordinates["type"], number> = {
  Point: 0,
  MultiPoint: 1,
  LineString: 1,
  MultiLineString: 2,
  Polygon: 2,
  MultiPolygon: 3,
};
function coordinatesAtDepth(
  value: unknown,
  depth: number,
  label: string,
  output: Position[],
) {
  if (depth === 0) {
    output.push(position(value, label));
    return;
  }
  if (!Array.isArray(value) || value.length === 0)
    fail("MALFORMED", `${label} must be a non-empty coordinate array`);
  const children = value as unknown[];
  for (let index = 0; index < children.length; index += 1)
    coordinatesAtDepth(
      children[index],
      depth - 1,
      `${label}[${index}]`,
      output,
    );
}
function validateInput(value: unknown, maxPoints: number): CrsInput {
  const input = object(value, "input");
  if (input.kind === "points") {
    exactKeys(input, ["kind", "coordinates"], ["kind", "coordinates"], "input");
    if (!Array.isArray(input.coordinates) || input.coordinates.length === 0)
      fail("MALFORMED", "Point batch must be non-empty");
    if ((input.coordinates as unknown[]).length > maxPoints)
      fail("RESOURCE_LIMIT", "Point batch exceeds the configured bound");
    return {
      kind: "points",
      coordinates: (input.coordinates as unknown[]).map((item, index) =>
        position(item, `input.coordinates[${index}]`),
      ),
    };
  }
  if (input.kind !== "geojson")
    fail("UNSUPPORTED", "Unsupported CRS input kind");
  exactKeys(input, ["kind", "geometry"], ["kind", "geometry"], "input");
  const geometry = object(input.geometry, "input.geometry");
  exactKeys(
    geometry,
    ["type", "coordinates"],
    ["type", "coordinates"],
    "input.geometry",
  );
  if (typeof geometry.type !== "string" || !(geometry.type in GEOJSON_DEPTH))
    fail("UNSUPPORTED", "Unsupported GeoJSON geometry type");
  const found: Position[] = [];
  coordinatesAtDepth(
    geometry.coordinates,
    GEOJSON_DEPTH[geometry.type as GeoJsonCoordinates["type"]],
    "input.geometry.coordinates",
    found,
  );
  if (found.length > maxPoints)
    fail("RESOURCE_LIMIT", "GeoJSON exceeds the configured coordinate bound");
  return {
    kind: "geojson",
    geometry: {
      type: geometry.type as GeoJsonCoordinates["type"],
      coordinates: geometry.coordinates,
    },
  };
}
function allPositions(input: CrsInput): Position[] {
  if (input.kind === "points") return input.coordinates;
  const result: Position[] = [];
  coordinatesAtDepth(
    input.geometry.coordinates,
    GEOJSON_DEPTH[input.geometry.type],
    "geometry.coordinates",
    result,
  );
  return result;
}
function assertArea(input: CrsInput, source: CrsReference) {
  for (const point of allPositions(input)) {
    const x = source.axisOrder === "xy" ? point[0] : point[1];
    const y = source.axisOrder === "xy" ? point[1] : point[0];
    if (
      x < source.areaOfUse.west ||
      x > source.areaOfUse.east ||
      y < source.areaOfUse.south ||
      y > source.areaOfUse.north
    )
      fail(
        "OUT_OF_AREA",
        "Input coordinate is outside the source CRS area of use",
      );
  }
}
function validateAdvertisement(value: unknown): CrsEngineAdvertisementV1 {
  const ad = object(value, "advertisement");
  exactKeys(
    ad,
    [
      "protocolVersion",
      "engine",
      "version",
      "license",
      "supportedAuthorities",
      "maxPoints",
      "maxMemoryBytes",
      "grids",
    ],
    [
      "protocolVersion",
      "engine",
      "version",
      "license",
      "supportedAuthorities",
      "maxPoints",
      "maxMemoryBytes",
      "grids",
    ],
    "advertisement",
  );
  if (ad.protocolVersion !== CRS_PROTOCOL_VERSION)
    fail("WRONG_REVISION", "Unsupported sidecar protocol version");
  if (
    !Array.isArray(ad.supportedAuthorities) ||
    ad.supportedAuthorities.length === 0 ||
    ad.supportedAuthorities.length > 32
  )
    fail("MALFORMED", "supportedAuthorities is invalid");
  const manifest = object(ad.grids, "grids");
  exactKeys(
    manifest,
    ["schemaVersion", "grids"],
    ["schemaVersion", "grids"],
    "grids",
  );
  if (
    manifest.schemaVersion !== 1 ||
    !Array.isArray(manifest.grids) ||
    manifest.grids.length > 256
  )
    fail("WRONG_REVISION", "Unsupported grid manifest");
  const grids = (manifest.grids as unknown[]).map((raw, index) => {
    const item = object(raw, `grids[${index}]`);
    exactKeys(
      item,
      ["name", "license", "sha256", "available"],
      ["name", "license", "sha256", "available"],
      `grids[${index}]`,
    );
    if (typeof item.available !== "boolean")
      fail("MALFORMED", `grids[${index}].available is invalid`);
    return {
      ...validateGrid(
        { name: item.name, license: item.license, sha256: item.sha256 },
        `grids[${index}]`,
      ),
      available: item.available as boolean,
    };
  });
  return {
    protocolVersion: 1,
    engine: text(ad.engine, "engine"),
    version: text(ad.version, "version"),
    license: text(ad.license, "license"),
    supportedAuthorities: (ad.supportedAuthorities as unknown[]).map(
      (item, index) =>
        text(item, `supportedAuthorities[${index}]`, 32).toUpperCase(),
    ),
    maxPoints: integer(ad.maxPoints, "maxPoints", 1, MAX_CRS_POINTS),
    maxMemoryBytes: integer(
      ad.maxMemoryBytes,
      "maxMemoryBytes",
      1,
      2_147_483_647,
    ),
    grids: { schemaVersion: 1, grids },
  };
}
function linkedSignal(timeoutMs: number, external?: AbortSignal) {
  const controller = new AbortController();
  const timeout = setTimeout(
    () =>
      controller.abort(new CrsSidecarError("TIMEOUT", "CRS sidecar timed out")),
    timeoutMs,
  );
  const abort = () =>
    controller.abort(new CrsSidecarError("CANCELLED", "CRS request cancelled"));
  external?.addEventListener("abort", abort, { once: true });
  return {
    signal: controller.signal,
    dispose: () => {
      clearTimeout(timeout);
      external?.removeEventListener("abort", abort);
    },
  };
}
async function executeBounded<T>(
  operation: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
  external?: AbortSignal,
): Promise<T> {
  if (external?.aborted) fail("CANCELLED", "CRS request cancelled");
  const linked = linkedSignal(timeoutMs, external);
  const aborted = new Promise<never>((_, reject) =>
    linked.signal.addEventListener(
      "abort",
      () =>
        reject(
          linked.signal.reason instanceof CrsSidecarError
            ? linked.signal.reason
            : new CrsSidecarError("CANCELLED", "CRS request cancelled"),
        ),
      { once: true },
    ),
  );
  try {
    return await Promise.race([operation(linked.signal), aborted]);
  } finally {
    linked.dispose();
  }
}

export async function transformWithCrsSidecar(
  transport: CrsSidecarTransport,
  sourceValue: CrsReference,
  targetValue: CrsReference,
  inputValue: CrsInput,
  options: CrsAdapterOptions = {},
): Promise<CrsTransformResponseV1> {
  const timeoutMs = integer(
    options.timeoutMs ?? 30_000,
    "timeoutMs",
    1,
    MAX_CRS_TIMEOUT_MS,
  );
  const requestedMax = integer(
    options.maxPoints ?? MAX_CRS_POINTS,
    "maxPoints",
    1,
    MAX_CRS_POINTS,
  );
  const requestedMemory = integer(
    options.maxMemoryBytes ?? 64 * 1024 * 1024,
    "maxMemoryBytes",
    1,
    2_147_483_647,
  );
  const source = validateReference(sourceValue, "source");
  const target = validateReference(targetValue, "target");
  const input = validateInput(inputValue, requestedMax);
  assertArea(input, source);
  const advertisement = validateAdvertisement(
    await executeBounded(
      (signal) => transport.advertise(signal),
      timeoutMs,
      options.signal,
    ),
  );
  if (
    !advertisement.supportedAuthorities.includes(source.authority) ||
    !advertisement.supportedAuthorities.includes(target.authority)
  )
    fail("UNSUPPORTED", "Sidecar does not support the requested CRS authority");
  const pointCount = allPositions(input).length;
  if (
    pointCount > advertisement.maxPoints ||
    requestedMemory > advertisement.maxMemoryBytes
  )
    fail("RESOURCE_LIMIT", "Request exceeds advertised sidecar resources");
  const grids = options.grids ?? [];
  for (const grid of grids) {
    const required = validateGrid(grid, "grid");
    const available = advertisement.grids.grids.find(
      (item) =>
        item.name === required.name &&
        item.sha256 === required.sha256 &&
        item.license === required.license,
    );
    if (!available?.available)
      fail("GRID_MISSING", `Required grid ${required.name} is unavailable`);
  }
  const inputSha256 = await sha256Canonical(input);
  const requestWithoutHash = {
    protocolVersion: 1 as const,
    requestId: globalThis.crypto.randomUUID(),
    operation: "transform" as const,
    source,
    target,
    input,
    ...(grids.length ? { grids } : {}),
    limits: {
      maxPoints: Math.min(requestedMax, advertisement.maxPoints),
      timeoutMs,
      maxMemoryBytes: requestedMemory,
    },
    inputSha256,
  };
  const request: CrsTransformRequestV1 = {
    ...requestWithoutHash,
    requestSha256: await sha256Canonical(requestWithoutHash),
  };
  const raw = await executeBounded(
    (signal) => transport.transform(request, signal),
    timeoutMs,
    options.signal,
  );
  const response = object(raw, "response");
  exactKeys(
    response,
    [
      "protocolVersion",
      "requestId",
      "requestSha256",
      "inputSha256",
      "outputSha256",
      "ok",
      "output",
      "operation",
      "diagnostics",
      "provenance",
    ],
    [
      "protocolVersion",
      "requestId",
      "requestSha256",
      "inputSha256",
      "outputSha256",
      "ok",
      "output",
      "operation",
      "diagnostics",
      "provenance",
    ],
    "response",
  );
  if (response.protocolVersion !== 1)
    fail("WRONG_REVISION", "Unsupported response protocol version");
  if (response.ok !== true)
    fail("MALFORMED", "Sidecar response is not successful");
  if (id(response.requestId, "response.requestId") !== request.requestId)
    fail("ID_MISMATCH", "Response request ID does not match");
  if (
    sha(response.requestSha256, "response.requestSha256") !==
      request.requestSha256 ||
    sha(response.inputSha256, "response.inputSha256") !== inputSha256
  )
    fail("HASH_MISMATCH", "Response request/input hash does not match");
  const output = validateInput(response.output, request.limits.maxPoints);
  if (
    allPositions(output).length !== pointCount ||
    output.kind !== input.kind ||
    (output.kind === "geojson" &&
      input.kind === "geojson" &&
      output.geometry.type !== input.geometry.type)
  )
    fail("MALFORMED", "Response output shape does not match input");
  if (
    (await sha256Canonical(output)) !==
    sha(response.outputSha256, "response.outputSha256")
  )
    fail("HASH_MISMATCH", "Response output hash does not match");
  const operation = object(response.operation, "response.operation");
  exactKeys(
    operation,
    ["id", "description", "accuracyMetres", "ballpark", "areaOfUse", "grids"],
    ["id", "description", "accuracyMetres", "ballpark", "areaOfUse", "grids"],
    "response.operation",
  );
  if (
    operation.accuracyMetres !== null &&
    finite(operation.accuracyMetres, "accuracyMetres") < 0
  )
    fail("MALFORMED", "accuracyMetres cannot be negative");
  if (
    typeof operation.ballpark !== "boolean" ||
    !Array.isArray(operation.grids) ||
    operation.grids.length > 256
  )
    fail("MALFORMED", "Operation metadata is invalid");
  const operationGrids = (operation.grids as unknown[]).map((grid, index) =>
    validateGrid(grid, `operation.grids[${index}]`),
  );
  for (const required of grids)
    if (
      !operationGrids.some(
        (used) =>
          used.name === required.name &&
          used.license === required.license &&
          used.sha256 === required.sha256,
      )
    )
      fail(
        "GRID_MISSING",
        `Operation did not use required grid ${required.name}`,
      );
  const diagnostics = response.diagnostics;
  if (!Array.isArray(diagnostics) || diagnostics.length > 128)
    fail("MALFORMED", "Diagnostics are invalid");
  const checkedDiagnostics = (diagnostics as unknown[]).map(
    (rawDiagnostic, index) => {
      const diagnostic = object(rawDiagnostic, `diagnostics[${index}]`);
      exactKeys(
        diagnostic,
        ["severity", "code", "message"],
        ["severity", "code", "message"],
        `diagnostics[${index}]`,
      );
      if (!["info", "warning", "error"].includes(String(diagnostic.severity)))
        fail("MALFORMED", "Diagnostic severity is invalid");
      return {
        severity: diagnostic.severity as CrsDiagnostic["severity"],
        code: id(diagnostic.code, "diagnostic.code"),
        message: text(diagnostic.message, "diagnostic.message", 1024),
      };
    },
  );
  if (checkedDiagnostics.some((item) => item.severity === "error"))
    fail("SIDECAR_DIAGNOSTIC", "Sidecar returned an error diagnostic");
  const provenance = object(response.provenance, "response.provenance");
  exactKeys(
    provenance,
    [
      "engine",
      "engineVersion",
      "engineLicense",
      "operationId",
      "source",
      "target",
    ],
    [
      "engine",
      "engineVersion",
      "engineLicense",
      "operationId",
      "source",
      "target",
    ],
    "response.provenance",
  );
  const operationId = id(operation.id, "operation.id");
  if (
    text(provenance.engine, "provenance.engine") !== advertisement.engine ||
    text(provenance.engineVersion, "provenance.engineVersion") !==
      advertisement.version ||
    text(provenance.engineLicense, "provenance.engineLicense") !==
      advertisement.license ||
    id(provenance.operationId, "provenance.operationId") !== operationId ||
    provenance.source !== `${source.authority}:${source.code}` ||
    provenance.target !== `${target.authority}:${target.code}`
  )
    fail(
      "PROVENANCE_MISMATCH",
      "Response provenance does not match the request or advertisement",
    );
  return {
    protocolVersion: 1,
    requestId: request.requestId,
    requestSha256: request.requestSha256,
    inputSha256,
    outputSha256: response.outputSha256 as string,
    ok: true,
    output,
    operation: {
      id: operationId,
      description: text(operation.description, "operation.description", 1024),
      accuracyMetres: operation.accuracyMetres as number | null,
      ballpark: operation.ballpark as boolean,
      areaOfUse: validateArea(operation.areaOfUse, "operation.areaOfUse"),
      grids: operationGrids,
    },
    diagnostics: checkedDiagnostics,
    provenance: {
      engine: advertisement.engine,
      engineVersion: advertisement.version,
      engineLicense: advertisement.license,
      operationId,
      source: provenance.source as string,
      target: provenance.target as string,
    },
  };
}
