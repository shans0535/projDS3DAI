import { describe, expect, it } from "vitest";
import { createInitialProject } from "./initial-project";
import { resolveStartupProjects } from "./project-recovery";

const snapshot = (name: string, updatedAt: string) =>
  JSON.stringify({ ...createInitialProject(), name, updatedAt });

describe("project startup recovery", () => {
  it("returns saved and recovery projects independently", () => {
    const state = resolveStartupProjects(
      snapshot("Saved", "2026-01-01T00:00:00.000Z"),
      snapshot("Recovery", "2026-01-02T00:00:00.000Z"),
    );

    expect(state.saved?.name).toBe("Saved");
    expect(state.recovery?.name).toBe("Recovery");
    expect(state.errors).toEqual([]);
  });

  it("keeps a valid saved project when recovery is malformed", () => {
    const state = resolveStartupProjects(
      snapshot("Saved", "2026-01-01T00:00:00.000Z"),
      "{broken",
    );

    expect(state.saved?.name).toBe("Saved");
    expect(state.recovery).toBeNull();
    expect(state.errors[0]).toContain("Recovery project");
  });

  it("keeps a valid recovery when the saved project is invalid", () => {
    const state = resolveStartupProjects(
      "{}",
      snapshot("Recovery", "2026-01-02T00:00:00.000Z"),
    );

    expect(state.saved).toBeNull();
    expect(state.recovery?.name).toBe("Recovery");
    expect(state.errors[0]).toContain("Saved project");
  });
});
