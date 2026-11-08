import { beforeEach, describe, expect, it } from "vitest";
import { previewComponentAuthoring } from "./component-authoring";
import { createEmptyProject, synchronizeExtrusionGeometry } from "./model";
import { useEditorStore } from "./store";

const project = () => {
  const result = createEmptyProject("Authoring");
  result.componentDefinitions.push({
    id: "cabinet",
    name: "Cabinet",
    parameters: {
      width: { default: 2, min: 1, max: 4, unit: "m" },
      width2: { default: 3 },
      area: { default: 0, formula: "width * width2" },
    },
    solids: [
      synchronizeExtrusionGeometry({
        id: "body",
        name: "Body",
        profile: [
          [0, 0, 0],
          [1, 0, 0],
          [1, 0, 1],
        ],
        holes: [],
        height: 1,
        heightFormula: "width / 2",
        material: "timber",
      }),
    ],
  });
  for (const id of ["one", "two"])
    result.componentInstances.push({
      id,
      name: id,
      definitionId: "cabinet",
      position: [0, 0, 0],
      rotation: 0,
      scale: [1, 1, 1],
      levelId: result.levels[0].id,
      formulas: { scale: { x: "width + width2" } },
    });
  return result;
};

describe("component authoring", () => {
  beforeEach(() => useEditorStore.getState().replaceProject(project()));

  it("supports bounded CRUD and exact identifier rename across linked instances", () => {
    let preview = previewComponentAuthoring(project(), {
      type: "addParameter",
      definitionId: "cabinet",
      name: "depth",
      definition: { default: 1, min: 0.5, max: 2 },
    });
    expect(
      preview.project.componentDefinitions[0].parameters?.depth?.default,
    ).toBe(1);
    preview = previewComponentAuthoring(preview.project, {
      type: "renameParameter",
      definitionId: "cabinet",
      name: "width",
      newName: "span",
    });
    expect(
      preview.project.componentDefinitions[0].parameters?.area.formula,
    ).toBe("span * width2");
    expect(
      preview.project.componentDefinitions[0].solids[0].heightFormula,
    ).toBe("span / 2");
    expect(preview.project.componentInstances[0].formulas?.scale?.x).toBe(
      "span + width2",
    );
    expect(preview.affectedInstanceIds).toEqual(["one", "two"]);
    expect(() =>
      previewComponentAuthoring(preview.project, {
        type: "removeParameter",
        definitionId: "cabinet",
        name: "span",
      }),
    ).toThrow("referenced");
    expect(
      previewComponentAuthoring(preview.project, {
        type: "removeParameter",
        definitionId: "cabinet",
        name: "span",
        cleanupReferences: true,
      }).project.componentDefinitions[0].parameters?.span,
    ).toBeUndefined();
  });

  it("rejects invalid names, bounds, unknown dependencies, cycles, and out-of-range overrides", () => {
    expect(() =>
      previewComponentAuthoring(project(), {
        type: "addParameter",
        definitionId: "cabinet",
        name: "bad-name",
        definition: { default: 1 },
      }),
    ).toThrow("Parameter names");
    expect(() =>
      previewComponentAuthoring(project(), {
        type: "updateParameter",
        definitionId: "cabinet",
        name: "width",
        definition: { default: 5, min: 1, max: 4 },
      }),
    ).toThrow("within its range");
    expect(() =>
      previewComponentAuthoring(project(), {
        type: "setParameterFormula",
        definitionId: "cabinet",
        name: "width",
        formula: "missing + 1",
      }),
    ).toThrow("Unknown identifier");
    expect(() =>
      previewComponentAuthoring(project(), {
        type: "setParameterFormula",
        definitionId: "cabinet",
        name: "width",
        formula: "area",
      }),
    ).toThrow("cycle");
    expect(() =>
      previewComponentAuthoring(project(), {
        type: "setOverride",
        instanceId: "one",
        name: "width",
        value: 9,
      }),
    ).toThrow("within the parameter range");
  });

  it("previews formulas, overrides, transforms, heights, and linked instances", () => {
    let preview = previewComponentAuthoring(project(), {
      type: "setOverride",
      instanceId: "one",
      name: "width",
      value: 4,
    });
    preview = previewComponentAuthoring(preview.project, {
      type: "setTransformFormula",
      instanceId: "one",
      target: "rotation",
      formula: "area / 2",
    });
    expect(preview.resolvedInstances.one.parameters.area).toBe(12);
    expect(preview.resolvedInstances.one.rotation).toBe(6);
    expect(preview.resolvedInstances.one.solids[0].height).toBe(2);
    expect(preview.resolvedInstances.two.parameters.width).toBe(2);
    expect(
      previewComponentAuthoring(preview.project, {
        type: "setOverride",
        instanceId: "one",
        name: "width",
      }).resolvedInstances.one.parameters.width,
    ).toBe(2);
  });

  it("commits atomically with undo and rolls back failed operations", () => {
    const store = useEditorStore.getState();
    expect(
      store.authorComponent({
        type: "setOverride",
        instanceId: "one",
        name: "width",
        value: 4,
      }).ok,
    ).toBe(true);
    expect(
      useEditorStore.getState().project.componentInstances[0].parameterOverrides
        ?.width,
    ).toBe(4);
    expect(useEditorStore.getState().history).toHaveLength(1);
    useEditorStore.getState().undo();
    expect(
      useEditorStore.getState().project.componentInstances[0]
        .parameterOverrides,
    ).toBeUndefined();
    const failed = useEditorStore.getState().authorComponent({
      type: "setOverride",
      instanceId: "one",
      name: "width",
      value: 7,
    });
    expect(failed.ok).toBe(false);
    expect(
      useEditorStore.getState().project.componentInstances[0]
        .parameterOverrides,
    ).toBeUndefined();
    expect(useEditorStore.getState().history).toHaveLength(0);
  });

  it("preserves legacy definitions without parameter maps", () => {
    const legacy = project();
    legacy.componentDefinitions[0].parameters = undefined;
    legacy.componentDefinitions[0].solids[0].heightFormula = undefined;
    legacy.componentInstances.forEach((instance) => {
      instance.formulas = undefined;
    });
    expect(
      previewComponentAuthoring(legacy, {
        type: "addParameter",
        definitionId: "cabinet",
        name: "size",
        definition: { default: 1 },
      }).resolvedInstances.one.parameters.size,
    ).toBe(1);
  });
});
