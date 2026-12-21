import {
  evaluateGeometry,
  geometryCacheKey,
  type GeometryMesh,
} from "./geometry-client";
import type { GeometryIdentity } from "./model";

export type GeometryEvaluator = (
  bodyId: string,
  recipeHash: string,
  recipe: GeometryIdentity["recipe"],
) => Promise<GeometryMesh>;

export type EvaluatedGeometryState =
  | { status: "missing" }
  | { status: "pending" }
  | { status: "ready"; mesh: GeometryMesh }
  | { status: "error"; error: Error };

type CacheEntry = Exclude<EvaluatedGeometryState, { status: "missing" }> & {
  promise?: Promise<GeometryMesh>;
  request?: object;
};

const asError = (value: unknown) =>
  value instanceof Error ? value : new Error(String(value));

export class EvaluatedGeometryCache {
  private readonly entries = new Map<string, CacheEntry>();
  private readonly listeners = new Set<() => void>();

  constructor(
    private readonly evaluator: GeometryEvaluator = evaluateGeometry,
  ) {}

  get(identity: GeometryIdentity): EvaluatedGeometryState {
    return (
      this.entries.get(geometryCacheKey(identity)) ?? { status: "missing" }
    );
  }

  resolve(identity: GeometryIdentity): Promise<GeometryMesh> {
    const key = geometryCacheKey(identity);
    const current = this.entries.get(key);
    if (current?.status === "ready") return Promise.resolve(current.mesh);
    if (current?.status === "pending" && current.promise)
      return current.promise;

    const request = {};
    const promise = this.evaluator(
      identity.bodyId,
      identity.recipeHash,
      identity.recipe,
    )
      .then((mesh) => {
        if (
          mesh.bodyId !== identity.bodyId ||
          mesh.recipeHash !== identity.recipeHash
        )
          throw new Error(
            `OCCT returned stale geometry for ${identity.bodyId}`,
          );
        if (this.entries.get(key)?.request === request) {
          this.entries.set(key, { status: "ready", mesh });
          this.notify();
        }
        return mesh;
      })
      .catch((reason: unknown) => {
        const error = asError(reason);
        if (this.entries.get(key)?.request === request) {
          this.entries.set(key, { status: "error", error });
          this.notify();
        }
        throw error;
      });
    this.entries.set(key, { status: "pending", promise, request });
    this.notify();
    return promise;
  }

  // The committing project change triggers rendering. Avoid rebuilding the scene during preview.
  adopt(mesh: GeometryMesh) {
    this.entries.set(geometryCacheKey(mesh), { status: "ready", mesh });
  }

  retry(identity: GeometryIdentity) {
    const key = geometryCacheKey(identity);
    if (this.entries.get(key)?.status === "error") this.entries.delete(key);
    return this.resolve(identity);
  }

  prune(identities: Iterable<GeometryIdentity>) {
    const required = new Set(
      Array.from(identities, (identity) => geometryCacheKey(identity)),
    );
    let changed = false;
    for (const key of this.entries.keys()) {
      if (!required.has(key)) {
        this.entries.delete(key);
        changed = true;
      }
    }
    if (changed) this.notify();
  }

  subscribe(listener: () => void) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private notify() {
    for (const listener of this.listeners) listener();
  }
}

export const evaluatedGeometryCache = new EvaluatedGeometryCache();
