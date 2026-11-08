import { describe, expect, it } from "vitest";
import { openAiEndpointRequiresConsent } from "./DesignAssistantPanel";

describe("OpenAI-compatible endpoint consent", () => {
  it("exempts the default API and loopback destinations", () => {
    expect(openAiEndpointRequiresConsent("https://api.openai.com/v1")).toBe(
      false,
    );
    expect(openAiEndpointRequiresConsent("http://localhost:11434/v1")).toBe(
      false,
    );
    expect(openAiEndpointRequiresConsent("http://127.0.0.1:1234/v1")).toBe(
      false,
    );
  });

  it("requires consent for custom and invalid destinations", () => {
    expect(openAiEndpointRequiresConsent("https://gateway.example/v1")).toBe(
      true,
    );
    expect(openAiEndpointRequiresConsent("not a URL")).toBe(true);
  });
});
