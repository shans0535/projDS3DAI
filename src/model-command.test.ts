import { describe, expect, it } from "vitest";
import type { Project } from "./model";
import { applyModelTransaction } from "./model-command";

const project = (): Project => ({
  schemaVersion: 2,
  id: "test-project",
  name: "Transaction test",
  units: "metric",
  level: { id: "ground", name: "Ground", elevation: 0 },
  levels: [{ id: "ground", name: "Ground", elevation: 0 }],
  activeLevelId: "ground",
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
  sheets: [],
  updatedAt: "2026-01-01T00:00:00.000Z",
});

describe("model transactions", () => {
  it("applies dependent commands atomically", () => {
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
  });

  it("rolls back the complete batch when one command is invalid", () => {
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
  });

  it("rejects a stale proposal", () => {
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
  });
});
