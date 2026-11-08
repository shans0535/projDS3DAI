import { describe, expect, it } from "vitest";
import { resolveComponentBehavior } from "./component-behaviors";
import { previewComponentAuthoring } from "./component-authoring";
import { resolveComponentInstance } from "./component-formulas";
import { createEmptyProject, synchronizeExtrusionGeometry } from "./model";
import { validateProjectDocument } from "./project-document";

const fixture = () => {
  const project = createEmptyProject("Behaviors");
  project.componentDefinitions.push({
    id: "screen",
    name: "Screen",
    parameters: { bays: { default: 3, min: 1, max: 20 } },
    behavior: {
      schemaVersion: 1,
      revision: 2,
      properties: [
        {
          id: "visible",
          key: "visible",
          kind: "visibility",
          default: true,
          formula: "bays - 3",
        },
        {
          id: "finish",
          key: "finish",
          kind: "materialChoice",
          default: "timber",
          choices: ["timber", "concrete"],
          formula: "bays - 3",
        },
        {
          id: "count",
          key: "count",
          kind: "repeat",
          default: 1,
          min: 1,
          max: 20,
          formula: "bays",
        },
      ],
    },
    solids: [
      synchronizeExtrusionGeometry({
        id: "body",
        name: "Body",
        profile: [
          [0, 0, 0],
          [1, 0, 0],
          [0, 0, 1],
        ],
        holes: [],
        height: 1,
        material: "timber",
      }),
    ],
  });
  project.componentInstances.push({
    id: "screen-1",
    name: "Screen 1",
    definitionId: "screen",
    position: [0, 0, 0],
    rotation: 0,
    scale: [1, 1, 1],
    levelId: project.levels[0].id,
  });
  return project;
};

describe("component behaviors", () => {
  it("deterministically resolves typed formulas and revision-bound overrides", () => {
    const project = fixture();
    const definition = project.componentDefinitions[0];
    const instance = project.componentInstances[0];
    const parameters = resolveComponentInstance(
      definition,
      instance,
    ).parameters;
    expect(resolveComponentBehavior(definition, instance, parameters)).toEqual({
      definitionId: "screen",
      revision: 2,
      values: { count: 3, finish: "timber", visible: false },
    });
    const edited = previewComponentAuthoring(project, {
      type: "setBehaviorOverride",
      instanceId: "screen-1",
      propertyId: "finish",
      expectedRevision: 2,
      value: "concrete",
    });
    expect(edited.project.componentInstances[0].behaviorOverrides).toEqual({
      finish: "concrete",
    });
    expect(() =>
      previewComponentAuthoring(edited.project, {
        type: "setBehaviorOverride",
        instanceId: "screen-1",
        propertyId: "count",
        expectedRevision: 1,
        value: 2,
      }),
    ).toThrow("stale");
  });

  it("atomically replaces metadata, increments revision, and clears stale overrides", () => {
    const source = previewComponentAuthoring(fixture(), {
      type: "setBehaviorOverride",
      instanceId: "screen-1",
      propertyId: "count",
      expectedRevision: 2,
      value: 4,
    }).project;
    const next = structuredClone(source.componentDefinitions[0].behavior!);
    next.properties[2] = { ...next.properties[2], default: 2 } as never;
    const edited = previewComponentAuthoring(source, {
      type: "setBehavior",
      definitionId: "screen",
      expectedRevision: 2,
      behavior: next,
    }).project;
    expect(edited.componentDefinitions[0].behavior?.revision).toBe(3);
    expect(edited.componentInstances[0].behaviorOverrides).toBeUndefined();
  });

  it("rejects malformed, unknown, unbounded, and wrong-typed values", () => {
    const source = fixture();
    expect(() =>
      previewComponentAuthoring(source, {
        type: "setBehaviorOverride",
        instanceId: "screen-1",
        propertyId: "finish",
        expectedRevision: 2,
        value: "plaster",
      }),
    ).toThrow("allowed choice");
    const malformed = structuredClone(source);
    malformed.componentDefinitions[0].behavior!.properties.push({
      id: "huge",
      key: "huge",
      kind: "repeat",
      default: 1,
      min: 1,
      max: 10001,
    } as never);
    expect(
      validateProjectDocument(malformed).some(({ path }) =>
        path.includes("behavior"),
      ),
    ).toBe(true);
    const unknown = structuredClone(
      source.componentDefinitions[0].behavior!,
    ) as unknown as Record<string, unknown>;
    unknown.secret = true;
    expect(() =>
      previewComponentAuthoring(source, {
        type: "setBehavior",
        definitionId: "screen",
        expectedRevision: 2,
        behavior: unknown as never,
      }),
    ).toThrow("unknown field");
  });

  it("preserves legacy documents and resolves at scale", () => {
    const legacy = fixture();
    delete legacy.componentDefinitions[0].behavior;
    expect(validateProjectDocument(legacy)).toEqual([]);
    const definition = fixture().componentDefinitions[0];
    for (let index = 0; index < 5000; index++) {
      const instance = {
        ...fixture().componentInstances[0],
        id: `instance-${index}`,
      };
      const parameters = resolveComponentInstance(
        definition,
        instance,
      ).parameters;
      expect(
        resolveComponentBehavior(definition, instance, parameters).values.count,
      ).toBe(3);
    }
  });
});
