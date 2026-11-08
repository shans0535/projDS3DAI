import { describe, expect, it } from "vitest";
import {
  countBenchmarkEntities,
  createBenchmarkProject,
} from "./benchmark-fixtures";
import {
  createEditorEntityRegistry,
  editorEntityRegistry,
} from "./entity-registry";
import { createInitialProject } from "./initial-project";

const nonSelectableCount = (
  project: ReturnType<typeof createBenchmarkProject>,
) =>
  project.levels.length +
  project.bimTypes.length +
  project.propertySets.length +
  project.componentDefinitions.length +
  project.sheets.length;

describe("editor entity registry", () => {
  it("indexes every selectable project collection in stable order", () => {
    const project = createInitialProject();
    const registry = createEditorEntityRegistry(project);

    expect(registry.ids[0]).toBe(project.walls[0].id);
    expect(registry.get(project.walls[0].id)).toEqual({
      kind: "wall",
      entity: project.walls[0],
    });
    expect(registry.getAs("directSolid", project.directSolids[0].id)).toBe(
      project.directSolids[0],
    );
    expect(registry.getAs("wall", project.directSolids[0].id)).toBeUndefined();
    expect(registry.has("missing")).toBe(false);
  });

  it("covers the generated stress fixture without indexing project metadata", () => {
    const project = createBenchmarkProject("stress");
    const registry = createEditorEntityRegistry(project);

    expect(registry.size).toBe(
      countBenchmarkEntities(project) - nonSelectableCount(project),
    );
    expect(new Set(registry.ids).size).toBe(registry.size);
  });

  it("rejects ambiguous selectable IDs", () => {
    const project = createBenchmarkProject("small");
    project.slabs[0] = { ...project.slabs[0], id: project.walls[0].id };

    expect(() => createEditorEntityRegistry(project)).toThrow(
      `Duplicate selectable entity id ${project.walls[0].id}`,
    );
  });

  it("reuses an index only for the same immutable project object", () => {
    const project = createBenchmarkProject("small");
    expect(editorEntityRegistry(project)).toBe(editorEntityRegistry(project));
    expect(editorEntityRegistry({ ...project })).not.toBe(
      editorEntityRegistry(project),
    );
  });
});
