import { beforeEach, describe, expect, it } from "vitest";
import {
  canMoveVertically,
  moveDeltaFromRay,
  moveDeltaWithLength,
  movingIds,
  objectMoveDelta,
} from "./move-tool";
import type { Vec3 } from "./model";
import { createInitialProject } from "./initial-project";
import { useEditorStore } from "./store";

const ray = (from: Vec3, to: Vec3) => {
  const offset = to.map((value, index) => value - from[index]) as Vec3;
  const length = Math.hypot(...offset);
  return {
    origin: from,
    direction: offset.map((value) => value / length) as Vec3,
  };
};
const state = () => useEditorStore.getState();
const settings = { plane: "ground" as const, step: 0.5 };

describe("move pointer mapping", () => {
  it("follows the ground plane at the height of the grabbed point", () => {
    const delta = moveDeltaFromRay({
      ...ray([8, 9, 10], [3.1, 2, -1.9]),
      ...settings,
      anchor: [1, 2, 0],
      axis: null,
    });
    expect(delta).toEqual([2, 0, -2]);
  });

  it("maps the pointer onto a locked axis", () => {
    for (const [axis, target, expected] of [
      ["y", [1, 4.6, 1], [0, 2.5, 0]],
      ["x", [-2, 2, 1], [-3, 0, 0]],
      ["z", [1, 2, 5], [0, 0, 4]],
    ] as const)
      expect(
        moveDeltaFromRay({
          ...ray([12, 7, 14], [...target]),
          ...settings,
          anchor: [1, 2, 1],
          axis,
        })!.map((value) => value + 0),
      ).toEqual(expected);
  });

  it("reports views that cannot express the movement", () => {
    const down = { origin: [0, 9, 0] as Vec3, direction: [0, -1, 0] as Vec3 };
    const level = { origin: [9, 1, 0] as Vec3, direction: [-1, 0, 0] as Vec3 };
    const anchor: Vec3 = [0, 1, 0];
    expect(
      moveDeltaFromRay({ ...down, ...settings, anchor, axis: "y" }),
    ).toBeNull();
    expect(
      moveDeltaFromRay({ ...level, ...settings, anchor, axis: null }),
    ).toBeNull();
    expect(
      moveDeltaFromRay({
        ...ray([9, 2.1, 3], [0, 2.1, 3]),
        anchor,
        axis: null,
        plane: "section",
        step: 0.5,
      })!.map((value) => value + 0),
    ).toEqual([0, 1, 3]);
  });

  it("applies a typed distance along the current direction", () => {
    expect(moveDeltaWithLength([3, 0, 4], null, 10)).toEqual([6, 0, 8]);
    expect(moveDeltaWithLength([0, 0, 0], "y", 1.5)).toEqual([0, 1.5, 0]);
    expect(moveDeltaWithLength([0, 0, 0], null, 1.5)).toBeNull();
  });
});

describe("moving and copying objects", () => {
  beforeEach(() => state().replaceProject(createInitialProject()));

  it("lifts free-standing objects but keeps walls on their level", () => {
    const before = state().project;
    const ids = [
      before.directSolids[0].id,
      before.columns[0].id,
      before.beams[0].id,
      before.roofs[0].id,
      before.walls[0].id,
    ];
    ids.forEach((id, index) => state().select(id, index > 0));
    state().moveSelection([1, 2, 0]);
    const after = state().project;
    expect(after.columns[0].position[1]).toBe(
      before.columns[0].position[1] + 2,
    );
    expect(after.beams[0].elevation).toBeCloseTo(before.beams[0].elevation + 2);
    expect(after.roofs[0].baseElevation).toBeCloseTo(
      before.roofs[0].baseElevation + 2,
    );
    expect(after.directSolids[0].profile[0][1]).toBe(
      before.directSolids[0].profile[0][1] + 2,
    );
    expect(after.walls[0].start).toEqual([
      before.walls[0].start[0] + 1,
      before.walls[0].start[1],
      before.walls[0].start[2],
    ]);
    expect(canMoveVertically(before, [before.walls[0].id])).toBe(false);
  });

  it("carries openings with their wall and slides a lone opening along it", () => {
    const { project } = state();
    const wall = project.walls.find(
      (item) =>
        item.start[0] === item.end[0] &&
        project.openings.some((opening) => opening.hostWallId === item.id),
    )!;
    const opening = project.openings.find(
      (item) => item.hostWallId === wall.id,
    )!;
    const find = () =>
      state().project.openings.find((item) => item.id === opening.id)!;
    state().select(wall.id);
    state().select(opening.id, true);
    state().moveSelection([1, 0, 0]);
    expect(find().offset).toBeCloseTo(opening.offset);
    expect(movingIds(project, [wall.id]).has(opening.id)).toBe(true);

    state().select(opening.id);
    const along = Math.sign(wall.end[2] - wall.start[2]);
    state().moveSelection([5, 0, 0]);
    expect(find().offset).toBeCloseTo(opening.offset);
    state().moveSelection([0, 0, 0.1 * along]);
    expect(find().offset).toBeCloseTo(opening.offset + 0.1);
    expect(
      objectMoveDelta(
        project,
        new Set([opening.id]),
        opening.id,
        [5, 3, 0],
      ).map((value) => value + 0),
    ).toEqual([0, 0, 0]);
  });

  it("copies a wall with its openings in one undo step", () => {
    const before = state().project;
    const wall = before.walls.find((item) =>
      before.openings.some((opening) => opening.hostWallId === item.id),
    )!;
    const hosted = before.openings.filter(
      (item) => item.hostWallId === wall.id,
    );
    state().select(wall.id);
    state().copySelection([0, 0, 20]);
    const after = state().project;
    const copy = after.walls.find((item) => item.id === state().selectedId)!;
    expect(copy.start[2]).toBe(wall.start[2] + 20);
    expect(after.walls.find((item) => item.id === wall.id)).toEqual(wall);
    expect(
      after.openings
        .filter((item) => item.hostWallId === copy.id)
        .map((item) => item.offset),
    ).toEqual(hosted.map((item) => item.offset));
    state().undo();
    expect(state().project.walls).toHaveLength(before.walls.length);
    expect(state().project.openings).toHaveLength(before.openings.length);
  });

  it("keeps a lifted solid at its height when its shape is edited", () => {
    const solid = state().project.directSolids.find(
      (item) => item.geometry.recipe.kind === "extrusion",
    )!;
    state().select(solid.id);
    state().moveSelection([0, 1.5, 0]);
    state().updateDirectSolidProfile(
      solid.id,
      solid.profile.map((point) => [point[0] * 1.1, 0, point[2]]),
    );
    state().updateEntity(solid.id, { height: 2 });
    const edited = state().project.directSolids.find(
      (item) => item.id === solid.id,
    )!;
    expect(edited.profile).not.toEqual(solid.profile);
    expect(edited.profile.every((point) => point[1] === 1.5)).toBe(true);
    expect(edited.geometry.recipe).toMatchObject({
      kind: "extrusion",
      height: 2,
      profile: edited.profile,
    });
  });

  it("merges repeated moves of a derived solid into one transform", () => {
    const [left, right] = state().project.directSolids;
    const project = structuredClone(state().project);
    project.directSolids[0].geometry = {
      ...left.geometry,
      recipe: {
        kind: "boolean",
        operation: "union",
        left: left.geometry.recipe,
        right: right.geometry.recipe,
      },
    };
    useEditorStore.setState({ project });
    state().select(left.id);
    for (let index = 0; index < 5; index++) state().moveSelection([0, 1, 0]);
    expect(state().project.directSolids[0].geometry.recipe).toMatchObject({
      kind: "transform",
      translation: [0, 5, 0],
      source: { kind: "boolean" },
    });
  });
});
