import { sha256CanonicalSync } from "./deterministic-hash";

export type AiCapability = "text" | "vision" | "tools" | "json" | "streaming";
export type AiModelDescriptor = {
  providerId: string;
  modelId: string;
  capabilities: AiCapability[];
  local: boolean;
  enabled: boolean;
  priority: number;
};
export type AiCapabilityRequest = {
  required: AiCapability[];
  preferred?: AiCapability[];
  allowExternal: boolean;
};
export type AiNegotiation = {
  selected?: AiModelDescriptor;
  fallback: "none" | "local_only" | "manual";
  reason: string;
  digest: string;
};
const allowed: AiCapability[] = [
  "text",
  "vision",
  "tools",
  "json",
  "streaming",
];

export function negotiateAiCapability(
  models: readonly AiModelDescriptor[],
  request: AiCapabilityRequest,
): AiNegotiation {
  const required = [...new Set(request.required)].sort();
  const preferred = [...new Set(request.preferred ?? [])].sort();
  if (
    required.some((item) => !allowed.includes(item)) ||
    preferred.some((item) => !allowed.includes(item))
  )
    throw new Error("Unsupported AI capability");
  const candidates = models
    .filter(
      (model) =>
        model.enabled &&
        (request.allowExternal || model.local) &&
        required.every((item) => model.capabilities.includes(item)),
    )
    .map((model) => ({
      ...model,
      capabilities: [...new Set(model.capabilities)].sort() as AiCapability[],
    }))
    .sort((a, b) => {
      const score = (value: AiModelDescriptor) =>
        preferred.filter((item) => value.capabilities.includes(item)).length;
      return (
        score(b) - score(a) ||
        a.priority - b.priority ||
        a.providerId.localeCompare(b.providerId) ||
        a.modelId.localeCompare(b.modelId)
      );
    });
  const selected = candidates[0];
  const base = selected
    ? {
        selected,
        fallback: "none" as const,
        reason: "Selected from caller-supplied capability descriptors",
      }
    : {
        selected: undefined,
        fallback: (request.allowExternal ? "manual" : "local_only") as
          "manual" | "local_only",
        reason:
          "No declared model satisfies the required capabilities and policy",
      };
  return { ...base, digest: sha256CanonicalSync(base) };
}
