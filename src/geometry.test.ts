import { describe, expect, it } from "vitest";
import {
  constrainOpenings,
  detectRooms,
  normalizeCompoundProfile,
  normalizeProfile,
  snapPoint,
  solidProfileSnapPoints,
} from "./geometry";
import {
  synchronizeExtrusionGeometry,
  type GridAxis,
  type HostedOpening,
  type Wall,
} from "./model";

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
  it("detects rooms and snaps to walls, edges, intersections, grids, and solid opening vertices", () => {
    // detects a stable room from a closed wall loop
    {
      const first = detectRooms(walls);
      const second = detectRooms(walls, first);
      expect(first).toHaveLength(1);
      expect(first[0].area).toBe(12);
      expect(first[0].perimeter).toBe(14);
      expect(second[0].id).toBe(first[0].id);
    }
    // splits host walls at T-junction partitions
    {
      const partitioned: Wall[] = [
        ...walls,
        {
          id: "partition",
          name: "partition",
          start: [2, 0, 0],
          end: [2, 0, 3],
          height: 3,
          thickness: 0.2,
          material: "plaster",
          levelId: "level-ground",
        },
      ];
      const rooms = detectRooms(partitioned);
      expect(rooms).toHaveLength(2);
      expect(rooms.map((room) => room.area).sort((a, b) => a - b)).toEqual([
        6, 6,
      ]);
    }
    // prefers endpoint and axis snaps over the grid
    {
      expect(snapPoint([0.1, 0, 0.08], walls).mode).toBe("endpoint");
      expect(snapPoint([2.1, 0, 1.02], walls, [2, 0, 1]).mode).toBe("axis");
    }
    // snaps to wall edges, intersections, perpendiculars, and 15 degree inference
    {
      const crossing = [
        ...walls,
        {
          id: "crossing",
          name: "Crossing",
          start: [2, 0, -1],
          end: [2, 0, 1],
          height: 3,
          thickness: 0.2,
          material: "plaster",
          levelId: "level-ground",
        } as Wall,
      ];
      expect(snapPoint([2.03, 0, 0.02], crossing).mode).toBe("intersection");
      expect(snapPoint([1.3, 0, 0.08], walls).mode).toBe("edge");
      expect(snapPoint([1.7, 0, 0.2], walls, [1.7, 0, 1]).mode).toBe(
        "perpendicular",
      );
      const angled = snapPoint([2.02, 0, 1.14], [], [0, 0, 0], 0.28);
      expect(angled.mode).toBe("angle");
      expect(Math.atan2(angled.point[2], angled.point[0])).toBeCloseTo(
        Math.PI / 6,
      );
    }
    // includes opening-loop vertices when deriving solid snap points
    {
      const solid = synchronizeExtrusionGeometry({
        id: "courtyard-slab",
        name: "Courtyard slab",
        profile: [
          [0, 0, 0],
          [8, 0, 0],
          [8, 0, 6],
          [0, 0, 6],
        ] as [number, number, number][],
        holes: [
          [
            [2, 0, 2],
            [4, 0, 2],
            [4, 0, 4],
            [2, 0, 4],
          ],
        ] as [number, number, number][][],
        height: 0.3,
        material: "concrete" as const,
        levelId: "level-ground",
      });

      const points = solidProfileSnapPoints([solid]);
      expect(points).toHaveLength(8);
      expect(
        snapPoint([2.08, 0, 2.06], [], undefined, 0.28, [], points),
      ).toEqual({
        point: [2, 0, 2],
        mode: "endpoint",
      });
    }
    // snaps to structural grid axes and intersections
    {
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
      expect(snapPoint([1.12, 0, 3], [], undefined, 0.28, grids).point).toEqual(
        [1, 0, 3],
      );
      expect(
        snapPoint([1.12, 0, 2.08], [], undefined, 0.28, grids).point,
      ).toEqual([1, 0, 2]);
    }
  });

  it("normalizes valid profiles, validates compound holes, and clamps/rejects hosted openings", () => {
    // normalizes valid profiles and rejects invalid loops
    {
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
    }
    // rejects profile overlaps and non-adjacent endpoint contact
    {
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
    }
    // validates holes strictly inside a compound profile
    {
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
    }
    // clamps and rejects overlapping hosted openings
    {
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
    }
  });
});

describe("precision snapping", () => {
  it("intersects short segments, extends construction grids across walls, and stabilizes endpoint ties", () => {
    // intersects short segments independently of the model length tolerance
    {
      const short: Wall[] = [
        { ...walls[0], end: [0.04, 0, 0] },
        { ...walls[1], start: [0.015, 0, -0.02], end: [0.015, 0, 0.02] },
      ];
      const result = snapPoint([0.016, 0, 0.001], short, undefined, 0.003);
      expect(result.mode).toBe("intersection");
      expect(result.point[0]).toBeCloseTo(0.015, 10);
      expect(result.point[2]).toBe(0);
      expect(snapPoint([0.008, 0, 0.001], short, undefined, 0.002).mode).toBe(
        "edge",
      );
    }
    // extends construction grids across finite walls only
    {
      const grid: GridAxis = {
        id: "axis",
        name: "A",
        levelId: "ground",
        start: [1, 0, 20],
        end: [1, 0, 21],
      };
      expect(
        snapPoint([1.02, 0, 0.01], [walls[0]], undefined, 0.1, [grid]),
      ).toEqual({ point: [1, 0, 0], mode: "intersection" });
      grid.start[0] = grid.end[0] = 4.05;
      expect(
        snapPoint([4.05, 0, 0], [walls[0]], undefined, 0.1, [grid]).mode,
      ).toBe("endpoint");
    }
    // keeps endpoint ties stable and ignores degenerate axes
    {
      const wall = walls[0];
      expect(
        snapPoint(wall.start, [wall, walls[3]], undefined, 0, [
          { ...wall, end: wall.start },
        ]).mode,
      ).toBe("endpoint");
    }
  });

  it("supports fine drawing increments without quantizing actual geometry or failing on invalid steps", () => {
    // supports fine drawing increments without quantizing actual geometry
    {
      const raw: [number, number, number] = [1.2342, 0, -0.0568];
      expect(snapPoint(raw, [], undefined, 0.01, [], [], 0.001).point).toEqual([
        1.234, 0, -0.057,
      ]);
      expect(
        snapPoint(raw, [], undefined, 0.01, [], [raw], 0.001).point,
      ).toEqual(raw);
      expect(snapPoint(raw, [], undefined, 0.01, [], [], 0).point).toEqual([
        1, 0, 0,
      ]);
      expect(
        snapPoint(raw, [], undefined, 0.01, [], [], Number.NaN).point,
      ).toEqual([1, 0, 0]);
    }
  });
});
