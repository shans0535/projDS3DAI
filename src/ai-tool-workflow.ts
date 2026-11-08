import { sha256CanonicalSync } from "./deterministic-hash";

export type WorkflowStep = { id: string; operation: unknown };
export type WorkflowAuditEvent = {
  index: number;
  event:
    "started" | "checkpoint" | "applied" | "undone" | "cancelled" | "rejected";
  stepId?: string;
  revision: string;
  detail: string;
  previousHash: string;
  hash: string;
};
export type WorkflowState = {
  schemaVersion: 1;
  id: string;
  projectId: string;
  baseRevision: string;
  revision: string;
  status: "ready" | "running" | "applied" | "undone" | "cancelled" | "rejected";
  steps: WorkflowStep[];
  nextStep: number;
  budget: number;
  used: number;
  receipt?: unknown;
  audit: WorkflowAuditEvent[];
};
export type WorkflowAdapter = {
  apply(input: {
    projectId: string;
    expectedRevision: string;
    operations: unknown[];
  }): { revision: string; receipt: unknown };
  undo(input: {
    projectId: string;
    expectedRevision: string;
    receipt: unknown;
  }): { revision: string };
};
const ZERO = "0".repeat(64);
const event = (
  state: WorkflowState,
  value: Omit<WorkflowAuditEvent, "index" | "previousHash" | "hash">,
) => {
  const base = {
    index: state.audit.length,
    ...value,
    previousHash: state.audit[state.audit.length - 1]?.hash ?? ZERO,
  };
  state.audit.push({ ...base, hash: sha256CanonicalSync(base) });
};
export function createToolWorkflow(input: {
  id: string;
  projectId: string;
  revision: string;
  steps: WorkflowStep[];
  budget: number;
}): WorkflowState {
  if (
    !input.id ||
    !input.projectId ||
    !input.revision ||
    !Number.isSafeInteger(input.budget) ||
    input.budget < 1 ||
    input.steps.length < 1 ||
    input.steps.length > 64 ||
    new Set(input.steps.map(({ id }) => id)).size !== input.steps.length
  )
    throw new Error("Workflow definition is invalid or unbounded");
  if (input.steps.length > input.budget)
    throw new Error("Workflow exceeds operation budget");
  return {
    schemaVersion: 1,
    ...structuredClone(input),
    baseRevision: input.revision,
    status: "ready",
    nextStep: 0,
    used: 0,
    audit: [],
  };
}
export function checkpointToolWorkflow(
  source: WorkflowState,
  currentRevision: string,
  signal?: AbortSignal,
): WorkflowState {
  const state = structuredClone(source);
  if (state.status !== "ready" && state.status !== "running")
    throw new Error("Workflow cannot checkpoint in its current state");
  if (signal?.aborted) {
    state.status = "cancelled";
    event(state, {
      event: "cancelled",
      revision: currentRevision,
      detail: "Cancellation requested",
    });
    return state;
  }
  if (currentRevision !== state.revision) {
    state.status = "rejected";
    event(state, {
      event: "rejected",
      revision: currentRevision,
      detail: "Stale project revision",
    });
    return state;
  }
  if (state.used >= state.budget)
    throw new Error("Workflow operation budget exhausted");
  state.status = "running";
  const step = state.steps[state.nextStep];
  if (!step) return state;
  state.used++;
  state.nextStep++;
  event(state, {
    event: state.nextStep === 1 ? "started" : "checkpoint",
    stepId: step.id,
    revision: currentRevision,
    detail: `Prepared ${step.id}`,
  });
  return state;
}
export function applyToolWorkflow(
  source: WorkflowState,
  currentRevision: string,
  adapter: WorkflowAdapter,
): WorkflowState {
  const state = structuredClone(source);
  if (state.status !== "running" || state.nextStep !== state.steps.length)
    throw new Error("Workflow is not fully checkpointed");
  if (currentRevision !== state.revision) {
    state.status = "rejected";
    event(state, {
      event: "rejected",
      revision: currentRevision,
      detail: "Stale project revision",
    });
    return state;
  }
  const result = adapter.apply({
    projectId: state.projectId,
    expectedRevision: state.revision,
    operations: state.steps.map(({ operation }) => structuredClone(operation)),
  });
  state.revision = result.revision;
  state.receipt = structuredClone(result.receipt);
  state.status = "applied";
  event(state, {
    event: "applied",
    revision: result.revision,
    detail: "Atomic operation batch applied",
  });
  return state;
}
export function undoToolWorkflow(
  source: WorkflowState,
  currentRevision: string,
  adapter: WorkflowAdapter,
): WorkflowState {
  const state = structuredClone(source);
  if (state.status !== "applied" || state.receipt === undefined)
    throw new Error("Workflow has no applied receipt to undo");
  if (currentRevision !== state.revision) {
    state.status = "rejected";
    event(state, {
      event: "rejected",
      revision: currentRevision,
      detail: "Stale project revision before undo",
    });
    return state;
  }
  const result = adapter.undo({
    projectId: state.projectId,
    expectedRevision: state.revision,
    receipt: structuredClone(state.receipt),
  });
  state.revision = result.revision;
  state.status = "undone";
  event(state, {
    event: "undone",
    revision: result.revision,
    detail: "Atomic operation batch undone",
  });
  return state;
}
export function verifyToolWorkflow(state: WorkflowState) {
  let previous = ZERO;
  for (let index = 0; index < state.audit.length; index++) {
    const item = state.audit[index];
    const { hash, ...base } = item;
    if (
      item.index !== index ||
      item.previousHash !== previous ||
      hash !== sha256CanonicalSync(base)
    )
      return false;
    previous = hash;
  }
  return true;
}
