import { describe, expect, it } from "vitest";
import {
  approveEvidence,
  createConstructionQualification,
  evaluateConstructionQualification,
  loadConstructionQualification,
  rejectEvidence,
  reviewEvidence,
  revokeEvidence,
  saveConstructionQualification,
  submitEvidence,
  REQUIRED_CONSTRUCTION_EVIDENCE,
} from "./construction-qualification";
import { createSupertallProject } from "./supertall-generator";

describe("construction qualification release gate", () => {
  it("fails closed for generated models without professional evidence", () => {
    const project = createSupertallProject();
    const qualification = createConstructionQualification(project);
    const result = evaluateConstructionQualification(project, qualification);
    expect(result.qualified).toBe(false);
    expect(result.approvedEvidence).toBe(0);
    expect(result.blockers.length).toBeGreaterThan(
      REQUIRED_CONSTRUCTION_EVIDENCE.length,
    );
  });

  it("requires complete traceable approval metadata", () => {
    const project = createSupertallProject();
    let qualification = createConstructionQualification(project);
    qualification = {
      ...qualification,
      jurisdiction: "Dubai, UAE",
      codeEdition: "Approved project code basis",
      intendedUse: "construction",
      issues: [],
    };
    for (const evidence of REQUIRED_CONSTRUCTION_EVIDENCE)
      qualification = approveEvidence(qualification, evidence.id, {
        reference: `CDE://${evidence.id}/R1`,
        approvedBy: `Licensed reviewer · ${evidence.discipline}`,
        approvedAt: "2026-10-25T00:00:00.000Z",
        checksum: evidence.id
          .replace(/[^a-f0-9]/g, "a")
          .padEnd(64, "a")
          .slice(0, 64),
      });
    const result = evaluateConstructionQualification(project, qualification);
    expect(result.qualified).toBe(true);
    expect(result.score).toBe(100);
    expect(result.blockers).toEqual([]);
  });

  it("persists, restores and revokes traceable evidence", () => {
    const project = createSupertallProject();
    let qualification = createConstructionQualification(project);
    qualification = approveEvidence(qualification, "survey-control", {
      reference: "CDE://survey/R1",
      approvedBy: "Registered surveyor",
      approvedAt: "2026-10-25T00:00:00.000Z",
      checksum: "a".repeat(64),
    });
    const records = new Map<string, string>();
    const storage = {
      setItem: (key: string, value: string) => records.set(key, value),
      getItem: (key: string) => records.get(key) ?? null,
    };
    saveConstructionQualification(storage, qualification);
    const restored = loadConstructionQualification(storage, project);
    expect(
      restored.evidence.find((item) => item.id === "survey-control")?.status,
    ).toBe("approved");
    const revoked = revokeEvidence(restored, "survey-control");
    const revokedSurvey = revoked.evidence.find(
      (item) => item.id === "survey-control",
    );
    expect(revokedSurvey?.status).toBe("revoked");
    expect(revokedSurvey?.reference).toBe("CDE://survey/R1");
    expect(revoked.auditEvents.map(({ type }) => type)).toEqual([
      "submitted",
      "approved",
      "revoked",
    ]);
  });

  it("binds review decisions to immutable evidence and project revisions", () => {
    const project = createSupertallProject();
    let qualification = createConstructionQualification(project);
    qualification = submitEvidence(qualification, "survey-control", {
      projectRevision: project.updatedAt,
      reference: "CDE://survey/R2",
      artifactSha256: "b".repeat(64),
      submittedBy: "Uploader",
      submittedAt: "2026-10-25T00:00:00.000Z",
    });
    const record = qualification.evidence.find(
      ({ id }) => id === "survey-control",
    )!;
    expect(() =>
      reviewEvidence(qualification, record.id, {
        decision: "approved",
        reviewer: "Reviewer",
        reviewedAt: "2026-10-25T01:00:00.000Z",
        evidenceRevision: record.revision + 1,
        evidenceRecordSha256: record.recordSha256!,
        projectRevision: record.projectRevision,
        reason: "Reviewed",
      }),
    ).toThrow("stale evidence revision");
    qualification = rejectEvidence(qualification, record.id, {
      reviewer: "Reviewer",
      reviewedAt: "2026-10-25T01:00:00.000Z",
      evidenceRevision: record.revision,
      evidenceRecordSha256: record.recordSha256!,
      projectRevision: record.projectRevision,
      reason: "Document is incomplete",
    });
    expect(
      qualification.evidence.find(({ id }) => id === record.id)?.status,
    ).toBe("rejected");
    expect(() =>
      reviewEvidence(qualification, record.id, {
        decision: "approved",
        reviewer: "Other reviewer",
        reviewedAt: "2026-10-25T02:00:00.000Z",
        evidenceRevision: record.revision,
        evidenceRecordSha256: record.recordSha256!,
        projectRevision: record.projectRevision,
        reason: "Override",
      }),
    ).toThrow("no longer awaiting review");
  });

  it("fails closed when durable audit or evidence hashes are tampered", () => {
    const project = createSupertallProject();
    const qualification = approveEvidence(
      createConstructionQualification(project),
      "survey-control",
      {
        reference: "CDE://survey/R1",
        approvedBy: "Reviewer",
        approvedAt: "2026-10-25T00:00:00.000Z",
        checksum: "c".repeat(64),
      },
    );
    const records = new Map<string, string>();
    const storage = {
      setItem: (key: string, value: string) => records.set(key, value),
      getItem: (key: string) => records.get(key) ?? null,
    };
    saveConstructionQualification(storage, qualification);
    const key = `formai:construction-qualification:${project.id}`;
    const tampered = JSON.parse(records.get(key)!);
    tampered.auditEvents[0].actor = "Attacker";
    records.set(key, JSON.stringify(tampered));
    expect(loadConstructionQualification(storage, project).auditEvents).toEqual(
      [],
    );
  });

  it("rejects evidence bound to another project", () => {
    const project = createSupertallProject();
    const qualification = createConstructionQualification(
      createSupertallProject(),
    );
    expect(
      evaluateConstructionQualification(project, qualification).blockers,
    ).toContain("Qualification belongs to a different project revision family");
  });
});
