import { describe, expect, it } from "vitest";
import {
  CDE_DEPLOYMENT_VERSION,
  parseCdeDeploymentManifest,
  type CdeDeploymentManifest,
} from "./cde-deployment";

const valid = (): CdeDeploymentManifest => ({
  version: CDE_DEPLOYMENT_VERSION,
  publicOrigin: "https://cde.example.com/",
  oidcIssuer: "https://identity.example.com/realms/formai",
  oidcClientId: "formai-cde",
  allowedOidcHosts: ["identity.example.com"],
  storage: {
    driver: "postgresql",
    encryptedAtRest: true,
    backupRetentionDays: 30,
  },
  limits: {
    requestBytes: 1_048_576,
    requestsPerMinute: 600,
    sessionMinutes: 60,
    auditRetentionDays: 365,
  },
  security: {
    trustProxy: true,
    requireTls: true,
    allowedOrigins: ["https://cde.example.com/"],
  },
});

describe("CDE deployment manifest", () => {
  it("accepts and clones a bounded production configuration", () => {
    const source = valid();
    const parsed = parseCdeDeploymentManifest(source);
    expect(parsed).toEqual(source);
    expect(parsed).not.toBe(source);
  });

  it("rejects insecure, malformed, duplicate, and out-of-range deployment manifests", () => {
    const mutations: Array<(value: CdeDeploymentManifest) => void> = [
      (value) => {
        value.publicOrigin = "http://cde.example.com/";
      },
      (value) => {
        value.publicOrigin = "https://cde.example.com/api";
      },
      (value) => {
        value.allowedOidcHosts = ["other.example.com"];
      },
      (value) => {
        value.storage.encryptedAtRest = false;
      },
      (value) => {
        value.limits.requestBytes = Number.MAX_SAFE_INTEGER;
      },
      (value) => {
        (value.security.requireTls as boolean) = false;
      },
      (value) => {
        value.security.allowedOrigins = ["https://app.example.com/"];
      },
    ];
    for (const mutate of mutations) {
      const value = valid();
      mutate(value);
      expect(() => parseCdeDeploymentManifest(value)).toThrow();
    }

    expect(() =>
      parseCdeDeploymentManifest({ ...valid(), unexpected: true }),
    ).toThrow(/shape/);
    const duplicate = valid();
    duplicate.allowedOidcHosts.push("identity.example.com");
    expect(() => parseCdeDeploymentManifest(duplicate)).toThrow(/allowlist/);
    const credential = valid();
    credential.oidcIssuer = "https://user:pass@identity.example.com/";
    expect(() => parseCdeDeploymentManifest(credential)).toThrow(/HTTPS/);
    const fragment = valid();
    fragment.oidcIssuer = "https://identity.example.com/#bad";
    expect(() => parseCdeDeploymentManifest(fragment)).toThrow(/HTTPS/);
    const zero = valid();
    zero.limits.sessionMinutes = 0;
    expect(() => parseCdeDeploymentManifest(zero)).toThrow(/limits/);
  });
});
