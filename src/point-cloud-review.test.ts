import { describe, expect, it } from "vitest";
import { parsePointCloud } from "./point-cloud";
import { sha256CanonicalSync } from "./deterministic-hash";
import {
  applyPointCloudSemanticPreview,
  applySurveyRegistration,
  previewPointCloudSemantics,
  previewSurveyRegistration,
} from "./point-cloud-review";

const cloud = (id: string, rows: string) => {
  const dataset = parsePointCloud(rows, `${id}.xyz`);
  dataset.id = id;
  dataset.importedAt = "2026-01-01T00:00:00.000Z";
  return dataset;
};

describe("point-cloud review proposals", () => {
  it("creates deterministic stable semantic segments and persists reviewed provenance", () => {
    const dataset = cloud("scan", "0 0 0\n1 0 0\n0 1 1\n1 2 1\n0 4 2\n1 5 2");
    const first = previewPointCloudSemantics(dataset);
    expect(previewPointCloudSemantics(dataset)).toEqual(first);
    expect(new Set(first.segments.map(({ id }) => id)).size).toBe(
      first.segments.length,
    );
    expect(
      applyPointCloudSemanticPreview(dataset, first).semanticClassification,
    ).toMatchObject({
      proposalHash: first.proposalHash,
      qualification: "reviewed-proposal-not-certified",
    });
  });

  it("rejects stale, tampered, and duplicate semantic identities", () => {
    const dataset = cloud("scan", "0 0 0\n1 0 0\n0 1 1\n1 2 1");
    const preview = previewPointCloudSemantics(dataset);
    expect(() =>
      applyPointCloudSemanticPreview(
        { ...dataset, translation: [1, 0, 0] },
        preview,
      ),
    ).toThrow(/stale/);
    expect(() =>
      applyPointCloudSemanticPreview(dataset, { ...preview, sampleCount: 999 }),
    ).toThrow(/tamper/);
    const inconsistent = structuredClone(preview);
    inconsistent.sampleCount -= 1;
    const { proposalHash: _proposalHash, ...inconsistentInput } = inconsistent;
    inconsistent.proposalHash = sha256CanonicalSync(inconsistentInput);
    expect(() => applyPointCloudSemanticPreview(dataset, inconsistent)).toThrow(
      /sample count/,
    );
    const duplicate = structuredClone(preview);
    duplicate.segments[0].pointIndices.push(
      duplicate.segments[0].pointIndices[0],
    );
    duplicate.proposalHash = preview.proposalHash;
    expect(() => applyPointCloudSemanticPreview(dataset, duplicate)).toThrow(
      /tamper/,
    );
  });

  it("binds survey registration to project and dataset revisions and qualification gates", () => {
    const source = cloud("source", "0 0 0\n2 1 0\n0 2 3\n4 0 1\n1 3 5");
    const target = cloud(
      "target",
      "0.1 0.2 -0.1\n2.1 1.2 -0.1\n0.1 2.2 2.9\n4.1 0.2 0.9\n1.1 3.2 4.9",
    );
    const preview = previewSurveyRegistration("revision-a", source, target, {
      trimFraction: 1,
      maxCorrespondenceDistance: 2,
    });
    expect(preview.qualification.status).toBe("review-required");
    expect(
      applySurveyRegistration("revision-a", source, target, preview)
        .registration?.source,
    ).toContain(preview.id);
    expect(() =>
      applySurveyRegistration("revision-b", source, target, preview),
    ).toThrow(/stale/);
    expect(() =>
      applySurveyRegistration("revision-a", source, target, {
        ...preview,
        proposalHash: "0".repeat(64),
      }),
    ).toThrow(/tamper/);
    expect(() =>
      previewSurveyRegistration(
        "revision-a",
        source,
        target,
        {},
        { minimumConfidence: 0.1 },
      ),
    ).toThrow(/strict limits/);
  });
});
