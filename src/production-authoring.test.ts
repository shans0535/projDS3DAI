import { describe, expect, it } from "vitest";
import {
  createEmptyProject,
  synchronizeExtrusionGeometry,
  type DirectSolid,
} from "./model";
import {
  activateScene,
  applyBoolean,
  buildOutliner,
  createArray,
  createTag,
  placeCatalogAsset,
  previewBoolean,
  saveScene,
  setTagVisibility,
  tagSelection,
  transformEntities,
} from "./production-authoring";

const solid = (id: string): DirectSolid =>
  synchronizeExtrusionGeometry({
    id,
    name: id,
    profile: [
      [0, 0, 0],
      [1, 0, 0],
      [1, 0, 1],
    ],
    holes: [],
    height: 1,
    material: "plaster",
    levelId: "level",
  });
const projectWithSolids = () => {
  const project = createEmptyProject("Authoring");
  project.directSolids = [solid("left"), solid("right")].map((item) => ({
    ...item,
    levelId: project.activeLevelId,
  }));
  project.updatedAt = "revision-1";
  return project;
};

describe("production authoring", () => {
  it("persists stable tags with visibility, isolation, and selection", () => {
    const project = createTag(projectWithSolids(), "Shell", ["right", "left"]);
    const tag = project.authoring.tags[0];
    expect(tagSelection(project, tag.id)).toEqual(["left", "right"]);
    expect(
      setTagVisibility(project, tag.id, false).authoring.tags[0].visible,
    ).toBe(false);
    expect(
      setTagVisibility(project, tag.id, true, true).authoring.tags[0].visible,
    ).toBe(true);
    expect(() => createTag(project, "Shell", ["left"])).toThrow(
      /already exists/i,
    );
  });

  it("activates a scene atomically with camera, style, planes, tags, and selection", () => {
    const tagged = createTag(projectWithSolids(), "Shell", ["left"]);
    tagged.authoring.style = { edges: true };
    tagged.authoring.sectionPlanes = [
      { id: "cut", name: "Cut", normal: [1, 0, 0], offset: 2, active: true },
    ];
    const saved = saveScene(tagged, "Entry", ["left"]);
    saved.visualization.cameras[0].position = [99, 99, 99];
    saved.authoring.style = {};
    saved.authoring.sectionPlanes = [];
    const active = activateScene(saved, saved.authoring.scenes[0].id);
    expect(active.project.visualization.cameras[0].position).not.toEqual([
      99, 99, 99,
    ]);
    expect(active.project.authoring.style).toEqual({ edges: true });
    expect(active.project.authoring.sectionPlanes[0].id).toBe("cut");
    expect(active.selection).toEqual(["left"]);
  });

  it("applies bounded typed transforms, copy, and deterministic arrays", () => {
    const project = projectWithSolids();
    const moved = transformEntities(project, ["left"], {
      translation: [1, 2, 3],
      rotationDegrees: 45,
      scale: [2, 2, 2],
    });
    expect(moved.directSolids[0].geometry.recipe.kind).toBe("transform");
    expect(
      transformEntities(
        project,
        ["left"],
        { translation: [1, 0, 0], rotationDegrees: 0, scale: [1, 1, 1] },
        true,
      ).directSolids,
    ).toHaveLength(3);
    const linear = createArray(project, "left", "linear", 4, [2, 0, 0]);
    expect(linear.directSolids).toHaveLength(5);
    expect(
      linear.directSolids.every(({ id, geometry }) => id === geometry.bodyId),
    ).toBe(true);
    expect(
      createArray(project, "left", "radial", 3, 30).directSolids,
    ).toHaveLength(4);
    expect(() =>
      createArray(project, "left", "linear", 129, [1, 0, 0]),
    ).toThrow(/2–128/);
    expect(() =>
      transformEntities(project, ["left"], {
        translation: [Infinity, 0, 0],
        rotationDegrees: 0,
        scale: [1, 1, 1],
      }),
    ).toThrow(/finite/i);
    const copied = transformEntities(
      project,
      ["left"],
      { translation: [1, 0, 0], rotationDegrees: 0, scale: [1, 1, 1] },
      true,
    );
    expect(() =>
      transformEntities(
        copied,
        ["left"],
        { translation: [1, 0, 0], rotationDegrees: 0, scale: [1, 1, 1] },
        true,
      ),
    ).toThrow(/already exists/i);
  });

  it("rejects stale boolean previews and applies valid results atomically", () => {
    const project = projectWithSolids();
    const engine = {
      evaluate: (
        _operation: "union" | "subtract" | "intersect",
        left: DirectSolid,
      ) => left,
    };
    const preview = previewBoolean(project, "union", "left", "right", engine);
    const applied = applyBoolean(project, preview);
    expect(applied.directSolids).toHaveLength(1);
    expect(applied.directSolids[0].geometry.recipe.kind).toBe("boolean");
    expect(() =>
      applyBoolean({ ...project, updatedAt: "revision-2" }, preview),
    ).toThrow(/stale/i);
    expect(project.directSolids).toHaveLength(2);
    const invalidEngine = {
      evaluate: (
        _operation: "union" | "subtract" | "intersect",
        left: DirectSolid,
      ) => ({
        ...left,
        profile: [
          [Infinity, 0, 0],
          ...left.profile.slice(1),
        ] as DirectSolid["profile"],
      }),
    };
    expect(() =>
      previewBoolean(project, "union", "left", "right", invalidEngine),
    ).toThrow(/invalid or unbounded/i);
  });

  it("builds the full level/type hierarchy", () => {
    const project = projectWithSolids();
    project.dimensions = [
      {
        id: "dimension",
        name: "Dimension",
        start: [0, 0, 0],
        end: [1, 0, 0],
        offset: 0,
        levelId: project.activeLevelId,
      },
    ];
    expect(buildOutliner(project)[0].children.map(({ name }) => name)).toEqual(
      expect.arrayContaining(["Direct solids", "Dimensions"]),
    );
  });

  it("embeds bounded local catalog definitions and instances", () => {
    const project = placeCatalogAsset(
      createEmptyProject(),
      "asset-chair",
      [1, 0, 2],
      true,
    );
    expect(project.componentDefinitions[0].id).toBe("catalog-chair");
    expect(project.componentInstances[0].position).toEqual([1, 0, 2]);
    expect(project.authoring.embeddedAssets[0].favorite).toBe(true);
    expect(() => placeCatalogAsset(project, "unknown", [0, 0, 0])).toThrow(
      /does not exist/i,
    );
  });
});
