import * as THREE from "three";
import type { MoveAxis } from "./move-tool";
import { MOVE_AXES } from "./move-tool";

export type SnapKind = "endpoint" | "midpoint" | "edge" | "face";
export type SceneSnap = {
  kind: SnapKind;
  point: THREE.Vector3;
  id?: string;
  /** The model edge under the pointer, for tools that pick edges. */
  edge?: [THREE.Vector3, THREE.Vector3];
};
export const SNAP_LABELS: Record<SnapKind, string> = {
  endpoint: "Endpoint",
  midpoint: "Midpoint",
  edge: "On edge",
  face: "On face",
};
export const SNAP_COLORS: Record<SnapKind, number> = {
  endpoint: 0x58b368,
  midpoint: 0x35b6c9,
  edge: 0xe0564b,
  face: 0x4f8fe6,
};

const POINT_PIXELS = 11;
const EDGE_PIXELS = 7;
const edgeCache = new WeakMap<THREE.BufferGeometry, Float32Array>();
const edgesOf = (geometry: THREE.BufferGeometry) => {
  const known = edgeCache.get(geometry);
  if (known) return known;
  const edges = new THREE.EdgesGeometry(geometry, 25);
  const points = edges.getAttribute("position").array as Float32Array;
  edgeCache.set(geometry, points);
  edges.dispose();
  return points;
};

export type SnapView = {
  camera: THREE.Camera;
  width: number;
  height: number;
  pointer: [number, number];
  ray: THREE.Ray;
};
const toScreen = (view: SnapView, point: THREE.Vector3) => {
  const projected = point.clone().project(view.camera);
  return projected.z > 1 || projected.z < -1
    ? null
    : new THREE.Vector2(
        ((projected.x + 1) / 2) * view.width,
        ((1 - projected.y) / 2) * view.height,
      );
};

/** The point on a line that lies closest to the pointer ray. */
export function closestOnLine(
  ray: THREE.Ray,
  origin: THREE.Vector3,
  direction: THREE.Vector3,
): number | null {
  const alignment = ray.direction.dot(direction);
  const spread = 1 - alignment * alignment;
  if (spread < 0.0005) return null;
  const toOrigin = origin.clone().sub(ray.origin);
  return (
    (alignment * ray.direction.dot(toOrigin) - direction.dot(toOrigin)) / spread
  );
}

/** Finds the corner, midpoint, edge or face under the pointer. */
export function snapToScene(
  view: SnapView,
  meshes: THREE.Mesh[],
  front: { distance: number; point: THREE.Vector3; id?: string } | null,
  visible: (point: THREE.Vector3) => boolean = () => true,
): SceneSnap | null {
  const pointer = new THREE.Vector2(...view.pointer);
  const reach = front ? front.distance * 1.004 + 0.02 : Infinity;
  const rank = { endpoint: 0, midpoint: 1, edge: 2 } as const;
  let best: (SceneSnap & { pixels: number; rank: number }) | null = null;
  const offer = (
    kind: keyof typeof rank,
    point: THREE.Vector3,
    pixels: number,
    mesh: THREE.Mesh,
    edge: [THREE.Vector3, THREE.Vector3],
  ) => {
    if (
      best &&
      (best.rank < rank[kind] ||
        (best.rank === rank[kind] && best.pixels <= pixels + 0.01))
    )
      return;
    if (view.ray.origin.distanceTo(point) > reach || !visible(point)) return;
    best = {
      kind,
      point: point.clone(),
      pixels,
      rank: rank[kind],
      id: elementIdOf(mesh),
      edge,
    };
  };
  const sphere = new THREE.Sphere();
  for (const mesh of meshes) {
    const { geometry } = mesh;
    if (!geometry.boundingSphere) geometry.computeBoundingSphere();
    sphere.copy(geometry.boundingSphere!).applyMatrix4(mesh.matrixWorld);
    // A generous margin: about 40 pixels at the object's distance.
    const away = Math.max(0.1, view.ray.origin.distanceTo(sphere.center));
    sphere.radius += (away * 40) / view.height;
    if (!view.ray.intersectsSphere(sphere)) continue;
    const points = edgesOf(geometry);
    for (let at = 0; at < points.length; at += 6) {
      const a = new THREE.Vector3(points[at], points[at + 1], points[at + 2]);
      const b = new THREE.Vector3(
        points[at + 3],
        points[at + 4],
        points[at + 5],
      );
      a.applyMatrix4(mesh.matrixWorld);
      b.applyMatrix4(mesh.matrixWorld);
      const from = toScreen(view, a);
      const to = toScreen(view, b);
      const edge: [THREE.Vector3, THREE.Vector3] = [a, b];
      if (from && from.distanceTo(pointer) < POINT_PIXELS)
        offer("endpoint", a, from.distanceTo(pointer), mesh, edge);
      if (to && to.distanceTo(pointer) < POINT_PIXELS)
        offer("endpoint", b, to.distanceTo(pointer), mesh, edge);
      if (!from || !to) continue;
      const nearest = new THREE.Line3(
        new THREE.Vector3(from.x, from.y, 0),
        new THREE.Vector3(to.x, to.y, 0),
      ).closestPointToPoint(
        new THREE.Vector3(pointer.x, pointer.y, 0),
        true,
        new THREE.Vector3(),
      );
      const pixels = Math.hypot(nearest.x - pointer.x, nearest.y - pointer.y);
      if (pixels >= POINT_PIXELS) continue;
      const middle = a.clone().lerp(b, 0.5);
      const mid = toScreen(view, middle);
      if (
        mid &&
        mid.distanceTo(pointer) < POINT_PIXELS &&
        from.distanceTo(to) > POINT_PIXELS * 4
      )
        offer("midpoint", middle, mid.distanceTo(pointer), mesh, edge);
      if (pixels >= EDGE_PIXELS) continue;
      const span = b.clone().sub(a);
      const size = span.length();
      const along = closestOnLine(view.ray, a, span.normalize());
      if (along === null) continue;
      offer(
        "edge",
        a.clone().addScaledVector(span, Math.max(0, Math.min(size, along))),
        pixels,
        mesh,
        edge,
      );
    }
  }
  if (best) {
    const {
      pixels: _pixels,
      rank: _rank,
      ...snap
    } = best as SceneSnap & {
      pixels: number;
      rank: number;
    };
    return snap;
  }
  return front ? { kind: "face", point: front.point, id: front.id } : null;
}

/** The axis line through a point that the pointer is lined up with. */
export function snapToAxis(
  view: SnapView,
  anchor: THREE.Vector3,
  axes: MoveAxis[],
): { axis: MoveAxis; point: THREE.Vector3 } | null {
  const pointer = new THREE.Vector2(...view.pointer);
  const start = toScreen(view, anchor);
  if (!start || start.distanceTo(pointer) < POINT_PIXELS * 1.5) return null;
  let best: { axis: MoveAxis; pixels: number } | null = null;
  for (const axis of axes) {
    const direction = new THREE.Vector3(...MOVE_AXES[axis].direction);
    const end = toScreen(view, anchor.clone().addScaledVector(direction, 0.1));
    if (!end) continue;
    const line = end.sub(start);
    if (line.length() < 0.5) continue;
    line.normalize();
    const offset = pointer.clone().sub(start);
    const pixels = Math.abs(offset.x * line.y - offset.y * line.x);
    if (pixels < EDGE_PIXELS && (!best || pixels < best.pixels))
      best = { axis, pixels };
  }
  if (!best) return null;
  const direction = new THREE.Vector3(...MOVE_AXES[best.axis].direction);
  const along = closestOnLine(view.ray, anchor, direction);
  return along === null
    ? null
    : {
        axis: best.axis,
        point: anchor.clone().addScaledVector(direction, along),
      };
}

export function elementIdOf(object: THREE.Object3D | null) {
  let current = object;
  while (current && !current.userData.elementId) current = current.parent;
  return current?.userData.elementId as string | undefined;
}
