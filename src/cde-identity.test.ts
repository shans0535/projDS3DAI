import { beforeAll, describe, expect, it } from "vitest";
import {
  JWKS_LIMITS,
  OIDC_LIMITS,
  OfflineJwksVerifier,
  OidcIdentityClient,
  mapClaimsToProjectRole,
  parseJwks,
  validateIdToken,
  type IdentityCrypto,
  type IdentityTransport,
  type JwksEnvelope,
  type OidcTokenResponse,
  type TokenExchangeRequest,
  type ValidatedIdentity,
} from "./cde-identity";

const b64 = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
const json = (value: unknown) =>
  b64(new TextEncoder().encode(JSON.stringify(value)));
const now = 1_700_000_000_000;
let rsa: CryptoKeyPair;
let ec: CryptoKeyPair;
let rsaJwk: JsonWebKey;
let ecJwk: JsonWebKey;

beforeAll(async () => {
  rsa = await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"],
  );
  ec = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  );
  rsaJwk = await crypto.subtle.exportKey("jwk", rsa.publicKey);
  ecJwk = await crypto.subtle.exportKey("jwk", ec.publicKey);
});

async function token(
  algorithm: "RS256" | "ES256",
  kid: string,
  claims: Record<string, unknown>,
  key = algorithm === "RS256" ? rsa.privateKey : ec.privateKey,
  header: Record<string, unknown> = {},
) {
  const first = json({ alg: algorithm, kid, ...header });
  const second = json(claims);
  const input = new TextEncoder().encode(`${first}.${second}`);
  const signature = await crypto.subtle.sign(
    algorithm === "RS256"
      ? { name: "RSASSA-PKCS1-v1_5" }
      : { name: "ECDSA", hash: "SHA-256" },
    key,
    input,
  );
  return `${first}.${second}.${b64(new Uint8Array(signature))}`;
}

const jwks = (
  keys: object[] = [
    { ...rsaJwk, kid: "rsa", alg: "RS256", use: "sig", key_ops: ["verify"] },
  ],
) => ({ keys });
class Adapter {
  calls = 0;
  constructor(public envelopes: JwksEnvelope[]) {}
  async load(): Promise<JwksEnvelope> {
    this.calls++;
    const value = this.envelopes.shift();
    if (!value) throw new Error("No supplied JWKS");
    return value;
  }
}
const envelope = (
  keys = jwks(),
  overrides: Partial<JwksEnvelope> = {},
): JwksEnvelope => ({
  issuer: "https://identity.example.test",
  fetchedAt: now - 1_000,
  expiresAt: now + 60_000,
  jwks: keys,
  ...overrides,
});
const claims = (overrides: Record<string, unknown> = {}) => ({
  iss: "https://identity.example.test",
  aud: "formai-cde",
  sub: "user-1",
  nonce: "nonce",
  iat: now / 1000,
  exp: now / 1000 + 300,
  groups: ["designers"],
  ...overrides,
});
const verify = (
  adapter: Adapter,
  raw: string,
  overrides: Record<string, unknown> = {},
) =>
  validateIdToken(raw, {
    issuer: "https://identity.example.test",
    clientId: "formai-cde",
    nonce: "nonce",
    now,
    clockSkewSeconds: 60,
    jwksUri: "https://identity.example.test/jwks",
    verifier: new OfflineJwksVerifier(adapter, () => now),
    ...overrides,
  });

class FakeCrypto implements IdentityCrypto {
  index = 0;
  randomBytes(length: number) {
    this.index++;
    return Uint8Array.from({ length }, (_, i) => (i + this.index * 29) % 256);
  }
  async sha256(value: Uint8Array) {
    return new Uint8Array(
      await crypto.subtle.digest("SHA-256", new Uint8Array(value).buffer),
    );
  }
}
class Transport implements IdentityTransport {
  response!: OidcTokenResponse;
  requests: TokenExchangeRequest[] = [];
  async exchange(request: TokenExchangeRequest) {
    this.requests.push(request);
    return this.response;
  }
}
const configuration = {
  issuer: "https://identity.example.test",
  clientId: "formai-cde",
  redirectUris: ["https://app.example.test/auth/callback"],
  allowedScopes: ["openid", "groups"],
  discovery: {
    issuer: "https://identity.example.test",
    authorization_endpoint: "https://identity.example.test/authorize",
    token_endpoint: "https://identity.example.test/token",
    jwks_uri: "https://identity.example.test/jwks",
    code_challenge_methods_supported: ["S256"],
  },
} as const;

async function callbackFlow(adapter: Adapter) {
  const transport = new Transport();
  const client = new OidcIdentityClient(
    configuration,
    new FakeCrypto(),
    transport,
    new OfflineJwksVerifier(adapter, () => now),
    () => now,
  );
  const request = await client.beginAuthorization(
    configuration.redirectUris[0],
  );
  transport.response = {
    access_token: "ephemeral",
    token_type: "Bearer",
    expires_in: 300,
    id_token: await token("RS256", "rsa", claims({ nonce: request.nonce })),
  };
  return { client, request, transport };
}

describe("bounded offline OIDC JWKS verification", () => {
  it("verifies generated RS256 and ES256 signatures before exposing claims", async () => {
    const rs = await verify(
      new Adapter([envelope()]),
      await token("RS256", "rsa", claims()),
    );
    const esKeys = jwks([
      { ...ecJwk, kid: "ec", alg: "ES256", use: "sig", key_ops: ["verify"] },
    ]);
    const es = await verify(
      new Adapter([envelope(esKeys)]),
      await token("ES256", "ec", claims()),
    );
    expect(rs.jwt).toMatchObject({
      signatureVerified: true,
      algorithm: "RS256",
      keyId: "rsa",
    });
    expect(es.jwt).toMatchObject({
      signatureVerified: true,
      algorithm: "ES256",
      keyId: "ec",
    });
  });

  it("rejects tampering, alg none/confusion, unsupported curves/exponents, and incompatible metadata", async () => {
    const valid = await token("RS256", "rsa", claims());
    const tampered = valid.replace(
      json(claims()),
      json(claims({ sub: "attacker" })),
    );
    await expect(verify(new Adapter([envelope()]), tampered)).rejects.toThrow(
      /signature/i,
    );
    const none = `${json({ alg: "none", kid: "rsa" })}.${json(claims())}.AA`;
    await expect(verify(new Adapter([envelope()]), none)).rejects.toThrow(
      /algorithm/i,
    );
    const confused = await token("ES256", "rsa", claims(), ec.privateKey);
    await expect(verify(new Adapter([envelope()]), confused)).rejects.toThrow(
      /incompatible/i,
    );
    expect(() =>
      parseJwks(jwks([{ ...ecJwk, kid: "x", alg: "ES256", crv: "P-384" }])),
    ).toThrow(/curve/i);
    expect(() =>
      parseJwks(jwks([{ ...rsaJwk, kid: "x", alg: "RS256", e: "Aw" }])),
    ).toThrow(/exponent/i);
    expect(() =>
      parseJwks(jwks([{ ...rsaJwk, kid: "x", alg: "RS256", use: "enc" }])),
    ).toThrow(/use/i);
  });

  it("validates issuer, audience, nonce, timestamps, and malformed or oversized JWTs", async () => {
    for (const [changed, message] of [
      [{ iss: "https://evil.test" }, /issuer/i],
      [{ aud: "other" }, /audience/i],
      [{ nonce: "wrong" }, /nonce/i],
      [{ exp: now / 1000 - 100 }, /expired/i],
    ] as const)
      await expect(
        verify(
          new Adapter([envelope()]),
          await token("RS256", "rsa", claims(changed)),
        ),
      ).rejects.toThrow(message);
    await expect(verify(new Adapter([envelope()]), "broken")).rejects.toThrow(
      /signed JWT/i,
    );
    await expect(
      verify(
        new Adapter([envelope()]),
        `a.${"a".repeat(OIDC_LIMITS.jwtBytes)}.b`,
      ),
    ).rejects.toThrow(/oversized/i);
  });

  it("strictly bounds JWKS schema, bytes, key count, strings, and duplicate or missing kid", () => {
    expect(() =>
      parseJwks(
        JSON.stringify({ keys: [], padding: "x".repeat(JWKS_LIMITS.bytes) }),
      ),
    ).toThrow(/byte limit/i);
    expect(() =>
      parseJwks({
        keys: Array.from({ length: JWKS_LIMITS.keys + 1 }, () => ({})),
      }),
    ).toThrow(/key count/i);
    expect(() => parseJwks(jwks([{ ...rsaJwk, alg: "RS256" }]))).toThrow(
      /kid/i,
    );
    expect(() =>
      parseJwks(
        jwks([
          { ...rsaJwk, kid: "same", alg: "RS256" },
          { ...rsaJwk, kid: "same", alg: "RS256" },
        ]),
      ),
    ).toThrow(/duplicate/i);
    expect(() =>
      parseJwks(
        jwks([
          { ...rsaJwk, kid: "x".repeat(JWKS_LIMITS.kid + 1), alg: "RS256" },
        ]),
      ),
    ).toThrow(/kid/i);
  });

  it("refreshes once for exact missing kid rotation, never chooses an arbitrary key, and rejects stale provenance", async () => {
    const rotated = {
      ...rsaJwk,
      kid: "new",
      alg: "RS256",
      use: "sig",
      key_ops: ["verify"],
    };
    const adapter = new Adapter([envelope(), envelope(jwks([rotated]))]);
    const identity = await verify(
      adapter,
      await token("RS256", "new", claims()),
    );
    expect(identity.jwt.keyId).toBe("new");
    expect(adapter.calls).toBe(2);
    await expect(
      verify(
        new Adapter([envelope(), envelope()]),
        await token("RS256", "missing", claims()),
      ),
    ).rejects.toThrow(/exact/i);
    await expect(
      verify(
        new Adapter([envelope(undefined, { expiresAt: now - 1 })]),
        await token("RS256", "rsa", claims()),
      ),
    ).rejects.toThrow(/stale/i);
    await expect(
      verify(
        new Adapter([envelope(undefined, { issuer: "https://evil.test" })]),
        await token("RS256", "rsa", claims()),
      ),
    ).rejects.toThrow(/provenance/i);
  });

  it("integrates signature verification into callback and maps roles only from verified identity", async () => {
    const { client, request } = await callbackFlow(new Adapter([envelope()]));
    const identity = await client.handleCallback(
      `${configuration.redirectUris[0]}?code=x&state=${request.state}`,
    );
    expect(client.status()).toMatchObject({
      status: "authenticated",
      signatureVerified: true,
    });
    expect(client.accessToken()).toBe("ephemeral");
    expect(
      mapClaimsToProjectRole(identity, {
        claim: "groups",
        values: { designers: "editor", admins: "manager" },
        allowlistedRoles: ["viewer", "editor"],
        maximumRole: "editor",
      }),
    ).toBe("editor");
    const forged = {
      ...identity,
      jwt: { ...identity.jwt, signatureVerified: false },
    } as unknown as ValidatedIdentity;
    expect(() =>
      mapClaimsToProjectRole(forged, {
        claim: "groups",
        values: { designers: "editor" },
        allowlistedRoles: ["editor"],
      }),
    ).toThrow(/verified/i);
  });
});
