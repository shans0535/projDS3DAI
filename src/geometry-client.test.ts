import { afterEach, describe, expect, it } from "vitest";
import {
  evaluateGeometry,
  GeometryRuntimeUnavailableError,
  isGeometryRuntimeUnavailable,
  isTauriRuntime,
} from "./geometry-client";
import { extrusionRecipe, hashGeometryRecipe } from "./model";

const tauriInternals = "__TAURI_INTERNALS__";
const runtime = globalThis as typeof globalThis & Record<string, unknown>;

afterEach(() => {
  delete runtime[tauriInternals];
});

describe("geometry runtime detection", () => {
  it("reports browser preview without dereferencing missing Tauri IPC", async () => {
    const recipe = extrusionRecipe(
      [
        [0, 0, 0],
        [1, 0, 0],
        [0, 0, 1],
      ],
      [],
      1,
    );

    expect(isTauriRuntime()).toBe(false);
    await expect(
      evaluateGeometry("body-1", hashGeometryRecipe(recipe), recipe),
    ).rejects.toMatchObject({
      name: "GeometryRuntimeUnavailableError",
      code: "GEOMETRY_RUNTIME_UNAVAILABLE",
    });
  });

  it("uses deterministic hashes for bounded revolve recipes", () => {
    const recipe = {
      kind: "revolve" as const,
      profile: [
        [1, 0, 0],
        [2, 0, 0],
        [2, 1, 0],
        [1, 1, 0],
      ] as [number, number, number][],
      holes: [],
      axisOrigin: [0, 0, 0] as [number, number, number],
      axisDirection: [0, 1, 0] as [number, number, number],
      angle: Math.PI * 2,
    };
    expect(hashGeometryRecipe(recipe)).toBe(hashGeometryRecipe(recipe));
    expect(hashGeometryRecipe({ ...recipe, angle: Math.PI })).not.toBe(
      hashGeometryRecipe(recipe),
    );
  });

  it("recognizes unavailable-runtime errors across error boundaries", () => {
    expect(
      isGeometryRuntimeUnavailable(new GeometryRuntimeUnavailableError()),
    ).toBe(true);
    expect(
      isGeometryRuntimeUnavailable({ code: "GEOMETRY_RUNTIME_UNAVAILABLE" }),
    ).toBe(true);
    expect(isGeometryRuntimeUnavailable(new Error("OCCT failed"))).toBe(false);
  });

  it("detects Tauri's runtime marker", () => {
    Object.defineProperty(runtime, tauriInternals, {
      configurable: true,
      value: {},
    });

    expect(isTauriRuntime()).toBe(true);
  });
});
