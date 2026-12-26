import { evaluatedGeometryCache } from "./evaluated-geometry";
import {
  evaluateGeometry,
  geometryCacheKey,
  isTauriRuntime,
} from "./geometry-client";
import type { DirectSolid, Project } from "./model";
import { useEditorStore, type ProjectEdit } from "./store";

const explain = (error: unknown) => {
  const text = error instanceof Error ? error.message : String(error);
  if (text.includes("empty_result") || text.includes("no solid volume"))
    return "Nothing would be left of that solid";
  if (/invalid_result|_failed|invalid B-rep/.test(text))
    return "The geometry engine could not build that shape; try a slightly different size";
  return text;
};

/** Builds a solid in the engine and keeps the result for the next frame. */
export async function buildSolid(solid: DirectSolid) {
  const { bodyId, recipeHash, recipe } = solid.geometry;
  const mesh = await evaluateGeometry(bodyId, recipeHash, recipe);
  evaluatedGeometryCache.adopt(mesh);
  return mesh;
}

/**
 * Checks changed solids in the geometry engine, then applies the edit as one
 * undo step. Throws a message for the person if the shape cannot be made.
 */
export async function commitEdit(
  change: (project: Project) => ProjectEdit | null,
): Promise<boolean> {
  const before = useEditorStore.getState().project;
  const edit = change(before);
  if (!edit) return false;
  const known = new Set(
    before.directSolids.map((item) => geometryCacheKey(item.geometry)),
  );
  const changed = edit.project.directSolids.filter(
    (item) => !known.has(geometryCacheKey(item.geometry)),
  );
  if (isTauriRuntime())
    try {
      for (const solid of changed) await buildSolid(solid);
    } catch (error) {
      throw new Error(explain(error));
    }
  else if (
    changed.some(
      (item) =>
        item.geometry.recipe.kind !== "extrusion" &&
        before.directSolids.find(({ id }) => id === item.id)?.geometry.recipe
          .kind !== item.geometry.recipe.kind,
    )
  )
    throw new Error("That shape needs the geometry engine in the desktop app");
  if (useEditorStore.getState().project !== before)
    throw new Error("The model changed meanwhile; try again");
  return useEditorStore.getState().applyEdit(() => edit);
}

/** Runs an edit from a tool and reports how it went. */
export function runEdit(
  change: (project: Project) => ProjectEdit | null,
  setHint: (hint: string) => void,
  done: string,
) {
  setHint("Working…");
  return commitEdit(change).then(
    (applied) => {
      setHint(applied ? done : "Nothing changed");
      return applied;
    },
    (error: unknown) => {
      setHint(error instanceof Error ? error.message : String(error));
      return false;
    },
  );
}
