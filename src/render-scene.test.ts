import { describe, expect, it, vi } from "vitest";
import type { GeometryMesh } from "./geometry-client";
import { createInitialProject } from "./initial-project";
import {
  createBooleanSolid,
  createEmptyProject,
  hashGeometryRecipe,
  synchronizeExtrusionGeometry,
  type GeometryIdentity,
} from "./model";
import {
  createRenderScene,
  type RenderBox,
  type RenderMesh,
} from "./render-scene";

const meshFor = (
  geometry: GeometryIdentity,
  positions = [0, 0, 0, 1, 0, 0, 0, 1, 0],
): GeometryMesh =>
  ({
    ok: true,
    protocolVersion: 2,
    requestId: `request-${geometry.bodyId}`,
    bodyId: geometry.bodyId,
    recipeHash: geometry.recipeHash,
    bodyRevision: 1,
    cacheHit: false,
    positions,
    normals: positions.map((_, index) => (index % 3 === 2 ? 1 : 0)),
    indices: [0, 1, 2],
    bounds: [0, 0, 0, 1, 1, 1],
    faceRanges: [{ topologyToken: "r1:f0", indexStart: 0, indexCount: 3 }],
    massProperties: {
      volume: 1,
      surfaceArea: 1,
      centerOfMass: [0, 0, 0],
      bounds: [0, 0, 0, 1, 1, 1],
      faceCount: 1,
    },
    stats: { vertices: positions.length / 3, triangles: 1, faces: 1 },
  }) as GeometryMesh;

const geometrySource = (positions?: number[]) => ({
  resolve: vi.fn(async (geometry: GeometryIdentity) =>
    meshFor(geometry, positions),
  ),
});

describe("render scene export", () => {
  it("exports hosted wall cuts as deterministic box segments", async () => {
    const project = createEmptyProject("Render test");
    project.updatedAt = "revision-1";
    project.walls = [
      {
        id: "wall",
        name: "Wall",
        start: [0, 0, 0],
        end: [6, 0, 0],
        height: 3,
        thickness: 0.2,
        material: "plaster",
        levelId: project.activeLevelId,
      },
    ];
    project.openings = [
      {
        id: "door",
        name: "Door",
        type: "door",
        hostWallId: "wall",
        offset: 3,
        width: 1,
        height: 2.1,
        sillHeight: 0,
        levelId: project.activeLevelId,
      },
    ];
    const scene = await createRenderScene(project);
    const boxes = scene.primitives as RenderBox[];
    const wallBoxes = boxes.filter((item) => item.id.startsWith("wall-"));
    expect(scene.schemaVersion).toBe(4);
    expect(scene.session.id).toBe(`${project.id}-revision-1-preview`);
    expect(scene.projectRevision).toBe("revision-1");
    expect(scene.units).toEqual({ length: "meter", angle: "radian" });
    expect(scene.colorManagement).toEqual({
      workingSpace: "linear-srgb",
      display: "srgb",
      toneMapping: "reinhard",
      exposure: 0,
    });
    expect(scene.preset).toEqual({
      id: "preview",
      sampleLimit: 16,
      maxPathDepth: 6,
      denoise: true,
      progressiveIntervalMs: 750,
    });
    expect(scene.aovs).toEqual(["beauty", "albedo", "normal", "depth"]);
    expect(scene.assetProvenance).toEqual({
      policy: "packaged-trusted",
      catalogVersion: 1,
    });
    expect(
      boxes.find((item) => item.id === "presentation-ground"),
    ).toMatchObject({
      size: [100, 0.12, 100],
      material: "landscape",
    });
    expect(wallBoxes).toHaveLength(3);
    expect(wallBoxes[0].size).toEqual([2.5, 3, 0.2]);
    expect(wallBoxes[1].size[0]).toBe(1);
    expect(wallBoxes[1].size[1]).toBeCloseTo(0.9);
    expect(wallBoxes[1].size[2]).toBe(0.2);
    expect(wallBoxes[2].size).toEqual([2.5, 3, 0.2]);
    expect(
      boxes.filter((item) => item.id.startsWith("door-frame-")),
    ).toHaveLength(4);
    expect(boxes.find((item) => item.id === "door-leaf")?.material).toBe(
      "timber",
    );
    expect(scene.materials.plaster.roughness).toBeGreaterThan(0.8);
  });

  it("uses evaluated meshes for showcase solids and component instances", async () => {
    const project = createInitialProject();
    const geometry = geometrySource();
    const scene = await createRenderScene(
      project,
      "final",
      geometry,
      "render-session-final",
    );
    const meshes = scene.primitives.filter(
      (primitive): primitive is RenderMesh => primitive.kind === "mesh",
    );
    const boxes = scene.primitives.filter(
      (primitive): primitive is RenderBox => primitive.kind === "box",
    );

    expect(scene.width).toBe(1920);
    expect(scene.session.id).toBe("render-session-final");
    expect(scene.preset).toMatchObject({
      id: "final",
      sampleLimit: 96,
      maxPathDepth: 10,
      denoise: true,
    });
    expect(meshes.some((mesh) => mesh.id === project.roofs[0].id)).toBe(true);
    expect(
      boxes.filter((primitive) => primitive.id.startsWith("stair-sculptural-"))
        .length,
    ).toBe(project.stairs[0].riserCount);
    const deck = meshes.find((mesh) => mesh.id === "solid-courtyard-deck");
    expect(deck?.vertices).toEqual([
      [0, 0, 0],
      [1, 0, 0],
      [0, 1, 0],
    ]);
    expect(meshes.some((mesh) => mesh.id === "chair-gallery-chair-seat")).toBe(
      true,
    );
    expect(geometry.resolve).toHaveBeenCalledTimes(
      project.directSolids.length +
        project.componentInstances.length *
          project.componentDefinitions[0].solids.length,
    );
    expect(
      boxes.filter((primitive) => primitive.material === "glass").length,
    ).toBe(
      project.openings.filter((opening) => opening.type === "window").length,
    );
    expect(
      boxes.filter((primitive) => primitive.material === "frame").length,
    ).toBeGreaterThan(
      project.openings.filter((opening) => opening.type === "window").length *
        4,
    );
    expect(scene.materials.glass.transmission).toBeGreaterThan(0.9);
    expect(scene.materials.frame.metallic).toBeGreaterThan(0.7);
    expect(scene.materials.plaster.textures).toEqual({
      id: "plaster",
      scaleMeters: 2,
    });
    expect(scene.materials.landscape.textures?.id).toBe("landscape");
    expect(scene.materials.water.transmission).toBeGreaterThan(0.8);
    expect(scene.camera.fieldOfView).toBeLessThan(48);
    expect(scene.environment.skyIntensity).toBeGreaterThan(0.8);
    expect(scene.environment.image).toEqual({
      id: "farm-field-puresky",
      rotation: Math.PI * 0.34,
      intensity: 0.85,
    });
    const water = boxes.find(
      (primitive) => primitive.id === "presentation-pool-water",
    );
    expect(water?.material).toBe("water");
    expect(water?.size[0]).toBeCloseTo(3.68);
    expect(water?.size[1]).toBeCloseTo(0.035);
    expect(water?.size[2]).toBeCloseTo(1.58);
    expect(
      boxes.filter((primitive) =>
        primitive.id.startsWith("presentation-planter-soil-"),
      ),
    ).toHaveLength(2);
    expect(
      meshes.filter((primitive) => primitive.id.endsWith("-crown")),
    ).toHaveLength(6);

    for (const mesh of meshes) {
      expect(mesh.indices.length % 3).toBe(0);
      expect(Math.max(...mesh.indices)).toBeLessThan(mesh.vertices.length);
      expect(mesh.vertices.flat().every(Number.isFinite)).toBe(true);
      expect(mesh.uvs).toHaveLength(mesh.vertices.length);
      expect(mesh.uvs.flat().every(Number.isFinite)).toBe(true);
    }
  });

  it("uses Boolean evaluator output instead of the persisted fallback profile", async () => {
    const project = createEmptyProject("Boolean render");
    const base = synchronizeExtrusionGeometry({
      id: "base",
      name: "Base",
      profile: [
        [0, 0, 0],
        [2, 0, 0],
        [2, 0, 2],
        [0, 0, 2],
      ],
      holes: [],
      height: 2,
      material: "concrete" as const,
      levelId: project.activeLevelId,
    });
    const cutter = synchronizeExtrusionGeometry({
      ...base,
      id: "cutter",
      name: "Cutter",
      profile: [
        [1, 0, 1],
        [3, 0, 1],
        [3, 0, 3],
        [1, 0, 3],
      ],
    });
    const result = createBooleanSolid("subtract", base, cutter);
    project.directSolids = [result];
    const sentinel = [9, 8, 7, 10, 8, 7, 9, 9, 7];

    const scene = await createRenderScene(
      project,
      "preview",
      geometrySource(sentinel),
    );
    const mesh = scene.primitives.find(
      (primitive): primitive is RenderMesh => primitive.id === result.id,
    );
    expect(result.geometry.recipe.kind).toBe("boolean");
    expect(mesh?.vertices).toEqual([
      [9, 8, 7],
      [10, 8, 7],
      [9, 9, 7],
    ]);
  });

  it("uses transform-recipe evaluator output instead of persisted profile fields", async () => {
    const project = createEmptyProject("Transform render");
    const solid = synchronizeExtrusionGeometry({
      id: "transformed",
      name: "Transformed solid",
      profile: [
        [0, 0, 0],
        [2, 0, 0],
        [2, 0, 2],
        [0, 0, 2],
      ],
      holes: [],
      height: 2,
      material: "concrete" as const,
      levelId: project.activeLevelId,
    });
    const recipe = {
      kind: "transform" as const,
      source: solid.geometry.recipe,
      translation: [7, 1, 9] as [number, number, number],
      rotationY: Math.PI / 4,
      scale: [2, 1, 2] as [number, number, number],
    };
    solid.geometry = {
      ...solid.geometry,
      revision: solid.geometry.revision + 1,
      recipeHash: hashGeometryRecipe(recipe),
      recipe,
    };
    project.directSolids = [solid];
    const sentinel = [7, 1, 9, 8, 1, 9, 7, 2, 9];

    const scene = await createRenderScene(
      project,
      "preview",
      geometrySource(sentinel),
    );
    const mesh = scene.primitives.find(
      (primitive): primitive is RenderMesh => primitive.id === solid.id,
    );
    expect(mesh?.vertices).toEqual([
      [7, 1, 9],
      [8, 1, 9],
      [7, 2, 9],
    ]);
  });

  it("applies component instance transforms to evaluated definition meshes", async () => {
    const project = createInitialProject();
    project.directSolids = [];
    project.componentInstances = [
      {
        id: "instance",
        name: "Rotated instance",
        definitionId: project.componentDefinitions[0].id,
        position: [10, 2, 20],
        rotation: Math.PI / 2,
        scale: [2, 3, 4],
        levelId: project.levels[1].id,
      },
    ];
    project.componentDefinitions[0].solids = [
      project.componentDefinitions[0].solids[0],
    ];
    const scene = await createRenderScene(
      project,
      "preview",
      geometrySource([1, 1, 2, 0, 0, 0, 0, 1, 0]),
    );
    const mesh = scene.primitives.find(
      (primitive): primitive is RenderMesh =>
        primitive.id === "instance-chair-seat",
    );
    expect(mesh?.vertices[0][0]).toBeCloseTo(18);
    expect(mesh?.vertices[0][1]).toBeCloseTo(8.2);
    expect(mesh?.vertices[0][2]).toBeCloseTo(18);
  });

  it("aborts rendering when authoritative geometry cannot be evaluated", async () => {
    const project = createInitialProject();
    await expect(
      createRenderScene(project, "preview", {
        resolve: async () => {
          throw new Error("OCCT unavailable");
        },
      }),
    ).rejects.toThrow(/Courtyard deck.*OCCT unavailable/);
  });

  it("rejects stale evaluator output before scene submission", async () => {
    const project = createInitialProject();
    await expect(
      createRenderScene(project, "preview", {
        resolve: async (identity) => ({
          ...meshFor(identity),
          recipeHash: "stale-recipe",
        }),
      }),
    ).rejects.toThrow(/Courtyard deck.*stale identity/);
  });
});
