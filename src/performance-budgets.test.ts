import { describe, expect, it } from "vitest";
import {
  countBenchmarkEntities,
  createBenchmarkProject,
  type BenchmarkFixtureSize,
} from "./benchmark-fixtures";
import { applyModelTransaction } from "./model-command";
import { PERFORMANCE_BUDGETS, TRANSACTION_BUDGET } from "./performance-budgets";
import {
  prepareProjectDocument,
  validateProjectDocument,
} from "./project-document";
import { createQuantitySchedule } from "./quantities";
import { createRenderScene } from "./render-scene";

const fixtureSizes: BenchmarkFixtureSize[] = ["small", "medium", "stress"];
const elapsed = <T>(
  operation: () => T,
): { result: T; milliseconds: number } => {
  const startedAt = performance.now();
  const result = operation();
  return { result, milliseconds: performance.now() - startedAt };
};
const elapsedAsync = async <T>(
  operation: () => Promise<T>,
): Promise<{ result: T; milliseconds: number }> => {
  const startedAt = performance.now();
  const result = await operation();
  return { result, milliseconds: performance.now() - startedAt };
};

describe("project performance budgets", () => {
  it.each(fixtureSizes)(
    "%s fixture stays valid, bounded, and processable",
    async (size) => {
      const budget = PERFORMANCE_BUDGETS[size];
      const project = createBenchmarkProject(size);
      expect(countBenchmarkEntities(project)).toBeGreaterThanOrEqual(
        budget.minimumEntities,
      );
      expect(createBenchmarkProject(size)).toEqual(project);

      const validation = elapsed(() => validateProjectDocument(project));
      expect(validation.result).toEqual([]);
      expect(validation.milliseconds).toBeLessThan(budget.maximumValidationMs);

      const serialized = JSON.stringify(project);
      expect(
        new TextEncoder().encode(serialized).byteLength,
      ).toBeLessThanOrEqual(budget.maximumSerializedBytes);
      const roundTrip = elapsed(() =>
        prepareProjectDocument(JSON.parse(serialized) as unknown),
      );
      expect(roundTrip.result).toEqual(project);
      expect(roundTrip.milliseconds).toBeLessThan(budget.maximumRoundTripMs);

      const quantities = elapsed(() => createQuantitySchedule(project));
      expect(quantities.result.length).toBeGreaterThan(0);
      expect(quantities.milliseconds).toBeLessThan(budget.maximumQuantityMs);

      const render = await elapsedAsync(() =>
        createRenderScene(project, "preview", undefined, `benchmark-${size}`),
      );
      expect(render.result.projectId).toBe(project.id);
      expect(render.result.primitives.length).toBeGreaterThan(
        project.walls.length,
      );
      expect(render.milliseconds).toBeLessThan(budget.maximumRenderSceneMs);
    },
    30_000,
  );

  it("applies the maximum supported transaction atomically within budget", () => {
    const project = createBenchmarkProject("medium");
    const transaction = {
      schemaVersion: 1 as const,
      expectedUpdatedAt: project.updatedAt,
      source: "system" as const,
      commands: Array.from(
        { length: TRANSACTION_BUDGET.commandCount },
        (_, index) => ({
          schemaVersion: 1 as const,
          type: "create_wall" as const,
          id: `benchmark-transaction-wall-${index + 1}`,
          start: [index * 2, 0, 100] as [number, number, number],
          end: [index * 2 + 1, 0, 100] as [number, number, number],
        }),
      ),
    };
    const application = elapsed(() =>
      applyModelTransaction(project, transaction),
    );
    expect(application.result.ok).toBe(true);
    if (!application.result.ok) return;
    expect(application.result.affectedIds).toHaveLength(
      TRANSACTION_BUDGET.commandCount,
    );
    expect(application.result.project.walls).toHaveLength(
      project.walls.length + TRANSACTION_BUDGET.commandCount,
    );
    expect(application.milliseconds).toBeLessThan(
      TRANSACTION_BUDGET.maximumApplyMs,
    );
  });
});
