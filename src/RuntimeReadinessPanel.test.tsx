// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { RuntimeReadinessPanel } from "./RuntimeReadinessPanel";
import { RUNTIME_CAPABILITIES } from "./runtime-readiness";

afterEach(cleanup);

const assessedAt = "2026-10-26T10:45:00.000Z";
const probeBundle = {
  assessedAt,
  probes: RUNTIME_CAPABILITIES.map((capability) => ({
    capability,
    adapter: `${capability}-adapter`,
    version: "1.0.0",
    license:
      capability === "dwg-adapter"
        ? { kind: "commercial", status: "valid", identifier: "seat-1" }
        : {
            kind: "open-source",
            status: "valid",
            identifier: "SPDX:Apache-2.0",
          },
    availability: "available",
    latencyMs: 25,
    observedAt: "2026-10-26T10:44:30.000Z",
    provenance: {
      source: "local-runtime-probe",
      method: "bounded-smoke-test",
      collectedAt: "2026-10-26T10:44:30.000Z",
      evidenceSha256: "a".repeat(64),
    },
  })),
};

describe("RuntimeReadinessPanel", () => {
  it("assesses and displays a verified local runtime bundle", () => {
    render(<RuntimeReadinessPanel />);
    fireEvent.change(screen.getByLabelText("Runtime probe bundle (JSON)"), {
      target: { value: JSON.stringify(probeBundle) },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Assess runtime bundle" }),
    );
    expect(screen.getByRole("status").textContent).toMatch(
      /verified as healthy/i,
    );
    expect(screen.getByText("luxcore-rendering")).toBeTruthy();
    expect(screen.getByText("ai-workflow")).toBeTruthy();
  });

  it("fails closed for malformed probe input", () => {
    render(<RuntimeReadinessPanel />);
    fireEvent.change(screen.getByLabelText("Runtime probe bundle (JSON)"), {
      target: { value: "{}" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Assess runtime bundle" }),
    );
    expect(screen.getByRole("status").textContent).toMatch(/missing fields/i);
  });
});
