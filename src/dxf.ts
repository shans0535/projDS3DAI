import type { Project, Vec3 } from "./model";

export type DxfLine = { layer: string; start: Vec3; end: Vec3 };
export type DxfPoint = { layer: string; position: Vec3 };
export type DxfText = {
  layer: string;
  position: Vec3;
  text: string;
  height: number;
  rotationDegrees: number;
};
export type DxfImport = {
  lines: DxfLine[];
  points: DxfPoint[];
  texts: DxfText[];
  warnings: string[];
  units: string;
  scaleToMeters: number;
};

const safeValue = (value: string) =>
  value.replace(/[\0\r\n]/g, " ").slice(0, 16_384);
const pair = (code: number | string, value: number | string) =>
  `${code}\r\n${typeof value === "string" ? safeValue(value) : value}\r\n`;
const ARC_STEP_DEGREES = 15;
const MAX_CURVE_SEGMENTS = 360;
const MAX_GROUPS = 1_000_000;
const MAX_ENTITIES = 100_000;
const MAX_OUTPUT_LINES = 1_000_000;
const MAX_POLYLINE_VERTICES = 10_000;
const MAX_HATCH_BOUNDARIES = 10_000;
const MAX_SPLINE_DEGREE = 10;
const MAX_MESH_FACES = 10_000;
const MAX_TEXT_LENGTH = 16_384;
const INFINITE_LINE_HALF_LENGTH = 1_000_000;

type DxfGroup = [string, string];

const DXF_UNITS: Record<string, { name: string; scale: number }> = {
  "0": { name: "unitless", scale: 1 },
  "1": { name: "inches", scale: 0.0254 },
  "2": { name: "feet", scale: 0.3048 },
  "4": { name: "millimeters", scale: 0.001 },
  "5": { name: "centimeters", scale: 0.01 },
  "6": { name: "meters", scale: 1 },
};

export const exportProjectDxf = (project: Project) => {
  let output =
    pair(0, "SECTION") +
    pair(2, "HEADER") +
    pair(9, "$ACADVER") +
    pair(1, "AC1027") +
    pair(9, "$INSUNITS") +
    pair(70, 6) +
    pair(0, "ENDSEC");
  output += pair(0, "SECTION") + pair(2, "ENTITIES");
  for (const wall of project.walls) {
    const level = project.levels.find(({ id }) => id === wall.levelId);
    output +=
      pair(0, "LINE") +
      pair(8, `A-WALL-${level?.name ?? wall.levelId}`) +
      pair(10, wall.start[0]) +
      pair(20, wall.start[2]) +
      pair(30, level?.elevation ?? wall.start[1]) +
      pair(11, wall.end[0]) +
      pair(21, wall.end[2]) +
      pair(31, level?.elevation ?? wall.end[1]);
  }
  for (const grid of project.grids) {
    output +=
      pair(0, "LINE") +
      pair(8, "A-GRID") +
      pair(10, grid.start[0]) +
      pair(20, grid.start[2]) +
      pair(30, grid.start[1]) +
      pair(11, grid.end[0]) +
      pair(21, grid.end[2]) +
      pair(31, grid.end[1]);
  }
  for (const dimension of project.dimensions) {
    output +=
      pair(0, "LINE") +
      pair(8, "A-ANNO-DIMS") +
      pair(10, dimension.start[0]) +
      pair(20, dimension.start[2]) +
      pair(30, dimension.start[1]) +
      pair(11, dimension.end[0]) +
      pair(21, dimension.end[2]) +
      pair(31, dimension.end[1]);
  }
  for (const annotation of project.annotations) {
    output +=
      pair(0, "TEXT") +
      pair(8, "A-ANNO-TEXT") +
      pair(10, annotation.position[0]) +
      pair(20, annotation.position[2]) +
      pair(30, annotation.position[1]) +
      pair(40, Math.max(0.001, annotation.fontSize * 0.000352778)) +
      pair(1, annotation.text) +
      pair(50, 0);
  }
  return output + pair(0, "ENDSEC") + pair(0, "EOF");
};

export const parseDxfLines = (content: string): DxfImport => {
  const values = content.replace(/\r/g, "").split("\n");
  if (values[values.length - 1] === "") values.pop();
  if (Math.ceil(values.length / 2) > MAX_GROUPS)
    throw new Error(`DXF exceeds the ${MAX_GROUPS} group limit.`);
  const groups: DxfGroup[] = [];
  for (let index = 0; index + 1 < values.length; index += 2)
    groups.push([values[index].trim(), values[index + 1].trim()]);

  const warnings: string[] = [];
  if (values.length % 2 !== 0)
    warnings.push("A trailing DXF group code without a value was ignored.");
  const unitIndex = groups.findIndex(
    ([code, value]) => code === "9" && value === "$INSUNITS",
  );
  const unitCode = unitIndex >= 0 ? (groups[unitIndex + 1]?.[1] ?? "0") : "0";
  const unit = DXF_UNITS[unitCode] ?? DXF_UNITS["0"];
  const scalePoint = (x: number, y: number, z: number): Vec3 => [
    x * unit.scale,
    z * unit.scale,
    y * unit.scale,
  ];
  const lines: DxfLine[] = [];
  const points: DxfPoint[] = [];
  const texts: DxfText[] = [];
  let entityCount = 0;
  const field = (entity: DxfGroup[], code: string) =>
    entity.find(([item]) => item === code)?.[1];
  const readNumber = (
    entity: DxfGroup[],
    code: string,
    label: string,
    fallback?: number,
  ) => {
    const raw = field(entity, code);
    if (raw === undefined && fallback !== undefined) return fallback;
    const parsed = raw === undefined || raw === "" ? Number.NaN : Number(raw);
    if (!Number.isFinite(parsed))
      warnings.push(
        `Malformed ${label}: group ${code} must be a finite number; the entity was ignored.`,
      );
    return parsed;
  };
  const readFlags = (entity: DxfGroup[], label: string) =>
    readNumber(entity, "70", label, 0);
  const hasAnyField = (entity: DxfGroup[], codes: string[]) =>
    entity.some(([code]) => codes.includes(code));
  const addLine = (layer: string, start: Vec3, end: Vec3) => {
    if (![...start, ...end].every(Number.isFinite)) return;
    if (
      Math.hypot(end[0] - start[0], end[1] - start[1], end[2] - start[2]) <
      0.001
    ) {
      warnings.push("A zero-length DXF line was ignored.");
      return;
    }
    if (lines.length >= MAX_OUTPUT_LINES)
      throw new Error(`DXF exceeds the ${MAX_OUTPUT_LINES} output line limit.`);
    lines.push({ layer, start, end });
  };
  const addPolyline = (
    layer: string,
    vertices: Vec3[],
    closed: boolean,
    bulges: number[] = [],
  ) => {
    if (vertices.length < 2 || vertices.length > MAX_POLYLINE_VERTICES) {
      warnings.push(
        `A DXF polyline outside the 2-${MAX_POLYLINE_VERTICES} vertex bound was ignored.`,
      );
      return;
    }
    if (bulges.some((bulge) => !Number.isFinite(bulge))) {
      warnings.push(
        "Malformed DXF polyline bulge was ignored with the entity.",
      );
      return;
    }
    const edgeCount = closed ? vertices.length : vertices.length - 1;
    for (let edge = 0; edge < edgeCount; edge += 1) {
      const start = vertices[edge];
      const end = vertices[(edge + 1) % vertices.length];
      const bulge = bulges[edge] ?? 0;
      if (Math.abs(bulge) < 1e-12) {
        addLine(layer, start, end);
        continue;
      }
      const dx = end[0] - start[0];
      const dz = end[2] - start[2];
      const chord = Math.hypot(dx, dz);
      if (chord < 0.001 || Math.abs(end[1] - start[1]) > 1e-9) {
        warnings.push(
          "Unsupported non-planar or zero-length DXF polyline bulge was ignored with the entity.",
        );
        return;
      }
      const centerOffset = (chord * (1 - bulge * bulge)) / (4 * bulge);
      const centerX = (start[0] + end[0]) / 2 - (dz / chord) * centerOffset;
      const centerZ = (start[2] + end[2]) / 2 + (dx / chord) * centerOffset;
      const sweep = 4 * Math.atan(bulge);
      const segments = Math.min(
        MAX_CURVE_SEGMENTS,
        Math.max(
          1,
          Math.ceil((Math.abs(sweep) * 180) / Math.PI / ARC_STEP_DEGREES),
        ),
      );
      const radius = Math.hypot(start[0] - centerX, start[2] - centerZ);
      const startAngle = Math.atan2(start[2] - centerZ, start[0] - centerX);
      let previous = start;
      for (let segment = 1; segment <= segments; segment += 1) {
        const angle = startAngle + (sweep * segment) / segments;
        const next: Vec3 =
          segment === segments
            ? end
            : [
                centerX + radius * Math.cos(angle),
                start[1],
                centerZ + radius * Math.sin(angle),
              ];
        addLine(layer, previous, next);
        previous = next;
      }
    }
  };
  const addCurve = (
    kind: "CIRCLE" | "ARC",
    layer: string,
    center: [number, number, number],
    radius: number,
    startDegrees: number,
    sweepDegrees: number,
  ) => {
    if (
      ![...center, radius, startDegrees, sweepDegrees].every(Number.isFinite) ||
      radius <= 0 ||
      sweepDegrees <= 0
    ) {
      warnings.push(
        `Malformed DXF ${kind}: radius and angles must define a finite positive curve; the entity was ignored.`,
      );
      return;
    }
    const segments = Math.min(
      MAX_CURVE_SEGMENTS,
      Math.max(1, Math.ceil(sweepDegrees / ARC_STEP_DEGREES)),
    );
    let previous = scalePoint(
      center[0] + radius * Math.cos((startDegrees * Math.PI) / 180),
      center[1] + radius * Math.sin((startDegrees * Math.PI) / 180),
      center[2],
    );
    for (let segment = 1; segment <= segments; segment += 1) {
      const angle =
        ((startDegrees + (sweepDegrees * segment) / segments) * Math.PI) / 180;
      const next = scalePoint(
        center[0] + radius * Math.cos(angle),
        center[1] + radius * Math.sin(angle),
        center[2],
      );
      addLine(layer, previous, next);
      previous = next;
    }
  };
  const valuesFor = (entity: DxfGroup[], code: string) =>
    entity.filter(([item]) => item === code).map(([, value]) => Number(value));
  const tessellateSpline = (
    entity: DxfGroup[],
    label: string,
  ): Vec3[] | undefined => {
    const degree = readNumber(entity, "71", label);
    const declaredKnots = readNumber(entity, "72", label);
    const declaredControls = readNumber(entity, "73", label);
    const xs = valuesFor(entity, "10");
    const ys = valuesFor(entity, "20");
    const zs = valuesFor(entity, "30");
    const knots = valuesFor(entity, "40");
    const weights = valuesFor(entity, "41");
    if (
      !Number.isInteger(degree) ||
      degree < 1 ||
      degree > MAX_SPLINE_DEGREE ||
      !Number.isInteger(declaredControls) ||
      declaredControls < degree + 1 ||
      declaredControls > MAX_POLYLINE_VERTICES ||
      declaredControls !== xs.length ||
      declaredControls !== ys.length ||
      (zs.length !== 0 && zs.length !== declaredControls) ||
      !Number.isInteger(declaredKnots) ||
      declaredKnots !== knots.length ||
      declaredKnots !== declaredControls + degree + 1 ||
      (weights.length !== 0 && weights.length !== declaredControls) ||
      weights.some((weight) => !Number.isFinite(weight) || weight <= 0) ||
      ![...xs, ...ys, ...zs, ...knots].every(Number.isFinite) ||
      knots.some(
        (knot, knotIndex) => knotIndex > 0 && knot < knots[knotIndex - 1],
      )
    ) {
      warnings.push(
        `Malformed ${label}: degree, knot, and control-point counts must define a bounded spline; the entity was ignored.`,
      );
      return undefined;
    }
    const start = knots[degree];
    const end = knots[declaredControls];
    if (!(end > start)) {
      warnings.push(
        `Malformed ${label}: the active knot interval must be positive; the entity was ignored.`,
      );
      return undefined;
    }
    const rational = weights.length > 0;
    const controls = xs.map((x, pointIndex) => {
      const weight = weights[pointIndex] ?? 1;
      return [
        x * weight,
        ys[pointIndex] * weight,
        (zs[pointIndex] ?? 0) * weight,
        weight,
      ] as [number, number, number, number];
    });
    const evaluate = (parameter: number) => {
      let span = declaredControls - 1;
      if (parameter < end) {
        span = degree;
        while (span < declaredControls && parameter >= knots[span + 1])
          span += 1;
      }
      const points = Array.from(
        { length: degree + 1 },
        (_, offset) =>
          [...controls[span - degree + offset]] as [
            number,
            number,
            number,
            number,
          ],
      );
      for (let order = 1; order <= degree; order += 1) {
        for (let offset = degree; offset >= order; offset -= 1) {
          const knotIndex = span - degree + offset;
          const denominator =
            knots[knotIndex + degree - order + 1] - knots[knotIndex];
          const alpha =
            denominator === 0
              ? 0
              : (parameter - knots[knotIndex]) / denominator;
          points[offset] = points[offset].map(
            (value, axis) =>
              (1 - alpha) * points[offset - 1][axis] + alpha * value,
          ) as [number, number, number, number];
        }
      }
      const result = points[degree];
      if (rational && result[3] <= 0)
        throw new Error(
          `Malformed ${label}: rational weight evaluation failed.`,
        );
      return scalePoint(
        result[0] / result[3],
        result[1] / result[3],
        result[2] / result[3],
      );
    };
    const segments = Math.min(
      MAX_CURVE_SEGMENTS,
      Math.max(1, (declaredControls - degree) * 12),
    );
    return Array.from({ length: segments + 1 }, (_, sample) =>
      evaluate(start + ((end - start) * sample) / segments),
    );
  };

  for (let index = 0; index < groups.length; index += 1) {
    const [code, type] = groups[index];
    if (code !== "0") continue;
    if (!["SECTION", "ENDSEC", "EOF", "SEQEND", "VERTEX"].includes(type)) {
      entityCount += 1;
      if (entityCount > MAX_ENTITIES)
        throw new Error(`DXF exceeds the ${MAX_ENTITIES} entity limit.`);
    }
    if (
      ![
        "LINE",
        "POINT",
        "SOLID",
        "TRACE",
        "XLINE",
        "RAY",
        "LWPOLYLINE",
        "POLYLINE",
        "CIRCLE",
        "ARC",
        "ELLIPSE",
        "SPLINE",
        "MESH",
        "HATCH",
        "3DFACE",
        "TEXT",
        "MTEXT",
      ].includes(type)
    ) {
      if (
        !["SECTION", "ENDSEC", "EOF", "SEQEND", "VERTEX"].includes(type) &&
        index > 0
      )
        warnings.push(`Unsupported DXF entity ${type} was ignored.`);
      continue;
    }
    const entity: DxfGroup[] = [];
    for (
      index += 1;
      index < groups.length && groups[index][0] !== "0";
      index += 1
    )
      entity.push(groups[index]);
    index -= 1;
    const layer = field(entity, "8") || "0";
    if (hasAnyField(entity, ["210", "220", "230"])) {
      warnings.push(
        `Unsupported DXF ${type} extrusion data was ignored with the entity.`,
      );
      continue;
    }
    if (
      type === "POLYLINE" &&
      (hasAnyField(entity, ["71", "72", "73", "74", "75"]) ||
        (readFlags(entity, "DXF POLYLINE") & 88) !== 0)
    ) {
      warnings.push(
        `Unsupported DXF ${type} curve or mesh data was ignored with the entity.`,
      );
      continue;
    }

    if (type === "TEXT" || type === "MTEXT") {
      const rawText =
        type === "MTEXT"
          ? entity
              .filter(([item]) => item === "1" || item === "3")
              .map(([, value]) => value)
              .join("")
          : (field(entity, "1") ?? "");
      const x = readNumber(entity, "10", `DXF ${type}`);
      const y = readNumber(entity, "20", `DXF ${type}`);
      const z = readNumber(entity, "30", `DXF ${type}`, 0);
      const height = readNumber(entity, "40", `DXF ${type}`);
      const rotationDegrees = readNumber(entity, "50", `DXF ${type}`, 0);
      if (!rawText.trim() || rawText.length > MAX_TEXT_LENGTH)
        warnings.push(
          `Malformed DXF ${type}: text is empty or exceeds ${MAX_TEXT_LENGTH} characters; the entity was ignored.`,
        );
      else if (
        [x, y, z, height, rotationDegrees].every(Number.isFinite) &&
        height > 0
      )
        texts.push({
          layer,
          position: scalePoint(x, y, z),
          text: rawText.replace(/\\P/g, "\n"),
          height: height * unit.scale,
          rotationDegrees,
        });
      else
        warnings.push(
          `Malformed DXF ${type}: insertion, height, and rotation must be finite and height must be positive; the entity was ignored.`,
        );
      continue;
    }

    if (type === "SPLINE") {
      const flags = readFlags(entity, "DXF SPLINE");
      const unsupported = hasAnyField(entity, ["210", "220", "230"]);
      if (unsupported)
        warnings.push(
          "Unsupported non-planar DXF SPLINE was ignored with the entity.",
        );
      else {
        const points = tessellateSpline(entity, "DXF SPLINE");
        if (points) addPolyline(layer, points, (flags & 1) !== 0);
      }
      continue;
    }

    if (type === "MESH") {
      const vertexCount = readNumber(entity, "91", "DXF MESH");
      const faceListSize = readNumber(entity, "92", "DXF MESH");
      const xs = valuesFor(entity, "10");
      const ys = valuesFor(entity, "20");
      const zs = valuesFor(entity, "30");
      const faceValues = valuesFor(entity, "90");
      let malformed =
        !Number.isInteger(vertexCount) ||
        vertexCount < 3 ||
        vertexCount > MAX_POLYLINE_VERTICES ||
        vertexCount !== xs.length ||
        vertexCount !== ys.length ||
        vertexCount !== zs.length ||
        !Number.isInteger(faceListSize) ||
        faceListSize !== faceValues.length ||
        ![...xs, ...ys, ...zs, ...faceValues].every(Number.isFinite);
      const faces: number[][] = [];
      for (let cursor = 0; !malformed && cursor < faceValues.length;) {
        const count = faceValues[cursor++];
        if (
          !Number.isInteger(count) ||
          count < 3 ||
          count > MAX_POLYLINE_VERTICES ||
          cursor + count > faceValues.length ||
          faces.length >= MAX_MESH_FACES
        ) {
          malformed = true;
          break;
        }
        const face = faceValues.slice(cursor, cursor + count);
        cursor += count;
        if (
          face.some(
            (point) =>
              !Number.isInteger(point) || point < 0 || point >= vertexCount,
          )
        )
          malformed = true;
        else faces.push(face);
      }
      if (malformed || faces.length === 0)
        warnings.push(
          `Malformed DXF MESH: vertices and at most ${MAX_MESH_FACES} bounded faces are required; the entity was ignored.`,
        );
      else {
        const vertices = xs.map((x, pointIndex) =>
          scalePoint(x, ys[pointIndex], zs[pointIndex]),
        );
        faces.forEach((face) =>
          addPolyline(
            layer,
            face.map((point) => vertices[point]),
            true,
          ),
        );
      }
      continue;
    }

    if (type === "HATCH") {
      const declaredLoops = readNumber(entity, "91", "DXF HATCH");
      const loopStarts = entity.reduce<number[]>(
        (result, [item], entityIndex) =>
          item === "92" ? [...result, entityIndex] : result,
        [],
      );
      if (
        !Number.isInteger(declaredLoops) ||
        declaredLoops < 1 ||
        declaredLoops > MAX_HATCH_BOUNDARIES ||
        loopStarts.length !== declaredLoops
      ) {
        warnings.push(
          `Malformed DXF HATCH: boundary count must match and not exceed ${MAX_HATCH_BOUNDARIES}; the entity was ignored.`,
        );
        continue;
      }
      const boundaries: Array<{
        vertices: Vec3[];
        bulges?: number[];
        closed: boolean;
      }> = [];
      let malformed = false;
      for (let loopIndex = 0; loopIndex < loopStarts.length; loopIndex += 1) {
        const loop = entity.slice(
          loopStarts[loopIndex],
          loopStarts[loopIndex + 1] ?? entity.length,
        );
        const loopFlags = Number(loop[0][1]);
        const vertexCount = Number(field(loop, "93"));
        if (!Number.isInteger(loopFlags)) {
          malformed = true;
          break;
        }
        if ((loopFlags & 2) !== 0) {
          if (
            !Number.isInteger(vertexCount) ||
            vertexCount < 2 ||
            vertexCount > MAX_POLYLINE_VERTICES
          ) {
            malformed = true;
            break;
          }
          const vertices: Vec3[] = [];
          const bulges: number[] = [];
          for (let loopGroup = 0; loopGroup < loop.length; loopGroup += 1) {
            if (loop[loopGroup][0] !== "10") continue;
            const next = loop.findIndex(
              ([item], candidate) => candidate > loopGroup && item === "10",
            );
            const vertexGroups = loop.slice(
              loopGroup + 1,
              next < 0 ? loop.length : next,
            );
            const x = Number(loop[loopGroup][1]);
            const y = Number(vertexGroups.find(([item]) => item === "20")?.[1]);
            const bulge = Number(
              vertexGroups.find(([item]) => item === "42")?.[1] ?? 0,
            );
            if (![x, y, bulge].every(Number.isFinite)) {
              malformed = true;
              break;
            }
            vertices.push(scalePoint(x, y, 0));
            bulges.push(bulge);
          }
          if (malformed || vertices.length !== vertexCount) {
            malformed = true;
            break;
          }
          boundaries.push({
            vertices,
            bulges,
            closed: Number(field(loop, "73") ?? 1) === 1,
          });
          continue;
        }
        const edgeCount = Number(field(loop, "93"));
        if (
          !Number.isInteger(edgeCount) ||
          edgeCount < 1 ||
          edgeCount > MAX_POLYLINE_VERTICES
        ) {
          malformed = true;
          break;
        }
        const edgeStarts = loop.reduce<number[]>(
          (result, [item], edgeIndex) =>
            item === "72" && loop[edgeIndex - 1]?.[0] !== "71"
              ? [...result, edgeIndex]
              : result,
          [],
        );
        if (edgeStarts.length !== edgeCount) {
          malformed = true;
          break;
        }
        const edgePoints: Vec3[] = [];
        for (let edgeIndex = 0; edgeIndex < edgeStarts.length; edgeIndex += 1) {
          const edge = loop.slice(
            edgeStarts[edgeIndex],
            edgeStarts[edgeIndex + 1] ?? loop.length,
          );
          const edgeType = Number(edge[0][1]);
          if (edgeType === 1) {
            const coordinates = [
              field(edge, "10"),
              field(edge, "20"),
              field(edge, "11"),
              field(edge, "21"),
            ].map(Number);
            if (!coordinates.every(Number.isFinite)) {
              malformed = true;
              break;
            }
            const start = scalePoint(coordinates[0], coordinates[1], 0);
            const end = scalePoint(coordinates[2], coordinates[3], 0);
            if (edgePoints.length === 0) edgePoints.push(start);
            else if (
              Math.hypot(
                ...(edgePoints[edgePoints.length - 1].map(
                  (value, axis) => value - start[axis],
                ) as Vec3),
              ) >= 0.001
            ) {
              malformed = true;
              break;
            }
            edgePoints.push(end);
          } else if (edgeType === 2 || edgeType === 3) {
            const centerX = Number(field(edge, "10"));
            const centerY = Number(field(edge, "20"));
            const axisX =
              edgeType === 2
                ? Number(field(edge, "40"))
                : Number(field(edge, "11"));
            const axisY = edgeType === 2 ? 0 : Number(field(edge, "21"));
            const ratio = edgeType === 2 ? 1 : Number(field(edge, "40"));
            const startDegrees = Number(field(edge, "50"));
            const endDegrees = Number(field(edge, "51"));
            const counterClockwise = Number(field(edge, "73") ?? 1) === 1;
            let sweep = counterClockwise
              ? (((endDegrees - startDegrees) % 360) + 360) % 360
              : -((((startDegrees - endDegrees) % 360) + 360) % 360);
            if (sweep === 0) sweep = counterClockwise ? 360 : -360;
            if (
              ![
                centerX,
                centerY,
                axisX,
                axisY,
                ratio,
                startDegrees,
                endDegrees,
              ].every(Number.isFinite) ||
              Math.hypot(axisX, axisY) <= 0 ||
              ratio <= 0 ||
              ratio > 1
            ) {
              malformed = true;
              break;
            }
            const segmentCount = Math.min(
              MAX_CURVE_SEGMENTS,
              Math.max(1, Math.ceil(Math.abs(sweep) / ARC_STEP_DEGREES)),
            );
            const curvePoints = Array.from(
              { length: segmentCount + 1 },
              (_, sample) => {
                const angle =
                  ((startDegrees + (sweep * sample) / segmentCount) * Math.PI) /
                  180;
                return scalePoint(
                  centerX +
                    axisX * Math.cos(angle) -
                    axisY * ratio * Math.sin(angle),
                  centerY +
                    axisY * Math.cos(angle) +
                    axisX * ratio * Math.sin(angle),
                  0,
                );
              },
            );
            if (edgePoints.length === 0) edgePoints.push(curvePoints[0]);
            else if (
              Math.hypot(
                ...(edgePoints[edgePoints.length - 1].map(
                  (value, axis) => value - curvePoints[0][axis],
                ) as Vec3),
              ) >= 0.001
            ) {
              malformed = true;
              break;
            }
            edgePoints.push(...curvePoints.slice(1));
          } else if (edgeType === 4) {
            const points = tessellateSpline(edge, "DXF HATCH spline edge");
            if (!points) {
              malformed = true;
              break;
            }
            if (edgePoints.length === 0) edgePoints.push(points[0]);
            else if (
              Math.hypot(
                ...(edgePoints[edgePoints.length - 1].map(
                  (value, axis) => value - points[0][axis],
                ) as Vec3),
              ) >= 0.001
            ) {
              malformed = true;
              break;
            }
            edgePoints.push(...points.slice(1));
          } else {
            malformed = true;
            break;
          }
        }
        if (malformed || edgePoints.length < 2) {
          malformed = true;
          break;
        }
        if (
          Math.hypot(
            ...(edgePoints[0].map(
              (value, axis) => value - edgePoints[edgePoints.length - 1][axis],
            ) as Vec3),
          ) < 0.001
        )
          edgePoints.pop();
        boundaries.push({ vertices: edgePoints, closed: true });
      }
      if (malformed)
        warnings.push(
          "Malformed or unsupported DXF HATCH boundary was ignored with the entity.",
        );
      else
        boundaries.forEach((boundary) =>
          addPolyline(
            layer,
            boundary.vertices,
            boundary.closed,
            boundary.bulges,
          ),
        );
      continue;
    }

    if (type === "3DFACE") {
      const vertices = [
        ["10", "20", "30"],
        ["11", "21", "31"],
        ["12", "22", "32"],
        ["13", "23", "33"],
      ].map(
        ([xCode, yCode, zCode]) =>
          [
            readNumber(entity, xCode, "DXF 3DFACE"),
            readNumber(entity, yCode, "DXF 3DFACE"),
            readNumber(entity, zCode, "DXF 3DFACE", 0),
          ] as [number, number, number],
      );
      if (vertices.flat().every(Number.isFinite)) {
        const points = vertices.map(([x, y, z]) => scalePoint(x, y, z));
        const unique = points.filter(
          (point, pointIndex) =>
            pointIndex === 0 ||
            Math.hypot(
              point[0] - points[pointIndex - 1][0],
              point[1] - points[pointIndex - 1][1],
              point[2] - points[pointIndex - 1][2],
            ) >= 0.001,
        );
        if (
          unique.length > 1 &&
          Math.hypot(
            unique[0][0] - unique[unique.length - 1][0],
            unique[0][1] - unique[unique.length - 1][1],
            unique[0][2] - unique[unique.length - 1][2],
          ) < 0.001
        )
          unique.pop();
        addPolyline(layer, unique, true);
      }
      continue;
    }

    if (type === "ELLIPSE") {
      const center: [number, number, number] = [
        readNumber(entity, "10", "DXF ELLIPSE"),
        readNumber(entity, "20", "DXF ELLIPSE"),
        readNumber(entity, "30", "DXF ELLIPSE", 0),
      ];
      const major: [number, number, number] = [
        readNumber(entity, "11", "DXF ELLIPSE"),
        readNumber(entity, "21", "DXF ELLIPSE"),
        readNumber(entity, "31", "DXF ELLIPSE", 0),
      ];
      const ratio = readNumber(entity, "40", "DXF ELLIPSE");
      const start = readNumber(entity, "41", "DXF ELLIPSE", 0);
      const end = readNumber(entity, "42", "DXF ELLIPSE", Math.PI * 2);
      if (
        ![...center, ...major, ratio, start, end].every(Number.isFinite) ||
        ratio <= 0 ||
        ratio > 1 ||
        Math.hypot(...major) <= 0 ||
        end <= start ||
        end - start > Math.PI * 2 + 1e-9
      ) {
        warnings.push(
          "Malformed DXF ELLIPSE: axis, ratio, and parameters must define a bounded positive ellipse; the entity was ignored.",
        );
        continue;
      }
      if (Math.abs(major[2]) > 1e-9) {
        warnings.push(
          "Unsupported DXF ELLIPSE non-planar major axis was ignored with the entity.",
        );
        continue;
      }
      const sweep = end - start;
      const segments = Math.min(
        MAX_CURVE_SEGMENTS,
        Math.max(1, Math.ceil((sweep * 180) / Math.PI / ARC_STEP_DEGREES)),
      );
      const majorLength = Math.hypot(major[0], major[1]);
      const minor: [number, number] = [
        (-major[1] / majorLength) * majorLength * ratio,
        (major[0] / majorLength) * majorLength * ratio,
      ];
      let previous = scalePoint(
        center[0] + major[0] * Math.cos(start) + minor[0] * Math.sin(start),
        center[1] + major[1] * Math.cos(start) + minor[1] * Math.sin(start),
        center[2],
      );
      for (let segment = 1; segment <= segments; segment += 1) {
        const parameter = start + (sweep * segment) / segments;
        const next = scalePoint(
          center[0] +
            major[0] * Math.cos(parameter) +
            minor[0] * Math.sin(parameter),
          center[1] +
            major[1] * Math.cos(parameter) +
            minor[1] * Math.sin(parameter),
          center[2],
        );
        addLine(layer, previous, next);
        previous = next;
      }
      continue;
    }

    if (type === "POINT") {
      const coordinates = [
        readNumber(entity, "10", "DXF POINT"),
        readNumber(entity, "20", "DXF POINT"),
        readNumber(entity, "30", "DXF POINT", 0),
      ];
      if (coordinates.every(Number.isFinite))
        points.push({
          layer,
          position: scalePoint(coordinates[0], coordinates[1], coordinates[2]),
        });
      continue;
    }

    if (type === "SOLID" || type === "TRACE") {
      const vertices = [
        ["10", "20", "30"],
        ["11", "21", "31"],
        ["12", "22", "32"],
        ["13", "23", "33"],
      ].map(([xCode, yCode, zCode]) =>
        scalePoint(
          readNumber(entity, xCode, `DXF ${type}`),
          readNumber(entity, yCode, `DXF ${type}`),
          readNumber(entity, zCode, `DXF ${type}`, 0),
        ),
      );
      if (vertices.flat().every(Number.isFinite))
        addPolyline(layer, vertices, true);
      continue;
    }

    if (type === "XLINE" || type === "RAY") {
      const origin = [
        readNumber(entity, "10", `DXF ${type}`),
        readNumber(entity, "20", `DXF ${type}`),
        readNumber(entity, "30", `DXF ${type}`, 0),
      ] as [number, number, number];
      const direction = [
        readNumber(entity, "11", `DXF ${type}`),
        readNumber(entity, "21", `DXF ${type}`),
        readNumber(entity, "31", `DXF ${type}`, 0),
      ] as [number, number, number];
      const length = Math.hypot(...direction);
      if (![...origin, ...direction].every(Number.isFinite) || length <= 0)
        warnings.push(
          `Malformed DXF ${type}: direction must be finite and non-zero; the entity was ignored.`,
        );
      else {
        const unitDirection = direction.map((value) => value / length) as [
          number,
          number,
          number,
        ];
        const start =
          type === "XLINE"
            ? (origin.map(
                (value, axis) =>
                  value - unitDirection[axis] * INFINITE_LINE_HALF_LENGTH,
              ) as [number, number, number])
            : origin;
        const end = origin.map(
          (value, axis) =>
            value + unitDirection[axis] * INFINITE_LINE_HALF_LENGTH,
        ) as [number, number, number];
        addLine(layer, scalePoint(...start), scalePoint(...end));
      }
      continue;
    }

    if (type === "LINE") {
      const coordinates = [
        readNumber(entity, "10", "DXF LINE"),
        readNumber(entity, "20", "DXF LINE"),
        readNumber(entity, "30", "DXF LINE", 0),
        readNumber(entity, "11", "DXF LINE"),
        readNumber(entity, "21", "DXF LINE"),
        readNumber(entity, "31", "DXF LINE", 0),
      ];
      if (coordinates.every(Number.isFinite))
        addLine(
          layer,
          scalePoint(coordinates[0], coordinates[1], coordinates[2]),
          scalePoint(coordinates[3], coordinates[4], coordinates[5]),
        );
      continue;
    }

    if (type === "LWPOLYLINE") {
      const elevation = readNumber(entity, "38", "DXF LWPOLYLINE", 0);
      const flags = readFlags(entity, "DXF LWPOLYLINE");
      const vertices: Vec3[] = [];
      const bulges: number[] = [];
      for (let vertexIndex = 0; vertexIndex < entity.length; vertexIndex += 1) {
        if (entity[vertexIndex][0] !== "10") continue;
        const nextVertex = entity.findIndex(
          ([item], candidate) => candidate > vertexIndex && item === "10",
        );
        const vertexGroups = entity.slice(
          vertexIndex + 1,
          nextVertex < 0 ? entity.length : nextVertex,
        );
        const y = Number(vertexGroups.find(([item]) => item === "20")?.[1]);
        const x = Number(entity[vertexIndex][1]);
        const bulge = Number(
          vertexGroups.find(([item]) => item === "42")?.[1] ?? 0,
        );
        if (
          !Number.isFinite(x) ||
          !Number.isFinite(y) ||
          !Number.isFinite(elevation) ||
          !Number.isFinite(bulge)
        ) {
          warnings.push(
            "Malformed DXF LWPOLYLINE vertex or bulge was ignored with the entity.",
          );
          vertices.length = 0;
          break;
        }
        vertices.push(scalePoint(x, y, elevation));
        bulges.push(bulge);
      }
      if (Number.isFinite(flags))
        addPolyline(layer, vertices, (flags & 1) === 1, bulges);
      continue;
    }

    if (type === "POLYLINE") {
      const elevation = readNumber(entity, "30", "DXF POLYLINE", 0);
      const flags = readFlags(entity, "DXF POLYLINE");
      const vertices: Vec3[] = [];
      let foundSeqend = false;
      let unsupportedVertex = false;
      for (index += 1; index < groups.length; index += 1) {
        if (groups[index][0] !== "0") continue;
        const childType = groups[index][1];
        if (childType === "SEQEND") {
          foundSeqend = true;
          while (index + 1 < groups.length && groups[index + 1][0] !== "0")
            index += 1;
          break;
        }
        if (childType !== "VERTEX") {
          index -= 1;
          break;
        }
        const vertex: DxfGroup[] = [];
        for (
          index += 1;
          index < groups.length && groups[index][0] !== "0";
          index += 1
        )
          vertex.push(groups[index]);
        index -= 1;
        if (hasAnyField(vertex, ["42", "210", "220", "230"])) {
          unsupportedVertex = true;
          continue;
        }
        const vertexFlags = readFlags(vertex, "DXF VERTEX");
        if (!Number.isFinite(vertexFlags) || (vertexFlags & 208) !== 0) {
          unsupportedVertex = true;
          continue;
        }
        const x = readNumber(vertex, "10", "DXF VERTEX");
        const y = readNumber(vertex, "20", "DXF VERTEX");
        const z = readNumber(vertex, "30", "DXF VERTEX", 0);
        if ([x, y, z, elevation].every(Number.isFinite))
          vertices.push(scalePoint(x, y, z + elevation));
      }
      if (!foundSeqend)
        warnings.push("Malformed DXF POLYLINE without SEQEND was ignored.");
      else if (unsupportedVertex)
        warnings.push(
          "Unsupported DXF POLYLINE vertex curve or mesh data was ignored with the entity.",
        );
      else if (Number.isFinite(flags))
        addPolyline(layer, vertices, (flags & 1) === 1);
      continue;
    }

    const center: [number, number, number] = [
      readNumber(entity, "10", `DXF ${type}`),
      readNumber(entity, "20", `DXF ${type}`),
      readNumber(entity, "30", `DXF ${type}`, 0),
    ];
    const radius = readNumber(entity, "40", `DXF ${type}`);
    if (type === "CIRCLE") addCurve("CIRCLE", layer, center, radius, 0, 360);
    else {
      const start = readNumber(entity, "50", "DXF ARC");
      const end = readNumber(entity, "51", "DXF ARC");
      const sweep =
        Number.isFinite(start) && Number.isFinite(end)
          ? (((end - start) % 360) + 360) % 360
          : Number.NaN;
      addCurve("ARC", layer, center, radius, start, sweep);
    }
  }
  if (!lines.length && !points.length && !texts.length)
    warnings.push("No supported DXF entities were found.");
  if (!DXF_UNITS[unitCode])
    warnings.push(
      `Unsupported DXF unit code ${unitCode}; coordinates were treated as meters.`,
    );
  return {
    lines,
    points,
    texts,
    warnings: [...new Set(warnings)],
    units: unit.name,
    scaleToMeters: unit.scale,
  };
};
