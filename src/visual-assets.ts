import * as THREE from "three";
import { HDRLoader } from "three/examples/jsm/loaders/HDRLoader.js";
import type { TextureSet } from "./materials";

export type MaterialTextureMaps = {
  map: THREE.Texture;
  normalMap: THREE.Texture;
  roughnessMap: THREE.Texture;
  aoMap?: THREE.Texture;
  displacementMap?: THREE.Texture;
  alphaMap?: THREE.Texture;
  emissiveMap?: THREE.Texture;
};

export type VisualAssetKind = "material" | "environment" | "entourage";
export type VisualAssetLifecycle = "loading" | "ready" | "degraded" | "failed";

export type VisualAssetStatus = {
  key: string;
  assetId: string;
  kind: VisualAssetKind;
  status: VisualAssetLifecycle;
  paths: string[];
  failedPath?: string;
  message?: string;
  attempts: number;
};

export class VisualAssetLoadError extends Error {
  readonly assetId: string;
  readonly kind: VisualAssetKind;
  readonly path: string;
  readonly cause: unknown;

  constructor(
    assetId: string,
    kind: VisualAssetKind,
    path: string,
    cause: unknown,
  ) {
    const detail = cause instanceof Error ? cause.message : String(cause);
    super(`${kind} asset "${assetId}" failed at ${path}: ${detail}`);
    this.name = "VisualAssetLoadError";
    this.assetId = assetId;
    this.kind = kind;
    this.path = path;
    this.cause = cause;
  }
}

const MAX_TEXTURE_SOURCES = 24;

const configureMap = (
  source: THREE.Texture,
  textureSet: TextureSet,
  anisotropy: number,
  color: boolean,
) => {
  const texture = source.clone();
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  const repeat = Math.max(0.25, 1 / textureSet.scaleMeters);
  texture.repeat.set(repeat, repeat);
  texture.rotation = textureSet.rotation;
  texture.offset.set(...textureSet.offset);
  texture.anisotropy = Math.max(1, anisotropy);
  texture.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  texture.needsUpdate = true;
  return texture;
};

export class VisualAssetLibrary {
  private readonly textureLoader: THREE.TextureLoader;
  private readonly environmentLoader: HDRLoader;
  private readonly textureSources = new Map<
    string,
    { pending: Promise<THREE.Texture>; lastUsed: number }
  >();
  private textureClock = 0;
  private readonly environments = new Map<string, Promise<THREE.DataTexture>>();
  private readonly statuses = new Map<string, VisualAssetStatus>();
  private readonly listeners = new Set<() => void>();
  private snapshot: VisualAssetStatus[] = [];

  constructor(
    textureLoader = new THREE.TextureLoader(),
    environmentLoader = new HDRLoader(),
  ) {
    this.textureLoader = textureLoader;
    this.environmentLoader = environmentLoader;
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = () => this.snapshot;

  report(input: {
    kind: VisualAssetKind;
    assetId: string;
    paths: string[];
    status: VisualAssetLifecycle;
    message?: string;
  }) {
    const key = `${input.kind}:${input.assetId}`;
    const current = this.statuses.get(key);
    this.updateStatus({
      key,
      assetId: input.assetId,
      kind: input.kind,
      status: input.status,
      paths: input.paths,
      failedPath: input.status === "failed" ? input.paths[0] : undefined,
      message: input.message,
      attempts:
        input.status === "loading"
          ? (current?.attempts ?? 0) + 1
          : (current?.attempts ?? 1),
    });
  }

  private updateStatus(status: VisualAssetStatus) {
    this.statuses.set(status.key, status);
    this.snapshot = [...this.statuses.values()].sort((left, right) =>
      left.key.localeCompare(right.key),
    );
    this.listeners.forEach((listener) => listener());
  }

  private begin(
    key: string,
    assetId: string,
    kind: VisualAssetKind,
    paths: string[],
  ) {
    const current = this.statuses.get(key);
    this.updateStatus({
      key,
      assetId,
      kind,
      status: "loading",
      paths,
      attempts: (current?.attempts ?? 0) + 1,
    });
  }

  private complete(key: string) {
    const current = this.statuses.get(key);
    if (current) this.updateStatus({ ...current, status: "ready" });
  }

  private fail(key: string, error: VisualAssetLoadError) {
    const current = this.statuses.get(key);
    if (!current) return;
    this.updateStatus({
      ...current,
      status: error.kind === "material" ? "degraded" : "failed",
      failedPath: error.path,
      message: error.message,
    });
  }

  private texture(assetId: string, path: string) {
    const cached = this.textureSources.get(path);
    if (cached) {
      cached.lastUsed = ++this.textureClock;
      return cached.pending;
    }
    const pending = this.textureLoader
      .loadAsync(path)
      .catch((cause: unknown) => {
        this.textureSources.delete(path);
        throw new VisualAssetLoadError(assetId, "material", path, cause);
      });
    this.textureSources.set(path, {
      pending,
      lastUsed: ++this.textureClock,
    });
    if (this.textureSources.size > MAX_TEXTURE_SOURCES) {
      const oldest = [...this.textureSources.entries()]
        .filter(([candidate]) => candidate !== path)
        .sort((left, right) => left[1].lastUsed - right[1].lastUsed)[0];
      if (oldest) {
        this.textureSources.delete(oldest[0]);
        void oldest[1].pending
          .then((texture) => texture.dispose())
          .catch(() => undefined);
      }
    }
    return pending;
  }

  async materialMaps(
    textureSet: TextureSet,
    anisotropy = 1,
  ): Promise<MaterialTextureMaps> {
    const key = `material:${textureSet.id}`;
    const channels: [keyof MaterialTextureMaps, string | undefined, boolean][] =
      [
        ["map", textureSet.albedo, true],
        ["normalMap", textureSet.normal, false],
        ["roughnessMap", textureSet.roughness, false],
        ["aoMap", textureSet.ambientOcclusion, false],
        ["displacementMap", textureSet.height, false],
        ["alphaMap", textureSet.opacity, false],
        ["emissiveMap", textureSet.emissive, true],
      ];
    const available = channels.filter(
      (channel): channel is [keyof MaterialTextureMaps, string, boolean] =>
        channel[1] !== undefined,
    );
    const paths = available.map(([, path]) => path);
    this.begin(key, textureSet.id, "material", paths);
    try {
      const loaded = await Promise.all(
        available.map(
          async ([name, path, color]) =>
            [
              name,
              configureMap(
                await this.texture(textureSet.id, path),
                textureSet,
                anisotropy,
                color,
              ),
            ] as const,
        ),
      );
      const maps = Object.fromEntries(loaded) as MaterialTextureMaps;
      this.complete(key);
      return maps;
    } catch (cause) {
      const error =
        cause instanceof VisualAssetLoadError
          ? cause
          : new VisualAssetLoadError(
              textureSet.id,
              "material",
              paths[0],
              cause,
            );
      this.fail(key, error);
      throw error;
    }
  }

  async environment(path: string, assetId = path) {
    const key = `environment:${assetId}`;
    this.begin(key, assetId, "environment", [path]);
    let pending = this.environments.get(path);
    if (!pending) {
      pending = this.environmentLoader
        .loadAsync(path)
        .catch((cause: unknown) => {
          this.environments.delete(path);
          throw new VisualAssetLoadError(assetId, "environment", path, cause);
        });
      this.environments.set(path, pending);
    }
    try {
      const environment = await pending;
      this.complete(key);
      return environment;
    } catch (cause) {
      const error =
        cause instanceof VisualAssetLoadError
          ? cause
          : new VisualAssetLoadError(assetId, "environment", path, cause);
      this.fail(key, error);
      throw error;
    }
  }

  retryFailed() {
    for (const [key, status] of this.statuses)
      if (status.status === "degraded" || status.status === "failed") {
        status.paths.forEach((path) => {
          this.textureSources.delete(path);
          this.environments.delete(path);
        });
        this.statuses.delete(key);
      }
    this.snapshot = [...this.statuses.values()].sort((left, right) =>
      left.key.localeCompare(right.key),
    );
    this.listeners.forEach((listener) => listener());
  }
}

export const visualAssetLibrary = new VisualAssetLibrary();
