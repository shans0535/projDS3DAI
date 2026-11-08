import type { PointCloudDataset, Vec3 } from "./model";
import { sha256CanonicalSync } from "./deterministic-hash";
import {
  applyPointCloudIcpPreview,
  pointCloudDatasetRevision,
  previewPointCloudIcp,
  type IcpOptions,
  type PointCloudIcpPreview,
} from "./point-cloud";

export const POINT_CLOUD_REVIEW_LIMITS = {
  semanticSamples: 4_096,
  semanticSegments: 256,
  minimumConfidence: 0.25,
  maximumRms: 1_000,
} as const;

export type PointSemanticClass =
  "ground-candidate" | "vertical-candidate" | "elevated-candidate";
export type PointCloudSemanticSegment = {
  id: string;
  classification: PointSemanticClass;
  pointIndices: number[];
  confidence: number;
};
export type PointCloudSemanticPreview = {
  id: string;
  algorithm: "deterministic-local-geometry-rules-v1";
  datasetId: string;
  datasetRevision: string;
  sampleCount: number;
  segments: PointCloudSemanticSegment[];
  proposalHash: string;
};
export type SurveyRegistrationPreview = {
  id: string;
  projectRevision: string;
  sourceDatasetId: string;
  targetDatasetId: string;
  icp: PointCloudIcpPreview;
  qualification: {
    status: "review-required" | "rejected";
    maximumRms: number;
    minimumConfidence: number;
    reasons: string[];
  };
  proposalHash: string;
};

export class PointCloudReviewError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PointCloudReviewError";
  }
}

const semanticHashInput = (
  preview:
    Omit<PointCloudSemanticPreview, "proposalHash"> | PointCloudSemanticPreview,
) => {
  const { proposalHash: _proposalHash, ...input } =
    preview as PointCloudSemanticPreview;
  return input;
};
const registrationHashInput = (
  preview:
    Omit<SurveyRegistrationPreview, "proposalHash"> | SurveyRegistrationPreview,
) => {
  const { proposalHash: _proposalHash, ...input } =
    preview as SurveyRegistrationPreview;
  return input;
};

const sampleIndices = (pointCount: number, limit: number) => {
  const count = Math.min(pointCount, limit);
  return Array.from({ length: count }, (_, index) =>
    Math.floor((index * pointCount) / count),
  );
};

export function previewPointCloudSemantics(
  dataset: PointCloudDataset,
): PointCloudSemanticPreview {
  if (
    !Number.isInteger(dataset.pointCount) ||
    dataset.pointCount < 3 ||
    dataset.positions.length !== dataset.pointCount * 3
  )
    throw new PointCloudReviewError(
      "Semantic review requires a valid bounded point cloud",
    );
  const indices = sampleIndices(
    dataset.pointCount,
    POINT_CLOUD_REVIEW_LIMITS.semanticSamples,
  );
  const elevations = indices
    .map((index) => dataset.positions[index * 3 + 1] + dataset.translation[1])
    .sort((a, b) => a - b);
  const low = elevations[Math.floor((elevations.length - 1) * 0.2)];
  const high = elevations[Math.floor((elevations.length - 1) * 0.8)];
  const span = Math.max(high - low, 1e-9);
  const groups = new Map<PointSemanticClass, number[]>();
  for (const index of indices) {
    const offset = index * 3;
    const point: Vec3 = [
      dataset.positions[offset],
      dataset.positions[offset + 1],
      dataset.positions[offset + 2],
    ];
    if (point.some((value) => !Number.isFinite(value)))
      throw new PointCloudReviewError(
        "Semantic review rejects non-finite coordinates",
      );
    const elevation = point[1] + dataset.translation[1];
    const classification: PointSemanticClass =
      elevation <= low + span * 0.15
        ? "ground-candidate"
        : elevation >= high - span * 0.15
          ? "elevated-candidate"
          : "vertical-candidate";
    const group = groups.get(classification) ?? [];
    group.push(index);
    groups.set(classification, group);
  }
  const datasetRevision = pointCloudDatasetRevision(dataset);
  const segments = [...groups.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([classification, pointIndices]) => ({
      id: `pc-segment-${sha256CanonicalSync({ datasetRevision, classification, pointIndices }).slice(0, 20)}`,
      classification,
      pointIndices,
      confidence: 0.5,
    }));
  if (segments.length > POINT_CLOUD_REVIEW_LIMITS.semanticSegments)
    throw new PointCloudReviewError("Semantic segment limit exceeded");
  const base = {
    id: `pc-semantic-${sha256CanonicalSync({ datasetRevision, indices }).slice(0, 20)}`,
    algorithm: "deterministic-local-geometry-rules-v1" as const,
    datasetId: dataset.id,
    datasetRevision,
    sampleCount: indices.length,
    segments,
  };
  return {
    ...base,
    proposalHash: sha256CanonicalSync(semanticHashInput(base)),
  };
}

export function applyPointCloudSemanticPreview(
  dataset: PointCloudDataset,
  preview: PointCloudSemanticPreview,
): PointCloudDataset {
  if (preview.proposalHash !== sha256CanonicalSync(semanticHashInput(preview)))
    throw new PointCloudReviewError(
      "Semantic proposal failed tamper verification",
    );
  if (
    preview.datasetId !== dataset.id ||
    preview.datasetRevision !== pointCloudDatasetRevision(dataset)
  )
    throw new PointCloudReviewError(
      "Semantic proposal is stale because the bound dataset changed",
    );
  if (
    preview.algorithm !== "deterministic-local-geometry-rules-v1" ||
    preview.sampleCount < 3 ||
    preview.sampleCount > POINT_CLOUD_REVIEW_LIMITS.semanticSamples ||
    preview.segments.length < 1 ||
    preview.segments.length > POINT_CLOUD_REVIEW_LIMITS.semanticSegments
  )
    throw new PointCloudReviewError(
      "Semantic proposal is outside strict limits",
    );
  const seen = new Set<number>();
  for (const segment of preview.segments) {
    if (
      !segment.id.trim() ||
      ![
        "ground-candidate",
        "vertical-candidate",
        "elevated-candidate",
      ].includes(segment.classification) ||
      !Number.isFinite(segment.confidence) ||
      segment.confidence < 0 ||
      segment.confidence > 1
    )
      throw new PointCloudReviewError(
        "Semantic proposal contains invalid segment metadata",
      );
    for (const index of segment.pointIndices) {
      if (
        !Number.isInteger(index) ||
        index < 0 ||
        index >= dataset.pointCount ||
        seen.has(index)
      )
        throw new PointCloudReviewError(
          "Semantic proposal contains invalid or duplicate point identity",
        );
      seen.add(index);
    }
  }
  if (seen.size !== preview.sampleCount)
    throw new PointCloudReviewError(
      "Semantic proposal sample count does not match stable point identities",
    );
  return {
    ...dataset,
    semanticClassification: {
      algorithm: preview.algorithm,
      datasetRevision: preview.datasetRevision,
      proposalHash: preview.proposalHash,
      reviewedAt: new Date(0).toISOString(),
      sampleCount: preview.sampleCount,
      segments: structuredClone(preview.segments),
      qualification: "reviewed-proposal-not-certified",
    },
  };
}

export function previewSurveyRegistration(
  projectRevision: string,
  source: PointCloudDataset,
  target: PointCloudDataset,
  options: IcpOptions = {},
  thresholds: { maximumRms?: number; minimumConfidence?: number } = {},
): SurveyRegistrationPreview {
  if (!projectRevision.trim())
    throw new PointCloudReviewError("Project revision is required");
  if (source.id === target.id)
    throw new PointCloudReviewError(
      "Survey registration requires distinct datasets",
    );
  const maximumRms = thresholds.maximumRms ?? 0.25;
  const minimumConfidence = thresholds.minimumConfidence ?? 0.5;
  if (
    !Number.isFinite(maximumRms) ||
    maximumRms <= 0 ||
    maximumRms > POINT_CLOUD_REVIEW_LIMITS.maximumRms ||
    !Number.isFinite(minimumConfidence) ||
    minimumConfidence < POINT_CLOUD_REVIEW_LIMITS.minimumConfidence ||
    minimumConfidence > 1
  )
    throw new PointCloudReviewError(
      "Survey qualification thresholds are outside strict limits",
    );
  const icp = previewPointCloudIcp(source, target, options);
  const rms =
    icp.rmsHistory[icp.rmsHistory.length - 1] ?? Number.POSITIVE_INFINITY;
  const reasons = [
    ...(!icp.converged ? [`ICP state is ${icp.state}`] : []),
    ...(rms > maximumRms ? [`RMS ${rms} exceeds ${maximumRms}`] : []),
    ...(icp.confidence < minimumConfidence
      ? [`Confidence ${icp.confidence} is below ${minimumConfidence}`]
      : []),
  ];
  const base = {
    id: `pc-registration-${sha256CanonicalSync({ projectRevision, source: icp.sourceRevision, target: icp.targetRevision, maximumRms, minimumConfidence }).slice(0, 20)}`,
    projectRevision,
    sourceDatasetId: source.id,
    targetDatasetId: target.id,
    icp,
    qualification: {
      status: reasons.length
        ? ("rejected" as const)
        : ("review-required" as const),
      maximumRms,
      minimumConfidence,
      reasons,
    },
  };
  return {
    ...base,
    proposalHash: sha256CanonicalSync(registrationHashInput(base)),
  };
}

export function applySurveyRegistration(
  projectRevision: string,
  source: PointCloudDataset,
  target: PointCloudDataset,
  preview: SurveyRegistrationPreview,
): PointCloudDataset {
  if (
    preview.proposalHash !== sha256CanonicalSync(registrationHashInput(preview))
  )
    throw new PointCloudReviewError(
      "Registration proposal failed tamper verification",
    );
  if (
    preview.projectRevision !== projectRevision ||
    preview.sourceDatasetId !== source.id ||
    preview.targetDatasetId !== target.id
  )
    throw new PointCloudReviewError(
      "Registration proposal is stale because its project binding changed",
    );
  if (preview.qualification.status !== "review-required")
    throw new PointCloudReviewError(
      "Registration proposal did not satisfy review thresholds",
    );
  return applyPointCloudIcpPreview(
    source,
    target,
    preview.icp,
    `Reviewed ICP proposal ${preview.id}`,
  );
}
