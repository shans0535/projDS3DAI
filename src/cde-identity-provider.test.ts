import { describe, expect, it, vi } from "vitest";
import {
  OIDC_BROKER_PROTOCOL,
  type OidcBrokerBinding,
  type OidcBrokerTokenVerifier,
} from "./cde-identity-broker";
import {
  BackendIdentityProviderHandler,
  type BackendIdentityProviderConfiguration,
} from "./cde-identity-provider";

const issuer = "https://identity.example.test";
const redirectUri = "https://app.example.test/auth/callback";
const configuration: BackendIdentityProviderConfiguration = {
  providerId: "reference-idp",
  providerVersion: "1.0.0",
  issuer,
  clientId: "formai-cde",
  clientSecret: "backend-secret",
  redirectUri,
  authorizationEndpoint: `${issuer}/authorize`,
  tokenEndpoint: `${issuer}/token`,
  jwksUri: `${issuer}/jwks`,
  maxTicketTtlMs: 60_000,
};

const verifier: OidcBrokerTokenVerifier = {
  async verify(_token: string, binding: OidcBrokerBinding) {
    const now = Date.now();
    return {
      subject: "user-1",
      issuer: binding.issuer,
      audience: [binding.clientId],
      expiresAt: now + 300_000,
      claims: Object.freeze({ sub: "user-1" }),
      jwt: {
        signatureVerified: true,
        algorithm: "RS256",
        keyId: "rotated-key",
        jwksUri: `${issuer}/jwks`,
        jwksFetchedAt: now - 1_000,
        jwksExpiresAt: now + 60_000,
      },
    };
  },
};

const authorizationRequest = (overrides = {}) => ({
  protocol: OIDC_BROKER_PROTOCOL,
  issuer,
  clientId: configuration.clientId,
  redirectUri,
  scopes: ["openid"],
  ...overrides,
});

function tokenTransport(
  capture: Array<{ url: string; init?: RequestInit }>,
): typeof fetch {
  return (async (input: URL | RequestInfo, init?: RequestInit) => {
    capture.push({ url: String(input), init });
    return new Response(
      JSON.stringify({
        access_token: "access-secret",
        refresh_token: "refresh-secret",
        id_token: "id-secret",
        expires_in: 300,
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  }) as typeof fetch;
}

describe("configurable backend identity provider reference handler", () => {
  it("rejects authorization issuer, clientId, and redirectUri mismatches against immutable configuration", async () => {
    const mismatches = [
      ["issuer", "https://other.example.test"],
      ["clientId", "other-client"],
      ["redirectUri", "https://other.example.test/callback"],
    ] as const;
    for (const [field, value] of mismatches) {
      const handler = new BackendIdentityProviderHandler(
        configuration,
        verifier,
        tokenTransport([]),
      );
      await expect(
        handler.authorize(authorizationRequest({ [field]: value })),
      ).rejects.toThrow(/does not match/i);
    }
  });

  it("binds the authorization URL and backend token request to configured values", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const handler = new BackendIdentityProviderHandler(
      configuration,
      verifier,
      tokenTransport(calls),
    );
    const authorization = await handler.authorize(authorizationRequest());
    const url = new URL(authorization.authorizationUrl);
    expect(url.origin + url.pathname).toBe(`${issuer}/authorize`);
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      client_id: configuration.clientId,
      redirect_uri: redirectUri,
      state: authorization.binding.state,
      nonce: authorization.binding.nonce,
      code_challenge_method: "S256",
    });

    await handler.exchange({
      protocol: OIDC_BROKER_PROTOCOL,
      ticket: authorization.ticket,
      code: "provider-code",
      binding: authorization.binding,
    });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`${issuer}/token`);
    expect(calls[0].init).toMatchObject({
      method: "POST",
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
    });
    expect(
      Object.fromEntries(calls[0].init!.body as URLSearchParams),
    ).toMatchObject({
      code: "provider-code",
      client_id: configuration.clientId,
      client_secret: "backend-secret",
      redirect_uri: redirectUri,
    });
  });

  it("reports bounded reference operations and truthful JWKS/key-rotation metadata", () => {
    const handler = new BackendIdentityProviderHandler(
      configuration,
      verifier,
      tokenTransport([]),
    );
    expect(handler.metadata).toEqual({
      runtime: "backend-reference",
      hostedProduction: false,
      operations: {
        authorize: true,
        exchange: true,
        revokeSession: true,
        refresh: false,
      },
      binding: { issuer, clientId: configuration.clientId, redirectUri },
      jwks: { uri: `${issuer}/jwks`, rotation: "jwks-kid-refresh" },
      credentialStorage: "backend-memory-only",
    });
  });

  it("never reads or writes browser storage and never returns provider credentials", async () => {
    const storage = {
      getItem: vi.fn(),
      setItem: vi.fn(),
      removeItem: vi.fn(),
      clear: vi.fn(),
    };
    vi.stubGlobal("localStorage", storage);
    vi.stubGlobal("sessionStorage", storage);
    try {
      const calls: Array<{ url: string; init?: RequestInit }> = [];
      const handler = new BackendIdentityProviderHandler(
        configuration,
        verifier,
        tokenTransport(calls),
      );
      const authorization = await handler.authorize(authorizationRequest());
      const session = await handler.exchange({
        protocol: OIDC_BROKER_PROTOCOL,
        ticket: authorization.ticket,
        code: "provider-code",
        binding: authorization.binding,
      });
      expect(
        JSON.stringify({ authorization, session, metadata: handler.metadata }),
      ).not.toMatch(/backend-secret|access-secret|refresh-secret|id-secret/);
      expect(storage.getItem).not.toHaveBeenCalled();
      expect(storage.setItem).not.toHaveBeenCalled();
      expect(handler.revokeSession(session.sessionId)).toBe(true);
      expect(handler.revokeSession(session.sessionId)).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("rejects issuer-origin endpoint drift and propagates cancellation without transport", async () => {
    expect(
      () =>
        new BackendIdentityProviderHandler(
          {
            ...configuration,
            tokenEndpoint: "https://evil.example.test/token",
          },
          verifier,
          tokenTransport([]),
        ),
    ).toThrow(/issuer origin/i);
    const transport = vi.fn(tokenTransport([]));
    const handler = new BackendIdentityProviderHandler(
      configuration,
      verifier,
      transport,
    );
    const controller = new AbortController();
    controller.abort();
    await expect(
      handler.authorize(authorizationRequest(), { signal: controller.signal }),
    ).rejects.toThrow(/cancelled/i);
    expect(transport).not.toHaveBeenCalled();
  });
});
