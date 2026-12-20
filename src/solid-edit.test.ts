import { it, expect, vi } from "vitest";
import { createEmptyProject } from "./model";
import { edgeIdentity, previewEdge } from "./solid-edit";
import { useEditorStore } from "./store";
import { evaluatedGeometryCache } from "./evaluated-geometry";
import type { GeometryMesh } from "./geometry-client";
import { frameStats, gpuValidator, hardwareCandidate } from "./gpu-validation";

it("requires a matching preview and preserves the source through undo, redo and removal", async () => {
  const store = useEditorStore.getState;
  const original = useEditorStore.getState();
  try {
    store().replaceProject(createEmptyProject());
    store().createRectangle([0, 0, 0], [4, 0, 3]);
    const { project } = store();
    const solid = project.directSolids[0];
    store().select(solid.id);
    const edit = { operation: "fillet", distance: 0.1, corner: -1 } as const;
    expect(() => edgeIdentity(solid, { ...edit, corner: 4 })).toThrow();
    expect(() => edgeIdentity(solid, { ...edit, distance: -1 })).toThrow();
    const evaluate = async (bodyId: string, recipeHash: string) =>
      ({
        bodyId,
        recipeHash,
        ok: true,
        positions: [0, 0, 0, 1, 0, 0, 0, 0, 1],
        normals: [0, 1, 0, 0, 1, 0, 0, 1, 0],
        indices: [0, 1, 2],
        massProperties: { volume: 2 },
      }) as GeometryMesh;
    await expect(
      previewEdge(solid, edit, () => evaluate("other", "stale")),
    ).rejects.toThrow(/stale/);
    const preview = await previewEdge(solid, edit, evaluate);
    store().editSolid(project, preview);
    const current = () => store().project.directSolids[0];
    expect(current().geometry.recipe).toMatchObject({
      ...edit,
      source: solid.geometry.recipe,
    });
    expect(evaluatedGeometryCache.get(current().geometry).status).toBe("ready");
    expect(() => store().editSolid(project, preview)).toThrow();
    store().undo();
    expect(current().geometry).toEqual(solid.geometry);
    store().redo();
    expect(current().geometry.revision).toBe(solid.geometry.revision + 1);
    expect(edgeIdentity(current(), null).recipeHash).toBe(
      solid.geometry.recipeHash,
    );
  } finally {
    useEditorStore.setState(original);
    evaluatedGeometryCache.prune([]);
  }
});

it("rejects software and hidden adapters and requires both throughput and p95", () => {
  for (const name of [
    "",
    "ANGLE",
    "SwiftShader",
    "Intel llvmpipe",
    "Microsoft Basic Render Driver",
    "NVIDIA software",
  ])
    expect(hardwareCandidate(name)).toBe(false);
  expect(frameStats(Array(120).fill(16), 4300).pass).toBe(false);
  expect(
    frameStats([...Array(113).fill(16), ...Array(7).fill(48)], 2300).pass,
  ).toBe(false);
});

it("waits for GPU completion and stops on a context loss", () => {
  const report = vi.fn();
  const events = new EventTarget();
  vi.stubGlobal("window", globalThis);
  vi.stubGlobal("document", events);
  let now = 0;
  const clock = vi.spyOn(performance, "now").mockImplementation(() => now);
  try {
    const gl = {
      drawingBufferWidth: 800,
      drawingBufferHeight: 600,
      isContextLost: vi.fn(() => false),
      getError: () => 0,
      NO_ERROR: 0,
      fenceSync: () => ({}),
      deleteSync: vi.fn(),
      flush: vi.fn(),
      clientWaitSync: vi.fn().mockReturnValueOnce(1).mockReturnValue(2),
      TIMEOUT_EXPIRED: 1,
      ALREADY_SIGNALED: 2,
    };
    const check = gpuValidator(
      gl as unknown as WebGL2RenderingContext,
      "NVIDIA",
      report,
    );
    check.run();
    for (let i = 0; i < 131; i++) {
      now += 16;
      check.frame(true);
    }
    expect(check.active).toBe(true);
    expect(check.rendering).toBe(false);
    check.frame(true);
    expect(report).toHaveBeenLastCalledWith(expect.stringContaining("Passed"));
    expect(gl.deleteSync).toHaveBeenCalledOnce();
    check.run();
    gl.isContextLost.mockReturnValue(true);
    check.frame(true);
    expect(report).toHaveBeenLastCalledWith(expect.stringContaining("Failed"));
  } finally {
    clock.mockRestore();
    vi.unstubAllGlobals();
  }
});
