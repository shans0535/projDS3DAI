import { beforeEach, describe, expect, it } from "vitest";
import { createArchitecturalAssemblies } from "./architectural-assemblies";
import { boxBetween, lineTouchesBox, triangleTouchesBox } from "./box-select";
import { reachable } from "./component-session";
import { repeatCopies } from "./copy-repeat";
import { curvedWall, extrudeOnFace } from "./face-edits";
import {
  createEmptyProject,
  synchronizeExtrusionGeometry,
  type Project,
  type Vec3,
} from "./model";
import { offsetRegions } from "./OffsetTool";
import { groupMembers, hiddenIds, setGuides, unitOf } from "./organise";
import { canPaint, materialAt, paintObject } from "./paint";
import { prepareProjectDocument } from "./project-document";
import { createRenderScene } from "./render-scene";
import {
  arcPoints,
  offsetRing,
  parseRepeat,
  polygonPoints,
} from "./shape-outlines";
import { copyIds, useEditorStore } from "./store";

const store = useEditorStore.getState;
const box = (project: Project, id: string, x: number) =>
  synchronizeExtrusionGeometry({
    id,
    name: id,
    profile: [
      [x, 0, 0],
      [x + 1, 0, 0],
      [x + 1, 0, 1],
      [x, 0, 1],
    ] as Vec3[],
    holes: [],
    height: 1,
    material: "timber" as const,
    levelId: project.activeLevelId,
  });
const area = (ring: Vec3[]) =>
  Math.abs(
    ring.reduce((sum, [x, , z], at) => {
      const [nextX, , nextZ] = ring[(at + 1) % ring.length];
      return sum + (x * nextZ - nextX * z) / 2;
    }, 0),
  );
const UP: Vec3 = [0, 1, 0];
const square: Vec3[] = [
  [0, 0, 0],
  [4, 0, 0],
  [4, 0, 4],
  [0, 0, 4],
];

beforeEach(() => {
  const project = createEmptyProject("Test");
  const levelId = project.activeLevelId;
  project.walls = [
    {
      id: "wall",
      name: "Wall",
      start: [0, 0, 5],
      end: [5, 0, 5],
      height: 3,
      thickness: 0.2,
      material: "plaster",
      levelId,
    },
  ];
  project.openings = [
    {
      id: "door",
      name: "Door",
      type: "door",
      hostWallId: "wall",
      offset: 2,
      width: 0.9,
      height: 2,
      sillHeight: 0,
      levelId,
    },
  ];
  project.slabs = [
    {
      id: "slab",
      name: "Slab",
      start: [0, 0, 0],
      end: [5, 0, 5],
      thickness: 0.2,
      material: "concrete",
      levelId,
    },
  ];
  project.directSolids = ["a", "b", "c"].map((id, at) =>
    box(project, id, at * 2),
  );
  store().replaceProject(project);
});
const group = (...ids: string[]) => {
  store().selectMany(ids);
  store().groupSelection();
};

describe("groups", () => {
  it("picks the whole group, and single objects once it is open", () => {
    group("a", "b");
    store().select("a");
    expect(store().selectedIds).toEqual(["a", "b"]);
    const { groupId } = unitOf(store().project, "a", null);
    store().setOpenGroup(groupId);
    store().select("b");
    expect(store().selectedIds).toEqual(["b"]);
    store().select("c");
    expect(store().selectedIds).toEqual(["c"]);
    store().undo();
    store().setOpenGroup(null);
    store().select("a");
    expect(store().selectedIds).toEqual(["a"]);
  });

  it("keeps edits inside an open group until something else is chosen", () => {
    group("a", "wall");
    const { groupId } = unitOf(store().project, "a", null);
    store().setOpenGroup(groupId);
    const reach = reachable(store());
    expect(["a", "wall", "door", "b"].map(reach)).toEqual([
      true,
      true,
      true,
      false,
    ]);
    store().selectAll();
    expect([...store().selectedIds].sort()).toEqual(["a", "door", "wall"]);
    store().select("b");
    expect(store().openGroup).toBeNull();
    expect(store().selectedIds).toEqual(["b"]);
  });

  it("adds what is made inside an open group to that group", () => {
    group("a", "b");
    const { groupId } = unitOf(store().project, "a", null);
    store().setOpenGroup(groupId);
    store().createWall([0, 0, 8], [3, 0, 8]);
    store().select("b");
    store().duplicateSelection();
    const members = groupMembers(store().project, groupId!);
    expect(members).toHaveLength(4);
    expect(members).toContain(store().project.walls[1].id);
    store().setOpenGroup(null);
    store().createWall([0, 0, 9], [3, 0, 9]);
    expect(groupMembers(store().project, groupId!)).toHaveLength(4);
  });

  it("nests, and ungroups one layer at a time", () => {
    group("a", "b");
    group("a", "c");
    expect(store().project.authoring.groups).toHaveLength(2);
    store().select("c");
    expect([...store().selectedIds].sort()).toEqual(["a", "b", "c"]);
    store().ungroupSelection();
    store().select("a");
    expect([...store().selectedIds].sort()).toEqual(["a", "b"]);
    store().select("c");
    expect(store().selectedIds).toEqual(["c"]);
  });

  it("toggles a group as one when adding to the selection", () => {
    group("a", "b");
    store().select("c");
    store().select("a", true);
    expect(store().selectedIds).toHaveLength(3);
    store().select("b", true);
    expect(store().selectedIds).toEqual(["c"]);
  });

  it("copies as a group, and disappears with its objects", () => {
    group("a", "b", "wall");
    const { project, created } = copyIds(
      store().project,
      new Set(["a", "b", "wall"]),
      [0, 0, 9],
    );
    const copy = project.authoring.groups![1];
    expect(new Set(groupMembers(project, copy.id))).toEqual(new Set(created));
    store().select("a");
    store().deleteSelection();
    expect(store().project.authoring.groups).toBeUndefined();
  });

  it("stays usable when a file holds groups that contain each other", () => {
    const { project } = store();
    const saved = JSON.parse(JSON.stringify(project)) as Project;
    saved.authoring.groups = [
      { id: "g1", name: "One", memberIds: ["a", "g2"] },
      { id: "g2", name: "Two", memberIds: ["b", "g1"] },
      { id: "g3", name: "Broken", memberIds: 4 as never },
    ];
    store().replaceProject(saved);
    store().select("a");
    expect([...store().selectedIds].sort()).toEqual(["a", "b"]);
    expect(store().project.authoring.groups).toHaveLength(2);
  });
});

describe("hiding", () => {
  it("hides a wall with its door, and shows everything again", () => {
    store().select("wall");
    store().hideSelection();
    expect([...hiddenIds(store().project)].sort()).toEqual(["door", "wall"]);
    expect(store().selectedIds).toEqual([]);
    store().selectAll();
    expect(store().selectedIds).not.toContain("wall");
    store().showAll();
    expect(hiddenIds(store().project).size).toBe(0);
  });

  it("isolates, shows one object again and follows tags", () => {
    store().select("a");
    store().isolateSelection();
    expect(hiddenIds(store().project).has("a")).toBe(false);
    expect(hiddenIds(store().project).has("b")).toBe(true);
    store().select("b");
    store().hideSelection();
    expect(hiddenIds(store().project).has("b")).toBe(false);
    store().showAll();
    const { project } = store();
    const tagged: Project = {
      ...project,
      authoring: {
        ...project.authoring,
        tags: [{ id: "t", name: "T", visible: false, entityIds: ["c"] }],
      },
    };
    expect([...hiddenIds(tagged)]).toEqual(["c"]);
  });

  it("leaves hidden objects out of renders", async () => {
    store().select("wall");
    store().hideSelection();
    store().selectMany(["a", "b", "c"]);
    store().hideSelection();
    const scene = await createRenderScene(store().project, "preview", {
      resolve: () => Promise.reject(new Error("hidden solids are not needed")),
    });
    const owners = scene.primitives.map((item) => item.ownerId);
    expect(owners).toContain("slab");
    expect(owners).not.toContain("wall");
  });

  it("saves groups, hidden objects and guides with the project", () => {
    group("a", "b");
    store().select("c");
    store().hideSelection();
    store().applyEdit((project) => ({
      project: setGuides(project, [
        { id: "g", point: [1, 0, 0], direction: [0, 0, 1] },
        { id: "p", point: [2, 0, 0] },
      ]),
    }));
    const saved = JSON.parse(JSON.stringify(store().project)) as Project;
    const { authoring } = prepareProjectDocument(saved);
    expect(authoring.groups).toEqual(store().project.authoring.groups);
    expect(authoring.hiddenIds).toEqual(["c"]);
    expect(authoring.guides).toHaveLength(2);
  });
});

describe("paint", () => {
  it("paints the side of a wall or slab that was clicked", () => {
    let { project } = store();
    project = paintObject(project, "wall", "brick", { normal: [0, 0, 1] });
    expect(project.walls[0]).toMatchObject({
      material: "plaster",
      interiorMaterial: "brick",
    });
    project = paintObject(project, "wall", "concrete", { normal: [0, 0, -1] });
    expect(materialAt(project, "wall", { normal: [0, 0, 1] })).toBe("brick");
    expect(materialAt(project, "wall", { normal: [0, 0, -1] })).toBe(
      "concrete",
    );
    project = paintObject(project, "slab", "timber", { normal: [1, 0, 0] });
    expect(materialAt(project, "slab", { normal: UP })).toBe("stone-tile");
    expect(() => paintObject(project, "door", "brick")).toThrow(/own finish/);
    expect(canPaint(project, "door", "brick")).toBe(false);
  });

  it("paints one part of a component in every copy", () => {
    store().selectMany(["a", "b"]);
    store().createComponentFromSelection();
    const { project } = store();
    const [instance] = project.componentInstances;
    const [first, second] = project.componentDefinitions[0].solids;
    const painted = paintObject(project, instance.id, "brick", {
      solidId: second.id,
    });
    const spot = (solidId: string) =>
      materialAt(painted, instance.id, { solidId });
    expect([spot(first.id), spot(second.id)]).toEqual(["timber", "brick"]);
    // One of several painted objects: no part was clicked, so all of it.
    expect(canPaint(project, instance.id, "brick")).toBe(true);
    const whole = paintObject(project, instance.id, "brick");
    expect(
      whole.componentDefinitions[0].solids.map((item) => item.material),
    ).toEqual(["brick", "brick"]);
  });
});

describe("copies in a row", () => {
  it("reads both ways of typing a number of copies", () => {
    expect(parseRepeat("x5")).toEqual({ count: 5, divide: false });
    expect(parseRepeat("5*")).toEqual({ count: 5, divide: false });
    expect(parseRepeat(" /4 ")).toEqual({ count: 4, divide: true });
    for (const text of ["5", "x0", "x", "x5x", "1.5"])
      expect(parseRepeat(text)).toBeNull();
  });

  it("repeats a distance or divides it", () => {
    const { project } = store();
    const run = (text: string) =>
      repeatCopies(project, 1, text, (current, share) =>
        copyIds(current, new Set(["a"]), [0, 0, 6 * share]),
      );
    const starts = (next: Project) =>
      next.directSolids.slice(3).map((item) => item.profile[0][2]);
    expect(starts(run("x3").project)).toEqual([6, 12, 18]);
    expect(starts(run("/3").project)).toEqual([2, 4, 6]);
    expect(run("x3").selectedIds).toHaveLength(3);
    expect(() => run("x900")).toThrow(/too many/);
  });
});

describe("offset outlines", () => {
  it("grows and shrinks by the same distance on every side", () => {
    expect(area(offsetRing(square, UP, -1)!)).toBeCloseTo(4);
    expect(area(offsetRing(square, UP, 1)!)).toBeCloseTo(36);
    expect(area(offsetRing([...square].reverse(), UP, -1)!)).toBeCloseTo(4);
    expect(offsetRing(square, UP, -2)).toBeNull();
    expect(offsetRing(square, UP, -5)).toBeNull();
  });

  it("drops sides that shrink away", () => {
    // A square with a small step cut out of one corner.
    const stepped: Vec3[] = [
      [0, 0, 0],
      [4, 0, 0],
      [4, 0, 3.8],
      [3.8, 0, 3.8],
      [3.8, 0, 4],
      [0, 0, 4],
    ];
    const grown = offsetRing(stepped, UP, 1)!;
    expect(area(grown)).toBeGreaterThan(35);
    expect(area(offsetRing(stepped, UP, -1)!)).toBeCloseTo(3.96);
    const trimmed: Vec3[] = [
      [0, 0, 0],
      [4, 0, 0],
      [4, 0, 3.9],
      [3.9, 0, 4],
      [0, 0, 4],
    ];
    expect(offsetRing(trimmed, UP, -1)).toHaveLength(4);
  });

  it("raises the border or the middle of a face", () => {
    const { project } = store();
    const face = {
      normal: UP,
      origin: [0, 1, 0] as Vec3,
      outer: project.directSolids[0].profile.map(([x, , z]): Vec3 => [x, 1, z]),
      holes: [],
    };
    const ring = offsetRing(face.outer, UP, -0.1)!;
    const [middle, border] = offsetRegions(face, ring, true);
    expect(area(middle.outer)).toBeCloseTo(0.64);
    expect(border.holes).toEqual([ring]);
    const raised = extrudeOnFace(
      project,
      "a",
      border.outer,
      UP,
      0.2,
      border.holes,
    ).project;
    expect(raised.directSolids[0].geometry.recipe.kind).toBe("boolean");
    const hole: Vec3[] = [
      [0.05, 1, 0.4],
      [0.3, 1, 0.4],
      [0.3, 1, 0.6],
      [0.05, 1, 0.6],
    ];
    expect(() => offsetRegions({ ...face, holes: [hole] }, ring, true)).toThrow(
      /hole/,
    );
    // Nothing touches, but the whole outline lies in the opening.
    const wide = offsetRing(face.outer, UP, -0.05)!;
    expect(() => offsetRegions({ ...face, holes: [wide] }, ring, true)).toThrow(
      /inside a hole/,
    );
  });
});

describe("arcs and polygons", () => {
  it("bends an arc by any amount and ends exactly on both points", () => {
    for (const bulge of [0.3, 2, 5, -1]) {
      const points = arcPoints([0, 0, 0], [4, 0, 0], bulge, UP);
      const radius = (4 + bulge * bulge) / (2 * Math.abs(bulge));
      const centerZ = -Math.sign(bulge) * (Math.abs(bulge) - radius);
      expect(points[0]).toEqual([0, 0, 0]);
      expect(points[points.length - 1]).toEqual([4, 0, 0]);
      for (const [x, , z] of points)
        expect(Math.hypot(x - 2, z - centerZ)).toBeCloseTo(radius, 5);
    }
  });

  it("makes regular polygons", () => {
    const points = polygonPoints([1, 0, 1], [3, 0, 1], 6, UP);
    expect(points).toHaveLength(6);
    expect(area(points)).toBeCloseTo((3 * Math.sqrt(3) * 4) / 2);
  });

  it("builds a curved wall as one group of connected walls", () => {
    const { project, selectedIds } = curvedWall(
      store().project,
      [0, 0, 10],
      [4, 0, 10],
      2,
    );
    const walls = project.walls.slice(1);
    expect(walls.length).toBeGreaterThan(8);
    walls.slice(1).forEach((wall, at) => {
      expect(wall.start).toEqual(walls[at].end);
    });
    expect(project.authoring.groups![0].memberIds).toEqual(selectedIds);
    // Drawn a little longer where they bend, so no gap shows outside.
    const [first] = createArchitecturalAssemblies(project, "render").filter(
      (part) => part.ownerId === walls[3].id && part.kind === "box",
    );
    const length = Math.hypot(
      walls[3].end[0] - walls[3].start[0],
      walls[3].end[2] - walls[3].start[2],
    );
    expect((first as { size: Vec3 }).size[0]).toBeGreaterThan(length + 0.005);
    expect((first as { size: Vec3 }).size[0]).toBeLessThan(length + 0.05);
    expect(() =>
      curvedWall(store().project, [0, 0, 0], [0.4, 0, 0], 0.1),
    ).toThrow(/too small/);
  });
});

describe("box selection", () => {
  it("tells touching from missing", () => {
    const area = boxBetween([10, 10], [0, 0]);
    expect(lineTouchesBox([-5, 5], [15, 5], area)).toBe(true);
    expect(lineTouchesBox([-5, 12], [15, 12], area)).toBe(false);
    expect(lineTouchesBox([-5, 8], [8, 25], area)).toBe(false);
    // A big triangle can cover the box without any corner or side in it.
    expect(triangleTouchesBox([-100, -100], [200, -100], [0, 200], area)).toBe(
      true,
    );
    expect(triangleTouchesBox([20, 20], [30, 20], [20, 30], area)).toBe(false);
  });
});
