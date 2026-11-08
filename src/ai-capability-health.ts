import { sha256CanonicalSync } from "./deterministic-hash";

export type CapabilityHealth =
  "healthy" | "degraded" | "unavailable" | "unknown";
export type CapabilityProbe = {
  capabilityId: string;
  health: CapabilityHealth;
  observedAt: string;
  latencyMs?: number;
  detail: string;
  fallbackCapabilityId?: string;
};
export type CapabilityExplanation = CapabilityProbe & {
  usable: boolean;
  fallback: "none" | "available" | "unavailable";
  explanation: string;
  digest: string;
};

export function explainCapabilityHealth(
  probe: CapabilityProbe,
  available: readonly CapabilityProbe[],
): CapabilityExplanation {
  if (
    !probe.capabilityId.trim() ||
    probe.capabilityId.length > 100 ||
    !Number.isFinite(Date.parse(probe.observedAt)) ||
    !probe.detail.trim() ||
    probe.detail.length > 500 ||
    (probe.latencyMs !== undefined &&
      (!Number.isFinite(probe.latencyMs) || probe.latencyMs < 0))
  )
    throw new Error("Capability health probe is invalid");
  const fallback = probe.fallbackCapabilityId
    ? available.find(
        (item) =>
          item.capabilityId === probe.fallbackCapabilityId &&
          item.health === "healthy",
      )
    : undefined;
  const usable = probe.health === "healthy" || probe.health === "degraded";
  const fallbackState = usable
    ? "none"
    : fallback
      ? "available"
      : "unavailable";
  const base = {
    ...probe,
    usable,
    fallback: fallbackState as CapabilityExplanation["fallback"],
    explanation: usable
      ? `${probe.capabilityId} is ${probe.health}: ${probe.detail}`
      : fallback
        ? `${probe.capabilityId} is ${probe.health}; use ${fallback.capabilityId}. ${probe.detail}`
        : `${probe.capabilityId} is ${probe.health}; no verified healthy fallback. ${probe.detail}`,
  };
  return { ...base, digest: sha256CanonicalSync(base) };
}
