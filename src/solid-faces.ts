import {
  add,
  cross,
  dot,
  length,
  planeAxes,
  ringNormal,
  simplifyRing,
  sub,
  unit,
  type FaceLoop,
} from "./solid-ops";
import type { Vec3 } from "./model";

export type TriangleSoup = {
  /** Corner positions, three numbers each. */
  positions: ArrayLike<number>;
  index?: ArrayLike<number> | null;
};

const corner = (soup: TriangleSoup, at: number): Vec3 => {
  const vertex = soup.index ? soup.index[at] : at;
  return [
    soup.positions[vertex * 3],
    soup.positions[vertex * 3 + 1],
    soup.positions[vertex * 3 + 2],
  ];
};
export const triangleCount = (soup: TriangleSoup) =>
  Math.floor((soup.index ? soup.index.length : soup.positions.length / 3) / 3);
export const triangle = (soup: TriangleSoup, at: number): Vec3[] => [
  corner(soup, at * 3),
  corner(soup, at * 3 + 1),
  corner(soup, at * 3 + 2),
];

const WELD = 1e4;
const key = (point: Vec3) =>
  `${Math.round(point[0] * WELD)},${Math.round(point[1] * WELD)},${Math.round(point[2] * WELD)}`;

export function insideRing(point: Vec3, ring: Vec3[], normal: Vec3) {
  const { u, v } = planeAxes(normal);
  const x = dot(point, u);
  const y = dot(point, v);
  let inside = false;
  for (let at = 0, last = ring.length - 1; at < ring.length; last = at++) {
    const [ax, ay] = [dot(ring[at], u), dot(ring[at], v)];
    const [bx, by] = [dot(ring[last], u), dot(ring[last], v)];
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax)
      inside = !inside;
  }
  return inside;
}

/** Joins directed edges into closed rings, taking the tightest turn. */
function chain(edges: Array<[Vec3, Vec3]>, normal: Vec3): Vec3[][] {
  const from = new Map<string, Array<[Vec3, Vec3]>>();
  for (const edge of edges) {
    const at = key(edge[0]);
    from.set(at, [...(from.get(at) ?? []), edge]);
  }
  const rings: Vec3[][] = [];
  for (const first of edges) {
    const starts = from.get(key(first[0]));
    if (!starts?.includes(first)) continue;
    const ring: Vec3[] = [];
    let edge: [Vec3, Vec3] | undefined = first;
    while (edge) {
      const options: Array<[Vec3, Vec3]> = from.get(key(edge[0]))!;
      options.splice(options.indexOf(edge), 1);
      ring.push(edge[0]);
      if (key(edge[1]) === key(first[0])) break;
      const incoming = unit(sub(edge[1], edge[0]));
      const turn = (candidate: [Vec3, Vec3]) => {
        const next = unit(sub(candidate[1], candidate[0]));
        return Math.atan2(
          dot(cross(incoming, next), normal),
          dot(incoming, next),
        );
      };
      edge = (from.get(key(edge[1])) ?? []).sort(
        (a, b) => turn(b) - turn(a),
      )[0];
    }
    if (edge && ring.length > 2) rings.push(ring);
  }
  return rings;
}

/** The whole flat face around one triangle, however it was triangulated. */
export function planarFace(
  soup: TriangleSoup,
  triangleIndex: number,
  hit?: Vec3,
): FaceLoop | null {
  const seed = triangle(soup, triangleIndex);
  const normal = unit(cross(sub(seed[1], seed[0]), sub(seed[2], seed[0])));
  if (length(normal) < 0.5) return null;
  const origin = seed[0];
  const edges = new Map<string, [Vec3, Vec3]>();
  for (let at = 0; at < triangleCount(soup); at += 1) {
    const points = triangle(soup, at);
    if (
      points.some((point) => Math.abs(dot(sub(point, origin), normal)) > 1e-4)
    )
      continue;
    const area = cross(sub(points[1], points[0]), sub(points[2], points[0]));
    if (dot(unit(area), normal) < 0.999) continue;
    for (let side = 0; side < 3; side += 1) {
      const a = points[side];
      const b = points[(side + 1) % 3];
      const reverse = `${key(b)}|${key(a)}`;
      if (edges.has(reverse)) edges.delete(reverse);
      else edges.set(`${key(a)}|${key(b)}`, [a, b]);
    }
  }
  // Neighbouring pieces can meet partway along an edge.
  const corners = [
    ...new Map([...edges.values()].map((edge) => [key(edge[0]), edge[0]])),
  ].map(([, point]) => point);
  const split = new Map<string, [Vec3, Vec3]>();
  for (const [a, b] of edges.values()) {
    const along = sub(b, a);
    const size = length(along);
    const direction = unit(along);
    const stops = corners
      .map((point) => ({ point, at: dot(sub(point, a), direction) }))
      .filter(
        ({ point, at }) =>
          at > 1e-4 &&
          at < size - 1e-4 &&
          length(sub(point, add(a, direction, at))) < 1e-4,
      )
      .sort((left, right) => left.at - right.at)
      .map(({ point }) => point);
    const run = [a, ...stops, b];
    for (let at = 1; at < run.length; at += 1) {
      const reverse = `${key(run[at])}|${key(run[at - 1])}`;
      if (split.has(reverse)) split.delete(reverse);
      else
        split.set(`${key(run[at - 1])}|${key(run[at])}`, [
          run[at - 1],
          run[at],
        ]);
    }
  }
  const rings = chain([...split.values()], normal)
    .map(simplifyRing)
    .filter((ring) => ring.length > 2);
  const inside =
    hit ??
    (seed[0].map(
      (value, axis) => (value + seed[1][axis] + seed[2][axis]) / 3,
    ) as Vec3);
  const outer = rings.find(
    (ring) =>
      dot(ringNormal(ring), normal) > 0 && insideRing(inside, ring, normal),
  );
  if (!outer) return null;
  return {
    origin,
    normal,
    outer,
    holes: rings.filter(
      (ring) =>
        dot(ringNormal(ring), normal) < 0 && insideRing(ring[0], outer, normal),
    ),
  };
}

/** Closed shells of a mesh with their signed volume; cavities are negative. */
export function meshShells(soup: TriangleSoup) {
  const count = triangleCount(soup);
  const parent = Array.from({ length: count }, (_, at) => at);
  const find = (at: number): number => {
    while (parent[at] !== at) at = parent[at] = parent[parent[at]];
    return at;
  };
  const seen = new Map<string, number>();
  for (let at = 0; at < count; at += 1)
    for (const point of triangle(soup, at)) {
      const other = seen.get(key(point));
      if (other === undefined) seen.set(key(point), at);
      else parent[find(at)] = find(other);
    }
  const shells = new Map<number, { triangles: number[]; volume: number }>();
  for (let at = 0; at < count; at += 1) {
    const root = find(at);
    const shell = shells.get(root) ?? { triangles: [], volume: 0 };
    const [a, b, c] = triangle(soup, at);
    shell.triangles.push(at);
    shell.volume += dot(a, cross(b, c)) / 6;
    shells.set(root, shell);
  }
  return [...shells.values()];
}

/** Line pieces where a plane passes through a mesh. */
export function cutSegments(
  soup: TriangleSoup,
  normal: Vec3,
  offset: number,
): Array<[Vec3, Vec3]> {
  const segments: Array<[Vec3, Vec3]> = [];
  for (let at = 0; at < triangleCount(soup); at += 1) {
    const points = triangle(soup, at);
    const sides = points.map((point) => dot(point, normal) - offset);
    if (sides.every((side) => side >= 0) || sides.every((side) => side < 0))
      continue;
    const crossing: Vec3[] = [];
    for (let edge = 0; edge < 3; edge += 1) {
      const next = (edge + 1) % 3;
      if (sides[edge] >= 0 === sides[next] >= 0) continue;
      const share = sides[edge] / (sides[edge] - sides[next]);
      crossing.push(add(points[edge], sub(points[next], points[edge]), share));
    }
    if (crossing.length === 2) segments.push([crossing[0], crossing[1]]);
  }
  return segments;
}
