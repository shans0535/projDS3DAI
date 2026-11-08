import { describe, expect, it } from "vitest";
import { analyzeLighting } from "./lighting-diagnostics";
import { createEmptyProject, type VisualizationLight } from "./model";

const light = (
  overrides: Partial<VisualizationLight> = {},
): VisualizationLight => ({
  id: "light-1",
  name: "Test light",
  kind: "spot",
  position: [0, 3, 0],
  target: [0, 0, 0],
  colorTemperature: 3000,
  luminousPower: 1200,
  efficacy: 100,
  coneAngle: Math.PI / 3,
  coneBlend: 0.15,
  width: 0.2,
  height: 0.2,
  enabled: true,
  castShadow: true,
  ...overrides,
});

describe("lighting diagnostics", () => {
  it("warns when an interior has no effective light", () => {
    const project = createEmptyProject("Unlit interior");
    project.rooms.push({
      id: "room-1",
      signature: "room-1",
      name: "Room",
      boundary: [
        [0, 0, 0],
        [2, 0, 0],
        [2, 0, 2],
      ],
      area: 2,
      perimeter: 6.8,
      finish: "plaster",
      levelId: project.activeLevelId,
    });
    project.visualization.environment.sunIntensity = 0;
    project.visualization.environment.intensity = 0;

    expect(analyzeLighting(project)).toContainEqual({
      code: "unlit-interior",
      severity: "warning",
      message:
        "Interior rooms have no effective authored or environmental light.",
    });
  });

  it("reports unknown IES, extreme energy, approximation, and disabled shadows", () => {
    const project = createEmptyProject("Lighting review");
    project.visualization.lights = [
      light({
        luminousPower: 100_001,
        castShadow: false,
        iesAssetId: "unknown-distribution",
      }),
    ];

    expect(analyzeLighting(project).map(({ code }) => code)).toEqual([
      "unknown-ies",
      "extreme-energy",
      "viewport-ies-approximation",
      "shadow-disabled",
    ]);
  });

  it("accepts the bundled IES identity while disclosing its viewport approximation", () => {
    const project = createEmptyProject("Bundled IES");
    project.visualization.lights = [
      light({ iesAssetId: "formai-symmetric-downlight" }),
    ];

    expect(analyzeLighting(project).map(({ code }) => code)).toEqual([
      "viewport-ies-approximation",
    ]);
  });
});
