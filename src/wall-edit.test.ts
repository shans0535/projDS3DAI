import { snapPoint } from "./geometry";
import { describe, it, expect } from "vitest";
import { createEmptyProject, type Vec3, type Wall } from "./model";
import { planWallEdit, type WallEdit } from "./wall-edit";
import { useEditorStore } from "./store";

function fixture() {
  const project = createEmptyProject();
  const wall = (id: string, start: Vec3, end: Vec3): Wall => ({
    id,
    name: id,
    start,
    end,
    height: 3,
    thickness: 0.2,
    material: "plaster",
    levelId: project.activeLevelId,
  });
  project.walls = [
    wall("a", [0, 0, 0], [6, 0, 0]),
    wall("b", [6, 0, 0], [6, 0, 4]),
  ];
  project.grids = [
    {
      id: "grid",
      name: "Grid",
      levelId: project.activeLevelId,
      start: [2, 0, 10],
      end: [2, 0, 11],
    },
  ];
  project.openings = [
    {
      id: "door",
      hostWallId: "a",
      name: "Door",
      type: "door",
      width: 1,
      offset: 4,
      height: 2,
      sillHeight: 0,
      levelId: project.activeLevelId,
    },
  ];
  const run = (edit: Omit<WallEdit, "source">) =>
    planWallEdit(project, { source: "a", ...edit });
  return { project, run, wall };
}
describe("wall operations", () => {
  it("preserves door position on split, reversed join and stretch", () => {
    const { project, run, wall } = fixture();
    const split = run({ tool: "split", distance: 2, fromStart: true });
    expect(split.openings[0]).toMatchObject({
      hostWallId: split.preview[1].id,
      offset: 2,
    });
    expect(
      run({ tool: "stretch", distance: 8, fromStart: true }).openings[0].offset,
    ).toBe(6);
    project.walls[1] = wall("b", [10, 0, 0], [6, 0, 0]);
    project.openings[0] = {
      ...project.openings[0],
      hostWallId: "b",
      offset: 1,
    };
    const joined = run({ tool: "join", reference: "b" });
    expect(joined.walls).toHaveLength(1);
    expect(joined.openings[0]).toMatchObject({ hostWallId: "a", offset: 9 });
    project.groups = [{ id: "group", name: "test", productIds: ["b"] }];
    expect(() => run({ tool: "join", reference: "b" })).toThrow(/linked/);
    project.groups = [];
    project.idsValidationRuns = [
      {
        id: "ids-1",
        schemaVersion: 1,
        format: "ids-validation-results",
        projectId: project.id,
        modelRevision: "1",
        idsTitle: "Wall check",
        validator: "test",
        sourceName: "wall.ids",
        importedAt: project.updatedAt,
        passed: 1,
        failed: 0,
        notEvaluated: 0,
        specifications: [
          {
            id: "spec-1",
            name: "Walls",
            status: "passed",
            message: "ok",
            entityIds: ["b"],
          },
        ],
      },
    ];
    expect(() => run({ tool: "join", reference: "b" })).toThrow(/linked/);
  });
  it("trims and extends to infinite grids but respects wall extents", () => {
    const { project, run, wall } = fixture();
    const trimmed = run({ tool: "trim", reference: "grid", fromStart: true });
    expect(trimmed.preview[0].start).toEqual([2, 0, 0]);
    expect(trimmed.openings[0].offset).toBe(2);
    project.walls[1] = wall("b", [8, 0, 1], [8, 0, 3]);
    expect(() => run({ tool: "extend", reference: "b" })).toThrow(/reach/);
    project.walls[1].start = [8, 0, -1];
    expect(run({ tool: "extend", reference: "b" }).preview[0].end).toEqual([
      8, 0, 0,
    ]);
    project.walls[1].levelId = "other";
    expect(() => run({ tool: "extend", reference: "b" })).toThrow(
      /active level/,
    );
  });
  it("keeps corner segments connected and tangent points at the requested setback", () => {
    const { run } = fixture();
    const bevel = run({ tool: "chamfer", reference: "b", distance: 1 }).preview;
    expect(bevel[2].start).toEqual([5, 0, 0]);
    expect(bevel[2].end).toEqual([6, 0, 1]);
    const arc = run({
      tool: "fillet",
      reference: "b",
      distance: 1,
      count: 4,
    }).preview;
    expect(arc).toHaveLength(6);
    expect(arc[0].end).toEqual(arc[2].start);
    expect(arc[5].end).toEqual(arc[1].start);
    for (const segment of arc.slice(2))
      expect(
        Math.hypot(segment.start[0] - 5, segment.start[2] - 1),
      ).toBeCloseTo(1, 10);
  });
  it("copies geometry without multiplying openings or accepting overlapping copies", () => {
    const { run, project } = fixture();
    const before = structuredClone(project);
    expect(
      run({ tool: "offset", distance: 1, reverse: true }).preview[0].end,
    ).toEqual([6, 0, -1]);
    const line = run({ tool: "linear", distance: 2, count: 3 });
    expect(line.preview.map((w) => w.start[2])).toEqual([2, 4, 6]);
    expect(line.openings).toEqual(before.openings);
    const radial = run({
      tool: "radial",
      fromStart: true,
      count: 2,
      angle: Math.PI / 2,
    });
    expect(radial.preview[0].end[2]).toBeCloseTo(6);
    expect(radial.preview[1].end[0]).toBeCloseTo(-6);
    expect(run({ tool: "mirror", reference: "b" }).preview[0].start).toEqual([
      12, 0, 0,
    ]);
    expect(() => run({ tool: "mirror", reference: "grid" })).toThrow(/overlap/);
    expect(() => run({ tool: "linear", distance: 1, count: 33 })).toThrow(/32/);
    expect(project).toEqual(before);
  });
  it("rejects unsafe openings, tiny segments and stale previews before history changes", () => {
    const { project, run } = fixture();
    expect(() => run({ tool: "split", distance: 2 })).toThrow(/Door/);
    expect(() => run({ tool: "split", distance: 0.1 })).toThrow(/250/);
    expect(() => run({ tool: "stretch", distance: 4 })).toThrow(/Door/);
    const previous = useEditorStore.getState();
    try {
      useEditorStore.setState({ project, history: [], future: [] });
      const edit: WallEdit = {
        source: "a",
        tool: "split",
        distance: 2,
        fromStart: true,
      };
      previous.editWall(project, edit);
      expect(() => previous.editWall(project, edit)).toThrow(/changed/);
      expect(useEditorStore.getState().history).toHaveLength(1);
      previous.undo();
      expect(useEditorStore.getState().project.walls).toEqual(project.walls);
      previous.redo();
      expect(useEditorStore.getState().project.openings[0].offset).toBe(2);
    } finally {
      useEditorStore.setState(previous, true);
    }
  });
  it("keeps custom room data and tag identity when a straight side is split", () => {
    const { project, wall } = fixture();
    project.walls.push(
      wall("c", [6, 0, 4], [0, 0, 4]),
      wall("d", [0, 0, 4], [0, 0, 0]),
    );
    const previous = useEditorStore.getState();
    try {
      useEditorStore.setState({ project, history: [], future: [] });
      previous.editWall(project, {
        source: "a",
        tool: "split",
        distance: 2,
        fromStart: true,
      });
      const current = useEditorStore.getState().project;
      expect(current.rooms).toHaveLength(1);
      const named = {
        ...current,
        rooms: [{ ...current.rooms[0], name: "Lobby" }],
      };
      useEditorStore.setState({ project: named });
      previous.editWall(named, {
        source: "a",
        tool: "join",
        reference: current.walls[current.walls.length - 1].id,
      });
      const joined = useEditorStore.getState().project;
      expect(joined.rooms[0]).toMatchObject({
        id: current.rooms[0].id,
        name: "Lobby",
        area: 24,
      });
      expect(joined.roomTags).toEqual(current.roomTags);
    } finally {
      useEditorStore.setState(previous, true);
    }
  });
});

it("locks off-grid origins, snaps oblique crossings and switches Ortho by dominant direction", () => {
  const { wall } = fixture();
  const origin: Vec3 = [0.123, 0, 0.375];
  const diagonal = wall("diag", [1, 0, 0], [2, 0, 1]);
  expect(
    snapPoint([1.4, 0, 8], [diagonal], origin, 0.1, [], [], 0.5, "X"),
  ).toEqual({ mode: "intersection", point: [1.375, 0, 0.375] });
  expect(
    snapPoint([1.4, 0, 8], [], origin, 0.1, [], [], 0.5, "Ortho").point,
  ).toEqual([0.123, 0, 8]);
  expect(
    snapPoint([3.4, 0, 1], [], origin, 0.1, [], [], 0.5, "Ortho").point,
  ).toEqual([3.5, 0, 0.375]);
  expect(
    snapPoint([3.4, 0, 1], [], origin, 0.1, [], [], 0.5, "Z").point,
  ).toEqual([0.123, 0, 1]);
});
