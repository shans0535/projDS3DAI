import {
  createGeometryIdentity,
  loftRecipe,
  sweepRecipe,
  type DirectSolid,
  type GeometryRecipe,
  type Material,
  type Project,
  type Vec3,
} from "./model";

export type ModelingWorkflowKind = "sweep" | "loft";

export type ModelingWorkflowPreview = {
  schemaVersion: 1;
  id: string;
  projectRevision: string;
  kind: ModelingWorkflowKind;
  solid: DirectSolid;
  pointCount: number;
};

const parseJson = (text: string, label: string): unknown => {
  if (text.length > 1_000_000)
    throw new Error(`${label} exceeds the input limit`);
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${label} must be valid JSON`);
  }
};

const recipeBounds = (recipe: GeometryRecipe) => {
  const points =
    recipe.kind === "sweep"
      ? [...recipe.profile, ...recipe.path]
      : recipe.kind === "loft"
        ? recipe.sections.flat()
        : [];
  const ys = points.map((point) => point[1]);
  return {
    pointCount: points.length,
    height: Math.max(0.001, Math.max(...ys) - Math.min(...ys)),
  };
};

export function previewModelingWorkflow(
  project: Project,
  kind: ModelingWorkflowKind,
  primaryText: string,
  secondaryText: string,
  material: Material,
): ModelingWorkflowPreview {
  const primary = parseJson(
    primaryText,
    kind === "sweep" ? "Sweep profile" : "Loft sections",
  );
  const secondary =
    kind === "sweep" ? parseJson(secondaryText, "Sweep path") : undefined;
  const recipe =
    kind === "sweep"
      ? sweepRecipe(primary as Vec3[], secondary as Vec3[])
      : loftRecipe(primary as Vec3[][]);
  const id = crypto.randomUUID();
  const bounds = recipeBounds(recipe);
  const profile = recipe.kind === "sweep" ? recipe.profile : recipe.sections[0];
  return {
    schemaVersion: 1,
    id: crypto.randomUUID(),
    projectRevision: project.updatedAt,
    kind,
    pointCount: bounds.pointCount,
    solid: {
      id,
      name: kind === "sweep" ? "Follow-path sweep" : "Compatible-section loft",
      profile: structuredClone(profile),
      holes: [],
      height: bounds.height,
      material,
      levelId: project.activeLevelId,
      geometry: createGeometryIdentity(id, recipe),
    },
  };
}

export function applyModelingWorkflow(
  project: Project,
  preview: ModelingWorkflowPreview,
): Project {
  if (
    preview.schemaVersion !== 1 ||
    preview.projectRevision !== project.updatedAt
  )
    throw new Error("Modeling preview is stale; preview again before applying");
  if (project.directSolids.some(({ id }) => id === preview.solid.id))
    throw new Error("Modeling preview has already been applied");
  return {
    ...project,
    directSolids: [...project.directSolids, structuredClone(preview.solid)],
    updatedAt: new Date().toISOString(),
  };
}
