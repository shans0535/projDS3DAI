import { describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import { VisualAssetLibrary, VisualAssetLoadError } from "./visual-assets";
import type { TextureSet } from "./materials";

const textureSet: TextureSet = {
  id: "test",
  albedo: "/albedo.jpg",
  normal: "/normal.jpg",
  roughness: "/roughness.jpg",
  scaleMeters: 2,
  rotation: Math.PI / 4,
  offset: [0.1, 0.2],
  resolutionTier: "1k",
};

describe("visual asset library", () => {
  it("caches sources while returning independently disposable mapped textures", async () => {
    const source = new THREE.Texture();
    const textureLoader = {
      loadAsync: vi.fn(async () => source),
    } as unknown as THREE.TextureLoader;
    const environmentLoader = {
      loadAsync: vi.fn(),
    } as never;
    const library = new VisualAssetLibrary(textureLoader, environmentLoader);

    const first = await library.materialMaps(textureSet, 8);
    const second = await library.materialMaps(textureSet, 4);

    expect(textureLoader.loadAsync).toHaveBeenCalledTimes(3);
    expect(first.map).not.toBe(second.map);
    expect(first.map.colorSpace).toBe(THREE.SRGBColorSpace);
    expect(first.normalMap.colorSpace).toBe(THREE.NoColorSpace);
    expect(first.roughnessMap.colorSpace).toBe(THREE.NoColorSpace);
    expect(first.map.wrapS).toBe(THREE.RepeatWrapping);
    expect(first.map.repeat.toArray()).toEqual([0.5, 0.5]);
    expect(first.map.rotation).toBe(Math.PI / 4);
    expect(first.map.offset.toArray()).toEqual([0.1, 0.2]);
    expect(first.map.anisotropy).toBe(8);

    Object.values(first).forEach((texture) => texture.dispose());
    Object.values(second).forEach((texture) => texture.dispose());
    source.dispose();
  });

  it("reports a degraded material with the failed path and retries rejected sources", async () => {
    const source = new THREE.Texture();
    const textureLoader = {
      loadAsync: vi
        .fn()
        .mockRejectedValueOnce(new Error("missing texture"))
        .mockResolvedValue(source),
    } as unknown as THREE.TextureLoader;
    const library = new VisualAssetLibrary(textureLoader, {
      loadAsync: vi.fn(),
    } as never);
    const listener = vi.fn();
    const unsubscribe = library.subscribe(listener);

    await expect(library.materialMaps(textureSet)).rejects.toMatchObject({
      name: "VisualAssetLoadError",
      assetId: "test",
      kind: "material",
      path: "/albedo.jpg",
    });
    expect(library.getSnapshot()).toEqual([
      expect.objectContaining({
        key: "material:test",
        status: "degraded",
        failedPath: "/albedo.jpg",
        attempts: 1,
      }),
    ]);
    expect(listener).toHaveBeenCalled();

    const maps = await library.materialMaps(textureSet);
    expect(library.getSnapshot()[0]).toMatchObject({
      status: "ready",
      attempts: 2,
    });
    expect(textureLoader.loadAsync).toHaveBeenCalledTimes(4);
    Object.values(maps).forEach((texture) => texture.dispose());
    source.dispose();
    unsubscribe();
  });

  it("reports failed HDR assets as typed errors and supports explicit retry", async () => {
    const environment = new THREE.DataTexture();
    const environmentLoader = {
      loadAsync: vi
        .fn()
        .mockRejectedValueOnce("not found")
        .mockResolvedValue(environment),
    };
    const library = new VisualAssetLibrary(
      { loadAsync: vi.fn() } as unknown as THREE.TextureLoader,
      environmentLoader as never,
    );

    await expect(
      library.environment("/environment.hdr", "studio-hdri"),
    ).rejects.toBeInstanceOf(VisualAssetLoadError);
    expect(library.getSnapshot()).toEqual([
      expect.objectContaining({
        assetId: "studio-hdri",
        kind: "environment",
        status: "failed",
        failedPath: "/environment.hdr",
      }),
    ]);

    library.retryFailed();
    expect(library.getSnapshot()).toEqual([]);
    expect(await library.environment("/environment.hdr", "studio-hdri")).toBe(
      environment,
    );
    expect(environmentLoader.loadAsync).toHaveBeenCalledTimes(2);
    expect(library.getSnapshot()[0]).toMatchObject({ status: "ready" });
    environment.dispose();
  });

  it("caches the HDR source by path", async () => {
    const environment = new THREE.DataTexture();
    const environmentLoader = {
      loadAsync: vi.fn(async () => environment),
    };
    const library = new VisualAssetLibrary(
      { loadAsync: vi.fn() } as unknown as THREE.TextureLoader,
      environmentLoader as never,
    );

    expect(await library.environment("/environment.hdr")).toBe(environment);
    expect(await library.environment("/environment.hdr")).toBe(environment);
    expect(environmentLoader.loadAsync).toHaveBeenCalledTimes(1);
    environment.dispose();
  });
});
