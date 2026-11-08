import { describe, expect, it } from "vitest";
import {
  createEmptyProject,
  synchronizeExtrusionGeometry,
  type ComponentDefinition,
  type ComponentInstance,
} from "./model";
import {
  ComponentFormulaError,
  evaluateComponentFormula,
  resolveComponentInstance,
} from "./component-formulas";
import {
  prepareProjectDocument,
  validateProjectDocument,
} from "./project-document";

const definition = (): ComponentDefinition => ({
  id: "desk",
  name: "Desk",
  parameters: {
    width: { default: 2, min: 1, max: 4, unit: "m" },
    depth: { default: 1 },
    area: { default: 0, formula: "width * depth" },
  },
  solids: [
    synchronizeExtrusionGeometry({
      id: "top",
      name: "Top",
      profile: [
        [0, 0, 0],
        [1, 0, 0],
        [1, 0, 1],
      ],
      holes: [],
      height: 0.1,
      heightFormula: "clamp(area / 10, 0.1, 0.5)",
      material: "timber",
    }),
  ],
});

const instance = (): ComponentInstance => ({
  id: "desk-1",
  name: "Desk",
  definitionId: "desk",
  position: [1, 2, 3],
  rotation: 0,
  scale: [1, 1, 1],
  levelId: "level-ground",
  formulas: {
    scale: { x: "width / 2", z: "max(depth, 0.5)" },
    rotation: "area - 2",
  },
});

describe("component formulas", () => {
  it("implements precedence, unary signs, and parentheses", () => {
    expect(evaluateComponentFormula("1 + 2 * 3")).toBe(7);
    expect(evaluateComponentFormula("-(1 + 2) * +3")).toBe(-9);
  });

  it("implements min, max, and clamp", () => {
    expect(evaluateComponentFormula("min(5, max(2, clamp(9, 0, 4)))")).toBe(4);
  });

  it("rejects unknown identifiers, zero division, and nonfinite results", () => {
    expect(() => evaluateComponentFormula("missing + 1")).toThrow(
      "Unknown identifier missing",
    );
    expect(() => evaluateComponentFormula("1 / 0")).toThrow("Division by zero");
    expect(() => evaluateComponentFormula("1e308 * 1e308")).toThrow("finite");
  });

  it("resolves dependencies, deterministic bounds, transform formulas, and cloned solids", () => {
    const source = definition();
    const resolved = resolveComponentInstance(source, {
      ...instance(),
      parameterOverrides: { width: 99 },
    });
    expect(resolved.parameters).toEqual({ width: 4, depth: 1, area: 4 });
    expect(resolved).toMatchObject({
      position: [1, 2, 3],
      scale: [2, 1, 1],
      rotation: 2,
    });
    expect(resolved.solids[0].height).toBe(0.4);
    expect(resolved.solids[0]).not.toBe(source.solids[0]);
    expect(source.solids[0].height).toBe(0.1);
  });

  it("rejects dependency cycles and unknown overrides", () => {
    const cyclic = definition();
    cyclic.parameters = {
      a: { default: 0, formula: "b" },
      b: { default: 0, formula: "a" },
    };
    expect(() => resolveComponentInstance(cyclic, instance())).toThrow(
      ComponentFormulaError,
    );
    expect(() =>
      resolveComponentInstance(definition(), {
        ...instance(),
        parameterOverrides: { missing: 1 },
      }),
    ).toThrow("Unknown parameter override");
  });

  it("normalizes legacy components and preserves legacy resolved output", () => {
    const project = createEmptyProject("Legacy component");
    const legacyDefinition = definition();
    legacyDefinition.parameters = undefined;
    legacyDefinition.solids[0].heightFormula = undefined;
    project.componentDefinitions.push(legacyDefinition);
    project.componentInstances.push({ ...instance(), formulas: undefined });
    const normalized = prepareProjectDocument(project);
    expect(normalized.componentDefinitions[0].parameters).toEqual({});
    expect(
      resolveComponentInstance(
        normalized.componentDefinitions[0],
        normalized.componentInstances[0],
      ),
    ).toMatchObject({ rotation: 0, scale: [1, 1, 1] });
  });

  it("strictly validates malformed and semantic formula data", () => {
    const project = createEmptyProject("Invalid formulas");
    project.componentDefinitions.push(definition());
    project.componentInstances.push({
      ...instance(),
      formulas: { rotation: "unknown + 1" },
    });
    expect(validateProjectDocument(project)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: "/componentInstances/0",
          message: expect.stringContaining("Unknown identifier"),
        }),
      ]),
    );

    const malformed = structuredClone(project) as unknown as Record<
      string,
      unknown
    >;
    const definitions = malformed.componentDefinitions as Array<
      Record<string, unknown>
    >;
    definitions[0].parameters = {
      bad: { default: Number.NaN, min: 2, max: 1 },
    };
    expect(validateProjectDocument(malformed as never)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: "/componentDefinitions/0/parameters/bad",
        }),
      ]),
    );
  });
});
