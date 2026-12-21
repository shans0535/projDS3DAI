import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { createWalkNavigationHooks } from "./walk-navigation";

describe("walk navigation hooks", () => {
  it("finds walkable surfaces below the camera", () => {
    const floor = new THREE.Mesh(new THREE.BoxGeometry(10, 0.2, 10));
    floor.position.y = 1;
    floor.updateMatrixWorld(true);
    const hooks = createWalkNavigationHooks([floor]);

    expect(hooks.groundHeight([0, 2.65, 0], 1.65)).toBeCloseTo(1.1);
  });

  it("blocks walls and slides along their face", () => {
    const wall = new THREE.Mesh(new THREE.BoxGeometry(0.2, 3, 10));
    wall.position.set(1, 1.5, 0);
    wall.updateMatrixWorld(true);
    const hooks = createWalkNavigationHooks([wall]);

    expect(hooks.resolveCollision([0, 1.65, 0], [1, 1.65, 0.4])).toEqual([
      0, 1.65, 0.4,
    ]);
  });

  it("casts collision rays from the configured eye height", () => {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 10));
    rail.position.set(1, 1.9, 0);
    rail.updateMatrixWorld(true);
    const low = createWalkNavigationHooks([rail], 0, 1.2);
    const tall = createWalkNavigationHooks([rail], 0, 1.65);
    expect(low.resolveCollision([0, 1.65, 0], [1, 1.65, 0])).toEqual([
      0, 1.65, 0,
    ]);
    expect(tall.resolveCollision([0, 1.65, 0], [1, 1.65, 0])).toEqual([
      1, 1.65, 0,
    ]);
  });

  it("uses the fallback plane when no surface is below", () => {
    const hooks = createWalkNavigationHooks([], 2);
    expect(hooks.groundHeight([0, 3.65, 0], 1.65)).toBe(2);
  });
});
