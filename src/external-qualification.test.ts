import { describe, expect, it } from "vitest";
import {
  EXTERNAL_BUNDLE_SCHEMA,
  EXTERNAL_EVIDENCE_KINDS,
  appendExternalAudit,
  evaluateQualificationReadiness,
  exportExternalEvidenceBundle,
  importExternalEvidenceBundle,
  qualificationSha256,
  sealExternalEvidence,
  type ExternalEvidenceBundle,
  type ExternalEvidenceKind,
  type QualificationBinding,
} from "./external-qualification";

const binding: QualificationBinding = {
  projectId: "project-a",
  productId: "formai-studio",
  releaseId: "release-2026.10",
  version: "1.2.3",
};
const issued = "2026-10-01T00:00:00.000Z";
const evaluated = "2026-10-26T00:00:00.000Z";

async function record(
  kind: ExternalEvidenceKind,
  evidenceId: string = kind,
  overrides: Record<string, unknown> = {},
) {
  const artifactBytes = new TextEncoder().encode(`${kind}-artifact`);
  return sealExternalEvidence({
    evidenceId,
    kind,
    binding,
    issuer: "Independent Qualification Lab",
    reviewer: "Qualified Reviewer",
    issuedAt: issued,
    expiresAt: "2027-10-01T00:00:00.000Z",
    artifact: {
      name: `${kind}.json`,
      mediaType: "application/json",
      byteLength: artifactBytes.byteLength,
      sha256: await qualificationSha256(artifactBytes),
    },
    provenance: [
      {
        sourceUri: `urn:qualification:${kind}`,
        collectedBy: "Evidence Officer",
        collectedAt: issued,
        method: "independent-review",
      },
    ],
    gateIds: [`gate:${kind}`],
    lifecycle: "active",
    integrity: { method: "sha256" },
    ...overrides,
  } as Parameters<typeof sealExternalEvidence>[0]);
}

async function bundle(
  records: Awaited<ReturnType<typeof record>>[],
): Promise<ExternalEvidenceBundle> {
  let audit: ExternalEvidenceBundle["audit"] = [];
  for (const item of records) {
    audit = await appendExternalAudit(audit, {
      eventId: `event:${item.evidenceId}`,
      occurredAt: issued,
      actor: "Evidence Officer",
      action: "imported",
      evidenceId: item.evidenceId,
      detail: "Imported verified external evidence",
    });
  }
  return { schema: EXTERNAL_BUNDLE_SCHEMA, binding, records, audit };
}

describe("external qualification evidence", () => {
  it("covers every external category and evaluates gates deterministically", async () => {
    const records = await Promise.all(
      EXTERNAL_EVIDENCE_KINDS.map((kind) => record(kind)),
    );
    const evidence = await bundle(records);
    const gates = [...EXTERNAL_EVIDENCE_KINDS]
      .reverse()
      .map((kind) => ({ gateId: `gate:${kind}`, kind, required: true }));
    const first = await evaluateQualificationReadiness(
      evidence,
      gates,
      evaluated,
    );
    const second = await evaluateQualificationReadiness(
      evidence,
      gates,
      evaluated,
    );
    expect(first).toEqual(second);
    expect(first.ready).toBe(true);
    expect(first.gates.map(({ gateId }) => gateId)).toEqual(
      [...first.gates.map(({ gateId }) => gateId)].sort(),
    );
  });

  it("rejects tampered record and audit hashes on import", async () => {
    const evidence = await bundle([await record("security-audit")]);
    const tamperedRecord = structuredClone(evidence);
    tamperedRecord.records[0].reviewer = "Attacker";
    await expect(
      importExternalEvidenceBundle(
        exportExternalEvidenceBundle(tamperedRecord),
      ),
    ).rejects.toThrow("record hash mismatch");

    const tamperedAudit = structuredClone(evidence);
    tamperedAudit.audit[0].detail = "rewritten history";
    await expect(
      importExternalEvidenceBundle(exportExternalEvidenceBundle(tamperedAudit)),
    ).rejects.toThrow("append-only audit chain");
  });

  it("fails closed for expired, stale, revoked, superseded, and future evidence", async () => {
    const cases = [
      await record("security-audit", "expired", {
        expiresAt: "2026-10-20T00:00:00.000Z",
      }),
      await record("licensed-runtime", "stale", {
        issuedAt: "2025-01-01T00:00:00.000Z",
      }),
      await record("professional-approval", "revoked", {
        lifecycle: "revoked",
        revokedAt: "2026-10-20T00:00:00.000Z",
        revocationReason: "Withdrawn",
      }),
      await record("certification", "superseded", {
        lifecycle: "superseded",
        supersededBy: "replacement",
      }),
      await record("dataset-license", "future", {
        issuedAt: "2026-11-01T00:00:00.000Z",
        expiresAt: "2027-11-01T00:00:00.000Z",
      }),
    ];
    const decisions = await evaluateQualificationReadiness(
      await bundle(cases),
      [
        {
          gateId: "gate:security-audit",
          kind: "security-audit",
          required: true,
        },
        {
          gateId: "gate:licensed-runtime",
          kind: "licensed-runtime",
          required: true,
          maximumAgeDays: 30,
        },
        {
          gateId: "gate:professional-approval",
          kind: "professional-approval",
          required: true,
        },
        { gateId: "gate:certification", kind: "certification", required: true },
        {
          gateId: "gate:dataset-license",
          kind: "dataset-license",
          required: true,
        },
      ],
      evaluated,
    );
    expect(decisions.ready).toBe(false);
    expect(decisions.gates.flatMap(({ reasons }) => reasons).join(" ")).toMatch(
      /expired|stale|revoked|superseded|not-yet-issued/,
    );
  });

  it("requires a verifier for signed evidence and rejects bad signatures", async () => {
    const signed = await record("certification", "signed", {
      integrity: {
        method: "signature",
        algorithm: "ed25519",
        keyId: "key-1",
        signature: "A".repeat(43),
      },
    });
    const evidence = await bundle([signed]);
    await expect(
      importExternalEvidenceBundle(exportExternalEvidenceBundle(evidence)),
    ).rejects.toThrow("signature verification failed");
    await expect(
      importExternalEvidenceBundle(
        exportExternalEvidenceBundle(evidence),
        () => false,
      ),
    ).rejects.toThrow("signature verification failed");
    await expect(
      importExternalEvidenceBundle(
        exportExternalEvidenceBundle(evidence),
        () => true,
      ),
    ).resolves.toMatchObject({ records: [{ evidenceId: "signed" }] });
  });

  it("rejects unknown fields, binding mismatch, duplicate gates, and oversized imports", async () => {
    const evidence = await bundle([await record("backup-restore")]);
    const unknown = JSON.parse(
      new TextDecoder().decode(exportExternalEvidenceBundle(evidence)),
    );
    unknown.records[0].fabricated = true;
    await expect(
      importExternalEvidenceBundle(
        new TextEncoder().encode(JSON.stringify(unknown)),
      ),
    ).rejects.toThrow("unknown field");

    const mismatch = structuredClone(evidence);
    mismatch.binding.releaseId = "other-release";
    await expect(
      importExternalEvidenceBundle(exportExternalEvidenceBundle(mismatch)),
    ).rejects.toThrow("mismatched evidence record");

    await expect(
      evaluateQualificationReadiness(
        evidence,
        [
          { gateId: "duplicate", kind: "backup-restore", required: true },
          { gateId: "duplicate", kind: "backup-restore", required: true },
        ],
        evaluated,
      ),
    ).rejects.toThrow("Invalid qualification gate");

    await expect(
      importExternalEvidenceBundle(new Uint8Array(8 * 1024 * 1024 + 1)),
    ).rejects.toThrow("import size");
  });
});
