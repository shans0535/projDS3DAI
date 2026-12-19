import { describe, expect, it } from "vitest";
import {
  createDefaultVisualization,
  DEFAULT_PUBLISHING_PROFILE,
  synchronizeExtrusionGeometry,
  type Project,
} from "./model";
import { applyModelTransaction } from "./model-command";

const project = (): Project => ({
  schemaVersion: 3,
  id: "test-project",
  name: "Transaction test",
  units: "metric",
  level: { id: "ground", name: "Ground", elevation: 0 },
  levels: [{ id: "ground", name: "Ground", elevation: 0 }],
  activeLevelId: "ground",
  bimTypes: [],
  propertySets: [],
  walls: [],
  slabs: [],
  roofs: [],
  openings: [],
  rooms: [],
  stairs: [],
  grids: [],
  columns: [],
  beams: [],
  directSolids: [],
  componentDefinitions: [],
  componentInstances: [],
  dimensions: [],
  annotations: [],
  roomTags: [],
  sectionCallouts: [],
  federatedModels: [],
  coordinationIssues: [],
  aiAuditRecords: [],
  idsValidationRuns: [],
  pointCloudDatasets: [],
  roads: [],
  sheets: [],
  drawingIssues: [],
  publishing: {
    activeProfileId: DEFAULT_PUBLISHING_PROFILE.id,
    profiles: [structuredClone(DEFAULT_PUBLISHING_PROFILE)],
  },
  visualization: createDefaultVisualization(),
  authoring: {
    version: 1,
    tags: [],
    scenes: [],
    style: {},
    sectionPlanes: [],
    embeddedAssets: [],
  },
  updatedAt: "2026-01-01T00:00:00.000Z",
});

describe("model transactions", () => {
  it("applies dependent structural, documentation, and direct-solid commands atomically", () => {
    // applies dependent commands atomically
    {
      const ids = ["wall-1", "door-1"];
      const result = applyModelTransaction(
        project(),
        {
          schemaVersion: 1,
          source: "ai",
          commands: [
            {
              schemaVersion: 1,
              type: "create_wall",
              id: "wall-1",
              start: [0, 0, 0],
              end: [6, 0, 0],
            },
            {
              schemaVersion: 1,
              type: "place_opening",
              id: "door-1",
              openingType: "door",
              hostWallId: "wall-1",
              offset: 2,
            },
          ],
        },
        () => ids.shift()!,
      );
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.project.walls).toHaveLength(1);
      expect(result.project.openings[0]).toMatchObject({
        hostWallId: "wall-1",
        type: "door",
      });
      expect(result.affectedIds).toEqual(["wall-1", "door-1"]);
    }
    // creates bounded structural and documentation entities with references
    {
      const before = project();
      before.rooms.push({
        id: "room-1",
        signature: "room",
        name: "Room",
        boundary: [
          [0, 0, 0],
          [4, 0, 0],
          [4, 0, 4],
        ],
        area: 8,
        perimeter: 12,
        finish: "plaster",
        levelId: "ground",
      });
      const result = applyModelTransaction(before, {
        schemaVersion: 1,
        commands: [
          {
            schemaVersion: 1,
            type: "create_column",
            id: "column-1",
            position: [1, 0, 1],
            material: "steel",
          },
          {
            schemaVersion: 1,
            type: "create_beam",
            id: "beam-1",
            start: [1, 0, 1],
            end: [5, 0, 1],
            depth: 0.6,
          },
          {
            schemaVersion: 1,
            type: "create_dimension",
            id: "dimension-1",
            start: [1, 0, 1],
            end: [5, 0, 1],
            offset: 0.8,
          },
          {
            schemaVersion: 1,
            type: "create_annotation",
            id: "annotation-1",
            position: [2, 0, 2],
            text: "Verify structure",
          },
          {
            schemaVersion: 1,
            type: "create_room_tag",
            id: "tag-1",
            roomId: "room-1",
            position: [2, 0, 2],
          },
        ],
      });
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.project).toMatchObject({
        columns: [
          expect.objectContaining({ id: "column-1", material: "steel" }),
        ],
        beams: [expect.objectContaining({ id: "beam-1", depth: 0.6 })],
        dimensions: [expect.objectContaining({ id: "dimension-1" })],
        annotations: [expect.objectContaining({ text: "Verify structure" })],
        roomTags: [expect.objectContaining({ roomId: "room-1" })],
      });
    }
  });

  it("rejects bad references, out-of-bounds AI commands, invalid batches, and stale proposals", async () => {
    // rejects bad references and rolls back expanded commands atomically
    {
      const before = project();
      const result = applyModelTransaction(before, {
        schemaVersion: 1,
        commands: [
          {
            schemaVersion: 1,
            type: "create_column",
            id: "column-1",
            position: [0, 0, 0],
          },
          {
            schemaVersion: 1,
            type: "create_room_tag",
            roomId: "missing",
            position: [0, 0, 0],
          },
        ],
      });
      expect(result).toMatchObject({
        ok: false,
        commandIndex: 1,
        error: "Room tag target does not exist",
      });
      expect(before.columns).toEqual([]);
    }
    // rejects out-of-bounds expanded AI commands at the contract boundary
    {
      const { parseAiModelTransaction } = await import("./ai-tool-contract");
      expect(() =>
        parseAiModelTransaction(
          {
            schemaVersion: 1,
            expectedUpdatedAt: "r1",
            commands: [
              {
                schemaVersion: 1,
                type: "create_column",
                position: [10001, 0, 0],
              },
            ],
          },
          "r1",
        ),
      ).toThrow("constrained tool contract");
    }
    // rolls back the complete batch when one command is invalid
    {
      const before = project();
      const result = applyModelTransaction(before, {
        schemaVersion: 1,
        commands: [
          {
            schemaVersion: 1,
            type: "create_wall",
            id: "wall-1",
            start: [0, 0, 0],
            end: [6, 0, 0],
          },
          {
            schemaVersion: 1,
            type: "place_opening",
            openingType: "window",
            hostWallId: "missing",
            offset: 1,
          },
        ],
      });
      expect(result).toMatchObject({
        ok: false,
        commandIndex: 1,
        error: "Opening host wall does not exist",
      });
      expect(before.walls).toEqual([]);
    }
    // rejects a stale proposal
    {
      const result = applyModelTransaction(project(), {
        schemaVersion: 1,
        expectedUpdatedAt: "stale",
        commands: [
          {
            schemaVersion: 1,
            type: "create_wall",
            start: [0, 0, 0],
            end: [3, 0, 0],
          },
        ],
      });
      expect(result).toMatchObject({
        ok: false,
        error: "Project changed after this transaction was prepared",
      });
    }
  });

  it("updates entities, moves solids, applies materials, and rejects unsupported/ambiguous mutations", () => {
    // updates entity categories that previously produced successful no-ops
    {
      const before = project();
      before.columns.push({
        id: "column-1",
        name: "Column",
        position: [1, 0, 2],
        width: 0.4,
        depth: 0.4,
        height: 3,
        material: "concrete",
        levelId: "ground",
      });
      const result = applyModelTransaction(before, {
        schemaVersion: 1,
        commands: [
          {
            schemaVersion: 1,
            type: "update_entity",
            entityId: "column-1",
            patch: { name: "Renamed column", height: 4 },
          },
        ],
      });
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.project.columns[0]).toMatchObject({
        name: "Renamed column",
        height: 4,
      });
    }
    // rejects unsupported fields instead of reporting a successful no-op
    {
      const before = project();
      before.columns.push({
        id: "column-1",
        name: "Column",
        position: [1, 0, 2],
        width: 0.4,
        depth: 0.4,
        height: 3,
        material: "concrete",
        levelId: "ground",
      });
      const result = applyModelTransaction(before, {
        schemaVersion: 1,
        commands: [
          {
            schemaVersion: 1,
            type: "update_entity",
            entityId: "column-1",
            patch: { rise: 2 },
          },
        ],
      });
      expect(result).toMatchObject({
        ok: false,
        commandIndex: 0,
        error: "Field rise cannot be updated on a column",
      });
    }
    // moves direct solids while preserving recipe identity
    {
      const before = project();
      before.directSolids.push(
        synchronizeExtrusionGeometry({
          id: "solid-1",
          name: "Solid",
          profile: [
            [0, 0, 0],
            [2, 0, 0],
            [2, 0, 2],
            [0, 0, 2],
          ],
          holes: [],
          height: 2,
          material: "concrete",
          levelId: "ground",
        }),
      );
      const originalHash = before.directSolids[0].geometry.recipeHash;
      const result = applyModelTransaction(before, {
        schemaVersion: 1,
        commands: [
          {
            schemaVersion: 1,
            type: "move_entity",
            entityId: "solid-1",
            delta: [3, 0, -1],
          },
        ],
      });
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      const solid = result.project.directSolids[0];
      expect(solid.profile[0]).toEqual([3, 0, -1]);
      expect(solid.geometry.recipe).toMatchObject({
        kind: "transform",
        translation: [3, 0, -1],
      });
      expect(solid.geometry.recipeHash).not.toBe(originalHash);
      expect(solid.geometry.revision).toBe(2);
    }
    // rejects moves whose model semantics are ambiguous
    {
      const before = project();
      before.rooms.push({
        id: "room-1",
        signature: "room",
        name: "Room",
        boundary: [
          [0, 0, 0],
          [2, 0, 0],
          [2, 0, 2],
        ],
        area: 2,
        perimeter: 6,
        finish: "plaster",
        levelId: "ground",
      });
      const result = applyModelTransaction(before, {
        schemaVersion: 1,
        commands: [
          {
            schemaVersion: 1,
            type: "move_entity",
            entityId: "room-1",
            delta: [1, 0, 0],
          },
        ],
      });
      expect(result).toMatchObject({
        ok: false,
        error: "Moving a room is not supported",
      });
    }
    // applies materials to structural entities and rejects incompatible values
    {
      const before = project();
      before.beams.push({
        id: "beam-1",
        name: "Beam",
        start: [0, 0, 0],
        end: [3, 0, 0],
        width: 0.3,
        depth: 0.5,
        elevation: 3,
        material: "concrete",
        levelId: "ground",
      });
      const applied = applyModelTransaction(before, {
        schemaVersion: 1,
        commands: [
          {
            schemaVersion: 1,
            type: "set_material",
            entityId: "beam-1",
            material: "timber",
          },
        ],
      });
      expect(applied.ok).toBe(true);
      if (applied.ok) expect(applied.project.beams[0].material).toBe("timber");

      const rejected = applyModelTransaction(before, {
        schemaVersion: 1,
        commands: [
          {
            schemaVersion: 1,
            type: "set_material",
            entityId: "beam-1",
            material: "plaster",
          },
        ],
      });
      expect(rejected).toMatchObject({
        ok: false,
        error: "Material plaster is not supported by a beam",
      });
    }
  });

  it("creates and edits direct-solid profiles and rolls back invalid or unsupported mutations", () => {
    // creates and profile-edits direct solids through validated commands
    {
      const created = applyModelTransaction(project(), {
        schemaVersion: 1,
        commands: [
          {
            schemaVersion: 1,
            type: "create_direct_solid",
            id: "solid-1",
            profile: [
              [0, 0, 0],
              [4, 0, 0],
              [4, 0, 4],
              [0, 0, 4],
            ],
            height: 2,
          },
        ],
      });
      expect(created.ok).toBe(true);
      if (!created.ok) return;
      const original = created.project.directSolids[0];

      const edited = applyModelTransaction(created.project, {
        schemaVersion: 1,
        commands: [
          {
            schemaVersion: 1,
            type: "edit_direct_solid",
            entityId: original.id,
            holes: [
              [
                [1, 0, 1],
                [1, 0, 2],
                [2, 0, 2],
                [2, 0, 1],
              ],
            ],
            height: 3,
          },
        ],
      });
      expect(edited.ok).toBe(true);
      if (!edited.ok) return;
      const solid = edited.project.directSolids[0];
      expect(solid.height).toBe(3);
      expect(solid.holes).toHaveLength(1);
      expect(solid.geometry.revision).toBe(original.geometry.revision + 1);
      expect(solid.geometry.recipe).toMatchObject({
        kind: "extrusion",
        height: 3,
        holes: solid.holes,
      });
    }
    // atomically rejects invalid direct-solid profile edits
    {
      const before = project();
      before.directSolids.push(
        synchronizeExtrusionGeometry({
          id: "solid-1",
          name: "Solid",
          profile: [
            [0, 0, 0],
            [3, 0, 0],
            [3, 0, 3],
            [0, 0, 3],
          ],
          holes: [],
          height: 2,
          material: "concrete",
          levelId: "ground",
        }),
      );
      const result = applyModelTransaction(before, {
        schemaVersion: 1,
        commands: [
          {
            schemaVersion: 1,
            type: "edit_direct_solid",
            entityId: "solid-1",
            profile: [
              [0, 0, 0],
              [3, 0, 3],
              [0, 0, 3],
              [3, 0, 0],
            ],
          },
        ],
      });
      expect(result).toMatchObject({
        ok: false,
        commandIndex: 0,
        error: "Direct-solid profile or holes are invalid",
      });
      expect(before.directSolids[0].geometry.revision).toBe(1);
    }
    // rolls back earlier commands when a later mutation is unsupported
    {
      const before = project();
      before.columns.push({
        id: "column-1",
        name: "Column",
        position: [1, 0, 2],
        width: 0.4,
        depth: 0.4,
        height: 3,
        material: "concrete",
        levelId: "ground",
      });
      const result = applyModelTransaction(before, {
        schemaVersion: 1,
        commands: [
          {
            schemaVersion: 1,
            type: "update_entity",
            entityId: "column-1",
            patch: { name: "Should roll back" },
          },
          {
            schemaVersion: 1,
            type: "update_entity",
            entityId: "column-1",
            patch: { rise: 2 },
          },
        ],
      });
      expect(result).toMatchObject({ ok: false, commandIndex: 1 });
      expect(before.columns[0].name).toBe("Column");
    }
  });
});
