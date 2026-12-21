import { describe, expect, it } from "vitest";
import { constrainOpenings, detectRooms } from "./geometry";
import { createInitialProject } from "./initial-project";

const entityCollections = [
  "walls",
  "slabs",
  "roofs",
  "openings",
  "rooms",
  "stairs",
  "grids",
  "columns",
  "beams",
  "directSolids",
  "componentInstances",
  "dimensions",
  "annotations",
  "roomTags",
  "sectionCallouts",
] as const;

describe("initial showcase project", () => {
  it("starts with a coordinated multi-level model covering every modeled feature", () => {
    const project = createInitialProject();

    expect(project.name).toBe("Aurelia Courtyard Residence");
    expect(project.levels).toHaveLength(3);
    for (const collection of entityCollections) {
      expect(project[collection].length, collection).toBeGreaterThan(0);
    }
    expect(project.bimTypes.length).toBeGreaterThanOrEqual(8);
    expect(project.propertySets).toHaveLength(2);
    expect(project.componentDefinitions).toHaveLength(3);
    expect(project.rooms).toHaveLength(7);
    expect(project.stairs).toHaveLength(2);
    expect(project.openings.length).toBeGreaterThanOrEqual(20);
    expect(
      project.columns.filter((column) =>
        column.id.startsWith("column-facade-fin-"),
      ),
    ).toHaveLength(6);
    expect(
      project.beams.filter((beam) => beam.id.startsWith("beam-balcony-")),
    ).toHaveLength(3);
    expect(
      project.directSolids.filter((solid) =>
        solid.id.startsWith("solid-planter-"),
      ),
    ).toHaveLength(2);
    expect(
      project.directSolids.filter((solid) =>
        solid.id.startsWith("solid-garden-bench-"),
      ),
    ).toHaveLength(2);
    expect(project.sheets).toHaveLength(3);
    expect(project.visualization.assetInstances).toHaveLength(15);
    expect(project.visualization.cameras).toHaveLength(5);
    expect(project.visualization.activeCameraId).toBe("camera-arrival");
    expect(project.visualization.environment).toMatchObject({
      environmentAssetId: "farm-field-puresky",
      intensity: 1.05,
      sunIntensity: 1.85,
      skyIntensity: 1.08,
      exposure: -0.05,
    });
    expect(
      project.visualization.renderProfiles.find(({ id }) => id === "final"),
    ).toMatchObject({
      name: "Photoreal Final",
      width: 3840,
      height: 2160,
      sampleLimit: 512,
      maxPathDepth: 16,
      denoise: true,
    });
    expect(project.visualization.lights).toHaveLength(21);
    expect(
      project.visualization.assetInstances.every(
        ({ assetId }) => assetId === "formai-courtyard-shrub",
      ),
    ).toBe(true);
    expect(project.visualization.lights).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "area", luminousPower: 4200 }),
        expect.objectContaining({
          kind: "spot",
          iesAssetId: "formai-symmetric-downlight",
        }),
      ]),
    );
    expect(project.sheets.flatMap((sheet) => sheet.views)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "plan", levelId: "level-ground" }),
        expect.objectContaining({ kind: "plan", levelId: "level-upper" }),
        expect.objectContaining({ kind: "plan", levelId: "level-pavilion" }),
        expect.objectContaining({ kind: "section" }),
        expect.objectContaining({ kind: "schedule", scheduleScope: "project" }),
      ]),
    );
  });

  it("has valid hosted, level, stair, component, room-tag, and sheet references", () => {
    const project = createInitialProject();
    const levels = new Set(project.levels.map((level) => level.id));
    const walls = new Set(project.walls.map((wall) => wall.id));
    const definitions = new Set(
      project.componentDefinitions.map((definition) => definition.id),
    );
    const rooms = new Set(project.rooms.map((room) => room.id));

    for (const collection of entityCollections) {
      for (const entity of project[collection]) {
        expect(levels.has(entity.levelId), `${collection}:${entity.id}`).toBe(
          true,
        );
      }
    }
    expect(project.openings.every((item) => walls.has(item.hostWallId))).toBe(
      true,
    );
    expect(
      project.componentInstances.every((item) =>
        definitions.has(item.definitionId),
      ),
    ).toBe(true);
    expect(project.roomTags.every((item) => rooms.has(item.roomId))).toBe(true);
    expect(project.stairs.every((item) => levels.has(item.targetLevelId))).toBe(
      true,
    );
    expect(
      project.sheets.every((sheet) =>
        sheet.views.every((view) => levels.has(view.levelId)),
      ),
    ).toBe(true);
    expect(constrainOpenings(project.walls, project.openings)).toHaveLength(
      project.openings.length,
    );
  });

  it("coordinates authored spaces with a detectable envelope on every level", () => {
    const project = createInitialProject();
    expect(new Set(project.rooms.map(({ id }) => id)).size).toBe(
      project.rooms.length,
    );
    expect(
      project.rooms.every(({ area, perimeter }) => area > 0 && perimeter > 0),
    ).toBe(true);
    for (const level of project.levels) {
      const authored = project.rooms.filter(
        (room) => room.levelId === level.id,
      );
      const detected = detectRooms(
        project.walls.filter((wall) => wall.levelId === level.id),
        authored,
      );
      expect(authored.length).toBeGreaterThan(0);
      expect(detected.length).toBeGreaterThan(0);
      expect(
        detected.reduce((sum, room) => sum + room.area, 0),
      ).toBeGreaterThanOrEqual(Math.max(...authored.map(({ area }) => area)));
    }
  });

  it("includes editable extrusion geometry, a profile hole, and reusable instances", () => {
    const project = createInitialProject();
    const deck = project.directSolids.find(
      (solid) => solid.id === "solid-courtyard-deck",
    );

    expect(deck?.holes).toHaveLength(1);
    expect(deck?.geometry.recipe.kind).toBe("extrusion");
    expect(deck?.geometry.recipeHash).toMatch(/^fnv1a64-/);
    for (const solid of project.directSolids) {
      expect(solid.geometry.bodyId).toBe(solid.id);
      expect(solid.geometry.recipeHash).toMatch(/^fnv1a64-/);
    }
    expect(
      project.directSolids.filter((solid) => solid.holes.length > 0),
    ).toHaveLength(5);
    expect(project.componentInstances).toHaveLength(14);
    expect(
      new Set(
        project.componentInstances.map((instance) => instance.definitionId),
      ),
    ).toEqual(
      new Set([
        "component-lounge-chair",
        "component-dining-chair",
        "component-daybed",
      ]),
    );
  });
});
