import { describe, expect, it } from "vitest";
import { createArchitecturalAssemblies } from "./architectural-assemblies";
import { createEmptyProject, type HostedOpening, type Wall } from "./model";

const fixture = () => {
  const project = createEmptyProject("Assembly fixture");
  const levelId = project.activeLevelId;
  project.bimTypes = [
    {
      id: "wall-compound",
      name: "Compound wall",
      ifcClass: "IfcWallType",
      layers: [
        { name: "Brick", thickness: 0.09, material: "brick" },
        { name: "Core", thickness: 0.12, material: "concrete" },
        { name: "Lining", thickness: 0.03, material: "plaster" },
      ],
      propertySetIds: [],
    },
  ];
  const wall: Wall = {
    id: "wall-fixture",
    name: "Fixture wall",
    start: [0, 0, 0],
    end: [6, 0, 0],
    height: 3,
    thickness: 0.24,
    material: "concrete",
    levelId,
    typeId: "wall-compound",
  };
  const window: HostedOpening = {
    id: "window-fixture",
    name: "Fixture window",
    type: "window",
    hostWallId: wall.id,
    offset: 2,
    width: 1.8,
    height: 1.4,
    sillHeight: 0.8,
    levelId,
  };
  const door: HostedOpening = {
    id: "door-fixture",
    name: "Fixture door",
    type: "door",
    hostWallId: wall.id,
    offset: 4.6,
    width: 1,
    height: 2.2,
    sillHeight: 0,
    levelId,
  };
  project.walls = [wall];
  project.openings = [window, door];
  project.slabs = [
    {
      id: "slab-fixture",
      name: "Fixture slab",
      start: [0, 0, -1],
      end: [6, 0, 2],
      thickness: 0.24,
      material: "concrete",
      levelId,
    },
  ];
  project.roofs = [
    {
      id: "roof-fixture",
      name: "Fixture roof",
      start: [-0.3, 0, -1.3],
      end: [6.3, 0, 2.3],
      baseElevation: 3,
      thickness: 0.2,
      rise: 1.2,
      gableAxis: "x",
      material: "timber",
      levelId,
    },
  ];
  project.stairs = [
    {
      id: "stair-fixture",
      name: "Fixture stair",
      start: [0.5, 0, 1.3],
      end: [4, 0, 1.3],
      width: 1,
      height: 3,
      riserCount: 15,
      treadDepth: 0.23,
      material: "timber",
      levelId,
      targetLevelId: levelId,
    },
  ];
  return project;
};

const roles = (parts: ReturnType<typeof createArchitecturalAssemblies>) =>
  new Set(parts.map((part) => part.role));

describe("architectural assembly generation", () => {
  it("keeps openings host-consistent across compound wall layers", () => {
    const parts = createArchitecturalAssemblies(fixture(), "interactive");
    const layers = parts.filter((part) => part.role === "wall-layer");

    expect(layers).toHaveLength(18);
    expect(new Set(layers.map((part) => part.material))).toEqual(
      new Set(["brick", "concrete", "plaster"]),
    );
    expect(
      layers
        .filter((part) => part.kind === "box" && part.size[0] === 1.8)
        .every(
          (part) => part.kind === "box" && Math.abs(part.size[1] - 0.8) < 1e-9,
        ),
    ).toBe(true);
    expect(
      parts.filter(
        (part) =>
          part.ownerId === "window-fixture" && part.role === "window-frame",
      ),
    ).toHaveLength(4);
  });

  it("adds bounded production detail only at render LOD", () => {
    const interactive = createArchitecturalAssemblies(fixture(), "interactive");
    const render = createArchitecturalAssemblies(fixture(), "render");
    const renderRoles = roles(render);

    expect(render.length).toBeGreaterThan(interactive.length);
    expect(roles(interactive).has("roof-gutter")).toBe(false);
    for (const role of [
      "wall-reveal",
      "wall-sill",
      "wall-lintel",
      "wall-skirting",
      "slab-edge",
      "roof-finish",
      "roof-soffit",
      "roof-fascia",
      "roof-gutter",
      "roof-downpipe",
      "stair-stringer",
      "stair-post",
      "stair-guard",
      "door-hardware",
    ] as const)
      expect(renderRoles.has(role)).toBe(true);
  });

  it("emits stable owner mappings, reusable keys, finite UVs, and bounded edges", () => {
    const first = createArchitecturalAssemblies(fixture(), "render");
    const second = createArchitecturalAssemblies(fixture(), "render");

    expect(first.map((part) => part.id)).toEqual(second.map((part) => part.id));
    expect(new Set(first.map((part) => part.id)).size).toBe(first.length);
    expect(first.every((part) => part.ownerId.length > 0)).toBe(true);
    expect(first.some((part) => part.instanceKey === "stair-post")).toBe(true);
    expect(
      first.every(
        (part) =>
          Number.isFinite(part.edgeRadius) &&
          part.edgeRadius > 0 &&
          part.edgeRadius <= 0.012,
      ),
    ).toBe(true);
    for (const mesh of first.filter((part) => part.kind === "mesh")) {
      expect(mesh.indices.length % 3).toBe(0);
      expect(Math.max(...mesh.indices)).toBeLessThan(mesh.vertices.length);
      expect(mesh.uvs).toHaveLength(mesh.vertices.length);
      expect(mesh.vertices.flat().every(Number.isFinite)).toBe(true);
      expect(mesh.uvs.flat().every(Number.isFinite)).toBe(true);
    }
  });
});
