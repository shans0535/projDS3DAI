import { describe, expect, it } from "vitest";
import {
  createGeometryIdentity,
  hashGeometryRecipe,
  loftRecipe,
  sweepRecipe,
  validateGeometryRecipe,
  type Vec3,
} from "./model";

const square = (y: number): Vec3[] => [
  [-1, y, -1],
  [1, y, -1],
  [1, y, 1],
  [-1, y, 1],
];

describe("bounded sweep and loft recipe foundations", () => {
  it("creates stable DirectSolid-compatible identity for deterministic recipes", () => {
    const recipe = sweepRecipe(square(0), [
      [0, 0, 0],
      [0, 2, 0],
      [2, 3, 0],
    ]);
    const reordered = {
      path: recipe.path,
      profile: recipe.profile,
      kind: "sweep" as const,
    };

    expect(hashGeometryRecipe(recipe)).toBe(hashGeometryRecipe(reordered));
    expect(createGeometryIdentity("body-sweep", recipe, 4)).toEqual({
      bodyId: "body-sweep",
      revision: 4,
      recipeHash: hashGeometryRecipe(recipe),
      recipe,
    });
    expect(
      hashGeometryRecipe(
        sweepRecipe(square(0), [
          [0, 0, 0],
          [0, 3, 0],
        ]),
      ),
    ).not.toBe(hashGeometryRecipe(recipe));
  });

  it("requires bounded finite sweep profiles and paths", () => {
    expect(() => sweepRecipe(square(0), [[0, 0, 0]])).toThrow(/at least 2/);
    expect(() =>
      sweepRecipe(square(0), [
        [0, 0, 0],
        [0, 0, 0],
      ]),
    ).toThrow(/duplicate/);
    expect(() =>
      sweepRecipe(square(0), [
        [0, 0, 0],
        [Number.NaN, 1, 0],
      ]),
    ).toThrow(/finite/);
    expect(() =>
      sweepRecipe(square(0), [
        [0, 0, 0],
        [1e9 + 1, 0, 0],
      ]),
    ).toThrow(/finite/);
  });

  it("requires at least two compatible finite loft sections", () => {
    expect(loftRecipe([square(0), square(3)]).sections).toHaveLength(2);
    expect(() => loftRecipe([square(0)])).toThrow(/at least two sections/);
    expect(() => loftRecipe([square(0), square(3).slice(0, 3)])).toThrow(
      /matching vertex counts/,
    );
    const invalid = square(3);
    invalid[2] = [1, Number.POSITIVE_INFINITY, 1];
    expect(() => loftRecipe([square(0), invalid])).toThrow(/finite/);
  });

  it("preserves body identity while recipe regeneration advances revision", () => {
    const first = createGeometryIdentity(
      "persistent-body",
      sweepRecipe(square(0), [
        [0, 0, 0],
        [0, 2, 0],
      ]),
      1,
    );
    const regenerated = createGeometryIdentity(
      "persistent-body",
      sweepRecipe(square(0), [
        [0, 0, 0],
        [0, 3, 0],
      ]),
      2,
    );
    expect(regenerated.bodyId).toBe(first.bodyId);
    expect(regenerated.revision).toBe(2);
    expect(regenerated.recipeHash).not.toBe(first.recipeHash);
  });

  it("rejects aggregate point exhaustion before hashing", () => {
    const section = Array.from({ length: 5_001 }, (_, index): Vec3 => [
      index,
      0,
      index % 2,
    ]);
    const upper = section.map(([x, y, z]): Vec3 => [x, y + 1, z]);
    expect(() =>
      validateGeometryRecipe({ kind: "loft", sections: [section, upper] }),
    ).toThrow(/point limit/);
  });
});
