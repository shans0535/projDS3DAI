import { describe, expect, it } from "vitest";
import { parseDesktopUpdatePolicy } from "./desktop-update-policy";

const offline = {
  version: 1,
  channel: "offline",
  minimumSupportedVersion: "0.1.0",
  signatureRequired: true,
  endpoint: null,
  rolloutPercent: 0,
  maximumDeferralDays: 30,
  rollbackAllowed: true,
  compatibleProjectSchemas: [1, 2, 3],
};

describe("desktop update policy", () => {
  it("accepts signed offline and secure staged policies", () => {
    expect(parseDesktopUpdatePolicy(offline).channel).toBe("offline");
    expect(
      parseDesktopUpdatePolicy({
        ...offline,
        channel: "stable",
        endpoint: "https://updates.example.com/formai.json",
        rolloutPercent: 10,
      }).rolloutPercent,
    ).toBe(10);
  });

  it("rejects unsigned, insecure, and inconsistent policies", () => {
    expect(() =>
      parseDesktopUpdatePolicy({ ...offline, signatureRequired: false }),
    ).toThrow(/core/);
    expect(() =>
      parseDesktopUpdatePolicy({
        ...offline,
        channel: "stable",
        endpoint: "http://example.com",
        rolloutPercent: 10,
      }),
    ).toThrow(/secure/);
    expect(() =>
      parseDesktopUpdatePolicy({ ...offline, endpoint: "https://example.com" }),
    ).toThrow(/Offline/);
  });
});
