import { describe, expect, it } from "vitest";
import * as THREE from "three";
import type { HostedOpening, RoadCorridor, Roof, Stair, Wall } from "./model";
import { disposeObjectResources } from "./viewport-helpers";
import {
  addOpeningVisual,
  addRoof,
  addStair,
  createRoadMesh,
  presentationMaterial,
} from "./viewport-scene-builders";

const stair: Stair = {
  id: "stair-1",
  name: "Test stair",
  start: [0, 0, 0],
  end: [4, 0, 0],
  width: 1,
  height: 3,
  riserCount: 12,
  treadDepth: 0.25,
  material: "timber",
  levelId: "ground",
  targetLevelId: "upper",
};
const roof: Roof = {
  id: "roof-1",
  name: "Test roof",
  start: [0, 0, 0],
  end: [6, 0, 4],
  baseElevation: 3,
  thickness: 0.2,
  rise: 1.5,
  gableAxis: "x",
  material: "timber",
  levelId: "ground",
};
const wall: Wall = {
  id: "wall-1",
  name: "Test wall",
  start: [0, 0, 0],
  end: [6, 0, 0],
  height: 3,
  thickness: 0.2,
  material: "plaster",
  levelId: "ground",
};
const opening = (type: HostedOpening["type"]): HostedOpening => ({
  id: `${type}-1`,
  name: `Test ${type}`,
  type,
  hostWallId: wall.id,
  offset: 3,
  width: type === "window" ? 2.6 : 1.1,
  height: type === "window" ? 1.4 : 2.2,
  sillHeight: type === "window" ? 0.8 : 0,
  levelId: "ground",
});

describe("viewport scene builders", () => {
  it("builds an indexed road mesh with stable viewport metadata", () => {
    const road: RoadCorridor = {
      id: "road-1",
      name: "Access",
      alignment: [
        [0, 0],
        [10, 0],
      ],
      profile: [
        { station: 0, elevation: 1 },
        { station: 10, elevation: 2 },
      ],
      width: 6,
      crossfall: 0.02,
      sideSlopes: { cut: 2, fill: 3 },
      catchWidth: 15,
      material: "asphalt",
      provenance: { source: "test", createdAt: "2026-01-01T00:00:00.000Z" },
    };
    const mesh = createRoadMesh(road);

    expect(mesh.userData).toMatchObject({
      viewportRole: "road-corridor",
      roadId: road.id,
    });
    expect(mesh.geometry.getAttribute("position").count).toBe(6);
    expect(mesh.geometry.getIndex()?.count).toBe(12);
    expect(mesh.receiveShadow).toBe(true);
    expect(mesh.material).toBeInstanceOf(THREE.MeshStandardMaterial);
    disposeObjectResources(mesh);
  });

  it("builds deterministic stair treads with selection metadata", () => {
    const group = new THREE.Group();
    addStair(group, stair, 3.2, new THREE.MeshBasicMaterial());

    expect(group.children).toHaveLength(stair.riserCount);
    expect(
      group.children.every((child) => child.userData.elementId === stair.id),
    ).toBe(true);
    expect(group.children[0].position.y).toBeCloseTo(3.325);
    expect(group.children[group.children.length - 1].position.y).toBeCloseTo(
      4.7,
    );
    disposeObjectResources(group);
  });

  it("builds two indexed roof planes at the requested elevation", () => {
    const group = new THREE.Group();
    addRoof(group, roof, 3.2, new THREE.MeshBasicMaterial());

    expect(group.children).toHaveLength(2);
    for (const child of group.children) {
      const mesh = child as THREE.Mesh;
      expect(mesh.userData.elementId).toBe(roof.id);
      expect(mesh.geometry.getIndex()?.count).toBe(36);
      const positions = mesh.geometry.getAttribute("position");
      expect(positions.count).toBe(8);
      expect(Math.max(...Array.from(positions.array))).toBeCloseTo(7.7);
    }
    disposeObjectResources(group);
  });

  it("builds distinct window and door assemblies without losing pick IDs", () => {
    const group = new THREE.Group();
    addOpeningVisual(group, opening("window"), wall, [3, 0], 3.2, 0, false);
    addOpeningVisual(group, opening("door"), wall, [1, 0], 3.2, 0, true);

    expect(group.children).toHaveLength(2);
    const windowAssembly = group.children[0] as THREE.Group;
    const doorAssembly = group.children[1] as THREE.Group;
    expect(windowAssembly.children).toHaveLength(8);
    expect(doorAssembly.children).toHaveLength(6);
    expect(windowAssembly.position.y).toBeCloseTo(4.7);
    expect(doorAssembly.position.y).toBeCloseTo(4.3);
    expect(
      [...windowAssembly.children, ...doorAssembly.children].every(
        (child) => typeof child.userData.elementId === "string",
      ),
    ).toBe(true);
    disposeObjectResources(group);
  });

  it("keeps presentation-only materials physically distinct", () => {
    const water = presentationMaterial("water");
    const foliage = presentationMaterial("foliage");
    const fallback = presentationMaterial("unknown");

    expect(water.transmission).toBeGreaterThan(0.8);
    expect(water.transparent).toBe(true);
    expect(foliage.side).toBe(THREE.DoubleSide);
    expect(foliage.sheen).toBeGreaterThan(0);
    expect(fallback.roughness).toBeCloseTo(0.72);
    water.dispose();
    foliage.dispose();
    fallback.dispose();
  });
});
