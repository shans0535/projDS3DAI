import {
  hashGeometryRecipe,
  type ComponentDefinition,
  type Material,
} from "./model";

const KEY = "form-ai.my-models.v1";
const MAX_BYTES = 4_000_000;
type Store = Pick<Storage, "getItem" | "setItem">;

const MATERIALS: Material[] = ["plaster", "concrete", "timber"];
const usable = (value: unknown): value is ComponentDefinition => {
  try {
    const item = value as ComponentDefinition;
    return (
      typeof item.id === "string" &&
      typeof item.name === "string" &&
      item.solids.length > 0 &&
      item.solids.every(
        (solid) =>
          typeof solid.id === "string" &&
          MATERIALS.includes(solid.material) &&
          solid.profile.length > 2 &&
          Array.isArray(solid.holes) &&
          solid.height > 0 &&
          solid.geometry.bodyId === solid.id &&
          solid.geometry.recipeHash ===
            hashGeometryRecipe(solid.geometry.recipe),
      )
    );
  } catch {
    return false;
  }
};

/** Models the person saved; they live outside any one project. */
export function loadMyModels(store: Store): ComponentDefinition[] {
  try {
    const saved: unknown = JSON.parse(store.getItem(KEY) ?? "[]");
    return Array.isArray(saved) ? saved.filter(usable) : [];
  } catch {
    return [];
  }
}

const write = (store: Store, models: ComponentDefinition[]) => {
  const text = JSON.stringify(models);
  if (text.length > MAX_BYTES)
    throw new Error("Your library is full; delete a model first");
  try {
    store.setItem(KEY, text);
  } catch {
    throw new Error("There is no room left to save this model");
  }
  return models;
};

export function saveMyModel(
  store: Store,
  definition: ComponentDefinition,
  name: string,
): ComponentDefinition[] {
  const title = name.trim();
  if (!title) throw new Error("Give the model a name");
  const id = `my-model-${crypto.randomUUID()}`;
  return write(store, [
    ...loadMyModels(store),
    { ...structuredClone(definition), id, name: title },
  ]);
}

export const deleteMyModel = (store: Store, id: string) =>
  write(
    store,
    loadMyModels(store).filter((item) => item.id !== id),
  );
