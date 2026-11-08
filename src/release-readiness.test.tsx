// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ReleaseReadinessPanel } from "./ReleaseReadinessPanel";
import {
  RELEASE_GATES,
  createReleaseReadiness,
  exportReleaseReadinessReport,
  gateStatus,
  importReleaseEvidence,
  removeReleaseEvidence,
  revokeReleaseEvidence,
} from "./release-readiness";

afterEach(cleanup);
const NOW = "2026-10-26T09:00:00.000Z";
const reader = { read: vi.fn(async (file: File) => file.arrayBuffer()) };

describe("release readiness", () => {
  it("renders every external gate in its release group", () => {
    render(
      <ReleaseReadinessPanel
        projectId="p1"
        projectRevision="r1"
        now={() => NOW}
      />,
    );
    for (const group of [...new Set(RELEASE_GATES.map(({ group }) => group))])
      expect(screen.getByRole("heading", { name: group })).toBeTruthy();
    for (const gate of RELEASE_GATES)
      expect(
        screen.getByRole("button", { name: new RegExp(gate.title, "i") }),
      ).toBeTruthy();
    expect(
      screen.getByLabelText(`0 of ${RELEASE_GATES.length} gates passed`),
    ).toBeTruthy();
  });

  it("imports injected local bytes, exposes provenance, and revokes immutably", async () => {
    render(
      <ReleaseReadinessPanel
        projectId="p1"
        projectRevision="r1"
        evidenceReader={reader}
        now={() => NOW}
      />,
    );
    const input = screen.getByLabelText("Local evidence file");
    fireEvent.change(input, {
      target: {
        files: [
          new File(["qualified"], "review.json", { type: "application/json" }),
        ],
      },
    });
    fireEvent.change(screen.getByLabelText("Reviewer"), {
      target: { value: "Release board" },
    });
    fireEvent.change(screen.getByLabelText("Source / provenance"), {
      target: { value: "Independent report R-42" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Hash & review evidence" }),
    );
    await waitFor(() => expect(screen.getByText("review.json")).toBeTruthy());
    expect(screen.getByText("Independent report R-42")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Blocker / revocation detail"), {
      target: { value: "Issuer withdrew report" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Revoke evidence" }));
    expect(
      screen.getAllByText("Issuer withdrew report").length,
    ).toBeGreaterThan(0);
    expect(
      screen.getByRole("button", { name: "Remove evidence" }),
    ).toBeDisabled();
  });

  it("exports deterministic machine-readable status and preserves revoked evidence", async () => {
    let state = createReleaseReadiness("project", "revision");
    state = await importReleaseEvidence({
      state,
      gateId: RELEASE_GATES[0].id,
      file: new File(["abc"], "proof.pdf", { type: "application/pdf" }),
      reader,
      reviewer: "Board",
      provenance: "Audit A",
      now: NOW,
    });
    expect(gateStatus(state.decisions[0], NOW)).toBe("pass");
    expect(() =>
      removeReleaseEvidence(
        revokeReleaseEvidence(state, RELEASE_GATES[0].id, "superseded", NOW),
        RELEASE_GATES[0].id,
      ),
    ).toThrow(/retained/);
    const first = exportReleaseReadinessReport(state, NOW);
    expect(exportReleaseReadinessReport(state, NOW)).toBe(first);
    expect(JSON.parse(first)).toMatchObject({
      kind: "formai.release-readiness",
      qualified: false,
      project: { id: "project", revision: "revision" },
    });
  });

  it("exports through the injected boundary without network access", () => {
    const onExport = vi.fn();
    render(
      <ReleaseReadinessPanel
        projectId="p1"
        projectRevision="r1"
        now={() => NOW}
        onExport={onExport}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Export readiness report" }),
    );
    expect(onExport).toHaveBeenCalledWith(
      "release-readiness-p1.json",
      expect.stringContaining('"formai.release-readiness"'),
    );
  });
});
