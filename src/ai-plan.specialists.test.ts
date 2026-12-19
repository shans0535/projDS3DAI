import { describe, expect, it } from "vitest";
import { createEmptyProject } from "./model";
import {
  AI_PLAN_DOMAINS,
  AI_PLAN_PROFESSIONAL_DISCLAIMERS,
  approvePlanStage,
  checkPlanStageReadiness,
  createLocalSpecialistPlan,
  parseAiPlan,
  planStageToProposal,
} from "./ai-plan";

const project = () => {
  const value = createEmptyProject("Specialist planning");
  value.id = "specialist-project";
  value.updatedAt = "revision-7";
  return value;
};

describe("deterministic specialist AI plan templates", () => {
  it("creates bounded review-only plans across all specialist domains without mutating the project", () => {
    for (const domain of AI_PLAN_DOMAINS) {
      const value = project();
      const before = structuredClone(value);
      const first = createLocalSpecialistPlan(
        value,
        domain,
        `Review ${domain} strategy`,
      );
      const second = createLocalSpecialistPlan(
        value,
        domain,
        `Review ${domain} strategy`,
      );

      expect(first).toEqual(second);
      expect(value).toEqual(before);
      expect(first).toMatchObject({
        projectId: value.id,
        baseRevision: value.updatedAt,
        currentRevision: value.updatedAt,
        status: "draft",
      });
      expect(first.assumptions).toContain(
        AI_PLAN_PROFESSIONAL_DISCLAIMERS[domain],
      );
      expect(first.constraints).toContain(
        "Review-only plan: planning never mutates the model",
      );
      expect(first.stages).toHaveLength(2);
      expect(
        first.stages.every(
          (stage) =>
            stage.status === "pending" &&
            stage.operations.length === 1 &&
            stage.expectedToolTypes[0] === "create_annotation",
        ),
      ).toBe(true);
      expect(first.stages[1].dependencies).toEqual([first.stages[0].id]);
    }
  });

  it("fails closed for stale revisions and never bypasses approval", () => {
    const value = project();
    const plan = createLocalSpecialistPlan(
      value,
      "mep",
      "Review services coordination",
    );
    expect(
      checkPlanStageReadiness(plan, plan.stages[0].id, value).reasons,
    ).toContain("Stage requires explicit approval");
    expect(() => planStageToProposal(plan, plan.stages[0].id, value)).toThrow(
      /explicit approval/,
    );
    value.updatedAt = "revision-8";
    expect(() => approvePlanStage(plan, plan.stages[0].id, value)).toThrow(
      /Stale/,
    );
  });

  it("rejects tampered evidence, dependencies, tools, and unbounded goals", () => {
    const value = project();
    const unavailableEvidence = createLocalSpecialistPlan(
      value,
      "cost",
      "Review cost basis",
    );
    unavailableEvidence.stages[0].evidenceIds = ["invented-evidence"];
    expect(() => parseAiPlan(unavailableEvidence, value)).toThrow(
      /unavailable/,
    );

    const forwardDependency = createLocalSpecialistPlan(
      value,
      "sequencing",
      "Review sequence",
    );
    forwardDependency.stages[0].dependencies = [forwardDependency.stages[1].id];
    expect(() => parseAiPlan(forwardDependency, value)).toThrow(/acyclic/);

    const disallowed = createLocalSpecialistPlan(
      value,
      "envelope",
      "Review envelope",
    ) as unknown as { stages: Array<Record<string, unknown>> };
    disallowed.stages[0].expectedToolTypes = ["execute_code"];
    expect(() => parseAiPlan(disallowed, value)).toThrow(
      /invalid or disallowed/,
    );
    expect(() =>
      createLocalSpecialistPlan(value, "architecture", "x".repeat(501)),
    ).toThrow(/bounded goal/);
  });

  it("hands off only an explicitly approved annotation proposal", () => {
    const value = project();
    let plan = createLocalSpecialistPlan(
      value,
      "structure",
      "Review structural concept",
    );
    plan = approvePlanStage(plan, plan.stages[0].id, value);
    const prepared = planStageToProposal(plan, plan.stages[0].id, value);
    expect(prepared.transaction).toMatchObject({
      expectedUpdatedAt: value.updatedAt,
      source: "ai",
    });
    expect(prepared.impact).toMatchObject({ valid: true });
    expect(prepared.impact.created).toHaveLength(1);
    expect(value.annotations).toHaveLength(0);
  });
});
