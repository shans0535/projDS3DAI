import { sha256CanonicalSync } from "./deterministic-hash";

export const OPERATIONAL_CONTROLS = [
  "identity",
  "tenant-isolation",
  "encrypted-storage",
  "backup-restore",
  "telemetry",
  "alert-routing",
  "incident-ownership",
  "slo",
  "disaster-recovery",
  "independent-security-review",
] as const;
export type OperationalControl = (typeof OPERATIONAL_CONTROLS)[number];
export type OperationalEvidence = {
  control: OperationalControl;
  artifactSha256: string;
  verifiedAt: string;
  expiresAt: string;
  verifier: string;
};
export type OperationalAssurance = {
  assessedAt: string;
  ready: boolean;
  evidence: OperationalEvidence[];
  missing: OperationalControl[];
  expired: OperationalControl[];
  identity: string;
};
const SHA = /^[a-f0-9]{64}$/;
const TEXT = /^[^\0\r\n]{1,256}$/;
const canonicalTime = (value: unknown, label: string) => {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) ||
    !Number.isFinite(Date.parse(value))
  )
    throw new Error(`${label} is invalid`);
  return value;
};

export function assessOperationalAssurance(input: {
  assessedAt: string;
  evidence: OperationalEvidence[];
}): OperationalAssurance {
  const assessedAt = canonicalTime(input?.assessedAt, "Assessment time");
  if (
    !Array.isArray(input?.evidence) ||
    input.evidence.length > OPERATIONAL_CONTROLS.length
  )
    throw new Error("Operational evidence is invalid");
  const seen = new Set<OperationalControl>();
  const expired: OperationalControl[] = [];
  const evidence = input.evidence.map((item) => {
    if (
      !item ||
      !OPERATIONAL_CONTROLS.includes(item.control) ||
      seen.has(item.control)
    )
      throw new Error(
        "Operational evidence has an unknown or duplicate control",
      );
    seen.add(item.control);
    if (!SHA.test(item.artifactSha256) || !TEXT.test(item.verifier))
      throw new Error(`${item.control} evidence provenance is invalid`);
    const verifiedAt = canonicalTime(
      item.verifiedAt,
      `${item.control} verifiedAt`,
    );
    const expiresAt = canonicalTime(
      item.expiresAt,
      `${item.control} expiresAt`,
    );
    if (
      Date.parse(verifiedAt) > Date.parse(assessedAt) ||
      Date.parse(expiresAt) <= Date.parse(verifiedAt)
    )
      throw new Error(`${item.control} evidence dates are invalid`);
    if (Date.parse(expiresAt) <= Date.parse(assessedAt))
      expired.push(item.control);
    return structuredClone(item);
  });
  const missing = OPERATIONAL_CONTROLS.filter((control) => !seen.has(control));
  const base = {
    assessedAt,
    ready: missing.length === 0 && expired.length === 0,
    evidence,
    missing,
    expired,
  };
  return { ...base, identity: sha256CanonicalSync(base) };
}
