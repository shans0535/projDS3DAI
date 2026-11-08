import type { ProductCapability } from "./product-capabilities";

export const ENTERPRISE_LAUNCH_PROFILE_VERSION = 1 as const;
export type LaunchDisposition =
  "supported" | "preview" | "blocked" | "disabled";
export type EnterpriseLaunchEntry = {
  capabilityId: string;
  disposition: LaunchDisposition;
  requiredEvidence: string[];
  acceptedExternalGates: string[];
};
export type EnterpriseLaunchProfile = {
  version: typeof ENTERPRISE_LAUNCH_PROFILE_VERSION;
  productVersion: string;
  entries: EnterpriseLaunchEntry[];
};
export type LaunchProfileAssessment = {
  capabilityId: string;
  disposition: LaunchDisposition;
  usable: boolean;
  blockers: string[];
};

const ID = /^[a-z0-9-]{1,120}$/;
const VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const exactKeys = (value: Record<string, unknown>, keys: string[]) =>
  Object.keys(value).sort().join("|") === [...keys].sort().join("|");
const ids = (value: unknown, label: string) => {
  if (
    !Array.isArray(value) ||
    value.length > 128 ||
    value.some((item) => typeof item !== "string" || !ID.test(item)) ||
    new Set(value).size !== value.length
  )
    throw new Error(`${label} must contain unique bounded IDs`);
  return value as string[];
};

export function parseEnterpriseLaunchProfile(
  value: unknown,
): EnterpriseLaunchProfile {
  if (
    !isRecord(value) ||
    !exactKeys(value, ["version", "productVersion", "entries"])
  )
    throw new Error("Launch profile has an invalid shape");
  if (
    value.version !== ENTERPRISE_LAUNCH_PROFILE_VERSION ||
    typeof value.productVersion !== "string" ||
    !VERSION.test(value.productVersion)
  )
    throw new Error("Launch profile version is invalid");
  if (
    !Array.isArray(value.entries) ||
    value.entries.length === 0 ||
    value.entries.length > 128
  )
    throw new Error("Launch profile entries are invalid");
  const seen = new Set<string>();
  const entries = value.entries.map((entry, index) => {
    if (
      !isRecord(entry) ||
      !exactKeys(entry, [
        "capabilityId",
        "disposition",
        "requiredEvidence",
        "acceptedExternalGates",
      ])
    )
      throw new Error(`Launch entry ${index} has an invalid shape`);
    if (
      typeof entry.capabilityId !== "string" ||
      !ID.test(entry.capabilityId) ||
      seen.has(entry.capabilityId)
    )
      throw new Error(`Launch entry ${index} has an invalid capability ID`);
    seen.add(entry.capabilityId);
    if (
      !["supported", "preview", "blocked", "disabled"].includes(
        String(entry.disposition),
      )
    )
      throw new Error(`Launch entry ${index} has an invalid disposition`);
    const requiredEvidence = ids(
      entry.requiredEvidence,
      `Launch entry ${index} evidence`,
    );
    const acceptedExternalGates = ids(
      entry.acceptedExternalGates,
      `Launch entry ${index} gates`,
    );
    if (entry.disposition === "supported" && requiredEvidence.length === 0)
      throw new Error(
        `Supported launch entry ${entry.capabilityId} requires evidence`,
      );
    return {
      capabilityId: entry.capabilityId,
      disposition: entry.disposition,
      requiredEvidence,
      acceptedExternalGates,
    } as EnterpriseLaunchEntry;
  });
  return { version: 1, productVersion: value.productVersion, entries };
}

export function assessEnterpriseLaunchProfile(
  profileInput: unknown,
  capabilities: ProductCapability[],
  evidenceIds: Iterable<string>,
): LaunchProfileAssessment[] {
  const profile = parseEnterpriseLaunchProfile(profileInput);
  const byCapability = new Map(
    capabilities.map((capability) => [capability.id, capability]),
  );
  const evidence = new Set(evidenceIds);
  if (
    profile.entries.length !== byCapability.size ||
    profile.entries.some(({ capabilityId }) => !byCapability.has(capabilityId))
  )
    throw new Error(
      "Launch profile must cover every known capability exactly once",
    );
  return profile.entries.map((entry) => {
    const capability = byCapability.get(entry.capabilityId)!;
    const blockers = [
      ...entry.requiredEvidence
        .filter((id) => !evidence.has(id))
        .map((id) => `missing evidence: ${id}`),
      ...capability.externalGates
        .filter((id) => !entry.acceptedExternalGates.includes(id))
        .map((id) => `unaccepted external gate: ${id}`),
    ];
    if (capability.implementationStatus !== "implemented")
      blockers.push(
        `implementation status: ${capability.implementationStatus}`,
      );
    if (entry.disposition !== "supported")
      blockers.push(`launch disposition: ${entry.disposition}`);
    return {
      capabilityId: entry.capabilityId,
      disposition: entry.disposition,
      usable: blockers.length === 0,
      blockers,
    };
  });
}
