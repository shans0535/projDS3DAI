import { beforeEach, describe, expect, it } from "vitest";
import { analyzeProposal } from "./ai-proposal";
import type { ModelTransaction } from "./model-command";
import { createEmptyProject } from "./model";
import { createQuantitySchedule } from "./quantities";
import { createRenderScene } from "./render-scene";
import { useEditorStore } from "./store";

describe("private alpha vertical workflow", () => {
  beforeEach(() => {
    useEditorStore
      .getState()
      .replaceProject(createEmptyProject("Alpha acceptance"));
  });

  it("takes a two-level AI-authored building through BIM and rendering", async () => {
    const initial = useEditorStore.getState().project;
    const groundId = initial.activeLevelId;
    const proposal: ModelTransaction = {
      schemaVersion: 1,
      source: "ai",
      label: "Create ground-floor shell",
      expectedUpdatedAt: initial.updatedAt,
      commands: [
        {
          schemaVersion: 1,
          type: "create_wall",
          id: "alpha-wall-north",
          start: [-4, 0, -3],
          end: [4, 0, -3],
          levelId: groundId,
          material: "concrete",
        },
        {
          schemaVersion: 1,
          type: "create_wall",
          id: "alpha-wall-east",
          start: [4, 0, -3],
          end: [4, 0, 3],
          levelId: groundId,
        },
        {
          schemaVersion: 1,
          type: "create_wall",
          id: "alpha-wall-south",
          start: [4, 0, 3],
          end: [-4, 0, 3],
          levelId: groundId,
        },
        {
          schemaVersion: 1,
          type: "create_wall",
          id: "alpha-wall-west",
          start: [-4, 0, 3],
          end: [-4, 0, -3],
          levelId: groundId,
        },
        {
          schemaVersion: 1,
          type: "create_slab",
          id: "alpha-slab-ground",
          start: [-4, 0, -3],
          end: [4, 0, 3],
          levelId: groundId,
          material: "concrete",
        },
        {
          schemaVersion: 1,
          type: "place_opening",
          id: "alpha-door",
          openingType: "door",
          hostWallId: "alpha-wall-north",
          offset: 4,
        },
      ],
    };

    const impact = analyzeProposal(initial, proposal);
    expect(impact.valid).toBe(true);
    expect(impact.created).toHaveLength(6);
    expect(useEditorStore.getState().applyTransaction(proposal).ok).toBe(true);
    expect(useEditorStore.getState().project.walls).toHaveLength(4);

    useEditorStore.getState().undo();
    expect(useEditorStore.getState().project.walls).toHaveLength(0);
    expect(useEditorStore.getState().project.slabs).toHaveLength(0);
    useEditorStore.getState().redo();
    expect(useEditorStore.getState().project.openings).toHaveLength(1);

    useEditorStore.getState().duplicateLevel(groundId);
    const upperId = useEditorStore.getState().project.activeLevelId;
    expect(upperId).not.toBe(groundId);
    useEditorStore.getState().setActiveLevel(groundId);
    useEditorStore.getState().createStair([-1, 0, -2], [-1, 0, 2]);

    const project = useEditorStore.getState().project;
    expect(project.levels).toHaveLength(2);
    expect(project.stairs).toHaveLength(1);
    expect(project.stairs[0]).toMatchObject({
      levelId: groundId,
      targetLevelId: upperId,
      height: 3,
    });

    const quantities = createQuantitySchedule(project);
    expect(new Set(quantities.map((row) => row.levelId))).toEqual(
      new Set([groundId, upperId]),
    );
    const wallCountByLevel = quantities
      .filter((row) => row.category === "Walls")
      .reduce<Record<string, number>>((counts, row) => {
        counts[row.levelId] = (counts[row.levelId] ?? 0) + row.count;
        return counts;
      }, {});
    expect(wallCountByLevel).toEqual({ [groundId]: 4, [upperId]: 4 });

    const scene = await createRenderScene(project, "final");
    expect(scene).toMatchObject({
      quality: "final",
      width: 3840,
      height: 2160,
    });
    const upperOwnerIds = new Set(
      [...project.walls, ...project.slabs]
        .filter((entity) => entity.levelId === upperId)
        .map((entity) => entity.id),
    );
    expect(
      scene.primitives.some(
        (primitive) =>
          primitive.ownerId !== undefined &&
          upperOwnerIds.has(primitive.ownerId),
      ),
    ).toBe(true);
    expect(
      new Set(scene.primitives.map((primitive) => primitive.id.split("-")[0]))
        .size,
    ).toBeGreaterThan(1);
  });
});
