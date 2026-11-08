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
    const wallBoxes = boxes.filter(
      (item) => item.ownerId === "wall" && item.role === "wall-layer",
    );
    expect(scene.schemaVersion).toBe(5);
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
      catalogVersion: 1,
      id: "preview",
      settings: {
        width: 960,
        height: 540,
        sampleLimit: 16,
        maxPathDepth: 6,
        denoise: true,
        progressiveIntervalMs: 750,
        backend: "auto",
      },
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
    expect(wallBoxes).toHaveLength(9);
    expect(new Set(wallBoxes.map((item) => item.id)).size).toBe(9);
    expect(wallBoxes.filter((item) => item.size[0] === 2.5)).toHaveLength(6);
    const heads = wallBoxes.filter((item) => item.size[0] === 1);
    expect(heads).toHaveLength(3);
    expect(heads.every((item) => Math.abs(item.size[1] - 0.9) < 1e-9)).toBe(
      true,
    );
    expect(
      wallBoxes.reduce((sum, item) => sum + item.size[2], 0) / 3,
    ).toBeCloseTo(0.2);
    expect(
      boxes.filter((item) => item.id.startsWith("door-frame-")),
    ).toHaveLength(4);
    expect(boxes.find((item) => item.id === "door-leaf")?.material).toBe(
      "timber",
    );
    expect(scene.materials.plaster.roughness).toBeGreaterThan(0.8);
  });

  it("uses project-owned visualization settings in schema v5", async () => {
    const project = createEmptyProject("Visualization contract");
    project.visualization.cameras.push({
      id: "camera-authored",
      name: "Authored camera",
      position: [8, 6, 10],
      target: [1, 2, 3],
      fieldOfView: 52,
    });
    project.visualization.activeCameraId = "camera-authored";
    project.visualization.environment = {
      ...project.visualization.environment,
      rotation: 0.75,
      intensity: 1.2,
      exposure: 1.5,
    };
    const preview = project.visualization.renderProfiles.find(
      ({ id }) => id === "preview",
    );
    if (!preview) throw new Error("Preview profile is unavailable");
    Object.assign(preview, {
      width: 1280,
      height: 720,
      sampleLimit: 48,
      maxPathDepth: 12,
      denoise: false,
      progressiveIntervalMs: 900,
      backend: "cpu",
    });

    project.visualization.lights.push({
      id: "area-light",
      name: "Authored area light",
      kind: "area",
      position: [1, 3, 2],
      target: [1, 0, 2],
      colorTemperature: 3000,
      luminousPower: 2400,
      efficacy: 120,
      coneAngle: Math.PI / 3,
      coneBlend: 0.15,
      width: 1.2,
      height: 0.6,
      enabled: true,
      castShadow: true,
      fixtureId: "fixture-area",
    });
    const scene = await createRenderScene(project);

    expect(scene.camera).toEqual({
      position: [8, 6, 10],
      target: [1, 2, 3],
      fieldOfView: 52,
    });
    expect(scene.colorManagement.exposure).toBe(1.5);
    expect(scene.environment.image).toMatchObject({
      rotation: 0.75,
      intensity: 1.2,
    });
    expect(scene.width).toBe(1280);
    expect(scene.height).toBe(720);
    expect(scene.preset.settings).toEqual({
      width: 1280,
      height: 720,
      sampleLimit: 48,
      maxPathDepth: 12,
      denoise: false,
      progressiveIntervalMs: 900,
      backend: "cpu",
    });
    expect(scene.lights).toEqual([
      expect.objectContaining({
        id: "area-light",
        kind: "area",
        luminousPower: 2400,
        width: 1.2,
        height: 0.6,
        fixtureId: "fixture-area",
      }),
    ]);
    expect(scene.lights[0]).not.toHaveProperty("name");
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

    expect(scene.width).toBe(3840);
    expect(scene.session.id).toBe("render-session-final");
    expect(scene.preset).toMatchObject({
      catalogVersion: 1,
      id: "final",
      settings: {
        width: 3840,
        height: 2160,
        sampleLimit: 512,
        maxPathDepth: 16,
        denoise: true,
        backend: "auto",
      },
    });
    expect(
      meshes.filter(
        (mesh) =>
          mesh.ownerId === project.roofs[0].id &&
          mesh.role === "roof-structure",
      ),
    ).toHaveLength(2);
    expect(
      meshes.filter(
        (mesh) =>
          mesh.ownerId === project.roofs[0].id && mesh.role === "roof-finish",
      ),
    ).toHaveLength(2);
    expect(
      scene.primitives.filter(
        (primitive) =>
          primitive.ownerId === project.stairs[0].id &&
          primitive.role === "stair-tread",
      ).length,
    ).toBe(project.stairs[0].riserCount);
    expect(
      scene.primitives.some(
        (primitive) =>
          primitive.ownerId === project.stairs[0].id &&
          primitive.role === "stair-guard",
      ),
    ).toBe(true);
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
        project.componentInstances.reduce((total, instance) => {
          const definition = project.componentDefinitions.find(
            ({ id }) => id === instance.definitionId,
          );
          return total + (definition?.solids.length ?? 0);
        }, 0),
    );
    expect(
      scene.primitives.filter((primitive) => primitive.material === "glass")
        .length,
    ).toBe(
      project.openings.filter((opening) => opening.type === "window").length,
    );
    expect(
      scene.primitives.filter((primitive) => primitive.material === "frame")
        .length,
    ).toBeGreaterThan(
      project.openings.filter((opening) => opening.type === "window").length *
        4,
    );
    expect(scene.materials.glass.transmission).toBeGreaterThan(0.9);
    expect(scene.materials.frame.metallic).toBeGreaterThan(0.7);
    expect(scene.materials.plaster.textures).toEqual({
      id: "plaster",
      scaleMeters: 2,
      rotation: 0,
      offset: [0, 0],
      resolutionTier: "1k",
    });
    expect(scene.materials.landscape.textures?.id).toBe("landscape");
    expect(scene.materials.water.transmission).toBeGreaterThan(0.8);
    expect(scene.camera.fieldOfView).toBeLessThan(48);
    expect(scene.environment.skyIntensity).toBeGreaterThan(0.8);
    expect(scene.environment.image).toEqual({
      id: "farm-field-puresky",
      rotation: Math.PI * 0.28,
      intensity: 1.05,
    });
    const water = boxes.find(
      (primitive) => primitive.id === "presentation-pool-water",
    );
    expect(water?.material).toBe("water");
    expect(water?.size[0]).toBeCloseTo(5.18);
    expect(water?.size[1]).toBeCloseTo(0.035);
    expect(water?.size[2]).toBeCloseTo(2.18);
    expect(
      boxes.filter((primitive) =>
        primitive.id.startsWith("presentation-planter-soil-"),
      ),
    ).toHaveLength(2);
    const entourage = meshes.filter((primitive) =>
      primitive.role?.startsWith("entourage-"),
    );
    expect(entourage).toHaveLength(
      project.visualization.assetInstances.length * 2,
    );
    expect(
      entourage.every(
        (primitive) =>
          primitive.assetId === "formai-courtyard-shrub" &&
          primitive.assetLod === "high",
      ),
    ).toBe(true);
    expect(new Set(entourage.map(({ ownerId }) => ownerId))).toEqual(
      new Set(project.visualization.assetInstances.map(({ id }) => id)),
    );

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

  it("applies resolved component formulas to evaluated definition meshes", async () => {
    const project = createInitialProject();
    project.directSolids = [];
    project.componentInstances = [
      {
        id: "instance",
        name: "Rotated instance",
        definitionId: project.componentDefinitions[0].id,
        position: [10, 2, 20],
        rotation: 0,
        scale: [1, 1, 1],
        levelId: project.levels[1].id,
        parameterOverrides: { turn: Math.PI / 2, width: 2 },
        formulas: {
          rotation: "turn",
          scale: { x: "width", y: "3", z: "width * 2" },
        },
      },
    ];
    project.componentDefinitions[0].parameters = {
      turn: { default: 0 },
      width: { default: 1, min: 0.5, max: 3 },
    };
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
    expect(mesh?.vertices[0][1]).toBeCloseTo(8.4);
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
    ).rejects.toThrow(/Courtyard terrace.*OCCT unavailable/);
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
    ).rejects.toThrow(/Courtyard terrace.*stale identity/);
  });
});
