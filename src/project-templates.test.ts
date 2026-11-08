import { describe, expect, it } from "vitest";
import { validateProjectDocument } from "./project-document";
import {
  createProjectFromTemplate,
  createSunlightVillaProject,
  PROJECT_TEMPLATES,
} from "./project-templates";

describe("project templates", () => {
  it("creates a valid photoreal Cascade Cliff House scene", () => {
    const project = createProjectFromTemplate("cascade-cliff-house");
    expect(validateProjectDocument(project)).toEqual([]);
    expect(project.name).toBe("Cascade Cliff House");
    expect(project.visualization.cameras).toHaveLength(5);
    expect(project.visualization.lights.length).toBeGreaterThanOrEqual(9);
    expect(project.visualization.assetInstances.length).toBeGreaterThanOrEqual(
      9,
    );
    expect(project.componentInstances.length).toBeGreaterThanOrEqual(6);
    expect(
      project.directSolids.some(({ id }) => id === "solid-courtyard-deck"),
    ).toBe(true);
    expect(
      project.openings.some(({ id }) => id === "cascade-ocean-glass"),
    ).toBe(true);
  });
  it("publishes distinct starter, architecture, visualization, and construction templates", () => {
    expect(PROJECT_TEMPLATES.map((template) => template.id)).toEqual([
      "blank",
      "reference-office-01",
      "courtyard",
      "sunlight-villa",
      "cascade-cliff-house",
      "supertall-study",
      "civic-hospital",
      "metro-interchange",
      "stadium-bowl",
      "industrial-plant",
      "timber-campus",
    ]);
    expect(
      PROJECT_TEMPLATES.filter(
        (template) => template.collection === "construction",
      ),
    ).toHaveLength(6);
  });

  it("exposes the deterministic reference office as an editable starter", () => {
    const project = createProjectFromTemplate("reference-office-01");
    expect(validateProjectDocument(project)).toEqual([]);
    expect(project.id).toBe("reference-office-01");
    expect(project.walls).toHaveLength(14);
    expect(project.openings).toHaveLength(28);
  });

  it("creates a valid original sunlight villa with render-ready solar direction", () => {
    const project = createSunlightVillaProject();
    expect(validateProjectDocument(project)).toEqual([]);
    expect(project.name).toBe("Solstice Glass Villa");
    expect(project.walls.length).toBeGreaterThanOrEqual(7);
    expect(project.visualization.cameras).toHaveLength(2);
    expect(project.visualization.environment.sunIntensity).toBeGreaterThan(4);
    expect(
      project.directSolids.some((solid) => solid.name === "Reflecting pool"),
    ).toBe(true);
  });

  it("creates independent editable projects", () => {
    const first = createProjectFromTemplate("sunlight-villa");
    const second = createProjectFromTemplate("sunlight-villa");
    expect(first).not.toBe(second);
    expect(first.id).not.toBe(second.id);
    first.walls[0].name = "Changed";
    expect(second.walls[0].name).not.toBe("Changed");
  });
});
