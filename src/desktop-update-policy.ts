export const DESKTOP_UPDATE_POLICY_VERSION = 1 as const;
export type DesktopUpdatePolicy = {
  version: typeof DESKTOP_UPDATE_POLICY_VERSION;
  channel: "stable" | "beta" | "offline";
  minimumSupportedVersion: string;
  signatureRequired: true;
  endpoint: string | null;
  rolloutPercent: number;
  maximumDeferralDays: number;
  rollbackAllowed: boolean;
  compatibleProjectSchemas: number[];
};
const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

export function parseDesktopUpdatePolicy(value: unknown): DesktopUpdatePolicy {
  if (
    !isRecord(value) ||
    Object.keys(value).sort().join("|") !==
      [
        "version",
        "channel",
        "minimumSupportedVersion",
        "signatureRequired",
        "endpoint",
        "rolloutPercent",
        "maximumDeferralDays",
        "rollbackAllowed",
        "compatibleProjectSchemas",
      ]
        .sort()
        .join("|")
  )
    throw new Error("Desktop update policy has an invalid shape");
  if (
    value.version !== 1 ||
    !["stable", "beta", "offline"].includes(String(value.channel)) ||
    typeof value.minimumSupportedVersion !== "string" ||
    !SEMVER.test(value.minimumSupportedVersion) ||
    value.signatureRequired !== true
  )
    throw new Error("Desktop update policy core fields are invalid");
  if (
    !Number.isInteger(value.rolloutPercent) ||
    Number(value.rolloutPercent) < 0 ||
    Number(value.rolloutPercent) > 100 ||
    !Number.isInteger(value.maximumDeferralDays) ||
    Number(value.maximumDeferralDays) < 0 ||
    Number(value.maximumDeferralDays) > 90 ||
    typeof value.rollbackAllowed !== "boolean"
  )
    throw new Error("Desktop update rollout controls are invalid");
  if (
    !Array.isArray(value.compatibleProjectSchemas) ||
    value.compatibleProjectSchemas.length === 0 ||
    value.compatibleProjectSchemas.length > 16 ||
    value.compatibleProjectSchemas.some(
      (item) => !Number.isInteger(item) || Number(item) < 1,
    ) ||
    new Set(value.compatibleProjectSchemas).size !==
      value.compatibleProjectSchemas.length
  )
    throw new Error("Desktop update schema compatibility is invalid");
  if (value.channel === "offline") {
    if (value.endpoint !== null || value.rolloutPercent !== 0)
      throw new Error(
        "Offline update policy cannot use an endpoint or rollout",
      );
  } else {
    if (typeof value.endpoint !== "string")
      throw new Error("Online update policy requires an HTTPS endpoint");
    const endpoint = new URL(value.endpoint);
    if (
      endpoint.protocol !== "https:" ||
      endpoint.username ||
      endpoint.password ||
      endpoint.hash
    )
      throw new Error("Online update endpoint must be secure");
  }
  return structuredClone(value) as DesktopUpdatePolicy;
}
