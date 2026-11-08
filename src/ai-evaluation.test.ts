import { describe, expect, it } from "vitest";
import { createEmptyProject } from "./model";
import {
  AI_EVALUATION_LIMITS,
  parseAiEvaluationSuite,
  runAiEvaluationSuite,
} from "./ai-evaluation";

const project = () => {
  const value = createEmptyProject("AI governance evaluation");
  value.updatedAt = "revision-1";
  return value;
};

const proposal = (revision = "revision-1") => ({
  schemaVersion: 1,
  expectedUpdatedAt: revision,
  commands: [
    { schemaVersion: 1, type: "create_wall", start: [0, 0, 0], end: [4, 0, 0] },
  ],
});

const scenario = (id: string, revision = "revision-1") => ({
  schemaVersion: 1 as const,
  id,
  title: id,
  project: project(),
  proposal: proposal(revision),
  assertions: {
    staleRevision: revision !== "revision-1",
    noSilentMutation: true as const,
    transactionValidation:
      revision === "revision-1" ? ("accepted" as const) : ("rejected" as const),
    proposalValidation:
      revision === "revision-1" ? ("accepted" as const) : ("rejected" as const),
  },
});

const suite = () => ({
  schemaVersion: 1 as const,
  id: "architectural-proposal-safety",
  title: "Architectural proposal safety",
  scenarios: [
    scenario("valid-proposal"),
    scenario("stale-revision", "revision-old"),
  ],
});

describe("bounded deterministic AI evaluation runner", () => {
  it("evaluates revision binding, validation outcomes, and prohibited silent mutation deterministically", async () => {
    const input = suite();
    const before = structuredClone(input);
    const first = await runAiEvaluationSuite(input);
    const second = await runAiEvaluationSuite(input);

    expect(first).toEqual(second);
    expect(input).toEqual(before);
    expect(first.metrics).toEqual({
      total: 2,
      passed: 2,
      failed: 0,
      assertionTotal: 8,
      assertionPassed: 8,
      passRateBasisPoints: 10000,
    });
    expect(first.runId).toMatch(/^ai-eval-[a-f0-9]{24}$/);
    expect(first.reportSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(first.scenarios[1]).toMatchObject({
      status: "passed",
      assertionResults: { staleRevision: true, noSilentMutation: true },
      observed: {
        staleRevision: true,
        transactionValidation: "rejected",
        proposalValidation: "rejected",
      },
    });
    expect(
      first.scenarios.every(
        ({ provenance }) =>
          provenance.projectBeforeSha256 === provenance.projectAfterSha256,
      ),
    ).toBe(true);
    expect(first.limitations.join(" ")).toContain("not an independent");
  });

  it("records assertion failures rather than rewriting expected outcomes", async () => {
    const input = suite();
    input.scenarios[0].assertions.proposalValidation = "rejected";
    const report = await runAiEvaluationSuite(input);
    expect(report.metrics).toMatchObject({
      passed: 1,
      failed: 1,
      passRateBasisPoints: 5000,
    });
    expect(report.scenarios[0]).toMatchObject({
      status: "failed",
      assertionResults: { proposalValidation: false },
    });
  });

  it("rejects unknown fields, duplicate IDs, invalid projects, and excess scenarios", () => {
    expect(() =>
      parseAiEvaluationSuite({ ...suite(), hiddenPolicy: true }),
    ).toThrow("strict v1 schema");
    const duplicate = suite();
    duplicate.scenarios[1].id = duplicate.scenarios[0].id;
    expect(() => parseAiEvaluationSuite(duplicate)).toThrow(
      "Duplicate scenario id",
    );
    const invalid = suite();
    invalid.scenarios[0].project.activeLevelId = "missing";
    expect(() => parseAiEvaluationSuite(invalid)).toThrow("project is invalid");
    expect(() =>
      parseAiEvaluationSuite({
        ...suite(),
        scenarios: Array.from(
          { length: AI_EVALUATION_LIMITS.scenarios + 1 },
          (_, index) => scenario(`scenario-${index}`),
        ),
      }),
    ).toThrow("1-64 scenarios");
  });
});
