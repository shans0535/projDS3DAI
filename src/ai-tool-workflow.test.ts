import { describe, expect, it, vi } from "vitest";
import {
  applyToolWorkflow,
  checkpointToolWorkflow,
  createToolWorkflow,
  undoToolWorkflow,
  verifyToolWorkflow,
} from "./ai-tool-workflow";
const adapter = {
  apply: vi.fn(() => ({ revision: "r2", receipt: { undo: "u" } })),
  undo: vi.fn(() => ({ revision: "r3" })),
};
describe("deterministic tool workflows", () => {
  it("checkpoints then atomically applies and undoes with audit integrity", () => {
    let state = createToolWorkflow({
      id: "w",
      projectId: "p",
      revision: "r1",
      budget: 2,
      steps: [
        { id: "a", operation: { x: 1 } },
        { id: "b", operation: { x: 2 } },
      ],
    });
    state = checkpointToolWorkflow(state, "r1");
    state = checkpointToolWorkflow(state, "r1");
    state = applyToolWorkflow(state, "r1", adapter);
    state = undoToolWorkflow(state, "r2", adapter);
    expect(state.status).toBe("undone");
    expect(adapter.apply).toHaveBeenCalledTimes(1);
    expect(verifyToolWorkflow(state)).toBe(true);
  });
  it("rejects stale state, cancellation, excess budget and audit tampering", () => {
    const initial = createToolWorkflow({
      id: "w",
      projectId: "p",
      revision: "r1",
      budget: 1,
      steps: [{ id: "a", operation: {} }],
    });
    expect(checkpointToolWorkflow(initial, "r9").status).toBe("rejected");
    const controller = new AbortController();
    controller.abort();
    expect(
      checkpointToolWorkflow(initial, "r1", controller.signal).status,
    ).toBe("cancelled");
    expect(() =>
      createToolWorkflow({
        id: "x",
        projectId: "p",
        revision: "r",
        budget: 1,
        steps: [
          { id: "1", operation: {} },
          { id: "2", operation: {} },
        ],
      }),
    ).toThrow(/budget/);
    const altered = checkpointToolWorkflow(initial, "r1");
    altered.audit[0].detail = "tampered";
    expect(verifyToolWorkflow(altered)).toBe(false);
  });
});
