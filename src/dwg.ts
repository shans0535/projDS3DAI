import type { DxfImport, DxfLine, DxfPoint, DxfText } from "./dxf";
import type { Vec3 } from "./model";

export const DWG_PROTOCOL = "formai.dwg-adapter/1" as const;
export const DWG_LIMITS = {
  entities: 100_000,
  layers: 10_000,
  blocks: 10_000,
  blockDepth: 16,
  pointsPerPolyline: 10_000,
  splineDegree: 10,
  meshFaces: 10_000,
  diagnostics: 1_000,
  hatchBoundaries: 10_000,
  outputLines: 1_000_000,
  textLength: 16_384,
  outputBytes: 64 * 1024 * 1024,
  timeoutMs: 60_000,
} as const;

export type DwgEntityKind =
  | "line"
  | "polyline"
  | "circle"
  | "arc"
  | "ellipse"
  | "spline"
  | "mesh"
  | "face"
  | "point"
  | "hatch"
  | "block"
  | "insert"
  | "text";
export type DwgLicenseState = "licensed" | "unlicensed" | "expired" | "unknown";
export type DwgCapabilities = {
  protocol: typeof DWG_PROTOCOL;
  providerId: string;
  adapterVersion: string;
  dwgVersions: string[];
  operations: Array<"import" | "export">;
  entities: DwgEntityKind[];
  license: { state: DwgLicenseState; message: string };
};
export type DwgPoint = [number, number, number];
export type DwgEntity =
  | { type: "line"; layer: string; start: DwgPoint; end: DwgPoint }
  | {
      type: "polyline";
      layer: string;
      points: DwgPoint[];
      closed: boolean;
      bulges?: number[];
    }
  | { type: "circle"; layer: string; center: DwgPoint; radius: number }
  | {
      type: "arc";
      layer: string;
      center: DwgPoint;
      radius: number;
      startDegrees: number;
      endDegrees: number;
    }
  | {
      type: "ellipse";
      layer: string;
      center: DwgPoint;
      majorAxis: DwgPoint;
      ratio: number;
      startParameter?: number;
      endParameter?: number;
    }
  | {
      type: "spline";
      layer: string;
      degree: number;
      controlPoints: DwgPoint[];
      knots: number[];
      weights?: number[];
      closed?: boolean;
    }
  | { type: "mesh"; layer: string; vertices: DwgPoint[]; faces: number[][] }
  | { type: "face"; layer: string; points: DwgPoint[] }
  | { type: "point"; layer: string; position: DwgPoint }
  | {
      type: "hatch";
      layer: string;
      boundaries: Array<{
        points: DwgPoint[];
        closed: boolean;
        bulges?: number[];
      }>;
    }
  | { type: "block"; layer: string; name: string; entities: DwgEntity[] }
  | {
      type: "insert";
      layer: string;
      block: string;
      position: DwgPoint;
      scale: DwgPoint;
      rotationDegrees: number;
    }
  | {
      type: "text";
      layer: string;
      position: DwgPoint;
      value: string;
      height: number;
    };
export type DwgInterchange = {
  protocol: typeof DWG_PROTOCOL;
  jobId: string;
  source: { path: string; sha256: string; dwgVersion: string };
  units:
    "unitless" | "inches" | "feet" | "millimeters" | "centimeters" | "meters";
  layers: Array<{ name: string; visible: boolean }>;
  entities: DwgEntity[];
  diagnostics: Array<{
    severity: "info" | "warning" | "error";
    code: string;
    message: string;
    entityIndex?: number;
  }>;
  provenance: {
    providerId: string;
    adapterVersion: string;
    completedAt: string;
    durationMs: number;
  };
  outputSha256: string;
};
export type DwgImportResult = DxfImport & {
  diagnostics: string[];
  provenance: DwgInterchange["provenance"] & {
    sourceSha256: string;
    outputSha256: string;
    dwgVersion: string;
  };
};

const UNIT_SCALE: Record<DwgInterchange["units"], number> = {
  unitless: 1,
  inches: 0.0254,
  feet: 0.3048,
  millimeters: 0.001,
  centimeters: 0.01,
  meters: 1,
};
const point = (value: unknown, label: string): DwgPoint => {
  if (
    !Array.isArray(value) ||
    value.length !== 3 ||
    !value.every((item) => typeof item === "number" && Number.isFinite(item))
  )
    throw new Error(`${label} must contain three finite coordinates`);
  return value as DwgPoint;
};
const boundedString = (value: unknown, label: string, max = 256) => {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.length > max ||
    /[\0\r\n]/.test(value)
  )
    throw new Error(`${label} is invalid`);
  return value;
};

export const validateDwgCapabilities = (
  value: DwgCapabilities,
): DwgCapabilities => {
  if (value?.protocol !== DWG_PROTOCOL)
    throw new Error("DWG adapter protocol is incompatible");
  boundedString(value.providerId, "providerId");
  boundedString(value.adapterVersion, "adapterVersion");
  if (
    !Array.isArray(value.operations) ||
    !value.operations.every(
      (operation) => operation === "import" || operation === "export",
    )
  )
    throw new Error("DWG adapter operations are invalid");
  if (
    !Array.isArray(value.entities) ||
    !value.entities.every((kind) =>
      [
        "line",
        "polyline",
        "circle",
        "arc",
        "ellipse",
        "spline",
        "mesh",
        "face",
        "point",
        "hatch",
        "block",
        "insert",
        "text",
      ].includes(kind),
    )
  )
    throw new Error("DWG adapter entity capabilities are invalid");
  if (
    !Array.isArray(value.dwgVersions) ||
    !value.dwgVersions.length ||
    value.dwgVersions.length > 64
  )
    throw new Error("DWG adapter versions are invalid");
  if (value.license?.state !== "licensed")
    throw new Error(
      `DWG adapter is not licensed (${value.license?.state ?? "unknown"})`,
    );
  return value;
};

export const validateDwgInterchange = (
  value: DwgInterchange,
  capabilities: DwgCapabilities,
  expectedJobId: string,
): DwgInterchange => {
  validateDwgCapabilities(capabilities);
  if (value?.protocol !== DWG_PROTOCOL || value.jobId !== expectedJobId)
    throw new Error("DWG adapter returned a stale or incompatible result");
  if (
    value.provenance?.providerId !== capabilities.providerId ||
    value.provenance?.adapterVersion !== capabilities.adapterVersion
  )
    throw new Error(
      "DWG adapter provenance does not match advertised capability",
    );
  if (!capabilities.dwgVersions.includes(value.source?.dwgVersion))
    throw new Error("DWG adapter returned a spoofed DWG version capability");
  if (
    !/^[a-f0-9]{64}$/.test(value.source?.sha256) ||
    !/^[a-f0-9]{64}$/.test(value.outputSha256)
  )
    throw new Error("DWG adapter hashes are invalid");
  if (!(value.units in UNIT_SCALE))
    throw new Error("DWG units are unsupported");
  if (
    !Array.isArray(value.layers) ||
    value.layers.length > DWG_LIMITS.layers ||
    !Array.isArray(value.entities) ||
    value.entities.length > DWG_LIMITS.entities ||
    !Array.isArray(value.diagnostics) ||
    value.diagnostics.length > DWG_LIMITS.diagnostics
  )
    throw new Error("DWG adapter output exceeds protocol bounds");
  value.layers.forEach((layer) => boundedString(layer.name, "layer name"));
  return value;
};

export const mapDwgInterchange = (
  value: DwgInterchange,
  capabilities: DwgCapabilities,
): DwgImportResult => {
  const scale = UNIT_SCALE[value.units];
  const lines: DxfLine[] = [];
  const points: DxfPoint[] = [];
  const texts: DxfText[] = [];
  const warnings = value.diagnostics
    .filter(({ severity }) => severity !== "info")
    .map(({ code, message }) => `${code}: ${message}`);
  const blocks = new Map<string, DwgEntity[]>();
  const transformPoint = (
    source: DwgPoint,
    offset: DwgPoint = [0, 0, 0],
    entityScale: DwgPoint = [1, 1, 1],
    rotation = 0,
  ): Vec3 => {
    const radians = (rotation * Math.PI) / 180;
    const x = source[0] * entityScale[0];
    const y = source[1] * entityScale[1];
    return [
      (x * Math.cos(radians) - y * Math.sin(radians) + offset[0]) * scale,
      (source[2] * entityScale[2] + offset[2]) * scale,
      (x * Math.sin(radians) + y * Math.cos(radians) + offset[1]) * scale,
    ];
  };
  const add = (
    layer: string,
    a: DwgPoint,
    b: DwgPoint,
    offset?: DwgPoint,
    entityScale?: DwgPoint,
    rotation?: number,
  ) => {
    const start = transformPoint(
      point(a, "line start"),
      offset,
      entityScale,
      rotation,
    );
    const end = transformPoint(
      point(b, "line end"),
      offset,
      entityScale,
      rotation,
    );
    if (
      Math.hypot(end[0] - start[0], end[1] - start[1], end[2] - start[2]) >
      0.000001
    ) {
      if (lines.length >= DWG_LIMITS.outputLines)
        throw new Error("DWG normalized geometry exceeds output line bound");
      lines.push({ layer, start, end });
    }
  };
  const addPolyline = (
    layer: string,
    vertices: DwgPoint[],
    closed: boolean,
    bulges: number[] = [],
    offset?: DwgPoint,
    entityScale?: DwgPoint,
    rotation?: number,
  ) => {
    if (vertices.length < 2 || vertices.length > DWG_LIMITS.pointsPerPolyline)
      throw new Error("DWG polyline exceeds point bound");
    if (
      bulges.length > vertices.length ||
      bulges.some((bulge) => !Number.isFinite(bulge))
    )
      throw new Error("DWG polyline bulges are invalid");
    const edgeCount = closed ? vertices.length : vertices.length - 1;
    for (let edge = 0; edge < edgeCount; edge += 1) {
      const start = point(vertices[edge], "polyline point");
      const end = point(
        vertices[(edge + 1) % vertices.length],
        "polyline point",
      );
      const bulge = bulges[edge] ?? 0;
      if (Math.abs(bulge) < 1e-12) {
        add(layer, start, end, offset, entityScale, rotation);
        continue;
      }
      const dx = end[0] - start[0];
      const dy = end[1] - start[1];
      const chord = Math.hypot(dx, dy);
      if (chord <= 0 || Math.abs(end[2] - start[2]) > 1e-9)
        throw new Error(
          "DWG polyline bulge must be planar and non-zero length",
        );
      const centerOffset = (chord * (1 - bulge * bulge)) / (4 * bulge);
      const cx = (start[0] + end[0]) / 2 - (dy / chord) * centerOffset;
      const cy = (start[1] + end[1]) / 2 + (dx / chord) * centerOffset;
      const sweep = 4 * Math.atan(bulge);
      const count = Math.min(
        360,
        Math.max(1, Math.ceil((Math.abs(sweep) * 12) / Math.PI)),
      );
      const radius = Math.hypot(start[0] - cx, start[1] - cy);
      const startAngle = Math.atan2(start[1] - cy, start[0] - cx);
      let previous = start;
      for (let segment = 1; segment <= count; segment += 1) {
        const angle = startAngle + (sweep * segment) / count;
        const next: DwgPoint =
          segment === count
            ? end
            : [
                cx + radius * Math.cos(angle),
                cy + radius * Math.sin(angle),
                start[2],
              ];
        add(layer, previous, next, offset, entityScale, rotation);
        previous = next;
      }
    }
  };
  const addSpline = (
    entity: Extract<DwgEntity, { type: "spline" }>,
    offset?: DwgPoint,
    entityScale?: DwgPoint,
    rotation?: number,
  ) => {
    const { degree, controlPoints, knots } = entity;
    const weights = entity.weights ?? controlPoints.map(() => 1);
    if (
      !Number.isInteger(degree) ||
      degree < 1 ||
      degree > DWG_LIMITS.splineDegree ||
      controlPoints.length < degree + 1 ||
      controlPoints.length > DWG_LIMITS.pointsPerPolyline ||
      knots.length !== controlPoints.length + degree + 1 ||
      weights.length !== controlPoints.length ||
      weights.some((weight) => !Number.isFinite(weight) || weight <= 0) ||
      knots.some(
        (knot, index) =>
          !Number.isFinite(knot) || (index > 0 && knot < knots[index - 1]),
      )
    )
      throw new Error("DWG spline parameters are invalid");
    controlPoints.forEach((control) => point(control, "spline control point"));
    const start = knots[degree];
    const end = knots[controlPoints.length];
    if (!(end > start)) throw new Error("DWG spline knot interval is invalid");
    const evaluate = (parameter: number): DwgPoint => {
      let span = controlPoints.length - 1;
      if (parameter < end) {
        span = degree;
        while (span < controlPoints.length && parameter >= knots[span + 1])
          span += 1;
      }
      const work = Array.from({ length: degree + 1 }, (_, index) => {
        const controlIndex = span - degree + index;
        const weight = weights[controlIndex];
        const control = controlPoints[controlIndex];
        return [
          control[0] * weight,
          control[1] * weight,
          control[2] * weight,
          weight,
        ];
      });
      for (let order = 1; order <= degree; order += 1)
        for (let index = degree; index >= order; index -= 1) {
          const knotIndex = span - degree + index;
          const denominator =
            knots[knotIndex + degree - order + 1] - knots[knotIndex];
          const alpha =
            denominator === 0
              ? 0
              : (parameter - knots[knotIndex]) / denominator;
          work[index] = work[index].map(
            (value, axis) =>
              (1 - alpha) * work[index - 1][axis] + alpha * value,
          );
        }
      const value = work[degree];
      return [value[0] / value[3], value[1] / value[3], value[2] / value[3]];
    };
    const count = Math.min(
      360,
      Math.max(1, (controlPoints.length - degree) * 12),
    );
    const sampled = Array.from({ length: count + 1 }, (_, index) =>
      evaluate(start + ((end - start) * index) / count),
    );
    addPolyline(
      entity.layer,
      sampled,
      entity.closed ?? false,
      [],
      offset,
      entityScale,
      rotation,
    );
  };
  const visit = (
    entity: DwgEntity,
    depth = 0,
    offset: DwgPoint = [0, 0, 0],
    entityScale: DwgPoint = [1, 1, 1],
    rotation = 0,
  ) => {
    if (depth > DWG_LIMITS.blockDepth)
      throw new Error("DWG block nesting exceeds protocol bounds");
    const layer =
      typeof entity.layer === "string"
        ? boundedString(entity.layer, "entity layer")
        : "0";
    if (!capabilities.entities.includes(entity.type as DwgEntityKind))
      throw new Error(`DWG adapter emitted unadvertised entity ${entity.type}`);
    if (entity.type === "line")
      add(layer, entity.start, entity.end, offset, entityScale, rotation);
    else if (entity.type === "polyline")
      addPolyline(
        layer,
        entity.points,
        entity.closed,
        entity.bulges,
        offset,
        entityScale,
        rotation,
      );
    else if (entity.type === "circle" || entity.type === "arc") {
      const start = entity.type === "circle" ? 0 : entity.startDegrees;
      let sweep =
        entity.type === "circle"
          ? 360
          : (((entity.endDegrees - entity.startDegrees) % 360) + 360) % 360;
      if (!sweep) sweep = 360;
      if (!Number.isFinite(entity.radius) || entity.radius <= 0)
        throw new Error("DWG curve radius is invalid");
      const count = Math.min(360, Math.max(1, Math.ceil(sweep / 15)));
      for (let i = 0; i < count; i++) {
        const a = ((start + (sweep * i) / count) * Math.PI) / 180;
        const b = ((start + (sweep * (i + 1)) / count) * Math.PI) / 180;
        add(
          layer,
          [
            entity.center[0] + entity.radius * Math.cos(a),
            entity.center[1] + entity.radius * Math.sin(a),
            entity.center[2],
          ],
          [
            entity.center[0] + entity.radius * Math.cos(b),
            entity.center[1] + entity.radius * Math.sin(b),
            entity.center[2],
          ],
          offset,
          entityScale,
          rotation,
        );
      }
    } else if (entity.type === "ellipse") {
      const center = point(entity.center, "ellipse center");
      const major = point(entity.majorAxis, "ellipse major axis");
      const start = entity.startParameter ?? 0;
      const end = entity.endParameter ?? Math.PI * 2;
      if (
        ![entity.ratio, start, end].every(Number.isFinite) ||
        entity.ratio <= 0 ||
        entity.ratio > 1 ||
        Math.hypot(...major) <= 0 ||
        Math.abs(major[2]) > 1e-9 ||
        end <= start ||
        end - start > Math.PI * 2 + 1e-9
      )
        throw new Error("DWG ellipse parameters are invalid");
      const majorLength = Math.hypot(major[0], major[1]);
      const minor: DwgPoint = [
        -major[1] * entity.ratio,
        major[0] * entity.ratio,
        0,
      ];
      const count = Math.min(
        360,
        Math.max(1, Math.ceil(((end - start) * 12) / Math.PI)),
      );
      for (let i = 0; i < count; i++) {
        const parameter = start + ((end - start) * i) / count;
        const nextParameter = start + ((end - start) * (i + 1)) / count;
        add(
          layer,
          [
            center[0] +
              major[0] * Math.cos(parameter) +
              minor[0] * Math.sin(parameter),
            center[1] +
              major[1] * Math.cos(parameter) +
              minor[1] * Math.sin(parameter),
            center[2],
          ],
          [
            center[0] +
              major[0] * Math.cos(nextParameter) +
              minor[0] * Math.sin(nextParameter),
            center[1] +
              major[1] * Math.cos(nextParameter) +
              minor[1] * Math.sin(nextParameter),
            center[2],
          ],
          offset,
          entityScale,
          rotation,
        );
      }
      void majorLength;
    } else if (entity.type === "spline")
      addSpline(entity, offset, entityScale, rotation);
    else if (entity.type === "face") {
      if (entity.points.length < 3 || entity.points.length > 4)
        throw new Error("DWG face point count is invalid");
      addPolyline(
        layer,
        entity.points,
        true,
        [],
        offset,
        entityScale,
        rotation,
      );
    } else if (entity.type === "mesh") {
      if (
        entity.vertices.length < 3 ||
        entity.vertices.length > DWG_LIMITS.pointsPerPolyline ||
        entity.faces.length < 1 ||
        entity.faces.length > DWG_LIMITS.meshFaces
      )
        throw new Error("DWG mesh exceeds protocol bounds");
      entity.vertices.forEach((vertex) => point(vertex, "mesh vertex"));
      entity.faces.forEach((face) => {
        if (
          face.length < 3 ||
          face.length > DWG_LIMITS.pointsPerPolyline ||
          face.some(
            (index) =>
              !Number.isInteger(index) ||
              index < 0 ||
              index >= entity.vertices.length,
          )
        )
          throw new Error("DWG mesh face is invalid");
        addPolyline(
          layer,
          face.map((index) => entity.vertices[index]),
          true,
          [],
          offset,
          entityScale,
          rotation,
        );
      });
    } else if (entity.type === "point")
      points.push({
        layer,
        position: transformPoint(
          point(entity.position, "point position"),
          offset,
          entityScale,
          rotation,
        ),
      });
    else if (entity.type === "hatch") {
      if (
        entity.boundaries.length < 1 ||
        entity.boundaries.length > DWG_LIMITS.hatchBoundaries
      )
        throw new Error("DWG hatch boundary count exceeds protocol bounds");
      entity.boundaries.forEach((boundary) =>
        addPolyline(
          layer,
          boundary.points,
          boundary.closed,
          boundary.bulges,
          offset,
          entityScale,
          rotation,
        ),
      );
    } else if (entity.type === "block") {
      boundedString(entity.name, "block name");
      if (
        entity.entities.length > DWG_LIMITS.entities ||
        blocks.size >= DWG_LIMITS.blocks
      )
        throw new Error("DWG block exceeds protocol bounds");
      if (blocks.has(entity.name))
        throw new Error(`DWG block ${entity.name} is duplicated`);
      blocks.set(entity.name, entity.entities);
    } else if (entity.type === "insert") {
      boundedString(entity.block, "insert block");
      point(entity.position, "insert position");
      const insertScale = point(entity.scale, "insert scale");
      if (
        insertScale.some((item) => item === 0) ||
        !Number.isFinite(entity.rotationDegrees)
      )
        throw new Error("DWG insert transform is invalid");
      const nested = blocks.get(entity.block);
      if (!nested)
        warnings.push(
          `MISSING_BLOCK: Insert references unavailable block ${entity.block}.`,
        );
      else
        nested.forEach((child) =>
          visit(
            child,
            depth + 1,
            entity.position,
            insertScale,
            entity.rotationDegrees,
          ),
        );
    } else if (entity.type === "text") {
      const text = boundedString(
        entity.value,
        "text value",
        DWG_LIMITS.textLength,
      );
      if (!Number.isFinite(entity.height) || entity.height <= 0)
        throw new Error("DWG text height is invalid");
      texts.push({
        layer,
        position: transformPoint(
          entity.position,
          offset,
          entityScale,
          rotation,
        ),
        text,
        height: entity.height * scale,
        rotationDegrees: rotation,
      });
    }
  };
  value.entities
    .filter((entity) => entity.type === "block")
    .forEach((entity) => visit(entity));
  value.entities
    .filter((entity) => entity.type !== "block")
    .forEach((entity) => visit(entity));
  return {
    lines,
    points,
    texts,
    warnings: [...new Set(warnings)],
    units: value.units,
    scaleToMeters: scale,
    diagnostics: value.diagnostics.map(
      ({ code, message }) => `${code}: ${message}`,
    ),
    provenance: {
      ...value.provenance,
      sourceSha256: value.source.sha256,
      outputSha256: value.outputSha256,
      dwgVersion: value.source.dwgVersion,
    },
  };
};

export interface DwgTransport {
  capabilities(signal?: AbortSignal): Promise<DwgCapabilities>;
  import(
    path: string,
    jobId: string,
    signal?: AbortSignal,
  ): Promise<DwgInterchange>;
}
export class FakeDwgTransport implements DwgTransport {
  constructor(
    public capability: DwgCapabilities,
    public result: DwgInterchange,
    public delayMs = 0,
  ) {}
  async capabilities() {
    return structuredClone(this.capability);
  }
  async import(_path: string, _jobId: string, signal?: AbortSignal) {
    if (this.delayMs)
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, this.delayMs);
        signal?.addEventListener(
          "abort",
          () => {
            clearTimeout(timer);
            reject(new DOMException("Cancelled", "AbortError"));
          },
          { once: true },
        );
      });
    return structuredClone(this.result);
  }
}
