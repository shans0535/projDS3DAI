import { describe, expect, it } from "vitest";
import * as THREE from "three";
import {
  addBaseFramingMargin,
  createModelMaterials,
  clearAndDispose,
  applyMeterScaledUvs,
  fitOrthographicCameraToBox,
  fitPerspectiveCameraToBox,
  materialFor,
  normalizeWheelDelta,
  snapToleranceForCamera,
  zoomCameraFromWheel,
} from "./viewport-helpers";
import { MATERIAL_CATALOG } from "./materials";
import { authoredShadowBudget } from "./Viewport";

describe("viewport lighting capability fallback", () => {
  it("reserves texture units used by physical materials on constrained GPUs", () => {
    expect(authoredShadowBudget(16)).toBe(0);
    expect(authoredShadowBudget(20)).toBe(2);
    expect(authoredShadowBudget(24)).toBe(4);
  });
});

describe("viewport presentation materials", () => {
  it("uses physically based surfaces with material-specific response", () => {
    const timber = materialFor("timber", false);
    const steel = materialFor("steel", false);

    expect(timber).toBeInstanceOf(THREE.MeshPhysicalMaterial);
    expect(timber.clearcoat).toBeGreaterThan(0);
    expect(timber.sheen).toBeGreaterThan(0);
    expect(steel.metalness).toBeGreaterThan(0.8);
    expect(steel.envMapIntensity).toBeGreaterThan(timber.envMapIntensity);

    timber.dispose();
    steel.dispose();
  });

  it("provides pinned texture metadata with real-world scale", () => {
    expect(MATERIAL_CATALOG.plaster.textures).toMatchObject({
      id: "plaster",
      albedo: "/assets/visual/plaster/albedo.jpg",
      scaleMeters: 2,
    });
    expect(MATERIAL_CATALOG.landscape.textures?.scaleMeters).toBeGreaterThan(2);
    expect(MATERIAL_CATALOG.steel.textures).toBeUndefined();
  });

  it("projects deterministic meter-scaled UVs onto geometry", () => {
    const geometry = applyMeterScaledUvs(new THREE.BoxGeometry(2, 3, 4));
    const uv = geometry.getAttribute("uv");

    expect(uv).toBeDefined();
    expect(uv.count).toBe(geometry.getAttribute("position").count);
    expect(Array.from(uv.array).every(Number.isFinite)).toBe(true);

    geometry.dispose();
  });

  it("adds deterministic surface variation when packaged maps are unavailable", () => {
    const brick = materialFor("brick", false, 4);

    expect(brick.map).toBeDefined();
    expect(brick.normalMap).toBeDefined();
    expect(brick.roughnessMap).toBeDefined();
    expect(brick.map?.anisotropy).toBe(4);

    brick.dispose();
  });

  it("keeps selection visible without turning the surface metallic", () => {
    const selected = materialFor("steel", true);

    expect(selected.metalness).toBe(0);
    expect(selected.emissiveIntensity).toBeGreaterThan(0);

    selected.dispose();
  });
});

describe("viewport camera fitting", () => {
  const box = new THREE.Box3(
    new THREE.Vector3(-8, 0, -10),
    new THREE.Vector3(8, 11, 8),
  );

  it("adds a visible margin below the model base", () => {
    const framed = addBaseFramingMargin(box);

    expect(framed.min.y).toBeLessThan(box.min.y);
    expect(framed.max.y).toBe(box.max.y);
    expect(framed.min.x).toBe(box.min.x);
  });

  it("frames every bound corner in a perspective camera", () => {
    const camera = new THREE.PerspectiveCamera(44, 16 / 9, 0.1, 200);
    camera.position.set(15.5, 7.4, 18);
    const fit = fitPerspectiveCameraToBox(
      box,
      camera.position,
      new THREE.Vector3(0, 3.1, 0.6),
      camera.up,
      camera.fov,
      camera.aspect,
    );
    camera.position.copy(fit.position);
    camera.lookAt(fit.target);
    camera.updateMatrixWorld(true);

    for (const x of [-8, 8])
      for (const y of [0, 11])
        for (const z of [-10, 8]) {
          const projected = new THREE.Vector3(x, y, z).project(camera);
          expect(Math.abs(projected.x)).toBeLessThanOrEqual(1);
          expect(Math.abs(projected.y)).toBeLessThanOrEqual(1);
        }
    expect(fit.target.toArray()).toEqual([0, 5.5, -1]);
    expect(fit.distance).toBeGreaterThan(0);
  });

  it("computes an orthographic zoom that contains the bounds", () => {
    const camera = new THREE.OrthographicCamera(-16, 16, 10, -10, 0.1, 200);
    camera.position.set(0, 24, 0.001);
    const fit = fitOrthographicCameraToBox(
      box,
      camera.position,
      new THREE.Vector3(),
      camera.up,
      camera.right - camera.left,
      camera.top - camera.bottom,
    );

    expect(fit.target.toArray()).toEqual([0, 5.5, -1]);
    expect(fit.zoom).toBeGreaterThan(0);
    expect(fit.zoom).toBeLessThan(1);
  });
});

describe("screen-space snap tolerance", () => {
  it("grows with perspective depth while remaining bounded", () => {
    const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 200);
    camera.position.set(0, 10, 10);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld(true);

    const near = snapToleranceForCamera(
      camera,
      new THREE.Vector3(0, 5, 5),
      1000,
    );
    const far = snapToleranceForCamera(
      camera,
      new THREE.Vector3(0, -20, -20),
      1000,
    );

    expect(far).toBeGreaterThan(near);
    expect(near).toBeGreaterThanOrEqual(0.04);
    expect(far).toBeLessThanOrEqual(0.5);
  });

  it("responds to orthographic zoom and viewport height", () => {
    const camera = new THREE.OrthographicCamera(-10, 10, 10, -10, 0.1, 200);
    const point = new THREE.Vector3();
    const base = snapToleranceForCamera(camera, point, 500);
    camera.zoom = 2;
    const zoomed = snapToleranceForCamera(camera, point, 500);
    const taller = snapToleranceForCamera(camera, point, 1000);

    expect(zoomed).toBeLessThan(base);
    expect(taller).toBeLessThanOrEqual(zoomed);
  });
});

describe("viewport wheel and touchpad zoom", () => {
  const limits = {
    minDistance: 1,
    maxDistance: 160,
    minZoom: 0.05,
    maxZoom: 40,
  };

  it("normalizes pixel, line, and page wheel deltas", () => {
    expect(normalizeWheelDelta(2, 0, 900)).toBe(2);
    expect(normalizeWheelDelta(2, 1, 900)).toBe(32);
    expect(normalizeWheelDelta(2, 2, 900)).toBe(1800);
  });

  it("zooms a perspective camera without changing its view direction", () => {
    const camera = new THREE.PerspectiveCamera();
    const target = new THREE.Vector3(1, 2, 3);
    camera.position.set(11, 7, 13);
    const direction = camera.position.clone().sub(target).normalize();
    const initialDistance = camera.position.distanceTo(target);

    const zoomedIn = zoomCameraFromWheel(camera, target, -120, limits);
    expect(zoomedIn).toBeLessThan(initialDistance);
    expect(
      camera.position.clone().sub(target).normalize().distanceTo(direction),
    ).toBeLessThan(0.000001);

    const zoomedOut = zoomCameraFromWheel(camera, target, 120, limits);
    expect(zoomedOut).toBeGreaterThan(zoomedIn);
  });

  it("clamps perspective distance and orthographic zoom", () => {
    const target = new THREE.Vector3();
    const perspective = new THREE.PerspectiveCamera();
    perspective.position.set(0, 0, 1.01);
    expect(zoomCameraFromWheel(perspective, target, -10000, limits)).toBe(1);

    const orthographic = new THREE.OrthographicCamera(-10, 10, 10, -10);
    orthographic.zoom = 39;
    expect(zoomCameraFromWheel(orthographic, target, -10000, limits)).toBe(40);
    expect(
      zoomCameraFromWheel(orthographic, target, 10000, limits),
    ).toBeLessThan(40);
  });
});

describe("viewport material reuse", () => {
  it("shares within a rebuild and isolates selection, ghost levels and disposal", () => {
    const create = () =>
      createModelMaterials({ materialBindings: [] }, 1, false);
    const get = create();
    const surface = get("steel", false, false);
    expect(surface).toBeInstanceOf(THREE.MeshLambertMaterial);
    expect(get("steel", false, false)).toBe(surface);
    expect(get("steel", true, false)).not.toBe(surface);
    expect(get("steel", false, true).opacity).toBe(0.12);
    expect(surface.opacity).toBe(1);
    const group = new THREE.Group();
    group.add(
      new THREE.Mesh(new THREE.BoxGeometry(), surface),
      new THREE.Mesh(new THREE.BoxGeometry(), surface),
    );
    let releases = 0;
    surface.addEventListener("dispose", () => releases++);
    clearAndDispose(group);
    expect(releases).toBe(1);
    expect(create()("steel", false, false)).not.toBe(surface);
  });

  it("retains physical materials for perspective views", () => {
    const get = createModelMaterials({ materialBindings: [] }, 1, true);
    expect(get("steel", false, false)).toBeInstanceOf(
      THREE.MeshPhysicalMaterial,
    );
  });
});
