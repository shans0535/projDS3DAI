import { describe, expect, it } from "vitest";
import {
  negotiateAiCapability,
  type AiModelDescriptor,
} from "./ai-capability-negotiation";
const models: AiModelDescriptor[] = [
  {
    providerId: "z-local",
    modelId: "basic",
    capabilities: ["text"],
    local: true,
    enabled: true,
    priority: 2,
  },
  {
    providerId: "a-external",
    modelId: "tools",
    capabilities: ["tools", "text", "json"],
    local: false,
    enabled: true,
    priority: 1,
  },
  {
    providerId: "b-local",
    modelId: "tools",
    capabilities: ["tools", "text"],
    local: true,
    enabled: true,
    priority: 1,
  },
];
describe("AI capability negotiation", () => {
  it("uses deterministic caller-declared capabilities and policy", () => {
    const result = negotiateAiCapability(models, {
      required: ["text", "tools"],
      preferred: ["json"],
      allowExternal: false,
    });
    expect(result.selected?.providerId).toBe("b-local");
    expect(result.reason).toMatch(/caller-supplied/);
    expect(result).toEqual(
      negotiateAiCapability(models, {
        required: ["tools", "text"],
        preferred: ["json"],
        allowExternal: false,
      }),
    );
  });
  it("fails closed without inventing provider support", () => {
    expect(
      negotiateAiCapability(models, {
        required: ["vision"],
        allowExternal: true,
      }),
    ).toMatchObject({ selected: undefined, fallback: "manual" });
    expect(
      negotiateAiCapability(models, {
        required: ["json"],
        allowExternal: false,
      }).fallback,
    ).toBe("local_only");
  });
});
