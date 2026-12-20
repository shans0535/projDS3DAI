import type { Project, Vec3, Wall } from "./model";
import { constrainOpenings } from "./geometry";

export const wallTools = {
  offset: "Offset",
  split: "Split",
  stretch: "Stretch",
  trim: "Trim",
  extend: "Extend",
  join: "Join",
  chamfer: "Chamfer",
  fillet: "Segmented fillet",
  mirror: "Mirror",
  linear: "Linear array",
  radial: "Radial array",
};
export type WallTool = keyof typeof wallTools;
export type WallEdit = {
  tool: WallTool;
  source: string;
  reference?: string;
  fromStart?: boolean;
  distance?: number;
  reverse?: boolean;
  count?: number;
  angle?: number;
};
const eps = 1e-7;
const length = (a: Vec3, b: Vec3) => Math.hypot(b[0] - a[0], b[2] - a[2]);
const add = (a: Vec3, v: Vec3, d: number): Vec3 => [
  a[0] + d * v[0],
  0,
  a[2] + d * v[2],
];
const delta = (a: Vec3, b: Vec3): Vec3 => [b[0] - a[0], 0, b[2] - a[2]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3) => a[0] * b[2] - a[2] * b[0];
function unit(a: Vec3, b: Vec3): Vec3 {
  const n = length(a, b);
  if (!Number.isFinite(n) || n < eps)
    throw Error("Choose a nonzero wall or axis.");
  return [(b[0] - a[0]) / n, 0, (b[2] - a[2]) / n];
}
function rotate(p: Vec3, center: Vec3, angle: number): Vec3 {
  const [x, , z] = delta(center, p);
  const c = Math.cos(angle),
    s = Math.sin(angle);
  return [center[0] + x * c - z * s, 0, center[2] + x * s + z * c];
}
// Precompute one frame per proposed segment. The scan of existing walls
// only needs scalar projections, even for a multi-copy array.
function overlapsSegment(a: Wall) {
  const [ux, , uz] = unit(a.start, a.end);
  const size = length(a.start, a.end);
  return (b: Wall) => {
    const x = b.start[0] - a.start[0],
      z = b.start[2] - a.start[2];
    if (Math.abs(ux * z - uz * x) > eps) return false;
    const x2 = b.end[0] - a.start[0],
      z2 = b.end[2] - a.start[2];
    if (Math.abs(ux * z2 - uz * x2) > eps) return false;
    const t = ux * x + uz * z,
      s = ux * x2 + uz * z2;
    return Math.min(size, Math.max(t, s)) - Math.max(0, Math.min(t, s)) > eps;
  };
}
function compatible(a: Wall, b: Wall) {
  return (
    a.height === b.height &&
    a.thickness === b.thickness &&
    a.material === b.material &&
    a.typeId === b.typeId &&
    JSON.stringify(a.propertySetIds ?? []) ===
      JSON.stringify(b.propertySetIds ?? []) &&
    JSON.stringify(a.classificationReferenceIds ?? []) ===
      JSON.stringify(b.classificationReferenceIds ?? [])
  );
}
function checkReferences(project: Project, id: string) {
  const linked = (record: { productIds?: string[] }) =>
    record.productIds?.includes(id);
  if (
    project.groups?.some(linked) ||
    project.zones?.some(linked) ||
    project.documents?.some(linked) ||
    project.schedules?.some((schedule) => schedule.tasks.some(linked)) ||
    project.distributionSystems?.some((system) =>
      system.ports.some((port) => port.productId === id),
    ) ||
    project.materialAssociations?.some((record) => record.productId === id) ||
    project.baseQuantities?.some((record) => record.productId === id) ||
    project.authoring.tags.some((tag) => tag.entityIds.includes(id)) ||
    project.authoring.scenes.some((scene) =>
      scene.selectedEntityIds.includes(id),
    ) ||
    project.coordinationIssues.some(
      ({ components }) =>
        components &&
        (components.selection.includes(id) ||
          components.visibility?.exceptions.includes(id) ||
          components.coloring.some((group) => group.components.includes(id))),
    ) ||
    project.idsValidationRuns?.some((run) =>
      run.specifications.some((spec) => spec.entityIds.includes(id)),
    )
  )
    throw Error(
      "The second wall has linked records. Remove those links before joining.",
    );
}

// All dimensions are in metres along the source centreline. A positive offset
// uses the left normal in XZ coordinates. Copies intentionally omit openings.
export function planWallEdit(project: Project, edit: WallEdit) {
  const {
    tool,
    fromStart = false,
    reverse = false,
    count = 1,
    distance = 0,
    angle = 0,
  } = edit;
  const source = project.walls.find((w) => w.id === edit.source);
  if (!source || source.levelId !== project.activeLevelId)
    throw Error("Select a wall on the active level.");
  const { start, end, levelId } = source;
  const u = unit(start, end),
    size = length(start, end);
  const at = (d: number) => add(start, u, d);
  const changed: Wall[] = [];
  const removed = new Set<string>();
  const copies: Wall[] = [];
  const replace = (wall: Wall, a: Vec3, b: Vec3) => {
    removed.add(wall.id);
    changed.push({ ...wall, start: a, end: b });
  };
  const copy = (a: Vec3, b: Vec3) => {
    const wall = {
      ...source,
      id: crypto.randomUUID(),
      name: source.name + " · " + wallTools[tool] + " " + (copies.length + 1),
      start: a,
      end: b,
    };
    copies.push(wall);
    return wall;
  };
  if (
    ["split", "stretch", "offset", "linear", "chamfer", "fillet"].includes(
      tool,
    ) &&
    (!Number.isFinite(distance) || distance <= 0)
  )
    throw Error("Enter a positive distance.");
  if (!Number.isInteger(count) || count < 1 || count > 32)
    throw Error("Use 1–32 copies or segments.");
  const sign = reverse ? -1 : 1;
  let splitAt = 0;
  if (tool === "split") {
    splitAt = fromStart ? distance : size - distance;
    if (splitAt <= 0 || splitAt >= size) throw Error("Split inside the wall.");
    replace(source, start, at(splitAt));
    copy(at(splitAt), end);
  } else if (tool === "stretch") {
    if (Math.abs(size - distance) < eps)
      throw Error("Enter a different target length.");
    if (fromStart) replace(source, at(size - distance), end);
    else replace(source, start, at(distance));
  } else if (tool === "offset" || tool === "linear") {
    const normal: Vec3 = [-u[2], 0, u[0]];
    for (let i = 1; i <= (tool === "offset" ? 1 : count); i++) {
      const offset = i * distance * sign;
      copy(add(start, normal, offset), add(end, normal, offset));
    }
  } else if (tool === "radial") {
    if (
      !Number.isFinite(angle) ||
      angle <= 0 ||
      angle * count >= Math.PI * 2 - eps
    )
      throw Error("Keep the total rotation below 360°.");
    const center = fromStart ? start : end;
    for (let i = 1; i <= count; i++)
      copy(
        rotate(start, center, i * angle * sign),
        rotate(end, center, i * angle * sign),
      );
  } else {
    const other = project.walls.find((w) => w.id === edit.reference);
    const axis = other ?? project.grids.find((g) => g.id === edit.reference);
    if (!axis || axis.levelId !== levelId || axis.id === source.id)
      throw Error("Choose a different reference on the active level.");
    const v = unit(axis.start, axis.end);
    if (tool === "mirror") {
      const reflect = (p: Vec3) =>
        add(p, [-v[2], 0, v[0]], -2 * cross(v, delta(axis.start, p)));
      copy(reflect(start), reflect(end));
    } else if (tool === "trim" || tool === "extend") {
      const det = cross(u, v);
      if (Math.abs(det) < 1e-12)
        throw Error("Parallel lines have no unique intersection.");
      const w = delta(start, axis.start);
      const t = cross(w, v) / det,
        along = cross(w, u) / det;
      if (other && (along < -eps || along > length(axis.start, axis.end) + eps))
        throw Error("The reference wall does not reach this intersection.");
      if (
        tool === "trim"
          ? t <= eps || t >= size - eps
          : fromStart
            ? t >= -eps
            : t <= size + eps
      )
        throw Error(
          tool === "trim"
            ? "Choose a boundary crossing the wall."
            : "Choose a boundary beyond the moving end.",
        );
      if (fromStart) replace(source, at(t), end);
      else replace(source, start, at(t));
    } else {
      if (!other || !compatible(source, other))
        throw Error(
          "Choose a wall with matching dimensions, material and BIM assignments.",
        );
      const touches = (p: Vec3) =>
        length(p, other.start) < eps || length(p, other.end) < eps;
      const first = touches(start);
      if (first === touches(end))
        throw Error("Walls must share exactly one endpoint.");
      const corner = first ? start : end;
      if (
        project.walls.some(
          (w) =>
            w.levelId === levelId &&
            w.id !== source.id &&
            w.id !== other.id &&
            (length(w.start, corner) < eps || length(w.end, corner) < eps),
        )
      )
        throw Error("Another wall uses this junction.");
      const far = length(corner, other.start) < eps ? other.end : other.start;
      const a = unit(corner, first ? end : start),
        b = unit(corner, far);
      if (tool === "join") {
        if (Math.abs(cross(a, b)) > 1e-10 || dot(a, b) >= 0)
          throw Error(
            "Join requires collinear walls facing away from the joint.",
          );
        checkReferences(project, other.id);
        removed.add(other.id);
        replace(source, first ? far : start, first ? end : far);
      } else {
        if (tool !== "chamfer" && tool !== "fillet")
          throw Error("Unknown wall operation.");
        const theta = Math.atan2(Math.abs(cross(a, b)), dot(a, b));
        if (Math.abs(cross(a, b)) < eps)
          throw Error("Choose two angled walls.");
        const setback =
          tool === "chamfer" ? distance : distance / Math.tan(theta / 2);
        if (setback >= Math.min(size, length(corner, far)))
          throw Error("Reduce the corner size.");
        const p = add(corner, a, setback),
          q = add(corner, b, setback);
        replace(source, first ? p : start, first ? end : p);
        replace(
          other,
          far === other.end ? q : far,
          far === other.end ? far : q,
        );
        if (tool === "chamfer") copy(p, q);
        else {
          if (count < 2) throw Error("Use at least two segments.");
          const center = add(
            p,
            [-a[2], 0, a[0]],
            Math.sign(cross(a, b)) * distance,
          );
          const sweep = -Math.sign(cross(a, b)) * (Math.PI - theta);
          let previous = p;
          for (let i = 1; i <= count; i++) {
            const next =
              i === count ? q : rotate(p, center, (sweep * i) / count);
            copy(previous, next);
            previous = next;
          }
        }
      }
    }
  }
  const preview = [...changed, ...copies];
  const local = project.walls.filter(
    (w) => w.levelId === levelId && !removed.has(w.id),
  );
  for (const wall of preview) {
    if (
      ![...wall.start, ...wall.end].every(
        (n) => Number.isFinite(n) && Math.abs(n) <= 1e6,
      )
    )
      throw Error("Wall exceeds the coordinate range.");
    if (length(wall.start, wall.end) < 0.25 - eps)
      throw Error("Each wall segment must be at least 250 mm.");
    if (local.some(overlapsSegment(wall)))
      throw Error("This would overlap another wall.");
    local.push(wall);
  }
  const openings = project.openings.map((o) => {
    if (!removed.has(o.hostWallId)) return o;
    const old = project.walls.find((w) => w.id === o.hostWallId)!;
    const host =
      tool === "join"
        ? changed[0]
        : tool === "split" && o.offset > splitAt
          ? copies[0]
          : changed.find((w) => w.id === old.id)!;
    const point = add(old.start, unit(old.start, old.end), o.offset);
    const offset = dot(delta(host.start, point), unit(host.start, host.end));
    const margin = o.width / 2 + 0.15;
    if (
      offset < margin - eps ||
      offset > length(host.start, host.end) - margin + eps
    )
      throw Error("Leave 150 mm beside " + o.name + ".");
    return { ...o, hostWallId: host.id, offset };
  });
  const affected = openings.filter(
    (o) => removed.has(o.hostWallId) || o.hostWallId === copies[0]?.id,
  );
  if (constrainOpenings(preview, affected).length !== affected.length)
    throw Error("Hosted openings would conflict.");
  const replacements = new Map(changed.map((w) => [w.id, w]));
  const walls = project.walls
    .filter((w) => !removed.has(w.id) || replacements.has(w.id))
    .map((w) => replacements.get(w.id) ?? w);
  walls.push(...copies);
  return { preview, walls, openings };
}
