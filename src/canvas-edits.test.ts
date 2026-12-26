import { beforeEach, describe, expect, it } from "vitest";
import { extrudeOnFace, pushFace } from "./face-edits";
import { extendPath, orientPath } from "./FollowMeTool";
import {
  createEmptyProject,
  synchronizeExtrusionGeometry,
  type Project,
  type Vec3,
} from "./model";
import { MODEL_LIBRARY, placeModel } from "./model-library";
import { deleteMyModel, loadMyModels, saveMyModel } from "./my-models";
import { prepareProjectDocument } from "./project-document";
import { activeCuts, isCutAway } from "./section-planes";
import { planeAngles, planeNormal } from "./SectionPlaneTool";
import { arcPoints } from "./shape-outlines";
import { shapeOutline } from "./ShapeTool";
import { planarFace, type TriangleSoup } from "./solid-faces";
import type { FaceLoop } from "./solid-ops";
import { useEditorStore } from "./store";
import { signedLength } from "./tool-kit";
import { canTilt, rotateIds, scaleIds, turnsInQuarters } from "./transform-ids";

const only = (id: string) => new Set([id]);
const face = (normal: Vec3, ...outer: Vec3[]): FaceLoop => ({
  origin: outer[0],
  normal,
  outer,
  holes: [],
});
const near = (actual: Vec3, expected: Vec3) =>
  actual.forEach((value, axis) => expect(value).toBeCloseTo(expected[axis], 5));

let project: Project;
beforeEach(() => {
  project = createEmptyProject("Tools");
  const levelId = project.activeLevelId;
  project.directSolids = [
    synchronizeExtrusionGeometry({
      id: "box",
      name: "Box",
      profile: [
        [0, 0, 0],
        [2, 0, 0],
        [2, 0, 1],
        [0, 0, 1],
      ] as Vec3[],
      holes: [],
      height: 1,
      material: "timber" as const,
      levelId,
    }),
  ];
  project.walls = [
    {
      id: "wall",
      name: "Wall",
      start: [0, 0, 5],
      end: [4, 0, 5],
      height: 2.5,
      thickness: 0.2,
      material: "plaster",
      levelId,
    },
  ];
  project.columns = [
    {
      id: "column",
      name: "Column",
      position: [8, 0, 0],
      width: 0.4,
      depth: 0.8,
      height: 3,
      material: "concrete",
      levelId,
    },
  ];
  project.openings = [
    {
      id: "door",
      name: "Door",
      type: "door",
      hostWallId: "wall",
      offset: 1,
      width: 0.9,
      height: 2.1,
      sillHeight: 0,
      levelId,
    },
  ];
});

describe("push and pull", () => {
  it("raises, thickens and lengthens walls and keeps doors in place", () => {
    const top = face([0, 1, 0], [0, 2.5, 5], [4, 2.5, 5], [4, 2.5, 5.1]);
    expect(pushFace(project, "wall", top, 0.5).walls[0].height).toBe(3);
    const side = face([0, 0, 1], [0, 0, 5.1], [4, 0, 5.1], [4, 2, 5.1]);
    expect(pushFace(project, "wall", side, 0.1).walls[0].thickness).toBeCloseTo(
      0.4,
    );
    const start = face([-1, 0, 0], [0, 0, 5], [0, 2, 5], [0, 2, 5.1]);
    const longer = pushFace(project, "wall", start, 1);
    near(longer.walls[0].start, [-1, 0, 5]);
    expect(longer.openings[0].offset).toBe(2);
    expect(() => pushFace(project, "wall", top, -2.5)).toThrow(/nothing/);
  });

  it("moves one side of a column and leaves the other side alone", () => {
    const right = face([1, 0, 0], [8.2, 0, 0], [8.2, 1, 0], [8.2, 1, 0.4]);
    const { columns } = pushFace(project, "column", right, 0.2);
    expect(columns[0].width).toBeCloseTo(0.6);
    expect(columns[0].position[0] - columns[0].width / 2).toBeCloseTo(7.8);
  });

  it("cuts a window or a door from a rectangle drawn on a wall", () => {
    const outline = (sill: number): Vec3[] => [
      [2, sill, 5.1],
      [3, sill, 5.1],
      [3, 2, 5.1],
      [2, 2, 5.1],
    ];
    const cut = (sill: number) =>
      extrudeOnFace(project, "wall", outline(sill), [0, 0, 1], -0.2).project
        .openings[1];
    expect(cut(1)).toMatchObject({
      type: "window",
      offset: 2.5,
      width: 1,
      height: 1,
      sillHeight: 1,
    });
    expect(cut(0)).toMatchObject({ type: "door", height: 2, sillHeight: 0 });
    const overDoor = outline(1).map(([x, y, z]): Vec3 => [x - 1.2, y, z]);
    expect(() =>
      extrudeOnFace(project, "wall", overDoor, [0, 0, 1], -0.2),
    ).toThrow(/overlaps/);
  });

  it("finds a whole flat face, with its hole, from any triangle", () => {
    // A 3 x 3 square of cells with the middle one missing.
    const positions: number[] = [];
    for (let x = 0; x < 3; x += 1)
      for (let z = 0; z < 3; z += 1)
        if (x !== 1 || z !== 1)
          positions.push(
            ...[x, 0, z, x, 0, z + 1, x + 1, 0, z],
            ...[x + 1, 0, z, x, 0, z + 1, x + 1, 0, z + 1],
          );
    const soup: TriangleSoup = { positions };
    for (const at of [0, 7, 15]) {
      const found = planarFace(soup, at)!;
      expect(found.outer).toHaveLength(4);
      expect(found.holes).toHaveLength(1);
      near(found.normal, [0, 1, 0]);
    }
  });
});

describe("rotate and scale", () => {
  it("turns a solid and a wall around a point", () => {
    const turned = rotateIds(
      project,
      new Set(["box", "wall"]),
      [0, 0, 0],
      "y",
      Math.PI / 2,
    );
    near(turned.walls[0].end, [5, 0, -4]);
    const xs = turned.directSolids[0].profile.map((point) => point[0]);
    expect(Math.max(...xs)).toBeCloseTo(1);
  });

  it("turns columns in quarter steps and tilts only free solids", () => {
    expect(turnsInQuarters(project, only("column"))).toBe(true);
    expect(canTilt(project, only("box"))).toBe(true);
    expect(canTilt(project, only("wall"))).toBe(false);
    expect(() =>
      rotateIds(project, only("column"), [8, 0, 0], "y", 0.5),
    ).toThrow(/90/);
    const { columns } = rotateIds(
      project,
      only("column"),
      [8, 0, 0],
      "y",
      Math.PI / 2,
    );
    expect([columns[0].width, columns[0].depth]).toEqual([0.8, 0.4]);
  });

  it("scales about a fixed point", () => {
    const { directSolids } = scaleIds(
      project,
      only("box"),
      [0, 0, 0],
      [2, 3, 1],
      0,
    );
    expect(directSolids[0].height).toBeCloseTo(3);
    near(directSolids[0].profile[2], [4, 0, 1]);
  });

  it("reads typed sizes with a sign and a unit", () => {
    expect(signedLength("-20cm")).toBeCloseTo(-0.2);
    expect(signedLength("1.5")).toBeCloseTo(1.5);
    expect(signedLength("wide")).toBeNull();
  });
});

describe("shapes, paths and cuts", () => {
  it("draws outlines on an upright plane", () => {
    const flat = (shape: "rectangle" | "circle") =>
      shapeOutline(shape, [0, 1, 5], [2, 2, 5], [1, 0, 0], [0, 1, 0]);
    expect(flat("rectangle")).toEqual([
      [0, 1, 5],
      [2, 1, 5],
      [2, 2, 5],
      [0, 2, 5],
    ]);
    expect(flat("circle")).toHaveLength(32);
    const arc = arcPoints([0, 1, 5], [2, 2, 5], Math.sqrt(5) / 2, [0, 0, 1]);
    near(arc[0], [0, 1, 5]);
    near(arc[arc.length - 1], [2, 2, 5]);
    for (const [x, y] of arc)
      expect(Math.hypot(x - 1, y - 1.5)).toBeCloseTo(Math.sqrt(5) / 2);
  });

  it("joins clicked edges and starts the path at the profile", () => {
    const first = extendPath([], [0, 0, 0], [4, 0, 0])!;
    const second = extendPath(first, [4, 0, 3], [4, 0, 0])!;
    expect(second).toEqual([
      [0, 0, 0],
      [4, 0, 0],
      [4, 0, 3],
    ]);
    expect(extendPath(second, [9, 0, 9], [8, 0, 8])).toBeNull();
    const profile = face([1, 0, 0], [2, 0, -1], [2, 1, -1], [2, 1, 1]);
    const ring: Vec3[] = [...second, [0, 0, 3], [0, 0, 0]];
    const path = orientPath(ring, profile);
    near(path[0], [2, 0, 0]);
    near(path[path.length - 1], path[0]);
    expect(path).toHaveLength(6);
  });

  it("hides what lies on the removed side of an active cut", () => {
    project.authoring.sectionPlanes = [
      { id: "a", name: "A", normal: [1, 0, 0], offset: 2, active: true },
      { id: "b", name: "B", normal: [0, 1, 0], offset: 0, active: false },
    ];
    const cuts = activeCuts(project, "perspective");
    expect(isCutAway(cuts, [3, 5, 0])).toBe(true);
    expect(isCutAway(cuts, [1, 5, 0])).toBe(false);
    expect(activeCuts(project, "plan")).toHaveLength(0);
    expect(planeAngles(planeNormal(30, 20))).toEqual({ turn: 30, lean: 20 });
  });
});

describe("components and models", () => {
  it("edits every copy from inside one component", () => {
    const store = useEditorStore.getState;
    store().replaceProject(project);
    store().select("box");
    store().createComponentFromSelection();
    const [instance] = store().project.componentInstances;
    expect(store().openComponent(instance.id)).toBe(true);
    const inside = store().project.directSolids[0];
    store().select("wall");
    expect(store().selectedIds).not.toContain("wall");
    const top = face(
      [0, 1, 0],
      ...inside.profile.map(([x, y, z]): Vec3 => [x, y + 1, z]).reverse(),
    );
    store().applyEdit((current) => ({
      project: pushFace(current, inside.id, top, 0.5),
    }));
    store().closeComponent();
    expect(store().component).toBeNull();
    expect(store().project.directSolids).toHaveLength(0);
    expect(
      store().project.componentDefinitions[0].solids[0].height,
    ).toBeCloseTo(1.5);
  });

  it("saves and reopens tilted, cut and joined solids", () => {
    const store = useEditorStore.getState;
    let changed = rotateIds(project, only("box"), [0, 0, 0], "x", 0.4);
    const [tilted] = changed.directSolids;
    changed = {
      ...project,
      directSolids: [{ ...tilted, id: "tilted" }, ...project.directSolids].map(
        (item) => ({
          ...item,
          geometry: { ...item.geometry, bodyId: item.id },
        }),
      ),
    };
    changed = extrudeOnFace(
      changed,
      "box",
      [
        [0.5, 1, 0.2],
        [0.5, 1, 0.8],
        [1.5, 1, 0.8],
        [1.5, 1, 0.2],
      ],
      [0, 1, 0],
      -0.3,
    ).project;
    store().replaceProject(changed);
    store().select("box");
    store().createComponentFromSelection();
    const saved = JSON.parse(JSON.stringify(store().project)) as Project;
    const reopened = prepareProjectDocument(saved);
    expect(reopened.directSolids[0].geometry).toEqual(
      store().project.directSolids[0].geometry,
    );
    expect(
      reopened.componentDefinitions[0].solids[0].geometry.recipe.kind,
    ).toBe("boolean");
  });

  it("offers models that stand on the floor and save with the project", () => {
    let placed = createEmptyProject("Library");
    for (const { definition } of MODEL_LIBRARY) {
      const lowest = Math.min(
        ...definition.solids.flatMap(({ profile }) =>
          profile.map((point) => point[1]),
        ),
      );
      expect(lowest, definition.name).toBeCloseTo(0);
      placed = placeModel(placed, definition, [0, 0, 0], 0).project;
      placed = placeModel(placed, definition, [1, 0, 0], 0).project;
    }
    expect(placed.componentDefinitions).toHaveLength(MODEL_LIBRARY.length);
    expect(placed.componentInstances).toHaveLength(MODEL_LIBRARY.length * 2);
    expect(() =>
      prepareProjectDocument(JSON.parse(JSON.stringify(placed)) as Project),
    ).not.toThrow();
  });

  it("keeps saved models outside the project and ignores damaged ones", () => {
    const kept = new Map<string, string>();
    const storage = {
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => void kept.set(key, value),
    };
    const [{ definition }] = MODEL_LIBRARY;
    const [saved] = saveMyModel(storage, definition, " My chair ");
    expect(saved.name).toBe("My chair");
    expect(loadMyModels(storage)).toEqual([saved]);
    const [key, text] = [...kept][0];
    kept.set(key, text.replace('"height":', '"height":-'));
    expect(loadMyModels(storage)).toEqual([]);
    kept.set(key, text);
    expect(deleteMyModel(storage, saved.id)).toEqual([]);
  });
});
