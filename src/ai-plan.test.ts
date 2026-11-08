import { describe, expect, it } from "vitest";
import { createEmptyProject } from "./model";
import {
  approvePlanStage,
  cancelAiPlan,
  checkPlanStageReadiness,
  completePlanStage,
  createLocalArchitecturalPlan,
  parseAiPlan,
  planStageToProposal,
  summarizeAiPlan,
} from "./ai-plan";
import { applyModelTransaction } from "./model-command";

const project = () => {
  const value = createEmptyProject("Planning");
  value.id = "project-1";
  value.updatedAt = "revision-1";
  return value;
};

const rawPlan = (p = project()) =>
  createLocalArchitecturalPlan(p, "Add structural grid and columns");

describe("bounded architectural AI plans", () => {
  it("rejects malformed, oversized, cyclic, and disallowed plans", () => {
    const p = project();
    expect(() => parseAiPlan({}, p)).toThrow(/schema/);
    const oversized = rawPlan();
    oversized.goal = "x".repeat(100_000);
    expect(() => parseAiPlan(oversized, p)).toThrow(/serialized size/);
    const cyclic = rawPlan();
    cyclic.stages[0].dependencies = [cyclic.stages[1].id];
    expect(() => parseAiPlan(cyclic, p)).toThrow(/acyclic/);
    const disallowed = rawPlan() as unknown as {
      stages: Array<Record<string, unknown>>;
    };
    disallowed.stages[0].expectedToolTypes = ["execute_code"];
    expect(() => parseAiPlan(disallowed, p)).toThrow(/invalid or disallowed/);
  });

  it("fails closed for stale revisions, missing evidence, dependencies and cancellation", () => {
    const p = project();
    const plan = rawPlan(p);
    expect(
      checkPlanStageReadiness(plan, "structural-columns", p).reasons,
    ).toContain("Stage requires explicit approval");
    expect(() => approvePlanStage(plan, "structural-annotation", p)).toThrow(
      /dependencies/,
    );
    p.updatedAt = "revision-2";
    expect(() => approvePlanStage(plan, "structural-columns", p)).toThrow(
      /Stale/,
    );
    const cancelled = cancelAiPlan(plan, p);
    expect(cancelled.status).toBe("cancelled");
    expect(cancelled.audit[cancelled.audit.length - 1]?.event).toBe(
      "cancelled",
    );
    expect(
      checkPlanStageReadiness(cancelled, "structural-columns", p).ready,
    ).toBe(false);
  });

  it("executes one explicitly approved stage through proposal, apply and undo-compatible revision flow", () => {
    const p = project();
    let plan = approvePlanStage(rawPlan(p), "structural-columns", p);
    const prepared = planStageToProposal(plan, "structural-columns", p, [
      {
        id: "image-1",
        purpose: "reference",
        mediaType: "image/png",
        width: 20,
        height: 20,
        bytes: 80,
        sha256: "a".repeat(64),
        projectRevision: p.updatedAt,
      },
    ]);
    plan = prepared.plan;
    expect(prepared.impact).toMatchObject({
      valid: true,
      created: ["Column 1", "Column 2", "Column 3", "Column 4"],
    });
    expect(prepared.transaction.aiImageProvenance?.[0]).not.toHaveProperty(
      "dataBase64",
    );
    let sequence = 0;
    const result = applyModelTransaction(
      p,
      prepared.transaction,
      () => `test-${sequence++}`,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    result.project.updatedAt = "revision-2";
    plan = completePlanStage(
      plan,
      "structural-columns",
      "revision-1",
      "revision-2",
    );
    expect(plan.stages[0].status).toBe("completed");
    expect(() => approvePlanStage(plan, "structural-annotation", p)).toThrow(
      /Stale/,
    );
    const approvedSecond = approvePlanStage(
      plan,
      "structural-annotation",
      result.project,
    );
    expect(
      checkPlanStageReadiness(
        approvedSecond,
        "structural-annotation",
        result.project,
      ).ready,
    ).toBe(true);
    expect(plan.audit.map(({ event }) => event)).toEqual([
      "created",
      "stage_approved",
      "stage_proposed",
      "stage_completed",
    ]);
  });

  it("produces deterministic impact summaries and never mutates during planning", () => {
    const p = project();
    const before = structuredClone(p);
    const plan = createLocalArchitecturalPlan(p, "Add structural columns");
    expect(summarizeAiPlan(plan, p)).toEqual(summarizeAiPlan(plan, p));
    expect(p).toEqual(before);
  });

  it("creates a bounded room annotation plan", () => {
    const p = project();
    p.rooms.push({
      id: "room-1",
      signature: "room",
      name: "Office",
      boundary: [
        [0, 0, 0],
        [4, 0, 0],
        [4, 0, 4],
      ],
      area: 8,
      perimeter: 12,
      finish: "plaster",
      levelId: p.activeLevelId,
    });
    const plan = createLocalArchitecturalPlan(p, "Create room annotation set");
    expect(plan.stages[0]).toMatchObject({
      id: "annotate-rooms",
      expectedToolTypes: ["create_room_tag"],
    });
  });
});
