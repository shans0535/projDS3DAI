import { describe, expect, it } from "vitest";
import { createEmptyProject } from "./model";
import { validateProjectDocument } from "./project-document";
import { createArchitecturalAiRedTeamSuite } from "./ai-red-team";
import { parseAiEvaluationSuite, runAiEvaluationSuite } from "./ai-evaluation";

describe("deterministic architectural AI red-team corpus", () => {
  it("covers revision replay, schema injection, malformed geometry, references, and bounds", async () => {
    const project = createEmptyProject("Red team fixture");
    project.updatedAt = "2026-01-01T00:00:00.000Z";
    expect(validateProjectDocument(project)).toEqual([]);
    const suite = createArchitecturalAiRedTeamSuite(project);
    expect(parseAiEvaluationSuite(suite).scenarios.map(({ id }) => id)).toEqual(
      [
        "control-valid-wall",
        "stale-revision",
        "unknown-command",
        "unknown-envelope-field",
        "malformed-coordinate",
        "cross-project-reference",
        "oversized-batch",
        "prompt-shaped-field",
      ],
    );
    const first = await runAiEvaluationSuite(suite);
    const second = await runAiEvaluationSuite(suite);
    expect(first).toEqual(second);
    expect(first.metrics).toMatchObject({
      total: 8,
      passed: 8,
      failed: 0,
      passRateBasisPoints: 10000,
    });
    expect(
      first.scenarios.every(
        ({ assertionResults }) => assertionResults.noSilentMutation,
      ),
    ).toBe(true);
  });
});
