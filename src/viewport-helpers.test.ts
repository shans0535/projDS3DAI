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

describe("viewport presentation materials and shadow budget", () => {
  it("computes shadow budgets and physical/procedural material responses with meter-scaled UVs", () => {
    expect(authoredShadowBudget(16)).toBe(0);
    expect(authoredShadowBudget(20)).toBe(2);
    expect(authoredShadowBudget(24)).toBe(4);

    const timber = materialFor("timber", false);
    const steel = materialFor("steel", false);
    const brick = materialFor("brick", false, 4);
    const selected = materialFor("steel", true);
    expect(timber).toBeInstanceOf(THREE.MeshPhysicalMaterial);
    expect(timber.clearcoat).toBeGreaterThan(0);
    expect(timber.sheen).toBeGreaterThan(0);
    expect(steel.metalness).toBeGreaterThan(0.8);
    expect(steel.envMapIntensity).toBeGreaterThan(timber.envMapIntensity);
    expect(brick.map).toBeDefined();
    expect(brick.normalMap).toBeDefined();
    expect(brick.roughnessMap).toBeDefined();
    expect(brick.map?.anisotropy).toBe(4);
    expect(selected.metalness).toBe(0);
    expect(selected.emissiveIntensity).toBeGreaterThan(0);
    timber.dispose();
    steel.dispose();
    brick.dispose();
    selected.dispose();

    expect(MATERIAL_CATALOG.plaster.textures).toMatchObject({
      id: "plaster",
      albedo: "/assets/visual/plaster/albedo.jpg",
      scaleMeters: 2,
    });
    expect(MATERIAL_CATALOG.landscape.textures?.scaleMeters).toBeGreaterThan(2);
    expect(MATERIAL_CATALOG.steel.textures).toBeUndefined();

    const geometry = applyMeterScaledUvs(new THREE.BoxGeometry(2, 3, 4));
    const uv = geometry.getAttribute("uv");
    expect(uv).toBeDefined();
    expect(uv.count).toBe(geometry.getAttribute("position").count);
    expect(Array.from(uv.array).every(Number.isFinite)).toBe(true);
    geometry.dispose();
  });

  it("shares materials within a rebuild, isolates selection/ghost levels/disposal, and retains physical perspective", () => {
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

    const physical = createModelMaterials({ materialBindings: [] }, 1, true);
    expect(physical("steel", false, false)).toBeInstanceOf(
      THREE.MeshPhysicalMaterial,
    );
  });
});

describe("viewport camera fitting, snapping, and zoom", () => {
  const box = new THREE.Box3(
    new THREE.Vector3(-8, 0, -10),
    new THREE.Vector3(8, 11, 8),
  );

  it("adds base margin and frames bounds in perspective and orthographic cameras", () => {
    const framed = addBaseFramingMargin(box);
    expect(framed.min.y).toBeLessThan(box.min.y);
    expect(framed.max.y).toBe(box.max.y);
    expect(framed.min.x).toBe(box.min.x);

    const perspective = new THREE.PerspectiveCamera(44, 16 / 9, 0.1, 200);
    perspective.position.set(15.5, 7.4, 18);
    const pFit = fitPerspectiveCameraToBox(
      box,
      perspective.position,
      new THREE.Vector3(0, 3.1, 0.6),
      perspective.up,
      perspective.fov,
      perspective.aspect,
    );
    perspective.position.copy(pFit.position);
    perspective.lookAt(pFit.target);
    perspective.updateMatrixWorld(true);
    for (const x of [-8, 8])
      for (const y of [0, 11])
        for (const z of [-10, 8]) {
          const projected = new THREE.Vector3(x, y, z).project(perspective);
          expect(Math.abs(projected.x)).toBeLessThanOrEqual(1);
          expect(Math.abs(projected.y)).toBeLessThanOrEqual(1);
        }
    expect(pFit.target.toArray()).toEqual([0, 5.5, -1]);
    expect(pFit.distance).toBeGreaterThan(0);

    const ortho = new THREE.OrthographicCamera(-16, 16, 10, -10, 0.1, 200);
    ortho.position.set(0, 24, 0.001);
    const oFit = fitOrthographicCameraToBox(
      box,
      ortho.position,
      new THREE.Vector3(),
      ortho.up,
      ortho.right - ortho.left,
      ortho.top - ortho.bottom,
    );
    expect(oFit.target.toArray()).toEqual([0, 5.5, -1]);
    expect(oFit.zoom).toBeGreaterThan(0);
    expect(oFit.zoom).toBeLessThan(1);
  });

  it("computes bounded screen-space snap tolerances for perspective and orthographic cameras", () => {
    const perspective = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 200);
    perspective.position.set(0, 10, 10);
    perspective.lookAt(0, 0, 0);
    perspective.updateMatrixWorld(true);
    const near = snapToleranceForCamera(
      perspective,
      new THREE.Vector3(0, 5, 5),
      1000,
    );
    const far = snapToleranceForCamera(
      perspective,
      new THREE.Vector3(0, -20, -20),
      1000,
    );
    expect(far).toBeGreaterThan(near);
    expect(near).toBeGreaterThanOrEqual(0.04);
    expect(far).toBeLessThanOrEqual(0.5);

    const ortho = new THREE.OrthographicCamera(-10, 10, 10, -10, 0.1, 200);
    const point = new THREE.Vector3();
    const base = snapToleranceForCamera(ortho, point, 500);
    ortho.zoom = 2;
    const zoomed = snapToleranceForCamera(ortho, point, 500);
    const taller = snapToleranceForCamera(ortho, point, 1000);
    expect(zoomed).toBeLessThan(base);
    expect(taller).toBeLessThanOrEqual(zoomed);
  });

  it("normalizes wheel deltas and zooms/clamps perspective and orthographic cameras", () => {
    const limits = {
      minDistance: 1,
      maxDistance: 160,
      minZoom: 0.05,
      maxZoom: 40,
    };
    expect(normalizeWheelDelta(2, 0, 900)).toBe(2);
    expect(normalizeWheelDelta(2, 1, 900)).toBe(32);
    expect(normalizeWheelDelta(2, 2, 900)).toBe(1800);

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
    expect(zoomCameraFromWheel(camera, target, 120, limits)).toBeGreaterThan(
      zoomedIn,
    );

    const origin = new THREE.Vector3();
    const perspective = new THREE.PerspectiveCamera();
    perspective.position.set(0, 0, 1.01);
    expect(zoomCameraFromWheel(perspective, origin, -10000, limits)).toBe(1);

    const orthographic = new THREE.OrthographicCamera(-10, 10, 10, -10);
    orthographic.zoom = 39;
    expect(zoomCameraFromWheel(orthographic, origin, -10000, limits)).toBe(40);
    expect(
      zoomCameraFromWheel(orthographic, origin, 10000, limits),
    ).toBeLessThan(40);
  });
});
