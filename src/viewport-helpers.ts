import * as THREE from "three";
import type { GeometryMesh } from "./geometry-client";
import { materialDefinition, visualMaterialIdFor } from "./materials";
import type { ProjectVisualization, Vec3 } from "./model";
import { visualAssetLibrary } from "./visual-assets";
import {
  proceduralMaterialMaps,
  supportsProceduralMaterial,
} from "./procedural-materials";

type CameraFit = {
  position: THREE.Vector3;
  target: THREE.Vector3;
};

export const addBaseFramingMargin = (
  box: THREE.Box3,
  minimumMargin = 0.45,
  heightRatio = 0.08,
) => {
  if (box.isEmpty()) return box.clone();
  const result = box.clone();
  const height = Math.max(0, result.max.y - result.min.y);
  result.min.y -= Math.max(minimumMargin, height * heightRatio);
  return result;
};

const boxCorners = (box: THREE.Box3) => {
  const { min, max } = box;
  return [
    new THREE.Vector3(min.x, min.y, min.z),
    new THREE.Vector3(min.x, min.y, max.z),
    new THREE.Vector3(min.x, max.y, min.z),
    new THREE.Vector3(min.x, max.y, max.z),
    new THREE.Vector3(max.x, min.y, min.z),
    new THREE.Vector3(max.x, min.y, max.z),
    new THREE.Vector3(max.x, max.y, min.z),
    new THREE.Vector3(max.x, max.y, max.z),
  ];
};

const cameraBasis = (
  position: THREE.Vector3,
  target: THREE.Vector3,
  up: THREE.Vector3,
) => {
  const backward = position.clone().sub(target);
  if (backward.lengthSq() < 0.000001) backward.set(1, 0.75, 1);
  backward.normalize();
  const forward = backward.clone().negate();
  const right = forward.clone().cross(up);
  if (right.lengthSq() < 0.000001) right.set(1, 0, 0);
  right.normalize();
  const vertical = right.clone().cross(forward).normalize();
  return { backward, forward, right, vertical };
};

export const fitPerspectiveCameraToBox = (
  box: THREE.Box3,
  position: THREE.Vector3,
  target: THREE.Vector3,
  up: THREE.Vector3,
  fieldOfViewDegrees: number,
  aspect: number,
  padding = 1.15,
): CameraFit & { distance: number } => {
  const center = box.getCenter(new THREE.Vector3());
  const { backward, forward, right, vertical } = cameraBasis(
    position,
    target,
    up,
  );
  const verticalTangent = Math.tan(
    THREE.MathUtils.degToRad(fieldOfViewDegrees) / 2,
  );
  const horizontalTangent = verticalTangent * Math.max(aspect, 0.0001);
  let distance = 0.1;
  for (const corner of boxCorners(box)) {
    const offset = corner.sub(center);
    const depthOffset = offset.dot(forward);
    distance = Math.max(
      distance,
      (Math.abs(offset.dot(right)) * padding) / horizontalTangent - depthOffset,
      (Math.abs(offset.dot(vertical)) * padding) / verticalTangent -
        depthOffset,
    );
  }
  return {
    target: center,
    position: center.clone().addScaledVector(backward, distance),
    distance,
  };
};

export const fitOrthographicCameraToBox = (
  box: THREE.Box3,
  position: THREE.Vector3,
  target: THREE.Vector3,
  up: THREE.Vector3,
  frustumWidth: number,
  frustumHeight: number,
  padding = 1.12,
): CameraFit & { zoom: number } => {
  const center = box.getCenter(new THREE.Vector3());
  const { backward, right, vertical } = cameraBasis(position, target, up);
  let halfWidth = 0.05;
  let halfHeight = 0.05;
  for (const corner of boxCorners(box)) {
    const offset = corner.sub(center);
    halfWidth = Math.max(halfWidth, Math.abs(offset.dot(right)));
    halfHeight = Math.max(halfHeight, Math.abs(offset.dot(vertical)));
  }
  const distance = Math.max(
    position.distanceTo(target),
    box.getSize(new THREE.Vector3()).length(),
  );
  return {
    target: center,
    position: center.clone().addScaledVector(backward, distance),
    zoom: Math.min(
      frustumWidth / (2 * halfWidth * padding),
      frustumHeight / (2 * halfHeight * padding),
    ),
  };
};

export const snapToleranceForCamera = (
  camera: THREE.PerspectiveCamera | THREE.OrthographicCamera,
  worldPoint: THREE.Vector3,
  viewportHeight: number,
  pixelRadius = 10,
  minimum = 0.04,
  maximum = 0.5,
) => {
  const height = Math.max(1, viewportHeight);
  let worldUnitsPerPixel: number;
  if (camera instanceof THREE.PerspectiveCamera) {
    const forward = camera.getWorldDirection(new THREE.Vector3());
    const depth = Math.max(
      camera.near,
      worldPoint.clone().sub(camera.position).dot(forward),
    );
    worldUnitsPerPixel =
      (2 * depth * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2)) / height;
  } else {
    worldUnitsPerPixel =
      Math.abs(camera.top - camera.bottom) /
      Math.max(camera.zoom, 0.0001) /
      height;
  }
  return THREE.MathUtils.clamp(
    worldUnitsPerPixel * Math.max(1, pixelRadius),
    minimum,
    maximum,
  );
};

export const normalizeWheelDelta = (
  deltaY: number,
  deltaMode: number,
  pageHeight: number,
) =>
  deltaY *
  (deltaMode === 1 ? 16 : deltaMode === 2 ? Math.max(pageHeight, 1) : 1);

export const zoomCameraFromWheel = (
  camera: THREE.PerspectiveCamera | THREE.OrthographicCamera,
  target: THREE.Vector3,
  deltaPixels: number,
  limits: {
    minDistance: number;
    maxDistance: number;
    minZoom: number;
    maxZoom: number;
  },
) => {
  const scale = Math.exp(
    THREE.MathUtils.clamp(deltaPixels, -240, 240) * 0.0018,
  );
  if (camera instanceof THREE.PerspectiveCamera) {
    const offset = camera.position.clone().sub(target);
    const distance = THREE.MathUtils.clamp(
      offset.length() * scale,
      limits.minDistance,
      limits.maxDistance,
    );
    if (offset.lengthSq() < 0.000001) offset.set(0, 0, 1);
    camera.position
      .copy(target)
      .add(offset.normalize().multiplyScalar(distance));
    return distance;
  }
  camera.zoom = THREE.MathUtils.clamp(
    camera.zoom / scale,
    limits.minZoom,
    limits.maxZoom,
  );
  camera.updateProjectionMatrix();
  return camera.zoom;
};

export const disposeObjectResources = (root: THREE.Object3D) => {
  const materials = new Set<THREE.Material>();
  root.traverse((object) => {
    const renderable = object as THREE.Mesh;
    renderable.geometry?.dispose();
    const assigned = renderable.material;
    if (Array.isArray(assigned))
      assigned.forEach((material) => materials.add(material));
    else if (assigned) materials.add(assigned);
  });
  for (const material of materials) {
    material.userData.disposed = true;
    for (const value of Object.values(material))
      if (value instanceof THREE.Texture) value.dispose();
    material.dispose();
  }
};

export const clearAndDispose = (group: THREE.Group) => {
  disposeObjectResources(group);
  group.clear();
};

export const materialFor = (
  kind: string,
  selected: boolean,
  anisotropy = 1,
  visualization?: Pick<ProjectVisualization, "materialBindings">,
) => {
  const visualId = visualization
    ? visualMaterialIdFor(visualization, kind)
    : kind;
  const definition = materialDefinition(visualId);
  const material = new THREE.MeshPhysicalMaterial({
    color: selected ? 0xe5a96a : new THREE.Color(...definition.baseColor),
    roughness: selected ? 0.42 : definition.roughness,
    metalness: selected ? 0 : definition.metallic,
    normalScale: new THREE.Vector2(
      definition.normalStrength,
      definition.normalStrength,
    ),
    aoMapIntensity: definition.ambientOcclusionStrength,
    opacity: definition.opacity,
    transparent: definition.opacity < 1 || definition.transmission > 0,
    transmission: definition.transmission,
    ior: definition.ior,
    clearcoat: definition.clearcoat,
    clearcoatRoughness: definition.clearcoatRoughness,
    sheen: definition.sheen,
    sheenColor: new THREE.Color(...definition.sheenColor),
    emissive: selected
      ? 0x241207
      : new THREE.Color(...definition.emissiveColor),
    emissiveIntensity: selected ? 0.35 : definition.emissiveIntensity,
    side: definition.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
  });
  material.envMapIntensity = definition.metallic > 0.5 ? 1.1 : 0.55;
  const assignMaps = (maps: ReturnType<typeof proceduralMaterialMaps>) => {
    if (!material.userData.disposed) {
      material.map = maps.map;
      material.normalMap = maps.normalMap;
      material.roughnessMap = maps.roughnessMap;
      material.aoMap = maps.aoMap ?? null;
      material.displacementMap = maps.displacementMap ?? null;
      material.displacementScale = definition.displacementScale;
      material.alphaMap = maps.alphaMap ?? null;
      material.emissiveMap = maps.emissiveMap ?? null;
      material.color.set(selected ? 0xe5a96a : 0xffffff);
      material.needsUpdate = true;
    } else Object.values(maps).forEach((texture) => texture.dispose());
  };
  if (definition.textures)
    void visualAssetLibrary
      .materialMaps(definition.textures, anisotropy)
      .then(assignMaps)
      .catch((error: unknown) => {
        material.userData.visualAssetError =
          error instanceof Error ? error.message : String(error);
        material.userData.visualAssetStatus = "degraded";
      });
  else if (supportsProceduralMaterial(definition))
    assignMaps(proceduralMaterialMaps(definition, anisotropy));
  return material;
};

// Scope each cache to one scene group rebuild. clearAndDispose releases shared
// materials once and never leaves a later rebuild holding a disposed texture.
export function createModelMaterials(
  visualization: Pick<ProjectVisualization, "materialBindings">,
  anisotropy: number,
  perspective: boolean,
) {
  const materials = new Map<string, THREE.Material>();
  return (kind: string, selected: boolean, faded: boolean) => {
    const key = JSON.stringify([kind, selected, faded]);
    const cached = materials.get(key);
    if (cached) return cached;
    const definition = materialDefinition(
      visualMaterialIdFor(visualization, kind),
    );
    const material = perspective
      ? materialFor(kind, selected, anisotropy, visualization)
      : new THREE.MeshLambertMaterial({
          color: selected ? 0xffac58 : new THREE.Color(...definition.baseColor),
          side: definition.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
          opacity: definition.opacity,
          transparent: definition.opacity < 1,
        });
    if (faded) {
      material.transparent = true;
      material.opacity = 0.12;
      material.depthWrite = false;
    }
    materials.set(key, material);
    return material;
  };
}

export const applyMeterScaledUvs = (geometry: THREE.BufferGeometry) => {
  const positions = geometry.getAttribute("position");
  const normals = geometry.getAttribute("normal");
  if (!positions) return geometry;
  const uv = new Float32Array(positions.count * 2);
  for (let index = 0; index < positions.count; index += 1) {
    const x = positions.getX(index);
    const y = positions.getY(index);
    const z = positions.getZ(index);
    const nx = Math.abs(normals?.getX(index) ?? 0);
    const ny = Math.abs(normals?.getY(index) ?? 1);
    const nz = Math.abs(normals?.getZ(index) ?? 0);
    const uvIndex = index * 2;
    if (ny >= nx && ny >= nz) {
      uv[uvIndex] = x;
      uv[uvIndex + 1] = z;
    } else if (nx >= nz) {
      uv[uvIndex] = z;
      uv[uvIndex + 1] = y;
    } else {
      uv[uvIndex] = x;
      uv[uvIndex + 1] = y;
    }
  }
  geometry.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  return geometry;
};

/** A plain extrusion in level coordinates, without the geometry engine. */
export const extrusionGeometry = (
  profile: Vec3[],
  holes: Vec3[][],
  height: number,
) => {
  const trace = <Path extends THREE.Path>(path: Path, ring: Vec3[]) => {
    ring.forEach((point, index) =>
      index === 0
        ? path.moveTo(point[0], -point[2])
        : path.lineTo(point[0], -point[2]),
    );
    path.closePath();
    return path;
  };
  const shape = trace(new THREE.Shape(), profile);
  shape.holes = holes.map((hole) => trace(new THREE.Path(), hole));
  return new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.01, height),
    bevelEnabled: false,
  })
    .rotateX(-Math.PI / 2)
    .translate(0, profile[0]?.[1] ?? 0, 0);
};

export const geometryFromOcct = (mesh: GeometryMesh) => {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(mesh.positions, 3),
  );
  geometry.setAttribute(
    "normal",
    new THREE.Float32BufferAttribute(mesh.normals, 3),
  );
  geometry.setIndex(mesh.indices);
  applyMeterScaledUvs(geometry);
  geometry.computeBoundingSphere();
  return geometry;
};
