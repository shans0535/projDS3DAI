/// <reference types="node" />
import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_GEOMETRY_BUDGET,
  DEFAULT_GEOMETRY_TOLERANCE,
  EXACT_GEOMETRY_OPERATIONS,
  geometryHistoryKey,
  regenerateGeometryHistory,
  validateExactGeometryOperation,
  type ExactGeometryOperation,
} from "./geometry";
import { createExactGeometryOperation } from "./geometry-client";

const operation = (
  id: string,
  kind: ExactGeometryOperation["kind"] = "repair",
  parameters: ExactGeometryOperation["parameters"] = {},
) =>
  createExactGeometryOperation({
    id,
    kind,
    inputBodyIds: ["body"],
    parameters,
  });

describe("repository exact geometry foundations", () => {
  it("defines every versioned operation with tolerances and budgets", () => {
    for (const kind of EXACT_GEOMETRY_OPERATIONS) {
      const parameters = ["offset", "shell"].includes(kind)
        ? { distance: 0.1 }
        : ["chamfer", "fillet"].includes(kind)
          ? { radius: 0.1 }
          : ["split", "trim", "intersect"].includes(kind)
            ? { toolBodyId: "tool" }
            : {};
      const value = operation(kind, kind, parameters);
      expect(value).toMatchObject({
        version: 1,
        tolerance: DEFAULT_GEOMETRY_TOLERANCE,
        budget: DEFAULT_GEOMETRY_BUDGET,
      });
      expect(validateExactGeometryOperation(value)).toEqual([]);
    }
  });

  it("returns actionable validation diagnostics", () => {
    const invalid = operation("bad", "fillet", { radius: 0 });
    invalid.tolerance.model = 0;
    invalid.budget.maxDurationMs = -1;
    expect(
      validateExactGeometryOperation(invalid).map(({ code }) => code),
    ).toEqual(["tolerance.invalid", "budget.invalid", "parameter.radius"]);
  });

  it("regenerates deterministically and recovers the last valid value", async () => {
    const history = [operation("one"), operation("two"), operation("three")];
    const first = await regenerateGeometryHistory(0, history, (value, step) => {
      if (step.id === "three") throw new Error("qualification failure");
      return value + 1;
    });
    expect(first).toMatchObject({
      status: "recovered",
      value: 2,
      completedOperationIds: ["one", "two"],
      failedOperationId: "three",
      lastValidOperationId: "two",
    });
    expect(first.deterministicKey).toBe(geometryHistoryKey(history));
    expect(geometryHistoryKey(history)).toBe(
      geometryHistoryKey(structuredClone(history)),
    );
  });

  it("honors cancellation before applying further history", async () => {
    const controller = new AbortController();
    controller.abort();
    const result = await regenerateGeometryHistory(
      7,
      [operation("one")],
      (value) => value + 1,
      controller.signal,
    );
    expect(result).toMatchObject({
      status: "cancelled",
      value: 7,
      completedOperationIds: [],
    });
  });

  it("qualifies the repository-controlled surface and solid corpus", async () => {
    const corpus = JSON.parse(
      await readFile(
        new URL(
          "../fixtures/geometry/exact-geometry-corpus.v1.json",
          import.meta.url,
        ),
        "utf8",
      ),
    );
    expect(corpus).toMatchObject({
      schemaVersion: 1,
      operationVersion: 1,
      license: "MIT",
      licensedOcctProductionQualification: "externally-blocked",
    });
    expect(
      new Set(
        corpus.cases.map(({ operation }: { operation: string }) => operation),
      ),
    ).toEqual(new Set(EXACT_GEOMETRY_OPERATIONS));
    expect(
      new Set(corpus.cases.map(({ domain }: { domain: string }) => domain)),
    ).toEqual(new Set(["surface", "solid"]));
  });
});
