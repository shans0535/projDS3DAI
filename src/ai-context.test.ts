import { describe, expect, it } from "vitest";
import { createInitialProject } from "./initial-project";
import { createEmptyProject } from "./model";
import { createAiProjectContext, describeAiContext } from "./ai-context";

const projectWithTwoLevels = () => {
  const project = createEmptyProject("Context privacy");
  project.updatedAt = "revision-1";
  const ground = project.activeLevelId;
  const upper = "level-upper";
  project.levels.push({ id: upper, name: "Upper", elevation: 3 });
  project.walls = [
    {
      id: "wall-ground",
      name: "Ground wall",
      start: [0, 0, 0],
      end: [4, 0, 0],
      height: 3,
      thickness: 0.2,
      material: "plaster",
      levelId: ground,
    },
    {
      id: "wall-upper",
      name: "Upper wall",
      start: [0, 3, 0],
      end: [4, 3, 0],
      height: 3,
      thickness: 0.2,
      material: "timber",
      levelId: upper,
    },
  ];
  project.openings = [
    {
      id: "door-ground",
      name: "Ground door",
      type: "door",
      hostWallId: "wall-ground",
      offset: 2,
      width: 0.9,
      height: 2.1,
      sillHeight: 0,
      levelId: ground,
    },
  ];
  return project;
};

describe("AI context privacy scopes", () => {
  it("includes only active-level entities", () => {
    const context = createAiProjectContext(
      projectWithTwoLevels(),
      "active_level",
    );
    expect(context.project.walls?.map((item) => item.id)).toEqual([
      "wall-ground",
    ]);
    expect(context.project.openings?.map((item) => item.id)).toEqual([
      "door-ground",
    ]);
    expect(JSON.stringify(context)).not.toContain("Upper wall");
  });

  it("includes a selected opening and its required host", () => {
    const context = createAiProjectContext(projectWithTwoLevels(), "selected", [
      "door-ground",
    ]);
    expect(context.project.openings?.map((item) => item.id)).toEqual([
      "door-ground",
    ]);
    expect(context.project.walls?.map((item) => item.id)).toEqual([
      "wall-ground",
    ]);
  });

  it("sends counts but no geometry in summary mode", () => {
    const context = createAiProjectContext(projectWithTwoLevels(), "summary");
    expect(context.project.summary).toMatchObject({ walls: 2, openings: 1 });
    expect(context.project.walls).toBeUndefined();
    expect(context.readOnlyToolResults.map((tool) => tool.name)).toEqual([
      "project_summary",
      "selection_summary",
      "view_summary",
    ]);
    expect(JSON.stringify(context)).not.toContain("Ground wall");
  });

  it("includes all supported entities only in whole-project mode", () => {
    const context = createAiProjectContext(
      projectWithTwoLevels(),
      "whole_project",
    );
    expect(context.project.walls).toHaveLength(2);
    const disclosure = describeAiContext(context);
    expect(disclosure).toMatchObject({
      label: "Entire project",
      entityCount: 3,
      readOnlyTools: [
        "project_summary",
        "selection_summary",
        "entity_properties",
        "quantity_schedule",
        "measurements",
        "view_summary",
      ],
    });
    expect(disclosure.serializedBytes).toBeGreaterThan(0);
  });

  it("scopes showcase BIM, direct, and reusable entities without recipes", () => {
    const project = createInitialProject();
    const active = createAiProjectContext(project, "active_level");
    expect(active.project.stairs).toHaveLength(1);
    expect(active.project.columns).toHaveLength(19);
    expect(active.project.directSolids).toHaveLength(10);
    expect(active.project.componentInstances).toHaveLength(12);
    expect(JSON.stringify(active)).not.toContain("recipeHash");

    const whole = createAiProjectContext(project, "whole_project");
    expect(whole.project.beams).toHaveLength(16);
    expect(whole.project.componentInstances).toHaveLength(14);
    expect(describeAiContext(whole).categories).toContain("directSolids");
  });
});
