import { describe, expect, it } from "vitest";
import { createInitialProject } from "./initial-project";
import type { GeometryMesh } from "./geometry-client";
import type { GeometryIdentity } from "./model";
import {
  RENDER_QUALIFICATION_LIMITS,
  summarizeRenderScene,
  validateRenderQualification,
} from "./render-qualification";
import { createRenderScene } from "./render-scene";

const geometry = {
  resolve: async (identity: GeometryIdentity): Promise<GeometryMesh> => ({
    ok: true,
    protocolVersion: 2,
    requestId: identity.bodyId,
    bodyId: identity.bodyId,
    recipeHash: identity.recipeHash,
    bodyRevision: identity.revision,
    cacheHit: false,
    positions: [0, 0, 0, 1, 0, 0, 0, 1, 0],
    normals: [0, 0, 1, 0, 0, 1, 0, 0, 1],
    indices: [0, 1, 2],
    bounds: [0, 0, 0, 1, 1, 1],
    faceRanges: [{ topologyToken: "fixture", indexStart: 0, indexCount: 3 }],
    massProperties: {
      volume: 1,
      surfaceArea: 1,
      centerOfMass: [0, 0, 0],
      bounds: [0, 0, 0, 1, 1, 1],
      faceCount: 1,
    },
    stats: { vertices: 3, triangles: 1, faces: 1 },
  }),
};

describe("production render qualification", () => {
  it("keeps the showcase final scene deterministic and feature-complete", async () => {
    const project = createInitialProject();
    project.id = "qualification-showcase";
    project.updatedAt = "2026-01-01T00:00:00.000Z";
    const scene = await createRenderScene(
      project,
      "final",
      geometry,
      "qualification-final",
    );
    const first = summarizeRenderScene(scene);
    const second = summarizeRenderScene(structuredClone(scene));

    expect(second).toEqual(first);
    expect(first.signature).toMatch(/^fnv1a64-[a-f0-9]{16}$/);
    expect(first.rendererContract).toBe("render-scene-v5");
    expect(first.dimensions).toEqual([3840, 2160]);
    expect(first.entourageInstanceCount).toBe(15);
    expect(first.meshCount).toBeGreaterThan(30);
    expect(first.triangleCount).toBeGreaterThan(first.primitiveCount);
    expect(first.features).toEqual({
      exteriorDaylight: true,
      interiorDaylight: true,
      artificialInterior: true,
      duskEmissive: true,
      glass: true,
      metals: true,
      vegetation: true,
      displacement: true,
      highContrast: true,
    });
    expect(validateRenderQualification(first)).toEqual([]);
  }, 15_000);

  it("detects a scene-complexity budget violation", async () => {
    const scene = await createRenderScene(
      createInitialProject(),
      "preview",
      geometry,
      "qualification-budget",
    );
    const summary = summarizeRenderScene(scene);
    const errors = validateRenderQualification({
      ...summary,
      serializedBytes: RENDER_QUALIFICATION_LIMITS.maximumSerializedBytes + 1,
    });
    expect(errors).toEqual([
      expect.stringContaining(
        "serialized bytes exceed the qualification budget",
      ),
    ]);
  });
});
