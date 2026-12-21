import {
  createGeometryIdentity,
  type DirectSolid,
  type EdgeTreatmentRecipe,
} from "./model";
import { evaluateGeometry, type GeometryMesh } from "./geometry-client";

export type EdgeEdit = Pick<
  EdgeTreatmentRecipe,
  "operation" | "corner" | "distance"
> | null;

export function edgeIdentity(solid: DirectSolid, edit: EdgeEdit) {
  const { recipe, bodyId, revision } = solid.geometry;
  const source = recipe.kind === "edgeTreatment" ? recipe.source : recipe;
  if (source.kind !== "extrusion") throw Error("Select an extrusion.");
  const next = createGeometryIdentity(
    bodyId,
    edit ? { ...edit, kind: "edgeTreatment", source } : source,
    revision + 1,
  );
  if (next.recipeHash === solid.geometry.recipeHash)
    throw Error("Change a setting before previewing.");
  return next;
}

export async function previewEdge(
  solid: DirectSolid,
  edit: EdgeEdit,
  evaluate = evaluateGeometry,
) {
  const geometry = edgeIdentity(solid, edit);
  const mesh = await evaluate(
    geometry.bodyId,
    geometry.recipeHash,
    geometry.recipe,
  );
  if (
    !mesh.ok ||
    mesh.bodyId !== geometry.bodyId ||
    mesh.recipeHash !== geometry.recipeHash ||
    !Number.isFinite(mesh.massProperties.volume) ||
    mesh.massProperties.volume <= 0 ||
    mesh.positions.length < 9 ||
    mesh.positions.length % 3 ||
    mesh.normals.length !== mesh.positions.length ||
    !mesh.positions.every(Number.isFinite) ||
    !mesh.normals.every(Number.isFinite) ||
    mesh.indices.length < 3 ||
    mesh.indices.length % 3 ||
    !mesh.indices.every(
      (i) => Number.isInteger(i) && i >= 0 && i < mesh.positions.length / 3,
    )
  )
    throw Error("OCCT returned an invalid or stale preview.");
  return { solid, edit, mesh };
}
export type EdgePreview = {
  solid: DirectSolid;
  edit: EdgeEdit;
  mesh: GeometryMesh;
};
