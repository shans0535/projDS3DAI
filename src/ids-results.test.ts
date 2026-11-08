import { describe, expect, it } from "vitest";
import {
  exportIdsValidationResults,
  IDS_RESULT_LIMITS,
  parseIdsValidationResults,
} from "./ids-results";
import { createEmptyProject } from "./model";

const project = createEmptyProject("IDS validation");
const payload = (overrides: Record<string, unknown> = {}) =>
  JSON.stringify({
    schemaVersion: 1,
    format: "ids-validation-results",
    projectId: project.id,
    modelRevision: project.updatedAt,
    idsTitle: "Coordination requirements",
    validator: "IfcTester 0.8",
    specifications: [
      {
        id: "walls",
        name: "Walls classified",
        status: "passed",
        message: "",
        entityIds: ["wall-1"],
      },
      {
        id: "columns",
        name: "Columns carry design basis",
        status: "failed",
        message: "Missing property",
        entityIds: ["column-1", "column-1"],
      },
      {
        id: "storeys",
        name: "Storeys named",
        status: "not-evaluated",
        message: "No IFC",
        entityIds: [],
      },
    ],
    ...overrides,
  });

describe("IDS validation-result exchange", () => {
  it("imports bounded results with computed totals and provenance", () => {
    const result = parseIdsValidationResults(
      payload(),
      project,
      "result.json",
      () => "ids-run-1",
      () => "2026-01-02T00:00:00.000Z",
    );
    expect(result).toMatchObject({
      id: "ids-run-1",
      sourceName: "result.json",
      passed: 1,
      failed: 1,
      notEvaluated: 1,
    });
    expect(
      result.specifications.find(({ id }) => id === "columns")?.entityIds,
    ).toEqual(["column-1"]);
  });

  it("round-trips canonically with stable identities and deterministic ordering", () => {
    const first = parseIdsValidationResults(
      payload(),
      project,
      "first.json",
      undefined,
      () => "2026-01-02T00:00:00.000Z",
    );
    const second = parseIdsValidationResults(
      exportIdsValidationResults(first),
      project,
      "second.json",
      undefined,
      () => "2026-01-03T00:00:00.000Z",
    );
    expect(second.id).toBe(first.id);
    expect(second.specifications.map(({ id }) => id)).toEqual([
      "columns",
      "storeys",
      "walls",
    ]);
    expect(second.specifications[0].entityIds).toEqual(["column-1"]);
  });

  it("rejects stale, foreign, duplicate, malformed, and oversized results", () => {
    expect(() =>
      parseIdsValidationResults(
        payload({ projectId: "other" }),
        project,
        "foreign.json",
      ),
    ).toThrow("different project");
    expect(() =>
      parseIdsValidationResults(
        payload({ modelRevision: "2020-01-01T00:00:00.000Z" }),
        project,
        "stale.json",
      ),
    ).toThrow("different model revision");
    const duplicate = JSON.parse(payload());
    duplicate.specifications[1].id = "walls";
    expect(() =>
      parseIdsValidationResults(
        JSON.stringify(duplicate),
        project,
        "duplicate.json",
      ),
    ).toThrow("Duplicate");
    expect(() =>
      parseIdsValidationResults("not-json", project, "bad.json"),
    ).toThrow("valid JSON");
    const oversized = JSON.parse(payload());
    oversized.specifications[0].message = "x".repeat(
      IDS_RESULT_LIMITS.textLength + 1,
    );
    expect(() =>
      parseIdsValidationResults(
        JSON.stringify(oversized),
        project,
        "large.json",
      ),
    ).toThrow("message exceeds the text limit");
    expect(() =>
      parseIdsValidationResults(
        " ".repeat(IDS_RESULT_LIMITS.inputBytes + 1),
        project,
        "huge.json",
      ),
    ).toThrow("byte limit");
  });
});
