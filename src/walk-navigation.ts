import * as THREE from "three";
import type { Vec3 } from "./model";

const WALK_RADIUS = 0.3;
const MAX_STEP_HEIGHT = 0.45;
const GROUND_PROBE_DEPTH = 4;

const walkMeshes = (roots: THREE.Object3D[]) => {
  const meshes: THREE.Mesh[] = [];
  for (const root of roots)
    root.traverse((object) => {
      if (object instanceof THREE.Mesh && object.visible) meshes.push(object);
    });
  return meshes;
};

export const createWalkNavigationHooks = (
  roots: THREE.Object3D[],
  fallbackGround = 0,
  eyeHeightMeters = 1.65,
) => {
  const meshes = walkMeshes(roots);
  const raycaster = new THREE.Raycaster();
  const down = new THREE.Vector3(0, -1, 0);

  const groundHeight = (position: Vec3, eyeHeight: number) => {
    const currentFeet = position[1] - eyeHeight;
    raycaster.set(
      new THREE.Vector3(
        position[0],
        currentFeet + MAX_STEP_HEIGHT + 0.05,
        position[2],
      ),
      down,
    );
    raycaster.near = 0;
    raycaster.far = GROUND_PROBE_DEPTH;
    const hit = raycaster
      .intersectObjects(meshes, false)
      .find((intersection) => {
        const normal = intersection.face?.normal.clone();
        if (!normal) return false;
        normal.transformDirection(intersection.object.matrixWorld);
        return normal.y > 0.55;
      });
    return hit?.point.y ?? fallbackGround;
  };

  const blocked = (from: Vec3, desired: Vec3) => {
    const delta = new THREE.Vector3(
      desired[0] - from[0],
      0,
      desired[2] - from[2],
    );
    const distance = delta.length();
    if (distance < 1e-6) return false;
    delta.normalize();
    for (const height of [0.35, 1, 1.55]) {
      raycaster.set(
        new THREE.Vector3(from[0], from[1] - eyeHeightMeters + height, from[2]),
        delta,
      );
      raycaster.near = 0;
      raycaster.far = distance + WALK_RADIUS;
      const hit = raycaster.intersectObjects(meshes, false)[0];
      if (hit && hit.distance <= distance + WALK_RADIUS) return true;
    }
    return false;
  };

  const resolveCollision = (from: Vec3, desired: Vec3): Vec3 => {
    if (!blocked(from, desired)) return desired;
    const alongX: Vec3 = [desired[0], desired[1], from[2]];
    if (!blocked(from, alongX)) return alongX;
    const alongZ: Vec3 = [from[0], desired[1], desired[2]];
    if (!blocked(from, alongZ)) return alongZ;
    return [...from];
  };

  return { groundHeight, resolveCollision };
};
