import { describe, expect, it } from "vitest";
import { createInitialProject } from "./initial-project";
import { createDesignReviewProposal, runDesignReview } from "./design-review";
import { applyModelTransaction } from "./model-command";

const withClimate = () => {
  const project = createInitialProject();
  project.site = {
    ...(project.site ?? {
      location: {
        latitude: 51.5,
        longitude: 0,
        elevation: 0,
        trueNorth: 0,
        timeZone: "UTC",
      },
      terrainPoints: [],
    }),
    analysisInstant: "2026-03-20T12:00:00.000Z",
    climateSummary: {
      sourceName: "fixture.epw",
      locationName: "Fixture",
      recordCount: 8760,
      dryBulbMean: 10,
      dryBulbMinimum: -5,
      dryBulbMaximum: 28,
      relativeHumidityMean: 60,
      globalHorizontalRadiation: 900000,
      directNormalRadiation: 700000,
      diffuseHorizontalRadiation: 300000,
      heatingDegreeHours: 50000,
      coolingDegreeHours: 5000,
    },
  };
  return project;
};

describe("deterministic design review", () => {
  it("returns stable, revision-bound findings without mutating the project", () => {
    const project = withClimate();
    project.openings.find(({ type }) => type === "door")!.width = 0.75;
    const before = JSON.stringify(project);
    const first = runDesignReview(project, { maxFindings: 200 });
    const second = runDesignReview(project, { maxFindings: 200 });
    expect(first).toEqual(second);
    expect(JSON.stringify(project)).toBe(before);
    expect(first.localOnly).toBe(true);
    expect(first.disclaimer).toContain("not a code-compliance");
    expect(
      first.findings.find(({ domain }) => domain === "accessibility"),
    ).toMatchObject({
      modelRevision: project.updatedAt,
      confidence: 0.9,
      evidenceEntityIds: [expect.any(String)],
    });
  });

  it("aggregates diagnostics and only runs climate analysis when climate exists", () => {
    const project = createInitialProject();
    project.sheets[0].number = "";
    let review = runDesignReview(project, { maxFindings: 200 });
    expect(
      review.findings.some(
        ({ domain, id }) =>
          domain === "documentation" && id.includes("sheet-number-blank"),
      ),
    ).toBe(true);
    expect(
      review.findings.some(
        ({ domain }) => domain === "energy" || domain === "daylight",
      ),
    ).toBe(false);
    project.site = withClimate().site;
    for (const room of project.rooms) room.area = 0;
    review = runDesignReview(project, { maxFindings: 200 });
    expect(review.findings.some(({ domain }) => domain === "energy")).toBe(
      true,
    );
  });

  it("bounds and filters results", () => {
    const project = createInitialProject();
    for (const door of project.openings.filter(({ type }) => type === "door"))
      door.width = 0.5;
    const review = runDesignReview(project, {
      domains: ["accessibility"],
      severities: ["warning"],
      maxFindings: 1,
    });
    expect(review.findings).toHaveLength(1);
    expect(review.findings[0]).toMatchObject({
      domain: "accessibility",
      severity: "warning",
    });
    expect(review.truncated).toBe(review.totalBeforeLimit > 1);
  });

  it("fails closed on malformed project data", () => {
    const project = createInitialProject();
    (project as unknown as { walls: unknown }).walls = null;
    const review = runDesignReview(project);
    expect(review.findings).toEqual([
      expect.objectContaining({ domain: "data-safety", severity: "error" }),
    ]);
  });

  it("creates only a validated revision-bound safe proposal", () => {
    const project = createInitialProject();
    project.walls[0].name = " ";
    const finding = runDesignReview(project, {
      domains: ["bim-data"],
      maxFindings: 200,
    }).findings.find(({ id }) => id.includes("blank-name"))!;
    const proposal = createDesignReviewProposal(project, finding)!;
    expect(proposal.impact).toMatchObject({
      valid: true,
      changed: [`Reviewed ${project.walls[0].id}`],
    });
    expect(proposal.transaction).toMatchObject({
      expectedUpdatedAt: project.updatedAt,
      source: "ai",
      commands: [{ type: "update_entity", entityId: project.walls[0].id }],
    });
    expect(
      applyModelTransaction(
        { ...project, updatedAt: "new-revision" },
        proposal.transaction,
      ),
    ).toMatchObject({ ok: false });
    expect(
      createDesignReviewProposal(project, {
        ...finding,
        domain: "accessibility",
      }),
    ).toBeNull();
  });

  it("creates a deterministic bounded door-width proposal", () => {
    const project = createInitialProject();
    const door = project.openings.find(({ type }) => type === "door")!;
    door.width = 0.75;
    const finding = runDesignReview(project, { domains: ["accessibility"] })
      .findings[0];
    expect(finding.advisoryOnly).toBe(false);
    const proposal = createDesignReviewProposal(project, finding)!;
    expect(proposal.transaction).toMatchObject({
      expectedUpdatedAt: project.updatedAt,
      commands: [
        { type: "update_entity", entityId: door.id, patch: { width: 0.9 } },
      ],
    });
    expect(proposal.impact).toMatchObject({
      valid: true,
      changed: [door.name],
    });
  });
});
