import { describe, expect, it } from "vitest";
import { createEmptyProject } from "./model";
import { executeAiReadOnlyTools } from "./ai-read-tools";
import {
  AI_MUTATING_COMMAND_TYPES,
  AI_TOOL_CONTRACT,
  parseAiModelTransaction,
} from "./ai-tool-contract";

const wallCommand = () => ({
  schemaVersion: 1 as const,
  type: "create_wall" as const,
  start: [0, 0, 0],
  end: [4, 0, 0],
});

const proposal = (overrides: Record<string, unknown> = {}) => ({
  schemaVersion: 1,
  expectedUpdatedAt: "r1",
  commands: [wallCommand()],
  ...overrides,
});

describe("canonical constrained AI tool contract", () => {
  it("derives the complete mutation allowlist from the shared schema", () => {
    expect(AI_TOOL_CONTRACT.schemaVersion).toBe(1);
    expect(AI_MUTATING_COMMAND_TYPES).toEqual([
      "create_wall",
      "place_opening",
      "create_slab",
      "create_roof",
      "create_column",
      "create_beam",
      "create_dimension",
      "create_annotation",
      "create_room_tag",
      "set_material",
      "update_entity",
      "delete_entity",
      "move_entity",
    ]);
  });

  it("accepts only revision-bound allowlisted transactions", () => {
    expect(parseAiModelTransaction(proposal(), "r1").commands).toHaveLength(1);
    expect(() => parseAiModelTransaction(proposal(), "newer")).toThrow(
      "current project revision",
    );
    expect(() =>
      parseAiModelTransaction(
        proposal({
          commands: [{ schemaVersion: 1, type: "run_shell", command: "dir" }],
        }),
        "r1",
      ),
    ).toThrow("constrained tool contract");
  });

  it("rejects extra fields, invalid values, and oversized transactions", () => {
    expect(() =>
      parseAiModelTransaction({ ...proposal(), untrusted: true }, "r1"),
    ).toThrow("constrained tool contract");
    expect(() =>
      parseAiModelTransaction(
        proposal({ commands: [{ ...wallCommand(), height: -1 }] }),
        "r1",
      ),
    ).toThrow("constrained tool contract");
    expect(() =>
      parseAiModelTransaction(
        proposal({ commands: Array.from({ length: 51 }, wallCommand) }),
        "r1",
      ),
    ).toThrow("constrained tool contract");
  });
});

describe("read-only architectural AI tools", () => {
  it("returns bounded properties, quantities, measurements, selection, and view data", () => {
    const project = createEmptyProject("Read tools");
    project.updatedAt = "r1";
    project.walls.push({
      id: "wall-1",
      name: "Measured wall",
      start: [0, 0, 0],
      end: [5, 0, 0],
      height: 3,
      thickness: 0.2,
      material: "concrete",
      levelId: project.activeLevelId,
    });
    project.dimensions.push({
      id: "dimension-1",
      name: "Wall run",
      start: [0, 0, 0],
      end: [5, 0, 0],
      offset: 1,
      levelId: project.activeLevelId,
    });
    const results = executeAiReadOnlyTools(
      project,
      "selected",
      ["wall-1", "missing"],
      { mode: "top" },
    );
    expect(results.map((result) => result.name)).toEqual([
      "project_summary",
      "selection_summary",
      "entity_properties",
      "quantity_schedule",
      "measurements",
      "view_summary",
    ]);
    expect(
      results.find((result) => result.name === "selection_summary")?.result,
    ).toMatchObject({ missingIds: ["missing"] });
    expect(
      results.find((result) => result.name === "quantity_schedule")?.result,
    ).toEqual([expect.objectContaining({ category: "Walls", lengthM: 5 })]);
    expect(
      results.find((result) => result.name === "measurements")?.result,
    ).toMatchObject({ boundsM: { min: [0, 0, 0], max: [5, 0, 0] } });
    expect(
      results.find((result) => result.name === "view_summary")?.result,
    ).toMatchObject({ mode: "top" });
  });

  it("does not expose entity properties, quantities, or measurements in summary scope", () => {
    const results = executeAiReadOnlyTools(createEmptyProject(), "summary");
    expect(results.map((result) => result.name)).toEqual([
      "project_summary",
      "selection_summary",
      "view_summary",
    ]);
  });
});
