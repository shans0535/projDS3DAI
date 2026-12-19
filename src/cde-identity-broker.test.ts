import { describe, expect, it, vi } from "vitest";
import {
  OIDC_BROKER_PROTOCOL,
  OidcBackendSessionBroker,
  parseOidcBrokerCapabilities,
  type OidcBrokerBinding,
  type OidcBrokerProvider,
  type OidcBrokerSessionStore,
  type OidcBrokerTokenVerifier,
} from "./cde-identity-broker";
import type { ValidatedIdentity } from "./cde-identity";

const now = 1_700_000_000_000;
const issuer = "https://identity.example.test";
const clientId = "formai-cde";
const redirectUri = "https://app.example.test/auth/callback";
const capabilities = {
  protocol: OIDC_BROKER_PROTOCOL,
  providerId: "test-oidc",
  providerVersion: "2.1.0",
  issuer,
  clientId,
  redirectUris: [redirectUri],
  jwksUri: `${issuer}/jwks`,
  keyRotation: "jwks-kid-refresh",
  maxTicketTtlMs: 60_000,
} as const;

class Provider implements OidcBrokerProvider {
  advertised: unknown = capabilities;
  exchangeCalls = 0;
  async advertise() {
    return this.advertised;
  }
  async authorizationUrl(
    input: OidcBrokerBinding & {
      scopes: readonly string[];
      codeChallenge: string;
    },
  ) {
    const url = new URL(`${issuer}/authorize`);
    url.searchParams.set("client_id", input.clientId);
    url.searchParams.set("redirect_uri", input.redirectUri);
    url.searchParams.set("state", input.state);
    url.searchParams.set("nonce", input.nonce);
    url.searchParams.set("scope", input.scopes.join(" "));
    url.searchParams.set("code_challenge", input.codeChallenge);
    url.searchParams.set("code_challenge_method", "S256");
    return url.href;
  }
  async exchange() {
    this.exchangeCalls++;
    return {
      accessToken: "access-token",
      refreshToken: "refresh-token",
      idToken: "signed-id-token",
      expiresInSeconds: 300,
    };
  }
}

const identity: ValidatedIdentity = {
  subject: "user-1",
  issuer,
  audience: [clientId],
  expiresAt: now + 300_000,
  claims: Object.freeze({ sub: "user-1" }),
  jwt: {
    signatureVerified: true,
    algorithm: "RS256",
    keyId: "rotated-2026-10",
    jwksUri: `${issuer}/jwks`,
    jwksFetchedAt: now - 1_000,
    jwksExpiresAt: now + 60_000,
  },
};

class Verifier implements OidcBrokerTokenVerifier {
  calls: Array<{ token: string; binding: OidcBrokerBinding }> = [];
  async verify(token: string, binding: OidcBrokerBinding) {
    this.calls.push({ token, binding });
    return identity;
  }
}

class Sessions implements OidcBrokerSessionStore {
  inputs: Parameters<OidcBrokerSessionStore["create"]>[0][] = [];
  async create(input: Parameters<OidcBrokerSessionStore["create"]>[0]) {
    this.inputs.push(input);
    return {
      sessionId: "session_abcdefghijklmnopqrstuvwxyz123456",
      expiresAt: input.accessExpiresAt,
    };
  }
}

const authorizationRequest = () => ({
  protocol: OIDC_BROKER_PROTOCOL,
  issuer,
  clientId,
  redirectUri,
  scopes: ["openid", "groups"],
});

async function authorized() {
  const provider = new Provider();
  const verifier = new Verifier();
  const sessions = new Sessions();
  const broker = new OidcBackendSessionBroker(
    provider,
    verifier,
    sessions,
    () => now,
  );
  const authorization = await broker.authorize(authorizationRequest());
  return { broker, provider, verifier, sessions, authorization };
}

describe("backend OIDC exchange/session broker contract", () => {
  it("returns a one-time browser ticket and opaque session while keeping provider tokens backend-only", async () => {
    const { broker, verifier, sessions, authorization } = await authorized();
    expect(authorization).toMatchObject({
      protocol: OIDC_BROKER_PROTOCOL,
      issuedAt: now,
      expiresAt: now + 60_000,
    });
    expect(authorization.provenance).toMatchObject({
      providerId: "test-oidc",
      providerVersion: "2.1.0",
      keyRotation: "jwks-kid-refresh",
      tokenStorage: "memory-only",
    });
    expect(JSON.stringify(authorization)).not.toMatch(
      /secret|access-token|refresh-token/,
    );

    const result = await broker.exchange({
      protocol: OIDC_BROKER_PROTOCOL,
      ticket: authorization.ticket,
      code: "authorization-code",
      binding: authorization.binding,
    });
    expect(result).toMatchObject({
      sessionId: "session_abcdefghijklmnopqrstuvwxyz123456",
      subject: "user-1",
      provenance: {
        keyId: "rotated-2026-10",
        keyAlgorithm: "RS256",
        jwksFetchedAt: now - 1_000,
      },
    });
    expect(JSON.stringify(result)).not.toMatch(
      /access-token|refresh-token|signed-id-token/,
    );
    expect(verifier.calls[0]).toEqual({
      token: "signed-id-token",
      binding: authorization.binding,
    });
    expect(sessions.inputs[0]).toMatchObject({
      accessToken: "access-token",
      refreshToken: "refresh-token",
    });
    await expect(
      broker.exchange({
        protocol: OIDC_BROKER_PROTOCOL,
        ticket: authorization.ticket,
        code: "replay",
        binding: authorization.binding,
      }),
    ).rejects.toThrow(/used|missing/i);
  });

  it("rejects unknown fields, browser client secrets, oversized codes, and unadvertised bindings", async () => {
    const { broker } = await authorized();
    await expect(
      broker.authorize({
        ...authorizationRequest(),
        clientSecret: "must-never-be-in-browser",
      }),
    ).rejects.toThrow(/schema/i);
    await expect(
      broker.authorize({
        ...authorizationRequest(),
        redirectUri: "https://evil.example.test/callback",
      }),
    ).rejects.toThrow(/does not match/i);
    const good = await broker.authorize(authorizationRequest());
    await expect(
      broker.exchange({
        protocol: OIDC_BROKER_PROTOCOL,
        ticket: good.ticket,
        code: "x".repeat(4_097),
        binding: good.binding,
      }),
    ).rejects.toThrow(/schema|values/i);
  });

  it("consumes the ticket and fails closed on binding field substitution", async () => {
    const substitutions = [
      ["issuer", "https://evil.example.test"],
      ["clientId", "other-client"],
      ["redirectUri", "https://evil.example.test/callback"],
      ["state", "A".repeat(43)],
      ["nonce", "B".repeat(43)],
    ] as const;
    for (const [field, value] of substitutions) {
      const { broker, provider, authorization } = await authorized();
      const forged = { ...authorization.binding, [field]: value };
      await expect(
        broker.exchange({
          protocol: OIDC_BROKER_PROTOCOL,
          ticket: authorization.ticket,
          code: "code",
          binding: forged,
        }),
      ).rejects.toThrow(/binding mismatch/i);
      expect(provider.exchangeCalls).toBe(0);
      await expect(
        broker.exchange({
          protocol: OIDC_BROKER_PROTOCOL,
          ticket: authorization.ticket,
          code: "code",
          binding: authorization.binding,
        }),
      ).rejects.toThrow(/used/i);
    }
  });

  it("rejects expired tickets, provider drift, malformed provenance, and identity audience drift", async () => {
    let time = now;
    const provider = new Provider();
    const verifier = new Verifier();
    const broker = new OidcBackendSessionBroker(
      provider,
      verifier,
      new Sessions(),
      () => time,
    );
    const expired = await broker.authorize(authorizationRequest());
    time = expired.expiresAt;
    await expect(
      broker.exchange({
        protocol: OIDC_BROKER_PROTOCOL,
        ticket: expired.ticket,
        code: "code",
        binding: expired.binding,
      }),
    ).rejects.toThrow(/expired/i);

    time = now;
    const drifted = await broker.authorize(authorizationRequest());
    provider.advertised = { ...capabilities, clientId: "different" };
    await expect(
      broker.exchange({
        protocol: OIDC_BROKER_PROTOCOL,
        ticket: drifted.ticket,
        code: "code",
        binding: drifted.binding,
      }),
    ).rejects.toThrow(/changed/i);
    expect(() =>
      parseOidcBrokerCapabilities({ ...capabilities, surprise: true }),
    ).toThrow(/schema/i);

    const badVerifier: OidcBrokerTokenVerifier = {
      verify: async () => ({ ...identity, audience: ["other"] }),
    };
    const broker2 = new OidcBackendSessionBroker(
      new Provider(),
      badVerifier,
      new Sessions(),
      () => now,
    );
    const request = await broker2.authorize(authorizationRequest());
    await expect(
      broker2.exchange({
        protocol: OIDC_BROKER_PROTOCOL,
        ticket: request.ticket,
        code: "code",
        binding: request.binding,
      }),
    ).rejects.toThrow(/issuer and client/i);
  });

  it("propagates cancellation and enforces a bounded timeout", async () => {
    const hanging: OidcBrokerProvider = {
      advertise: async () => new Promise(() => undefined),
      authorizationUrl: async () => "",
      exchange: async () => {
        throw new Error("unreachable");
      },
    };
    const broker = new OidcBackendSessionBroker(
      hanging,
      new Verifier(),
      new Sessions(),
      () => now,
    );
    const controller = new AbortController();
    controller.abort();
    await expect(
      broker.authorize(authorizationRequest(), { signal: controller.signal }),
    ).rejects.toThrow(/cancelled/i);

    vi.useFakeTimers();
    try {
      const pending = broker.authorize(authorizationRequest(), {
        timeoutMs: 10,
      });
      const assertion = expect(pending).rejects.toThrow(/timed out/i);
      await vi.advanceTimersByTimeAsync(10);
      await assertion;
    } finally {
      vi.useRealTimers();
    }
  });
});
