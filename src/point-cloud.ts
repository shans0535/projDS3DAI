import type { PointCloudDataset, TerrainPoint, Vec3 } from "./model";

export const MAX_POINT_CLOUD_FILE_BYTES = 25 * 1024 * 1024;
export const MAX_POINT_CLOUD_POINTS = 500_000;
export const MAX_POINT_CLOUD_COORDINATE = 10_000_000;

export const resetPointCloudTranslation = (): Vec3 => [0, 0, 0];

export const centerPointCloudXZ = (
  dataset: Pick<PointCloudDataset, "bounds" | "translation">,
): Vec3 => [
  -(dataset.bounds.minimum[0] + dataset.bounds.maximum[0]) / 2,
  dataset.translation[1],
  -(dataset.bounds.minimum[2] + dataset.bounds.maximum[2]) / 2,
];

export const alignPointCloudMinimumToElevation = (
  dataset: Pick<PointCloudDataset, "bounds" | "translation">,
  elevation: number,
): Vec3 => [
  dataset.translation[0],
  elevation - dataset.bounds.minimum[1],
  dataset.translation[2],
];

export const DEFAULT_TERRAIN_GRID_SIZE = 2;
export const MAX_TERRAIN_GRID_SIZE = 10_000;
export const MAX_EXTRACTED_TERRAIN_POINTS = 25_000;
export const MIN_TERRAIN_SOURCE_POINTS = 3;
const LOW_SURFACE_QUANTILE = 0.2;

export type TerrainExtractionResult = {
  points: TerrainPoint[];
  sampledPointCount: number;
  occupiedBinCount: number;
  gridSize: number;
};

export class PointCloudTerrainError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PointCloudTerrainError";
  }
}

export function extractTerrainPoints(
  dataset: Pick<
    PointCloudDataset,
    "id" | "positions" | "pointCount" | "translation"
  >,
  gridSize = DEFAULT_TERRAIN_GRID_SIZE,
): TerrainExtractionResult {
  if (
    !Number.isFinite(gridSize) ||
    gridSize <= 0 ||
    gridSize > MAX_TERRAIN_GRID_SIZE
  )
    throw new PointCloudTerrainError(
      `Grid size must be finite and between 0 and ${MAX_TERRAIN_GRID_SIZE}`,
    );
  if (
    !Number.isInteger(dataset.pointCount) ||
    dataset.pointCount < MIN_TERRAIN_SOURCE_POINTS ||
    dataset.pointCount > MAX_POINT_CLOUD_POINTS ||
    dataset.positions.length !== dataset.pointCount * 3
  )
    throw new PointCloudTerrainError(
      `At least ${MIN_TERRAIN_SOURCE_POINTS} valid source points are required`,
    );
  if (
    dataset.translation.length !== 3 ||
    dataset.translation.some(
      (value) =>
        !Number.isFinite(value) || Math.abs(value) > MAX_POINT_CLOUD_COORDINATE,
    ) ||
    dataset.positions.some(
      (value) =>
        !Number.isFinite(value) || Math.abs(value) > MAX_POINT_CLOUD_COORDINATE,
    )
  )
    throw new PointCloudTerrainError(
      "Source coordinates and translation must be finite and within limits",
    );

  const bins = new Map<
    string,
    {
      xIndex: number;
      zIndex: number;
      elevations: number[];
      xTotal: number;
      zTotal: number;
    }
  >();
  for (let offset = 0; offset < dataset.positions.length; offset += 3) {
    const x = dataset.positions[offset] + dataset.translation[0];
    const y = dataset.positions[offset + 1] + dataset.translation[1];
    const z = dataset.positions[offset + 2] + dataset.translation[2];
    if (
      [x, y, z].some(
        (value) =>
          !Number.isFinite(value) ||
          Math.abs(value) > MAX_POINT_CLOUD_COORDINATE,
      )
    )
      throw new PointCloudTerrainError(
        "Translated coordinates exceed supported limits",
      );
    const xIndex = Math.floor(x / gridSize);
    const zIndex = Math.floor(z / gridSize);
    const key = `${xIndex}:${zIndex}`;
    const bin = bins.get(key) ?? {
      xIndex,
      zIndex,
      elevations: [],
      xTotal: 0,
      zTotal: 0,
    };
    bin.elevations.push(y);
    bin.xTotal += x;
    bin.zTotal += z;
    bins.set(key, bin);
    if (bins.size > MAX_EXTRACTED_TERRAIN_POINTS)
      throw new PointCloudTerrainError(
        `Terrain output exceeds ${MAX_EXTRACTED_TERRAIN_POINTS} occupied bins`,
      );
  }
  if (bins.size < MIN_TERRAIN_SOURCE_POINTS)
    throw new PointCloudTerrainError(
      `At least ${MIN_TERRAIN_SOURCE_POINTS} occupied terrain bins are required`,
    );

  const ordered = [...bins.values()].sort(
    (left, right) => left.xIndex - right.xIndex || left.zIndex - right.zIndex,
  );
  const points = ordered.map((bin) => {
    bin.elevations.sort((left, right) => left - right);
    const quantileIndex = Math.floor(
      (bin.elevations.length - 1) * LOW_SURFACE_QUANTILE,
    );
    return {
      id: `terrain-${dataset.id}-${bin.xIndex}-${bin.zIndex}`,
      position: [
        bin.xTotal / bin.elevations.length,
        bin.elevations[quantileIndex],
        bin.zTotal / bin.elevations.length,
      ] as Vec3,
    };
  });
  return {
    points,
    sampledPointCount: dataset.pointCount,
    occupiedBinCount: bins.size,
    gridSize,
  };
}

export class PointCloudImportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PointCloudImportError";
  }
}

const finiteCoordinate = (value: string, line: number) => {
  if (!value.trim())
    throw new PointCloudImportError(`Missing coordinate at line ${line}`);
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || Math.abs(parsed) > MAX_POINT_CLOUD_COORDINATE)
    throw new PointCloudImportError(
      `Invalid or out-of-range coordinate at line ${line}`,
    );
  return parsed;
};

const dataset = (
  name: string,
  format: PointCloudDataset["format"],
  positions: number[],
): PointCloudDataset => {
  if (!positions.length)
    throw new PointCloudImportError("Point-cloud file contains no points");
  const count = positions.length / 3;
  if (count > MAX_POINT_CLOUD_POINTS)
    throw new PointCloudImportError(
      `Point count exceeds ${MAX_POINT_CLOUD_POINTS}`,
    );
  const minimum: Vec3 = [positions[0], positions[1], positions[2]];
  const maximum: Vec3 = [...minimum];
  for (let index = 3; index < positions.length; index += 3) {
    for (let axis = 0; axis < 3; axis += 1) {
      minimum[axis] = Math.min(minimum[axis], positions[index + axis]);
      maximum[axis] = Math.max(maximum[axis], positions[index + axis]);
    }
  }
  return {
    id: crypto.randomUUID(),
    name,
    sourceName: name,
    format,
    importedAt: new Date().toISOString(),
    visible: true,
    translation: [0, 0, 0],
    pointCount: count,
    positions,
    bounds: { minimum, maximum },
  };
};

const parseDelimited = (text: string, name: string): PointCloudDataset => {
  const lines = text.split(/\r?\n/);
  const positions: number[] = [];
  let format: "xyz" | "csv" | undefined;
  let columns: [number, number, number] = [0, 1, 2];
  let sawData = false;
  for (let index = 0; index < lines.length; index += 1) {
    const value = lines[index].trim();
    if (!value || value.startsWith("#") || value.startsWith("//")) continue;
    const csv = value.includes(",");
    const fields = csv
      ? value.split(",").map((field) => field.trim())
      : value.split(/\s+/);
    if (!format) format = csv ? "csv" : "xyz";
    if ((format === "csv") !== csv)
      throw new PointCloudImportError(
        `Mixed point delimiters at line ${index + 1}`,
      );
    if (
      !sawData &&
      fields.some((field) => !field.trim() || !Number.isFinite(Number(field)))
    ) {
      if (format !== "csv")
        throw new PointCloudImportError("XYZ headers are not supported");
      const header = fields.map((field) => field.toLowerCase());
      columns = [header.indexOf("x"), header.indexOf("y"), header.indexOf("z")];
      if (columns.some((column) => column < 0) || new Set(columns).size !== 3)
        throw new PointCloudImportError(
          "CSV header must contain unique x, y, and z columns",
        );
      sawData = true;
      continue;
    }
    if (fields.length < 3 || columns.some((column) => column >= fields.length))
      throw new PointCloudImportError(
        `Expected x, y, and z at line ${index + 1}`,
      );
    positions.push(
      ...columns.map((column) => finiteCoordinate(fields[column], index + 1)),
    );
    sawData = true;
    if (positions.length / 3 > MAX_POINT_CLOUD_POINTS)
      throw new PointCloudImportError(
        `Point count exceeds ${MAX_POINT_CLOUD_POINTS}`,
      );
  }
  return dataset(name, format ?? "xyz", positions);
};

const parsePly = (text: string, name: string): PointCloudDataset => {
  const lines = text.split(/\r?\n/);
  if (lines[0]?.trim() !== "ply")
    throw new PointCloudImportError("Invalid PLY signature");
  let vertexCount: number | undefined;
  let sawFormat = false;
  let currentElement = "";
  const vertexProperties: string[] = [];
  let headerEnd = -1;
  for (let index = 1; index < lines.length; index += 1) {
    const line = lines[index].trim();
    if (line === "end_header") {
      headerEnd = index;
      break;
    }
    if (!line || line.startsWith("comment ") || line.startsWith("obj_info "))
      continue;
    const tokens = line.split(/\s+/);
    if (tokens[0] === "format") {
      if (
        sawFormat ||
        tokens.length !== 3 ||
        tokens[1] !== "ascii" ||
        tokens[2] !== "1.0"
      )
        throw new PointCloudImportError("Only ASCII PLY 1.0 is supported");
      sawFormat = true;
    } else if (tokens[0] === "element") {
      if (tokens.length !== 3 || !/^\d+$/.test(tokens[2]))
        throw new PointCloudImportError("Malformed PLY element declaration");
      currentElement = tokens[1];
      const count = Number(tokens[2]);
      if (currentElement === "vertex") vertexCount = count;
      else if (count !== 0)
        throw new PointCloudImportError(
          `Unsupported non-empty PLY element ${currentElement}`,
        );
    } else if (tokens[0] === "property") {
      if (tokens.length !== 3 || tokens[1] === "list")
        throw new PointCloudImportError(
          "Only scalar PLY vertex properties are supported",
        );
      if (currentElement === "vertex") vertexProperties.push(tokens[2]);
    } else if (tokens[0] !== "format") {
      throw new PointCloudImportError(
        `Unsupported PLY header directive ${tokens[0]}`,
      );
    }
  }
  if (headerEnd < 0 || !sawFormat || vertexCount === undefined)
    throw new PointCloudImportError("PLY header is incomplete");
  if (vertexCount <= 0 || vertexCount > MAX_POINT_CLOUD_POINTS)
    throw new PointCloudImportError(
      `PLY vertex count must be between 1 and ${MAX_POINT_CLOUD_POINTS}`,
    );
  const columns = [
    vertexProperties.indexOf("x"),
    vertexProperties.indexOf("y"),
    vertexProperties.indexOf("z"),
  ];
  if (columns.some((column) => column < 0) || new Set(columns).size !== 3)
    throw new PointCloudImportError(
      "PLY vertex properties must include unique x, y, and z",
    );
  const positions: number[] = [];
  for (let offset = 0; offset < vertexCount; offset += 1) {
    const lineNumber = headerEnd + offset + 2;
    const fields = lines[headerEnd + 1 + offset]?.trim().split(/\s+/) ?? [];
    if (fields.length !== vertexProperties.length)
      throw new PointCloudImportError(
        `Malformed PLY vertex at line ${lineNumber}`,
      );
    positions.push(
      ...columns.map((column) => finiteCoordinate(fields[column], lineNumber)),
    );
  }
  if (lines.slice(headerEnd + 1 + vertexCount).some((line) => line.trim()))
    throw new PointCloudImportError("Unexpected data after PLY vertices");
  return dataset(name, "ply", positions);
};

export function parsePointCloud(
  text: string,
  name: string,
  fileSize = new TextEncoder().encode(text).byteLength,
): PointCloudDataset {
  if (
    !Number.isSafeInteger(fileSize) ||
    fileSize <= 0 ||
    fileSize > MAX_POINT_CLOUD_FILE_BYTES
  )
    throw new PointCloudImportError(
      `File size must be between 1 byte and ${MAX_POINT_CLOUD_FILE_BYTES} bytes`,
    );
  if (!name.trim())
    throw new PointCloudImportError("Source file name is required");
  return text.trimStart().startsWith("ply\n") ||
    text.trimStart().startsWith("ply\r\n")
    ? parsePly(text.trimStart(), name)
    : parseDelimited(text, name);
}

export const MAX_ICP_SAMPLE_POINTS = 4_096;
export const MAX_ICP_ITERATIONS = 100;
export const MAX_ICP_CORRESPONDENCE_DISTANCE = 1_000_000;
export const MIN_ICP_INLIERS = 3;

export type IcpTransform = {
  rotation: [Vec3, Vec3, Vec3];
  translation: Vec3;
};

export type IcpOptions = {
  mode?: "xz" | "3d";
  maxSamplePoints?: number;
  maxIterations?: number;
  maxCorrespondenceDistance?: number;
  trimFraction?: number;
  rmsTolerance?: number;
  transformTolerance?: number;
};

export type IcpState =
  | "converged"
  | "max-iterations"
  | "insufficient-inliers"
  | "degenerate"
  | "diverged";

export type IcpResult = {
  state: IcpState;
  converged: boolean;
  transform: IcpTransform;
  rmsHistory: number[];
  inlierRatio: number;
  confidence: number;
  iterations: number;
  sampledSourcePointCount: number;
  sampledTargetPointCount: number;
};

export type PointCloudIcpPreview = IcpResult & {
  algorithm: "deterministic-point-to-point-icp-v1";
  sourceDatasetId: string;
  targetDatasetId: string;
  sourceRevision: string;
  targetRevision: string;
  mode: "xz" | "3d";
};

export class PointCloudRegistrationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PointCloudRegistrationError";
  }
}

const IDENTITY_TRANSFORM: IcpTransform = {
  rotation: [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ],
  translation: [0, 0, 0],
};

const transformPoint = (point: Vec3, transform: IcpTransform): Vec3 => [
  transform.rotation[0][0] * point[0] +
    transform.rotation[0][1] * point[1] +
    transform.rotation[0][2] * point[2] +
    transform.translation[0],
  transform.rotation[1][0] * point[0] +
    transform.rotation[1][1] * point[1] +
    transform.rotation[1][2] * point[2] +
    transform.translation[1],
  transform.rotation[2][0] * point[0] +
    transform.rotation[2][1] * point[1] +
    transform.rotation[2][2] * point[2] +
    transform.translation[2],
];

const composeTransforms = (
  next: IcpTransform,
  current: IcpTransform,
): IcpTransform => {
  const rotation = [0, 1, 2].map(
    (row) =>
      [0, 1, 2].map(
        (column) =>
          next.rotation[row][0] * current.rotation[0][column] +
          next.rotation[row][1] * current.rotation[1][column] +
          next.rotation[row][2] * current.rotation[2][column],
      ) as Vec3,
  ) as [Vec3, Vec3, Vec3];
  return { rotation, translation: transformPoint(current.translation, next) };
};

const validateIcpDataset = (
  value: Pick<PointCloudDataset, "pointCount" | "positions">,
) => {
  if (
    !Number.isInteger(value.pointCount) ||
    value.pointCount < MIN_ICP_INLIERS ||
    value.pointCount > MAX_POINT_CLOUD_POINTS ||
    value.positions.length !== value.pointCount * 3
  )
    throw new PointCloudRegistrationError(
      "ICP datasets must contain a valid bounded point array",
    );
  if (
    value.positions.some(
      (coordinate) =>
        !Number.isFinite(coordinate) ||
        Math.abs(coordinate) > MAX_POINT_CLOUD_COORDINATE,
    )
  )
    throw new PointCloudRegistrationError(
      "ICP coordinates must be finite and within limits",
    );
};

const samplePoints = (
  positions: number[],
  pointCount: number,
  limit: number,
): Vec3[] => {
  const count = Math.min(pointCount, limit);
  const points: Vec3[] = [];
  for (let sample = 0; sample < count; sample += 1) {
    const index = Math.floor((sample * pointCount) / count) * 3;
    points.push([positions[index], positions[index + 1], positions[index + 2]]);
  }
  return points;
};

const centroid = (points: Vec3[]): Vec3 => {
  const total: Vec3 = [0, 0, 0];
  for (const point of points)
    for (let axis = 0; axis < 3; axis += 1) total[axis] += point[axis];
  return total.map((value) => value / points.length) as Vec3;
};

const degenerate = (points: Vec3[], mode: "xz" | "3d") => {
  const center = centroid(points);
  let xx = 0,
    yy = 0,
    zz = 0,
    xy = 0,
    xz = 0,
    yz = 0;
  for (const point of points) {
    const x = point[0] - center[0],
      y = point[1] - center[1],
      z = point[2] - center[2];
    xx += x * x;
    yy += y * y;
    zz += z * z;
    xy += x * y;
    xz += x * z;
    yz += y * z;
  }
  const scale = xx + yy + zz;
  if (scale <= 1e-18) return true;
  if (mode === "xz") return xx * zz - xz * xz <= scale * scale * 1e-12;
  const determinant =
    xx * (yy * zz - yz * yz) -
    xy * (xy * zz - xz * yz) +
    xz * (xy * yz - xz * yy);
  return determinant <= scale * scale * scale * 1e-12;
};

const solveXz = (source: Vec3[], target: Vec3[]): IcpTransform => {
  const a = centroid(source),
    b = centroid(target);
  let dot = 0,
    cross = 0;
  for (let index = 0; index < source.length; index += 1) {
    const sx = source[index][0] - a[0],
      sz = source[index][2] - a[2];
    const tx = target[index][0] - b[0],
      tz = target[index][2] - b[2];
    dot += sx * tx + sz * tz;
    cross += sx * tz - sz * tx;
  }
  const angle = Math.atan2(cross, dot),
    cosine = Math.cos(angle),
    sine = Math.sin(angle);
  const rotation: [Vec3, Vec3, Vec3] = [
    [cosine, 0, -sine],
    [0, 1, 0],
    [sine, 0, cosine],
  ];
  return {
    rotation,
    translation: [
      b[0] - cosine * a[0] + sine * a[2],
      b[1] - a[1],
      b[2] - sine * a[0] - cosine * a[2],
    ],
  };
};

const solve3d = (source: Vec3[], target: Vec3[]): IcpTransform => {
  const a = centroid(source),
    b = centroid(target);
  const h = Array.from({ length: 3 }, () => [0, 0, 0]);
  for (let index = 0; index < source.length; index += 1)
    for (let row = 0; row < 3; row += 1)
      for (let column = 0; column < 3; column += 1)
        h[row][column] +=
          (source[index][row] - a[row]) * (target[index][column] - b[column]);
  const trace = h[0][0] + h[1][1] + h[2][2];
  const n = [
    [trace, h[1][2] - h[2][1], h[2][0] - h[0][2], h[0][1] - h[1][0]],
    [
      h[1][2] - h[2][1],
      h[0][0] - h[1][1] - h[2][2],
      h[0][1] + h[1][0],
      h[0][2] + h[2][0],
    ],
    [
      h[2][0] - h[0][2],
      h[0][1] + h[1][0],
      -h[0][0] + h[1][1] - h[2][2],
      h[1][2] + h[2][1],
    ],
    [
      h[0][1] - h[1][0],
      h[0][2] + h[2][0],
      h[1][2] + h[2][1],
      -h[0][0] - h[1][1] + h[2][2],
    ],
  ];
  let q = [1, 0, 0, 0];
  for (let iteration = 0; iteration < 64; iteration += 1) {
    const next = n.map((row) =>
      row.reduce((sum, value, index) => sum + value * q[index], 0),
    );
    const length = Math.hypot(...next);
    if (length <= 1e-20) break;
    q = next.map((value) => value / length);
  }
  const [w, x, y, z] = q;
  const rotation: [Vec3, Vec3, Vec3] = [
    [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
    [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
    [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
  ];
  const rotated = transformPoint(a, { rotation, translation: [0, 0, 0] });
  return {
    rotation,
    translation: [b[0] - rotated[0], b[1] - rotated[1], b[2] - rotated[2]],
  };
};

export function runRigidIcp(
  sourceDataset: Pick<PointCloudDataset, "pointCount" | "positions">,
  targetDataset: Pick<PointCloudDataset, "pointCount" | "positions">,
  options: IcpOptions = {},
): IcpResult {
  validateIcpDataset(sourceDataset);
  validateIcpDataset(targetDataset);
  const mode = options.mode ?? "xz";
  const sampleLimit = options.maxSamplePoints ?? 1_024;
  const maxIterations = options.maxIterations ?? 40;
  const maxDistance =
    options.maxCorrespondenceDistance ?? MAX_ICP_CORRESPONDENCE_DISTANCE;
  const trimFraction = options.trimFraction ?? 0.8;
  const rmsTolerance = options.rmsTolerance ?? 1e-7;
  const transformTolerance = options.transformTolerance ?? 1e-7;
  if (
    !Number.isInteger(sampleLimit) ||
    sampleLimit < MIN_ICP_INLIERS ||
    sampleLimit > MAX_ICP_SAMPLE_POINTS ||
    !Number.isInteger(maxIterations) ||
    maxIterations < 1 ||
    maxIterations > MAX_ICP_ITERATIONS ||
    !Number.isFinite(maxDistance) ||
    maxDistance <= 0 ||
    maxDistance > MAX_ICP_CORRESPONDENCE_DISTANCE ||
    !Number.isFinite(trimFraction) ||
    trimFraction < 0.5 ||
    trimFraction > 1 ||
    !Number.isFinite(rmsTolerance) ||
    rmsTolerance < 0 ||
    !Number.isFinite(transformTolerance) ||
    transformTolerance < 0
  )
    throw new PointCloudRegistrationError(
      "ICP options are outside deterministic safety limits",
    );
  const source = samplePoints(
    sourceDataset.positions,
    sourceDataset.pointCount,
    sampleLimit,
  );
  const target = samplePoints(
    targetDataset.positions,
    targetDataset.pointCount,
    sampleLimit,
  );
  const empty = (state: IcpState): IcpResult => ({
    state,
    converged: false,
    transform: structuredClone(IDENTITY_TRANSFORM),
    rmsHistory: [],
    inlierRatio: 0,
    confidence: 0,
    iterations: 0,
    sampledSourcePointCount: source.length,
    sampledTargetPointCount: target.length,
  });
  if (degenerate(source, mode) || degenerate(target, mode))
    return empty("degenerate");
  let transform = structuredClone(IDENTITY_TRANSFORM),
    previous = Number.POSITIVE_INFINITY,
    inlierRatio = 0;
  const rmsHistory: number[] = [];
  for (let iteration = 0; iteration < maxIterations; iteration += 1) {
    const pairs = source
      .map((point, sourceIndex) => {
        const transformed = transformPoint(point, transform);
        let targetIndex = 0,
          distanceSquared = Number.POSITIVE_INFINITY;
        for (let index = 0; index < target.length; index += 1) {
          const dx = transformed[0] - target[index][0],
            dy = transformed[1] - target[index][1],
            dz = transformed[2] - target[index][2];
          const candidate =
            mode === "xz" ? dx * dx + dz * dz : dx * dx + dy * dy + dz * dz;
          if (candidate < distanceSquared) {
            distanceSquared = candidate;
            targetIndex = index;
          }
        }
        return { sourceIndex, targetIndex, distanceSquared, transformed };
      })
      .filter((pair) => pair.distanceSquared <= maxDistance * maxDistance)
      .sort(
        (left, right) =>
          left.distanceSquared - right.distanceSquared ||
          left.sourceIndex - right.sourceIndex ||
          left.targetIndex - right.targetIndex,
      );
    const keep = Math.min(
      pairs.length,
      Math.max(MIN_ICP_INLIERS, Math.floor(pairs.length * trimFraction)),
    );
    if (keep < MIN_ICP_INLIERS)
      return {
        ...empty("insufficient-inliers"),
        transform,
        rmsHistory,
        iterations: iteration,
        inlierRatio,
      };
    const inliers = pairs.slice(0, keep);
    inlierRatio = keep / source.length;
    const increment =
      mode === "xz"
        ? solveXz(
            inliers.map((pair) => pair.transformed),
            inliers.map((pair) => target[pair.targetIndex]),
          )
        : solve3d(
            inliers.map((pair) => pair.transformed),
            inliers.map((pair) => target[pair.targetIndex]),
          );
    transform = composeTransforms(increment, transform);
    const rms = Math.sqrt(
      inliers.reduce((sum, pair) => {
        const aligned = transformPoint(source[pair.sourceIndex], transform),
          match = target[pair.targetIndex];
        const dx = aligned[0] - match[0],
          dy = aligned[1] - match[1],
          dz = aligned[2] - match[2];
        return (
          sum +
          (mode === "xz" ? dx * dx + dz * dz : dx * dx + dy * dy + dz * dz)
        );
      }, 0) / keep,
    );
    if (!Number.isFinite(rms) || rms > MAX_POINT_CLOUD_COORDINATE)
      return {
        ...empty("diverged"),
        transform,
        rmsHistory,
        iterations: iteration + 1,
        inlierRatio,
      };
    rmsHistory.push(rms);
    const angleStep = Math.acos(
      Math.max(
        -1,
        Math.min(
          1,
          (increment.rotation[0][0] +
            increment.rotation[1][1] +
            increment.rotation[2][2] -
            1) /
            2,
        ),
      ),
    );
    const motion = Math.hypot(...increment.translation) + angleStep;
    if (
      Math.abs(previous - rms) <= rmsTolerance &&
      motion <= transformTolerance
    ) {
      const confidence = Math.max(
        0,
        Math.min(
          1,
          inlierRatio * (1 / (1 + rms / Math.max(maxDistance, 1e-12))),
        ),
      );
      return {
        state: "converged",
        converged: true,
        transform,
        rmsHistory,
        inlierRatio,
        confidence,
        iterations: iteration + 1,
        sampledSourcePointCount: source.length,
        sampledTargetPointCount: target.length,
      };
    }
    previous = rms;
  }
  return {
    state: "max-iterations",
    converged: false,
    transform,
    rmsHistory,
    inlierRatio,
    confidence: 0,
    iterations: maxIterations,
    sampledSourcePointCount: source.length,
    sampledTargetPointCount: target.length,
  };
}

export function pointCloudDatasetRevision(
  dataset: Pick<
    PointCloudDataset,
    | "id"
    | "importedAt"
    | "pointCount"
    | "positions"
    | "translation"
    | "registration"
  >,
): string {
  let hash = 2166136261;
  const registration = dataset.registration;
  const input = `${dataset.id}\u0000${dataset.importedAt}\u0000${dataset.pointCount}\u0000${dataset.positions.join(",")}\u0000${dataset.translation.join(",")}\u0000${registration?.method ?? "manual"}\u0000${registration?.rotationY ?? 0}\u0000${registration?.scale ?? 1}`;
  for (let index = 0; index < input.length; index += 1)
    hash = Math.imul(hash ^ input.charCodeAt(index), 16777619) >>> 0;
  return `pc-${hash.toString(16).padStart(8, "0")}`;
}

const currentDatasetTransform = (dataset: PointCloudDataset): IcpTransform => {
  if (dataset.registration && dataset.registration.scale !== 1)
    throw new PointCloudRegistrationError(
      "Automatic rigid ICP cannot compose a scaled dataset transform",
    );
  const angle = ((dataset.registration?.rotationY ?? 0) * Math.PI) / 180;
  const cosine = Math.cos(angle),
    sine = Math.sin(angle);
  return {
    rotation: [
      [cosine, 0, -sine],
      [0, 1, 0],
      [sine, 0, cosine],
    ],
    translation: [...dataset.translation],
  };
};

const transformedDataset = (
  dataset: PointCloudDataset,
): Pick<PointCloudDataset, "pointCount" | "positions"> => {
  const transform = currentDatasetTransform(dataset);
  const positions: number[] = [];
  for (let offset = 0; offset < dataset.positions.length; offset += 3)
    positions.push(
      ...transformPoint(
        dataset.positions.slice(offset, offset + 3) as Vec3,
        transform,
      ),
    );
  return { pointCount: dataset.pointCount, positions };
};

export function previewPointCloudIcp(
  source: PointCloudDataset,
  target: PointCloudDataset,
  options: IcpOptions = {},
): PointCloudIcpPreview {
  const mode = options.mode ?? "xz";
  return {
    ...runRigidIcp(
      transformedDataset(source),
      transformedDataset(target),
      options,
    ),
    algorithm: "deterministic-point-to-point-icp-v1",
    sourceDatasetId: source.id,
    targetDatasetId: target.id,
    sourceRevision: pointCloudDatasetRevision(source),
    targetRevision: pointCloudDatasetRevision(target),
    mode,
  };
}

export function applyPointCloudIcpPreview(
  source: PointCloudDataset,
  target: PointCloudDataset,
  preview: PointCloudIcpPreview,
  provenanceSource = "Automatic deterministic ICP",
): PointCloudDataset {
  if (!preview.converged)
    throw new PointCloudRegistrationError(
      `Cannot apply ICP result in ${preview.state} state`,
    );
  if (preview.mode !== "xz")
    throw new PointCloudRegistrationError(
      "Only XZ yaw ICP transforms can be persisted by the current renderer",
    );
  if (
    preview.sourceDatasetId !== source.id ||
    preview.targetDatasetId !== target.id ||
    preview.sourceRevision !== pointCloudDatasetRevision(source) ||
    preview.targetRevision !== pointCloudDatasetRevision(target)
  )
    throw new PointCloudRegistrationError(
      "ICP preview is stale because a bound dataset changed",
    );
  const composed = composeTransforms(
    preview.transform,
    currentDatasetTransform(source),
  );
  const yaw =
    (Math.atan2(composed.rotation[2][0], composed.rotation[0][0]) * 180) /
    Math.PI;
  const registration = {
    method: "automatic-icp-rigid" as const,
    translation: [...composed.translation] as Vec3,
    rotationY: yaw,
    scale: 1,
    controlPointCount: preview.sampledSourcePointCount,
    rmsResidual: preview.rmsHistory[preview.rmsHistory.length - 1] ?? 0,
    confidence: preview.confidence,
    source: provenanceSource,
    automaticProvenance: {
      algorithm: preview.algorithm,
      sourceDatasetId: source.id,
      targetDatasetId: target.id,
      sourceRevision: preview.sourceRevision,
      targetRevision: preview.targetRevision,
      sampledSourcePointCount: preview.sampledSourcePointCount,
      sampledTargetPointCount: preview.sampledTargetPointCount,
      inlierRatio: preview.inlierRatio,
      iterations: preview.iterations,
      rmsHistory: [...preview.rmsHistory],
    },
  };
  return {
    ...source,
    translation: [...registration.translation],
    registration,
  };
}
