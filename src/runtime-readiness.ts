import { sha256CanonicalSync } from "./deterministic-hash";

export const RUNTIME_CAPABILITIES = [
  "occt-geometry",
  "luxcore-rendering",
  "ifc-service",
  "dwg-adapter",
  "dxf-fallback",
  "ai-provider",
  "ai-retrieval",
  "ai-voice",
  "ai-workflow",
] as const;

export type RuntimeCapability = (typeof RUNTIME_CAPABILITIES)[number];
export type ReadinessStatus = "healthy" | "degraded" | "unavailable";
export type RuntimeAvailability = "available" | "unavailable";
export type RuntimeLicense = {
  kind: "open-source" | "commercial" | "proprietary" | "not-required";
  status: "valid" | "missing" | "expired" | "not-required";
  identifier: string;
};
export type ProbeProvenance = {
  source: string;
  method: string;
  collectedAt: string;
  evidenceSha256: string;
};
export type RuntimeProbe = {
  capability: RuntimeCapability;
  adapter: string;
  version: string;
  license: RuntimeLicense;
  availability: RuntimeAvailability;
  latencyMs: number;
  observedAt: string;
  provenance: ProbeProvenance;
};
export type RuntimeReadinessInput = {
  assessedAt: string;
  probes: RuntimeProbe[];
};
export type ReadinessBlocker = {
  capability: RuntimeCapability;
  code: "unavailable" | "license-invalid";
  message: string;
};
export type VerifiedFallback = {
  capability: "dxf-fallback";
  identity: string;
};
export type CapabilityReadiness = {
  capability: RuntimeCapability;
  status: ReadinessStatus;
  adapter: string;
  version: string;
  latencyMs: number;
  provenance: ProbeProvenance;
  verifiedFallback: VerifiedFallback | null;
  blockers: ReadinessBlocker[];
  identity: string;
};
export type RuntimeReadiness = {
  assessedAt: string;
  status: ReadinessStatus;
  ready: boolean;
  capabilities: CapabilityReadiness[];
  blockers: ReadinessBlocker[];
  identity: string;
};

const MAX_PROBE_COUNT = RUNTIME_CAPABILITIES.length;
const MAX_PROBE_AGE_MS = 15 * 60 * 1000;
const MAX_CLOCK_SKEW_MS = 30 * 1000;
const DEGRADED_LATENCY_MS = 2_000;
const MAX_LATENCY_MS = 120_000;
const MAX_TEXT = 256;
const SHA256 = /^[a-f0-9]{64}$/;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

function exactKeys(
  value: Record<string, unknown>,
  expected: readonly string[],
  label: string,
) {
  const actual = Object.keys(value).sort();
  if (JSON.stringify(actual) !== JSON.stringify([...expected].sort()))
    throw new Error(`${label} has unexpected or missing fields`);
}

function boundedText(value: unknown, label: string, max = MAX_TEXT): string {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.length > max ||
    /[\0\r\n]/.test(value)
  )
    throw new Error(`${label} must be bounded single-line text`);
  return value;
}

function parseTimestamp(value: unknown, label: string): number {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)
  )
    throw new Error(`${label} must be a canonical UTC timestamp`);
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) throw new Error(`${label} is invalid`);
  return parsed;
}

function validateLicense(
  value: unknown,
  capability: RuntimeCapability,
): RuntimeLicense {
  if (!isRecord(value)) throw new Error(`${capability} license is malformed`);
  exactKeys(value, ["kind", "status", "identifier"], `${capability} license`);
  if (
    !["open-source", "commercial", "proprietary", "not-required"].includes(
      String(value.kind),
    ) ||
    !["valid", "missing", "expired", "not-required"].includes(
      String(value.status),
    )
  )
    throw new Error(`${capability} license is malformed`);
  boundedText(value.identifier, `${capability} license identifier`);
  if ((value.kind === "not-required") !== (value.status === "not-required"))
    throw new Error(`${capability} license is inconsistent`);
  if (capability === "dwg-adapter" && value.kind !== "commercial")
    throw new Error("dwg-adapter must advertise a commercial license");
  return value as RuntimeLicense;
}

function validateProvenance(
  value: unknown,
  capability: RuntimeCapability,
  assessedAtMs: number,
): ProbeProvenance {
  if (!isRecord(value))
    throw new Error(`${capability} provenance is malformed`);
  exactKeys(
    value,
    ["source", "method", "collectedAt", "evidenceSha256"],
    `${capability} provenance`,
  );
  boundedText(value.source, `${capability} provenance source`, 512);
  boundedText(value.method, `${capability} provenance method`);
  const collectedAt = parseTimestamp(
    value.collectedAt,
    `${capability} provenance collectedAt`,
  );
  if (
    collectedAt < assessedAtMs - MAX_PROBE_AGE_MS ||
    collectedAt > assessedAtMs + MAX_CLOCK_SKEW_MS
  )
    throw new Error(`${capability} provenance is stale or future-dated`);
  if (
    typeof value.evidenceSha256 !== "string" ||
    !SHA256.test(value.evidenceSha256)
  )
    throw new Error(
      `${capability} provenance evidence must be lowercase SHA-256`,
    );
  return value as ProbeProvenance;
}

function validateProbe(value: unknown, assessedAtMs: number): RuntimeProbe {
  if (!isRecord(value)) throw new Error("Runtime probe is malformed");
  exactKeys(
    value,
    [
      "capability",
      "adapter",
      "version",
      "license",
      "availability",
      "latencyMs",
      "observedAt",
      "provenance",
    ],
    "Runtime probe",
  );
  if (!RUNTIME_CAPABILITIES.includes(value.capability as RuntimeCapability))
    throw new Error("Runtime probe capability is unknown");
  const capability = value.capability as RuntimeCapability;
  boundedText(value.adapter, `${capability} adapter`);
  boundedText(value.version, `${capability} version`, 128);
  const license = validateLicense(value.license, capability);
  if (!(["available", "unavailable"] as unknown[]).includes(value.availability))
    throw new Error(`${capability} availability is malformed`);
  if (
    !Number.isSafeInteger(value.latencyMs) ||
    Number(value.latencyMs) < 0 ||
    Number(value.latencyMs) > MAX_LATENCY_MS
  )
    throw new Error(`${capability} latency is malformed or unbounded`);
  const observedAt = parseTimestamp(
    value.observedAt,
    `${capability} observedAt`,
  );
  if (
    observedAt < assessedAtMs - MAX_PROBE_AGE_MS ||
    observedAt > assessedAtMs + MAX_CLOCK_SKEW_MS
  )
    throw new Error(`${capability} probe is stale or future-dated`);
  const provenance = validateProvenance(
    value.provenance,
    capability,
    assessedAtMs,
  );
  return { ...value, license, provenance } as RuntimeProbe;
}

function capabilityIdentity(
  probe: RuntimeProbe,
  status: ReadinessStatus,
  fallback: VerifiedFallback | null,
  blockers: ReadinessBlocker[],
): string {
  return sha256CanonicalSync({
    capability: probe.capability,
    status,
    adapter: probe.adapter,
    version: probe.version,
    license: probe.license,
    availability: probe.availability,
    latencyMs: probe.latencyMs,
    observedAt: probe.observedAt,
    provenance: probe.provenance,
    verifiedFallback: fallback,
    blockers,
  });
}

export function assessRuntimeReadiness(input: unknown): RuntimeReadiness {
  if (!isRecord(input)) throw new Error("Runtime readiness input is malformed");
  exactKeys(input, ["assessedAt", "probes"], "Runtime readiness input");
  const assessedAtMs = parseTimestamp(input.assessedAt, "assessedAt");
  if (!Array.isArray(input.probes) || input.probes.length !== MAX_PROBE_COUNT)
    throw new Error(`Exactly ${MAX_PROBE_COUNT} runtime probes are required`);
  const probes = input.probes.map((probe) =>
    validateProbe(probe, assessedAtMs),
  );
  const byCapability = new Map(
    probes.map((probe) => [probe.capability, probe] as const),
  );
  if (byCapability.size !== RUNTIME_CAPABILITIES.length)
    throw new Error("Runtime probes contain duplicate or missing capabilities");

  const dxf = byCapability.get("dxf-fallback")!;
  const dxfBlockers: ReadinessBlocker[] = [];
  if (dxf.availability === "unavailable")
    dxfBlockers.push({
      capability: "dxf-fallback",
      code: "unavailable",
      message: "dxf-fallback advertised itself as unavailable",
    });
  if (!["valid", "not-required"].includes(dxf.license.status))
    dxfBlockers.push({
      capability: "dxf-fallback",
      code: "license-invalid",
      message: `dxf-fallback advertised license status ${dxf.license.status}`,
    });
  const dxfStatus: ReadinessStatus = dxfBlockers.length
    ? "unavailable"
    : dxf.latencyMs > DEGRADED_LATENCY_MS
      ? "degraded"
      : "healthy";
  const dxfIdentity = capabilityIdentity(dxf, dxfStatus, null, dxfBlockers);
  const verifiedDxf: VerifiedFallback | null =
    dxfStatus === "healthy"
      ? { capability: "dxf-fallback", identity: dxfIdentity }
      : null;

  const capabilities = RUNTIME_CAPABILITIES.map((capability) => {
    const probe = byCapability.get(capability)!;
    const blockers: ReadinessBlocker[] = [];
    if (probe.availability === "unavailable")
      blockers.push({
        capability,
        code: "unavailable",
        message: `${capability} advertised itself as unavailable`,
      });
    if (!["valid", "not-required"].includes(probe.license.status))
      blockers.push({
        capability,
        code: "license-invalid",
        message: `${capability} advertised license status ${probe.license.status}`,
      });
    const fallback =
      capability === "dwg-adapter" && blockers.length ? verifiedDxf : null;
    const status: ReadinessStatus = blockers.length
      ? fallback
        ? "degraded"
        : "unavailable"
      : probe.latencyMs > DEGRADED_LATENCY_MS
        ? "degraded"
        : "healthy";
    return {
      capability,
      status,
      adapter: probe.adapter,
      version: probe.version,
      latencyMs: probe.latencyMs,
      provenance: probe.provenance,
      verifiedFallback: fallback,
      blockers,
      identity:
        capability === "dxf-fallback"
          ? dxfIdentity
          : capabilityIdentity(probe, status, fallback, blockers),
    } satisfies CapabilityReadiness;
  });
  const blockers = capabilities.flatMap((item) =>
    item.status === "unavailable" ? item.blockers : [],
  );
  const status: ReadinessStatus = capabilities.some(
    (item) => item.status === "unavailable",
  )
    ? "unavailable"
    : capabilities.some((item) => item.status === "degraded")
      ? "degraded"
      : "healthy";
  const base = {
    assessedAt: input.assessedAt as string,
    status,
    ready: status !== "unavailable",
    capabilities,
    blockers,
  };
  return { ...base, identity: sha256CanonicalSync(base) };
}
