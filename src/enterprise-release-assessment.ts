import { sha256CanonicalSync } from "./deterministic-hash";
import {
  assessEnterpriseLaunchProfile,
  parseEnterpriseLaunchProfile,
  type EnterpriseLaunchProfile,
} from "./enterprise-launch-profile";
import {
  evaluateQualificationReadiness,
  type ExternalEvidenceBundle,
  type QualificationGate,
  type QualificationReadiness,
  type SignatureVerifier,
} from "./external-qualification";
import {
  assessOperationalAssurance,
  type OperationalEvidence,
} from "./operational-assurance";
import {
  assessCapabilities,
  type CapabilityEvidence,
  type ProductCapability,
} from "./product-capabilities";
import { parseDesktopUpdatePolicy } from "./desktop-update-policy";
import { verifyReleaseProvenance } from "./release-provenance";
import {
  assessRuntimeReadiness,
  type RuntimeReadinessInput,
} from "./runtime-readiness";

export const ENTERPRISE_RELEASE_ASSESSMENT_VERSION = 1 as const;
export type EnterpriseReleaseBlocker = {
  control:
    | "capabilities"
    | "launch-profile"
    | "runtime"
    | "operations"
    | "updates"
    | "provenance"
    | "external-qualification";
  detail: string;
};
export type EnterpriseReleaseAssessment = {
  version: typeof ENTERPRISE_RELEASE_ASSESSMENT_VERSION;
  productVersion: string;
  assessedAt: string;
  ready: boolean;
  controls: {
    capabilities: boolean;
    launchProfile: boolean;
    runtime: boolean;
    operations: boolean;
    updates: boolean;
    provenance: boolean;
    externalQualification: boolean;
  };
  identities: {
    runtime: string;
    operations: string;
    provenance: string;
  };
  blockers: EnterpriseReleaseBlocker[];
  identity: string;
};

export type EnterpriseReleaseAssessmentInput = {
  productVersion: string;
  assessedAt: string;
  capabilities: ProductCapability[];
  capabilityEvidence: Array<string | CapabilityEvidence>;
  launchProfile: EnterpriseLaunchProfile;
  runtimeReadiness: RuntimeReadinessInput;
  operationalEvidence: OperationalEvidence[];
  updatePolicy: unknown;
  releaseProvenance: unknown;
  externalEvidence: ExternalEvidenceBundle;
  qualificationGates: QualificationGate[];
  verifyExternalSignature?: SignatureVerifier;
};

const VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const canonicalTime = (value: string) => {
  if (
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) ||
    !Number.isFinite(Date.parse(value))
  )
    throw new Error("Enterprise release assessment time is invalid");
  return value;
};

export async function assessEnterpriseRelease(
  input: EnterpriseReleaseAssessmentInput,
): Promise<EnterpriseReleaseAssessment> {
  if (!VERSION.test(input.productVersion))
    throw new Error("Enterprise release product version is invalid");
  const assessedAt = canonicalTime(input.assessedAt);
  const profile = parseEnterpriseLaunchProfile(input.launchProfile);
  const provenance = verifyReleaseProvenance(input.releaseProvenance);
  const updatePolicy = parseDesktopUpdatePolicy(input.updatePolicy);
  if (
    profile.productVersion !== input.productVersion ||
    provenance.productVersion !== input.productVersion ||
    updatePolicy.minimumSupportedVersion !== input.productVersion ||
    input.externalEvidence.binding.version !== input.productVersion
  )
    throw new Error(
      "Enterprise release controls target different product versions",
    );

  const capabilities = assessCapabilities(
    input.capabilities,
    input.capabilityEvidence,
    assessedAt,
  );
  const evidenceIds = input.capabilityEvidence.map((item) =>
    typeof item === "string" ? item : item.id,
  );
  const launch = assessEnterpriseLaunchProfile(
    profile,
    input.capabilities,
    evidenceIds,
  );
  const runtime = assessRuntimeReadiness(input.runtimeReadiness);
  const operations = assessOperationalAssurance({
    assessedAt,
    evidence: input.operationalEvidence,
  });
  const external = await evaluateQualificationReadiness(
    input.externalEvidence,
    input.qualificationGates,
    assessedAt,
    input.verifyExternalSignature,
  );
  const externalById = new Map(
    external.gates.map((gate) => [gate.gateId, gate]),
  );
  const profileGateIds = new Set(
    profile.entries.flatMap((entry) => entry.acceptedExternalGates),
  );
  if (
    input.qualificationGates.some(
      ({ required, gateId }) => required && !profileGateIds.has(gateId),
    ) ||
    [...profileGateIds].some((gateId) => !externalById.has(gateId))
  )
    throw new Error(
      "Launch profile and external qualification gates are inconsistent",
    );

  const blockers: EnterpriseReleaseBlocker[] = [];
  for (const capability of capabilities)
    if (
      capability.effectiveStatus !== "qualified" ||
      capability.effectiveQualificationStatus === "unqualified"
    )
      blockers.push({
        control: "capabilities",
        detail: `${capability.id}: ${capability.blockers.join(", ") || capability.effectiveStatus}`,
      });
  for (const entry of launch)
    if (!entry.usable)
      blockers.push({
        control: "launch-profile",
        detail: `${entry.capabilityId}: ${entry.blockers.join(", ")}`,
      });
  if (!runtime.ready)
    blockers.push({
      control: "runtime",
      detail: "Required runtime capability is unavailable",
    });
  if (!operations.ready)
    blockers.push({
      control: "operations",
      detail: `Missing or expired controls: ${[...operations.missing, ...operations.expired].join(", ")}`,
    });
  if (updatePolicy.signatureRequired !== true)
    blockers.push({
      control: "updates",
      detail: "Update signatures are not required",
    });
  if (!external.ready)
    blockers.push({
      control: "external-qualification",
      detail: external.gates
        .filter(({ status }) => status === "blocked")
        .map(({ gateId }) => gateId)
        .join(", "),
    });

  const controls = {
    capabilities: !blockers.some(({ control }) => control === "capabilities"),
    launchProfile: !blockers.some(
      ({ control }) => control === "launch-profile",
    ),
    runtime: runtime.ready,
    operations: operations.ready,
    updates: updatePolicy.signatureRequired,
    provenance: true,
    externalQualification: external.ready,
  };
  const base = {
    version: ENTERPRISE_RELEASE_ASSESSMENT_VERSION,
    productVersion: input.productVersion,
    assessedAt,
    ready: Object.values(controls).every(Boolean) && blockers.length === 0,
    controls,
    identities: {
      runtime: runtime.identity,
      operations: operations.identity,
      provenance: provenance.identity,
    },
    blockers: blockers.sort(
      (a, b) =>
        a.control.localeCompare(b.control) || a.detail.localeCompare(b.detail),
    ),
  };
  return { ...base, identity: sha256CanonicalSync(base) };
}

export type { QualificationReadiness };
