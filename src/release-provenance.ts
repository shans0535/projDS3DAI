import { sha256CanonicalSync } from "./deterministic-hash";

export const RELEASE_PROVENANCE_VERSION = 1 as const;
export type ReleaseProvenance = {
  version: typeof RELEASE_PROVENANCE_VERSION;
  productVersion: string;
  sourceCommit: string;
  sourceDirty: boolean;
  packageLockSha256: string;
  cargoLockSha256: string;
  sbomSha256: string;
  artifactSha256: string;
  nodeVersion: string;
  rustVersion: string;
  generatedAt: string;
};
export type VerifiedReleaseProvenance = ReleaseProvenance & {
  identity: string;
};
const SHA = /^[a-f0-9]{64}$/;
const COMMIT = /^[a-f0-9]{40}$/;
const VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const TOOL = /^[^\0\r\n]{1,128}$/;
const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

export function verifyReleaseProvenance(
  value: unknown,
): VerifiedReleaseProvenance {
  const keys = [
    "version",
    "productVersion",
    "sourceCommit",
    "sourceDirty",
    "packageLockSha256",
    "cargoLockSha256",
    "sbomSha256",
    "artifactSha256",
    "nodeVersion",
    "rustVersion",
    "generatedAt",
  ];
  if (
    !isRecord(value) ||
    Object.keys(value).sort().join("|") !== keys.sort().join("|")
  )
    throw new Error("Release provenance has an invalid shape");
  if (
    value.version !== 1 ||
    typeof value.productVersion !== "string" ||
    !VERSION.test(value.productVersion) ||
    typeof value.sourceCommit !== "string" ||
    !COMMIT.test(value.sourceCommit)
  )
    throw new Error("Release source identity is invalid");
  if (value.sourceDirty !== false)
    throw new Error("Formal releases require a clean source tree");
  for (const field of [
    "packageLockSha256",
    "cargoLockSha256",
    "sbomSha256",
    "artifactSha256",
  ] as const)
    if (typeof value[field] !== "string" || !SHA.test(value[field] as string))
      throw new Error(`Release ${field} is invalid`);
  if (
    typeof value.nodeVersion !== "string" ||
    !TOOL.test(value.nodeVersion) ||
    typeof value.rustVersion !== "string" ||
    !TOOL.test(value.rustVersion)
  )
    throw new Error("Release toolchain identity is invalid");
  if (
    typeof value.generatedAt !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value.generatedAt) ||
    !Number.isFinite(Date.parse(value.generatedAt)) ||
    Date.parse(value.generatedAt) > Date.now()
  )
    throw new Error("Release generation time is invalid");
  const parsed = structuredClone(value) as ReleaseProvenance;
  return { ...parsed, identity: sha256CanonicalSync(parsed) };
}
