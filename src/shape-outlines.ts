import type { Vec3 } from "./model";
import {
  add,
  cross,
  dot,
  length,
  planeAxes,
  simplifyRing,
  sub,
  times,
  unit,
} from "./solid-ops";

type Flat = [number, number];

/** An arc through two ends that bulges to the left by `bulge`. */
export function arcPoints(
  start: Vec3,
  end: Vec3,
  bulge: number,
  normal: Vec3,
  pieces?: (angle: number, radius: number) => number,
): Vec3[] {
  const chord = sub(end, start);
  const half = length(chord) / 2;
  const height = Math.abs(bulge);
  if (half < 0.005 || height < 0.002) return [];
  const along = unit(chord);
  const side = times(cross(normal, along), Math.sign(bulge));
  const radius = (half * half + height * height) / (2 * height);
  // Measured from the middle of the arc, so both ends land exactly.
  const reach = 2 * Math.atan2(height, half);
  const middle = times(add(start, end), 0.5);
  const center = add(middle, side, height - radius);
  const count =
    pieces?.(reach * 2, radius) ??
    Math.max(6, Math.min(96, Math.ceil((reach * 2) / 0.13)));
  return Array.from({ length: count + 1 }, (_, index) => {
    if (index === 0) return start;
    if (index === count) return end;
    const angle = -reach + (index * 2 * reach) / count;
    return add(
      add(center, along, Math.sin(angle) * radius),
      side,
      Math.cos(angle) * radius,
    );
  });
}

/** A regular polygon with one corner at `corner`. */
export function polygonPoints(
  center: Vec3,
  corner: Vec3,
  sides: number,
  normal: Vec3,
): Vec3[] {
  const arm = sub(corner, center);
  if (length(arm) < 0.005) return [];
  const across = cross(normal, arm);
  return Array.from({ length: sides }, (_, index) => {
    const angle = (index * Math.PI * 2) / sides;
    return add(add(center, arm, Math.cos(angle)), across, Math.sin(angle));
  });
}

const cross2 = (a: Flat, b: Flat) => a[0] * b[1] - a[1] * b[0];
const less = (a: Flat, b: Flat): Flat => [a[0] - b[0], a[1] - b[1]];
const crosses = (a: Flat, b: Flat, c: Flat, d: Flat) => {
  const turn = (p: Flat, q: Flat, r: Flat) => cross2(less(q, p), less(r, p));
  return (
    turn(a, b, c) * turn(a, b, d) < -1e-12 &&
    turn(c, d, a) * turn(c, d, b) < -1e-12
  );
};

/** Whether two outlines on the same plane cross each other. */
export function ringsCross(one: Vec3[], other: Vec3[], normal: Vec3) {
  const { u, v } = planeAxes(normal);
  const flat = (ring: Vec3[]) =>
    ring.map((point): Flat => [dot(point, u), dot(point, v)]);
  const [a, b] = [flat(one), flat(other)];
  return a.some((from, at) =>
    b.some((start, index) =>
      crosses(from, a[(at + 1) % a.length], start, b[(index + 1) % b.length]),
    ),
  );
}

export function ringContains(ring: Vec3[], point: Vec3, normal: Vec3) {
  const { u, v } = planeAxes(normal);
  const [x, y] = [dot(point, u), dot(point, v)];
  let inside = false;
  for (let at = 0; at < ring.length; at += 1) {
    const [ax, ay] = [dot(ring[at], u), dot(ring[at], v)];
    const next = ring[(at + 1) % ring.length];
    const [bx, by] = [dot(next, u), dot(next, v)];
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax)
      inside = !inside;
  }
  return inside;
}

/**
 * Moves every side of an outline by the same distance: positive grows it,
 * negative shrinks it. Sides that shrink away are dropped. Returns null when
 * nothing sensible is left.
 */
export function offsetRing(
  ring: Vec3[],
  normal: Vec3,
  distance: number,
): Vec3[] | null {
  const source = simplifyRing(ring);
  if (source.length < 3) return null;
  if (Math.abs(distance) < 1e-6) return source;
  const { u, v } = planeAxes(normal);
  const origin = source[0];
  const flat = source.map((point): Flat => {
    const offset = sub(point, origin);
    return [dot(offset, u), dot(offset, v)];
  });
  const area = flat.reduce(
    (sum, point, at) => sum + cross2(point, flat[(at + 1) % flat.length]),
    0,
  );
  const outward = area > 0 ? 1 : -1;
  let sides = flat.map((from, at) => {
    const to = flat[(at + 1) % flat.length];
    const size = Math.hypot(to[0] - from[0], to[1] - from[1]);
    const along: Flat = [(to[0] - from[0]) / size, (to[1] - from[1]) / size];
    const push = distance * outward;
    return {
      point: [from[0] + along[1] * push, from[1] - along[0] * push] as Flat,
      along,
    };
  });
  for (;;) {
    if (sides.length < 3) return null;
    const corners: Flat[] = [];
    for (let at = 0; at < sides.length; at += 1) {
      const before = sides[(at + sides.length - 1) % sides.length];
      const side = sides[at];
      const turn = cross2(before.along, side.along);
      if (Math.abs(turn) < 1e-6) {
        // Neighbours that became parallel only meet when they line up.
        if (Math.abs(cross2(less(side.point, before.point), side.along)) > 1e-6)
          return null;
        corners.push(side.point);
        continue;
      }
      const reach = cross2(less(side.point, before.point), side.along) / turn;
      corners.push([
        before.point[0] + before.along[0] * reach,
        before.point[1] + before.along[1] * reach,
      ]);
    }
    const lengths = sides.map((side, at) => {
      const [dx, dy] = less(corners[(at + 1) % sides.length], corners[at]);
      return dx * side.along[0] + dy * side.along[1];
    });
    const shortest = Math.min(...lengths);
    if (shortest > 1e-4) {
      for (let at = 0; at < corners.length; at += 1)
        for (let other = at + 2; other < corners.length; other += 1)
          if (
            (other + 1) % corners.length !== at &&
            crosses(
              corners[at],
              corners[at + 1],
              corners[other],
              corners[(other + 1) % corners.length],
            )
          )
            return null;
      const left = corners.reduce(
        (sum, point, at) =>
          sum + cross2(point, corners[(at + 1) % corners.length]),
        0,
      );
      if (left * outward < 1e-6) return null;
      return corners.map(([x, y]) => add(add(origin, u, x), v, y));
    }
    sides = sides.filter((_, at) => at !== lengths.indexOf(shortest));
  }
}

/** Reads "x5" or "5*" as five in a row, and "/5" as five in between. */
export function parseRepeat(
  text: string,
): { count: number; divide: boolean } | null {
  const match = /^\s*(?:([x*/])\s*(\d{1,3})|(\d{1,3})\s*([x*/]))\s*$/i.exec(
    text,
  );
  if (!match) return null;
  const count = Number(match[2] ?? match[3]);
  return count >= 1 ? { count, divide: (match[1] ?? match[4]) === "/" } : null;
}
