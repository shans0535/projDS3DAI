import { describe, expect, it } from "vitest";
import { createFederatedCoordinationProject } from "./federation";
import { createEmptyProject } from "./model";

it("transforms visible IFC reference content into the coordination model", () => {
  const host = createEmptyProject("Host");
  const linked = createEmptyProject("Structure");
  linked.columns.push({
    id: "column",
    name: "Column",
    position: [1, 0, 0],
    width: 0.4,
    depth: 0.4,
    height: 3,
    material: "concrete",
    levelId: linked.activeLevelId,
  });
  const { federatedModels: _nested, ...content } = linked;
  host.federatedModels.push({
    id: "structure",
    name: "Structure.ifc",
    sourcePath: "Structure.ifc",
    format: "ifc",
    translation: [10, 2, 5],
    rotationY: 90,
    visible: true,
    linkedAt: "2026-01-01T00:00:00.000Z",
    content,
  });
  const combined = createFederatedCoordinationProject(host);
  expect(combined.columns).toHaveLength(1);
  expect(combined.columns[0].id).toBe("federated-structure-column");
  expect(combined.columns[0].position[0]).toBeCloseTo(10);
  expect(combined.columns[0].position[2]).toBeCloseTo(4);
  expect(
    combined.levels.find(({ id }) => id === combined.columns[0].levelId)
      ?.elevation,
  ).toBe(2);
});

describe("federation visibility", () => {
  it("excludes hidden reference content", () => {
    const host = createEmptyProject("Host");
    const linked = createEmptyProject("Linked");
    const { federatedModels: _nested, ...content } = linked;
    host.federatedModels.push({
      id: "hidden",
      name: "Hidden.ifc",
      sourcePath: "Hidden.ifc",
      format: "ifc",
      translation: [0, 0, 0],
      rotationY: 0,
      visible: false,
      linkedAt: "2026-01-01T00:00:00.000Z",
      content,
    });
    expect(createFederatedCoordinationProject(host).levels).toHaveLength(
      host.levels.length,
    );
  });
});
