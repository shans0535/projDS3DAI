export const CDE_DEPLOYMENT_VERSION = 1 as const;

export interface CdeDeploymentManifest {
  version: typeof CDE_DEPLOYMENT_VERSION;
  publicOrigin: string;
  oidcIssuer: string;
  oidcClientId: string;
  allowedOidcHosts: string[];
  storage: {
    driver: "postgresql" | "sqlite";
    encryptedAtRest: boolean;
    backupRetentionDays: number;
  };
  limits: {
    requestBytes: number;
    requestsPerMinute: number;
    sessionMinutes: number;
    auditRetentionDays: number;
  };
  security: {
    trustProxy: boolean;
    requireTls: true;
    allowedOrigins: string[];
  };
}

export const CDE_DEPLOYMENT_BOUNDS = Object.freeze({
  maxHosts: 16,
  maxOrigins: 16,
  maxStringLength: 256,
  maxRequestBytes: 16 * 1024 * 1024,
  maxRequestsPerMinute: 10_000,
  maxSessionMinutes: 24 * 60,
  maxRetentionDays: 3_650,
});

export class CdeDeploymentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CdeDeploymentError";
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" &&
  value !== null &&
  !Array.isArray(value) &&
  Object.getPrototypeOf(value) === Object.prototype;

const exactKeys = (value: Record<string, unknown>, keys: string[]) => {
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  return (
    actual.length === expected.length &&
    actual.every((key, index) => key === expected[index])
  );
};

const secureUrl = (value: unknown, originOnly = false): value is string => {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > CDE_DEPLOYMENT_BOUNDS.maxStringLength
  )
    return false;
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !url.hash &&
      (!originOnly || (url.href === `${url.origin}/` && !url.search))
    );
  } catch {
    return false;
  }
};

const hostname = (value: unknown): value is string =>
  typeof value === "string" &&
  value.length > 0 &&
  value.length <= 253 &&
  /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(
    value,
  );

const boundedInteger = (value: unknown, maximum: number) =>
  Number.isInteger(value) &&
  (value as number) > 0 &&
  (value as number) <= maximum;

export function parseCdeDeploymentManifest(
  input: unknown,
): CdeDeploymentManifest {
  if (
    !isRecord(input) ||
    !exactKeys(input, [
      "version",
      "publicOrigin",
      "oidcIssuer",
      "oidcClientId",
      "allowedOidcHosts",
      "storage",
      "limits",
      "security",
    ])
  )
    throw new CdeDeploymentError("Deployment manifest has an invalid shape");
  if (
    input.version !== CDE_DEPLOYMENT_VERSION ||
    !secureUrl(input.publicOrigin, true) ||
    !secureUrl(input.oidcIssuer)
  )
    throw new CdeDeploymentError(
      "Deployment version and HTTPS origins are required",
    );
  if (
    typeof input.oidcClientId !== "string" ||
    input.oidcClientId.length === 0 ||
    input.oidcClientId.length > CDE_DEPLOYMENT_BOUNDS.maxStringLength
  )
    throw new CdeDeploymentError("OIDC client ID is invalid");
  if (
    !Array.isArray(input.allowedOidcHosts) ||
    input.allowedOidcHosts.length === 0 ||
    input.allowedOidcHosts.length > CDE_DEPLOYMENT_BOUNDS.maxHosts ||
    !input.allowedOidcHosts.every(hostname) ||
    new Set(input.allowedOidcHosts).size !== input.allowedOidcHosts.length
  )
    throw new CdeDeploymentError("OIDC host allowlist is invalid");
  const issuerHost = new URL(input.oidcIssuer as string).hostname;
  if (!(input.allowedOidcHosts as string[]).includes(issuerHost))
    throw new CdeDeploymentError("OIDC issuer host must be allowlisted");

  if (
    !isRecord(input.storage) ||
    !exactKeys(input.storage, [
      "driver",
      "encryptedAtRest",
      "backupRetentionDays",
    ]) ||
    !["postgresql", "sqlite"].includes(input.storage.driver as string) ||
    input.storage.encryptedAtRest !== true ||
    !boundedInteger(
      input.storage.backupRetentionDays,
      CDE_DEPLOYMENT_BOUNDS.maxRetentionDays,
    )
  )
    throw new CdeDeploymentError(
      "Storage configuration is invalid or unencrypted",
    );
  if (
    !isRecord(input.limits) ||
    !exactKeys(input.limits, [
      "requestBytes",
      "requestsPerMinute",
      "sessionMinutes",
      "auditRetentionDays",
    ]) ||
    !boundedInteger(
      input.limits.requestBytes,
      CDE_DEPLOYMENT_BOUNDS.maxRequestBytes,
    ) ||
    !boundedInteger(
      input.limits.requestsPerMinute,
      CDE_DEPLOYMENT_BOUNDS.maxRequestsPerMinute,
    ) ||
    !boundedInteger(
      input.limits.sessionMinutes,
      CDE_DEPLOYMENT_BOUNDS.maxSessionMinutes,
    ) ||
    !boundedInteger(
      input.limits.auditRetentionDays,
      CDE_DEPLOYMENT_BOUNDS.maxRetentionDays,
    )
  )
    throw new CdeDeploymentError("Operational limits are invalid");
  if (
    !isRecord(input.security) ||
    !exactKeys(input.security, [
      "trustProxy",
      "requireTls",
      "allowedOrigins",
    ]) ||
    typeof input.security.trustProxy !== "boolean" ||
    input.security.requireTls !== true ||
    !Array.isArray(input.security.allowedOrigins) ||
    input.security.allowedOrigins.length === 0 ||
    input.security.allowedOrigins.length > CDE_DEPLOYMENT_BOUNDS.maxOrigins ||
    !input.security.allowedOrigins.every((origin) => secureUrl(origin, true)) ||
    new Set(input.security.allowedOrigins).size !==
      input.security.allowedOrigins.length ||
    !(input.security.allowedOrigins as string[]).includes(
      input.publicOrigin as string,
    )
  )
    throw new CdeDeploymentError("Security origin configuration is invalid");

  return structuredClone(input) as unknown as CdeDeploymentManifest;
}
