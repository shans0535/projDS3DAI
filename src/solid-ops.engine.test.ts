// Runs only when FORM_OCCT_WORKER points at a built geometry-occt executable.
import { spawnSync } from "node:child_process";
import process from "node:process";
import { describe, expect, it } from "vitest";
import type { GeometryMesh } from "./geometry-client";
import { extrusionRecipe, type GeometryRecipe, type Vec3 } from "./model";
import { offsetRegions } from "./OffsetTool";
import { arcPoints, offsetRing, polygonPoints } from "./shape-outlines";
import { meshShells, planarFace, triangle, triangleCount } from "./solid-faces";
import {
  add,
  bake,
  combine,
  cross,
  dot,
  followMeRecipe,
  followMeVolume,
  pushPullRecipe,
  rotationAbout,
  scaleAbout,
  shapeOnFaceRecipe,
  sub,
  unit,
} from "./solid-ops";

const worker = process.env.FORM_OCCT_WORKER as string | undefined;
const evaluate = (recipe: GeometryRecipe): GeometryMesh => {
  const request = {
    protocolVersion: 2,
    requestId: "r",
    operation: "evaluate",
    bodyId: "b",
    recipeHash: "h",
    recipe,
    tessellation: { linearDeflection: 0.004, angularDeflection: 0.35 },
  };
  const output = spawnSync(worker!, {
    input: `${JSON.stringify(request)}\n`,
    maxBuffer: 1e9,
  }).stdout.toString();
  const reply = JSON.parse(output);
  if (!reply.ok) throw new Error(JSON.stringify(reply.error));
  return reply;
};
const volume = (recipe: GeometryRecipe) =>
  evaluate(recipe).massProperties.volume;
const rect = (w: number, d: number, x = 0, y = 0, z = 0): Vec3[] => [
  [x, y, z],
  [x + w, y, z],
  [x + w, y, z + d],
  [x, y, z + d],
];
const faceToward = (recipe: GeometryRecipe, normal: Vec3) => {
  const mesh = evaluate(recipe);
  const soup = { positions: mesh.positions, index: mesh.indices };
  let best = -1;
  let far = -Infinity;
  for (let at = 0; at < triangleCount(soup); at += 1) {
    const [a, b, c] = triangle(soup, at);
    if (dot(unit(cross(sub(b, a), sub(c, a))), normal) < 0.9999) continue;
    if (dot(a, normal) > far) [best, far] = [at, dot(a, normal)];
  }
  const face = planarFace(soup, best);
  if (!face) throw new Error("no face");
  return face;
};

describe.skipIf(!worker)("solid operations in the geometry engine", () => {
  const box = extrusionRecipe(rect(2, 1), [], 1);

  it("pushes and pulls every side of a box, also when tilted", () => {
    const tilted = bake(box, rotationAbout([0, 0, 0], [1, 2, 3], 0.7));
    expect(volume(tilted)).toBeCloseTo(2, 5);
    const turn = rotationAbout([0, 0, 0], [1, 2, 3], 0.7);
    const directions: Array<[Vec3, number]> = [
      [[1, 0, 0], 1],
      [[-1, 0, 0], 1],
      [[0, 1, 0], 2],
      [[0, -1, 0], 2],
      [[0, 0, 1], 2],
      [[0, 0, -1], 2],
    ];
    for (const [normal, area] of directions)
      for (const distance of [0.4, -0.4]) {
        const straight = pushPullRecipe(box, faceToward(box, normal), distance);
        expect(straight.kind).toBe("extrusion");
        expect(volume(straight)).toBeCloseTo(2 + area * distance, 5);
        const world = turn.x.map((_, axis) =>
          normal.reduce(
            (sum, part, at) => sum + part * [turn.x, turn.y, turn.z][at][axis],
            0,
          ),
        ) as Vec3;
        const skewed = pushPullRecipe(
          tilted,
          faceToward(tilted, world),
          distance,
        );
        expect(volume(skewed)).toBeCloseTo(2 + area * distance, 5);
      }
  });

  it("raises and cuts shapes on side faces, then keeps editing them", () => {
    const front = faceToward(box, [0, 0, 1]);
    const outline: Vec3[] = [
      [0.5, 0.25, 1],
      [1, 0.25, 1],
      [1, 0.75, 1],
      [0.5, 0.75, 1],
    ];
    const raised = shapeOnFaceRecipe(box, outline, front.normal, 0.2);
    expect(volume(raised)).toBeCloseTo(2.05, 5);
    const boss = faceToward(raised, [0, 0, 1]);
    expect(boss.outer).toHaveLength(4);
    expect(volume(pushPullRecipe(raised, boss, 0.2))).toBeCloseTo(2.1, 5);
    const pocket = shapeOnFaceRecipe(box, outline, front.normal, -0.2);
    expect(volume(pocket)).toBeCloseTo(1.95, 5);
    const rim = faceToward(pocket, [0, 0, 1]);
    expect(rim.holes).toHaveLength(1);
    expect(volume(pushPullRecipe(pocket, rim, 0.1))).toBeCloseTo(2.125, 5);
    expect(
      volume(shapeOnFaceRecipe(box, outline, front.normal, -1)),
    ).toBeCloseTo(1.75, 5);
  });

  it("treats a face split by an earlier union as one face", () => {
    const joined = combine("union", box, extrusionRecipe(rect(1, 1, 2), [], 1));
    const top = faceToward(joined, [0, 1, 0]);
    expect(top.outer).toHaveLength(4);
    expect(volume(pushPullRecipe(joined, top, 0.5))).toBeCloseTo(4.5, 5);
  });

  it("scales, turns and tilts solids with holes", () => {
    const holed = extrusionRecipe(rect(2, 2), [rect(1, 1, 0.5, 0, 0.5)], 1);
    expect(volume(holed)).toBeCloseTo(3, 5);
    expect(volume(bake(holed, scaleAbout([1, 0, 1], [2, 3, 1])))).toBeCloseTo(
      18,
      4,
    );
    const lying = bake(holed, rotationAbout([0, 0, 0], [1, 0, 0], Math.PI / 2));
    expect(volume(lying)).toBeCloseTo(3, 5);
    const upright = bake(
      lying,
      rotationAbout([0, 0, 0], [1, 0, 0], -Math.PI / 2),
    );
    expect(volume(upright)).toBeCloseTo(3, 5);
  });

  it(
    "follows open, closed, offset and curved paths",
    { timeout: 20000 },
    () => {
      const profile = {
        outer: [
          [0, 0, 0],
          [0.1, 0, 0],
          [0.1, 0.2, 0],
          [0, 0.2, 0],
        ] as Vec3[],
        holes: [],
      };
      const straight = followMeRecipe(profile, [
        [0, 0, 0],
        [3, 0, 0],
      ]);
      expect(volume(straight)).toBeCloseTo(0.06, 6);
      const around = followMeRecipe(profile, [...rect(4, 3), [0, 0, 0]]);
      expect(volume(around)).toBeCloseTo(0.02 * 14, 5);
      const ring: Vec3[] = Array.from({ length: 33 }, (_, at) => [
        Math.cos((at * Math.PI) / 16) * 2,
        0,
        Math.sin((at * Math.PI) / 16) * 2,
      ]);
      const quick = followMeRecipe(profile, ring, false);
      const expected = 0.02 * 32 * 4 * Math.sin(Math.PI / 32);
      expect(followMeVolume(quick)).toBeCloseTo(expected, 4);
      expect(volume(quick)).toBeCloseTo(expected, 4);
      expect(volume(followMeRecipe(profile, ring))).toBeCloseTo(expected, 4);
      const pipe = followMeRecipe(
        {
          outer: profile.outer,
          holes: [
            [
              [0.03, 0.05, 0],
              [0.07, 0.05, 0],
              [0.07, 0.15, 0],
              [0.03, 0.15, 0],
            ],
          ],
        },
        [
          [0, 0, 0],
          [2, 0, 0],
          [2, 2, 0],
        ],
      );
      expect(volume(pipe)).toBeCloseTo((0.02 - 0.004) * 4, 5);
      const offset = followMeRecipe(
        {
          outer: rect(0.1, 0.2).map(([x, , z]): Vec3 => [5, x + 1, z]),
          holes: [],
        },
        [
          [0, 0, 0],
          [1, 0, 0],
          [1, 0, 2],
        ],
      );
      expect(evaluate(offset).bounds[1]).toBeCloseTo(1, 4);
    },
  );

  it("reports a sealed cavity as a negative shell", () => {
    const shells = meshShells(
      ((mesh) => ({ positions: mesh.positions, index: mesh.indices }))(
        evaluate(
          combine(
            "subtract",
            extrusionRecipe(rect(3, 3), [], 3),
            extrusionRecipe(rect(1, 1, 1, 1, 1), [], 1),
          ),
        ),
      ),
    );
    expect(shells.map(({ volume }) => Math.round(volume)).sort()).toEqual([
      -1, 27,
    ]);
    expect(add([0, 0, 0], [1, 1, 1])).toEqual([1, 1, 1]);
  });

  it("raises and cuts the border and the middle of an offset face", () => {
    const base = extrusionRecipe(rect(3, 2), [], 1);
    const up: Vec3 = [0, 1, 0];
    const ringAt = (recipe: GeometryRecipe, distance: number) => {
      const face = faceToward(recipe, up);
      return { face, ring: offsetRing(face.outer, up, distance)! };
    };
    const first = ringAt(base, -0.2);
    const [middle, border] = offsetRegions(first.face, first.ring, true);
    const cut = shapeOnFaceRecipe(base, middle.outer, up, -0.4);
    expect(volume(cut)).toBeCloseTo(6 - 2.6 * 1.6 * 0.4, 3);
    const rimmed = shapeOnFaceRecipe(base, border.outer, up, 0.5, border.holes);
    expect(volume(rimmed)).toBeCloseTo(6 + (6 - 2.6 * 1.6) * 0.5, 3);
    // Shaving the rim lines up with its inner side, which used to fail.
    const outside = ringAt(rimmed, 0.1);
    const [grown] = offsetRegions(outside.face, outside.ring, false);
    const shaved = shapeOnFaceRecipe(
      rimmed,
      grown.outer,
      up,
      -0.4,
      grown.holes,
    );
    expect(volume(shaved)).toBeCloseTo(6 + (6 - 2.6 * 1.6) * 0.1, 3);
  });

  it("raises arcs and polygons drawn on any side", () => {
    const base = extrusionRecipe(rect(3, 2), [], 1);
    const side: Vec3 = [0, 0, 1];
    const arc = arcPoints([1, 0.3, 2], [2, 0.3, 2], 0.5, side);
    const hexagon = polygonPoints([1.5, 0.5, 2], [1.8, 0.5, 2], 6, side);
    const extra = (outline: Vec3[]) =>
      volume(shapeOnFaceRecipe(base, outline, side, 0.5)) - 6;
    expect(Math.abs(extra(arc) - (Math.PI * 0.25 * 0.5) / 2)).toBeLessThan(
      0.002,
    );
    expect(extra(hexagon)).toBeCloseTo(((3 * Math.sqrt(3)) / 2) * 0.09 * 0.5);
  });
});
