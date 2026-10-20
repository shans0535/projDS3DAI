import { describe, expect, it } from "vitest";
import {
  constrainOpenings,
  detectRooms,
  normalizeCompoundProfile,
  normalizeProfile,
  snapPoint,
} from "./geometry";
import type { GridAxis, HostedOpening, Wall } from "./model";

const walls: Wall[] = [
  ["a", [0, 0, 0], [4, 0, 0]],
  ["b", [4, 0, 0], [4, 0, 3]],
  ["c", [4, 0, 3], [0, 0, 3]],
  ["d", [0, 0, 3], [0, 0, 0]],
].map(([id, start, end]) => ({
  id,
  name: id,
  start,
  end,
  height: 3,
  thickness: 0.2,
  material: "plaster",
})) as Wall[];

describe("architectural geometry", () => {
  it("detects a stable room from a closed wall loop", () => {
    const first = detectRooms(walls);
    const second = detectRooms(walls, first);
    expect(first).toHaveLength(1);
    expect(first[0].area).toBe(12);
    expect(first[0].perimeter).toBe(14);
    expect(second[0].id).toBe(first[0].id);
  });

  it("prefers endpoint and axis snaps over the grid", () => {
    expect(snapPoint([0.1, 0, 0.08], walls).mode).toBe("endpoint");
    expect(snapPoint([2.1, 0, 1.02], walls, [2, 0, 1]).mode).toBe("axis");
  });

  it("snaps to structural grid axes and intersections", () => {
    const grids: GridAxis[] = [
      {
        id: "gx",
        name: "1",
        start: [1, 0, -5],
        end: [1, 0, 5],
        levelId: "level-ground",
      },
      {
        id: "gz",
        name: "A",
        start: [-5, 0, 2],
        end: [5, 0, 2],
        levelId: "level-ground",
      },
    ];
    expect(snapPoint([1.12, 0, 3], [], undefined, 0.28, grids).point).toEqual([
      1, 0, 3,
    ]);
    expect(
      snapPoint([1.12, 0, 2.08], [], undefined, 0.28, grids).point,
    ).toEqual([1, 0, 2]);
  });

  it("normalizes valid profiles and rejects invalid loops", () => {
    expect(
      normalizeProfile([
        [0, 0, 0],
        [4, 0, 0],
        [3, 0, 2],
        [0, 0, 3],
        [0, 0, 0],
      ]),
    ).toEqual([
      [0, 0, 0],
      [4, 0, 0],
      [3, 0, 2],
      [0, 0, 3],
    ]);
    expect(
      normalizeProfile([
        [0, 0, 0],
        [1, 0, 0],
        [2, 0, 0],
      ]),
    ).toBeNull();
    expect(
      normalizeProfile([
        [0, 0, 0],
        [3, 0, 3],
        [0, 0, 3],
        [3, 0, 0],
      ]),
    ).toBeNull();
  });

  it("rejects profile overlaps and non-adjacent endpoint contact", () => {
    expect(
      normalizeProfile([
        [0, 0, 0],
        [4, 0, 0],
        [4, 0, 3],
        [1, 0, 3],
        [3, 0, 3],
        [0, 0, 2],
      ]),
    ).toBeNull();
    expect(
      normalizeProfile([
        [0, 0, 0],
        [4, 0, 0],
        [4, 0, 3],
        [0, 0, 3],
        [4, 0, 0],
      ]),
    ).toBeNull();
  });

  it("validates holes strictly inside a compound profile", () => {
    const outer = [
      [0, 0, 0],
      [6, 0, 0],
      [6, 0, 5],
      [0, 0, 5],
    ] as [number, number, number][];
    const valid = normalizeCompoundProfile(outer, [
      [
        [1, 0, 1],
        [2, 0, 1],
        [2, 0, 2],
        [1, 0, 2],
      ],
    ]);
    expect(valid?.holes).toHaveLength(1);
    expect(valid?.holes[0][0]).toEqual([1, 0, 2]);
    expect(
      normalizeCompoundProfile(outer, [
        [
          [-1, 0, 1],
          [2, 0, 1],
          [2, 0, 2],
          [-1, 0, 2],
        ],
      ]),
    ).toBeNull();
    expect(
      normalizeCompoundProfile(outer, [
        [
          [1, 0, 1],
          [3, 0, 1],
          [3, 0, 3],
          [1, 0, 3],
        ],
        [
          [2, 0, 2],
          [4, 0, 2],
          [4, 0, 4],
          [2, 0, 4],
        ],
      ]),
    ).toBeNull();
  });

  it("clamps and rejects overlapping hosted openings", () => {
    const openings: HostedOpening[] = [
      {
        id: "one",
        name: "One",
        type: "door",
        hostWallId: "a",
        offset: 0,
        width: 1,
        height: 9,
        sillHeight: 2,
        levelId: "level-ground",
      },
      {
        id: "two",
        name: "Two",
        type: "window",
        hostWallId: "a",
        offset: 0.5,
        width: 1,
        height: 1,
        sillHeight: 1,
        levelId: "level-ground",
      },
    ];
    const result = constrainOpenings(walls, openings);
    expect(result).toHaveLength(1);
    expect(result[0].height).toBe(3);
    expect(result[0].sillHeight).toBe(0);
  });
});
