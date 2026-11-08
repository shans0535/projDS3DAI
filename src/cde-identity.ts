import type { CdeRole } from "./cde-sync";
import { OfflineJwksVerifier } from "./cde-jwks";

export type { JwksAdapter, JwksEnvelope } from "./cde-jwks";
export { JWKS_LIMITS, OfflineJwksVerifier, parseJwks } from "./cde-jwks";

export const OIDC_LIMITS = Object.freeze({
  urlLength: 2_048,
  clientIdLength: 128,
  scopeCount: 16,
  scopeLength: 80,
  transactionTtlMs: 10 * 60_000,
  tokenTtlMs: 60 * 60_000,
  clockSkewSeconds: 60,
  jwtBytes: 16_384,
  jwtSegmentLength: 12_000,
  claimCount: 64,
  claimDepth: 4,
  claimStringLength: 2_048,
} as const);

export interface OidcDiscoveryMetadata {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  revocation_endpoint?: string;
  jwks_uri?: string;
  code_challenge_methods_supported?: readonly string[];
}

export interface OidcConfiguration {
  issuer: string;
  clientId: string;
  redirectUris: readonly string[];
  allowedScopes: readonly string[];
  authorizationEndpoint?: string;
  tokenEndpoint?: string;
  revocationEndpoint?: string;
  discovery?: OidcDiscoveryMetadata;
  transactionTtlMs?: number;
  maxTokenTtlMs?: number;
  clockSkewSeconds?: number;
}

export interface IdentityCrypto {
  randomBytes(length: number): Uint8Array;
  sha256(value: Uint8Array): Promise<Uint8Array>;
}

export interface TokenExchangeRequest {
  tokenEndpoint: string;
  clientId: string;
  code: string;
  redirectUri: string;
  codeVerifier: string;
}

export interface OidcTokenResponse {
  access_token: string;
  token_type: string;
  expires_in: number;
  id_token: string;
  refresh_token?: string;
}

export interface IdentityTransport {
  exchange(request: TokenExchangeRequest): Promise<OidcTokenResponse>;
  revoke?(
    endpoint: string,
    token: string,
    hint: "access_token" | "refresh_token",
  ): Promise<void>;
}

export interface JwtValidationBoundary {
  signatureVerified: true;
  algorithm: "RS256" | "ES256";
  keyId: string;
  jwksUri?: string;
  jwksFetchedAt: number;
  jwksExpiresAt: number;
}

export interface ValidatedIdentity {
  subject: string;
  issuer: string;
  audience: readonly string[];
  expiresAt: number;
  claims: Readonly<Record<string, unknown>>;
  jwt: JwtValidationBoundary;
}

export interface AuthorizationRequest {
  url: string;
  state: string;
  nonce: string;
  expiresAt: number;
}

export interface IdentitySessionStatus {
  status: "signed-out" | "authorizing" | "authenticated" | "expired";
  subject?: string;
  expiresAt?: number;
  signatureVerified: boolean;
}

interface Transaction {
  state: string;
  nonce: string;
  verifier: string;
  redirectUri: string;
  expiresAt: number;
}

interface MemorySession {
  identity: ValidatedIdentity;
  accessToken: string;
  refreshToken?: string;
  accessExpiresAt: number;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });
const roles: readonly CdeRole[] = ["viewer", "editor", "manager"];
const roleRank: Readonly<Record<CdeRole, number>> = {
  viewer: 0,
  editor: 1,
  manager: 2,
};

function record(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.getPrototypeOf(value) === Object.prototype
  );
}

function boundedString(
  value: unknown,
  max: number = OIDC_LIMITS.claimStringLength,
): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= max;
}

function base64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

function decodeBase64Url(value: string): Uint8Array {
  if (
    !/^[A-Za-z0-9_-]+$/.test(value) ||
    value.length > OIDC_LIMITS.jwtSegmentLength
  )
    throw new Error("Malformed or oversized JWT segment");
  const padded =
    value.replace(/-/g, "+").replace(/_/g, "/") +
    "===".slice((value.length + 3) % 4);
  let binary: string;
  try {
    binary = atob(padded);
  } catch {
    throw new Error("Malformed JWT encoding");
  }
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function requireHttpsUrl(raw: string, label: string): URL {
  if (!boundedString(raw, OIDC_LIMITS.urlLength))
    throw new Error(`Invalid ${label}`);
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`Invalid ${label}`);
  }
  if (url.protocol !== "https:" || url.username || url.password || url.hash)
    throw new Error(
      `${label} must be an HTTPS URL without credentials or fragment`,
    );
  return url;
}

function exactRedirect(raw: string): string {
  const url = requireHttpsUrl(raw, "redirect URI");
  if (url.search)
    throw new Error("Redirect URI query parameters are not allowed");
  return url.href;
}

function validateTree(value: unknown, depth = 0): boolean {
  if (depth > OIDC_LIMITS.claimDepth) return false;
  if (value === null || typeof value === "boolean" || typeof value === "number")
    return true;
  if (typeof value === "string")
    return value.length <= OIDC_LIMITS.claimStringLength;
  if (Array.isArray(value))
    return (
      value.length <= OIDC_LIMITS.claimCount &&
      value.every((item) => validateTree(item, depth + 1))
    );
  if (!record(value) || Object.keys(value).length > OIDC_LIMITS.claimCount)
    return false;
  return Object.entries(value).every(
    ([key, item]) => key.length <= 80 && validateTree(item, depth + 1),
  );
}

function parseJwt(token: string): {
  header: Record<string, unknown>;
  claims: Record<string, unknown>;
  signingInput: Uint8Array;
  signature: Uint8Array;
} {
  if (!boundedString(token, OIDC_LIMITS.jwtBytes))
    throw new Error("Malformed or oversized ID token");
  const parts = token.split(".");
  if (parts.length !== 3 || !parts[2])
    throw new Error("ID token must be a signed JWT serialization");
  const parse = (part: string): Record<string, unknown> => {
    let value: unknown;
    try {
      value = JSON.parse(decoder.decode(decodeBase64Url(part)));
    } catch {
      throw new Error("Malformed JWT JSON");
    }
    if (!record(value) || !validateTree(value))
      throw new Error("JWT claims exceed bounds");
    return value;
  };
  return {
    header: parse(parts[0]!),
    claims: parse(parts[1]!),
    signingInput: encoder.encode(`${parts[0]}.${parts[1]}`),
    signature: decodeBase64Url(parts[2]!),
  };
}

export function validateOidcConfiguration(input: OidcConfiguration): Readonly<
  Required<
    Pick<
      OidcConfiguration,
      "issuer" | "clientId" | "redirectUris" | "allowedScopes"
    >
  > & {
    authorizationEndpoint: string;
    tokenEndpoint: string;
    revocationEndpoint?: string;
    jwksUri?: string;
    transactionTtlMs: number;
    maxTokenTtlMs: number;
    clockSkewSeconds: number;
  }
> {
  const issuer = requireHttpsUrl(input.issuer, "issuer").href.replace(
    /\/$/,
    "",
  );
  if (!boundedString(input.clientId, OIDC_LIMITS.clientIdLength))
    throw new Error("Invalid client ID");
  if (!input.redirectUris.length || input.redirectUris.length > 8)
    throw new Error("Invalid redirect URI allowlist");
  const redirectUris = [...new Set(input.redirectUris.map(exactRedirect))];
  if (
    !input.allowedScopes.length ||
    input.allowedScopes.length > OIDC_LIMITS.scopeCount ||
    !input.allowedScopes.includes("openid") ||
    input.allowedScopes.some((scope) => !/^[A-Za-z0-9._:-]{1,80}$/.test(scope))
  )
    throw new Error("Invalid scope allowlist");
  const discovery = input.discovery;
  if (
    discovery &&
    requireHttpsUrl(discovery.issuer, "discovery issuer").href.replace(
      /\/$/,
      "",
    ) !== issuer
  )
    throw new Error("Discovery issuer mismatch");
  if (
    discovery?.code_challenge_methods_supported &&
    !discovery.code_challenge_methods_supported.includes("S256")
  )
    throw new Error("Provider metadata does not support PKCE S256");
  const authorizationEndpoint = requireHttpsUrl(
    input.authorizationEndpoint ?? discovery?.authorization_endpoint ?? "",
    "authorization endpoint",
  ).href;
  const tokenEndpoint = requireHttpsUrl(
    input.tokenEndpoint ?? discovery?.token_endpoint ?? "",
    "token endpoint",
  ).href;
  const revocationRaw =
    input.revocationEndpoint ?? discovery?.revocation_endpoint;
  const jwksRaw = discovery?.jwks_uri;
  const transactionTtlMs =
    input.transactionTtlMs ?? OIDC_LIMITS.transactionTtlMs;
  const maxTokenTtlMs = input.maxTokenTtlMs ?? OIDC_LIMITS.tokenTtlMs;
  const clockSkewSeconds =
    input.clockSkewSeconds ?? OIDC_LIMITS.clockSkewSeconds;
  if (
    transactionTtlMs < 1_000 ||
    transactionTtlMs > OIDC_LIMITS.transactionTtlMs ||
    maxTokenTtlMs < 1_000 ||
    maxTokenTtlMs > OIDC_LIMITS.tokenTtlMs ||
    clockSkewSeconds < 0 ||
    clockSkewSeconds > 300
  )
    throw new Error("Invalid identity lifetime bounds");
  return Object.freeze({
    issuer,
    clientId: input.clientId,
    redirectUris: Object.freeze(redirectUris),
    allowedScopes: Object.freeze([...new Set(input.allowedScopes)]),
    authorizationEndpoint,
    tokenEndpoint,
    revocationEndpoint: revocationRaw
      ? requireHttpsUrl(revocationRaw, "revocation endpoint").href
      : undefined,
    jwksUri: jwksRaw ? requireHttpsUrl(jwksRaw, "JWKS URI").href : undefined,
    transactionTtlMs,
    maxTokenTtlMs,
    clockSkewSeconds,
  });
}

export async function validateIdToken(
  token: string,
  expected: {
    issuer: string;
    clientId: string;
    nonce: string;
    now: number;
    clockSkewSeconds: number;
    jwksUri?: string;
    verifier: OfflineJwksVerifier;
  },
): Promise<ValidatedIdentity> {
  const { header, claims, signingInput, signature } = parseJwt(token);
  if (
    (header.alg !== "RS256" && header.alg !== "ES256") ||
    !boundedString(header.kid, 128)
  )
    throw new Error("ID token algorithm or kid is invalid");
  const verification = await expected.verifier.verify(
    expected.issuer,
    expected.jwksUri,
    header.alg,
    header.kid,
    signingInput,
    signature,
  );
  if (claims.iss !== expected.issuer || claims.nonce !== expected.nonce)
    throw new Error("ID token issuer or nonce mismatch");
  const audience =
    typeof claims.aud === "string"
      ? [claims.aud]
      : Array.isArray(claims.aud) &&
          claims.aud.every((item) => typeof item === "string")
        ? claims.aud
        : [];
  if (!audience.includes(expected.clientId))
    throw new Error("ID token audience mismatch");
  if (
    !boundedString(claims.sub, 256) ||
    !Number.isSafeInteger(claims.exp) ||
    (claims.iat !== undefined && !Number.isSafeInteger(claims.iat))
  )
    throw new Error("ID token required claims are invalid");
  const nowSeconds = Math.floor(expected.now / 1000);
  if (
    (claims.exp as number) <= nowSeconds - expected.clockSkewSeconds ||
    ((claims.iat as number | undefined) !== undefined &&
      (claims.iat as number) > nowSeconds + expected.clockSkewSeconds)
  )
    throw new Error("ID token is expired or issued in the future");
  return Object.freeze({
    subject: claims.sub,
    issuer: expected.issuer,
    audience: Object.freeze(audience),
    expiresAt: (claims.exp as number) * 1000,
    claims: Object.freeze({ ...claims }),
    jwt: Object.freeze({
      signatureVerified: true,
      algorithm: verification.algorithm,
      keyId: verification.keyId,
      jwksUri: expected.jwksUri,
      jwksFetchedAt: verification.fetchedAt,
      jwksExpiresAt: verification.expiresAt,
    }),
  });
}

export interface ClaimsRoleMapping {
  claim: string;
  values: Readonly<Record<string, CdeRole>>;
  allowlistedRoles: readonly CdeRole[];
  maximumRole?: CdeRole;
}

export function mapClaimsToProjectRole(
  identity: ValidatedIdentity,
  mapping: ClaimsRoleMapping,
): CdeRole | undefined {
  if (identity.jwt.signatureVerified !== true)
    throw new Error("Role mapping requires verified ID-token claims");
  const claims = identity.claims;
  if (
    !/^[A-Za-z0-9_.:-]{1,80}$/.test(mapping.claim) ||
    !mapping.allowlistedRoles.length ||
    mapping.allowlistedRoles.some((role) => !roles.includes(role))
  )
    throw new Error("Invalid role mapping policy");
  const raw = claims[mapping.claim];
  const values =
    typeof raw === "string"
      ? [raw]
      : Array.isArray(raw) && raw.every((item) => typeof item === "string")
        ? raw
        : [];
  const maximum = mapping.maximumRole ?? "manager";
  const candidates = values
    .map((value) => mapping.values[value])
    .filter(
      (role): role is CdeRole =>
        role !== undefined &&
        mapping.allowlistedRoles.includes(role) &&
        roleRank[role] <= roleRank[maximum],
    );
  return candidates.sort((a, b) => roleRank[b] - roleRank[a])[0];
}

export class OidcIdentityClient {
  readonly #config: ReturnType<typeof validateOidcConfiguration>;
  #transaction?: Transaction;
  #session?: MemorySession;

  constructor(
    config: OidcConfiguration,
    readonly crypto: IdentityCrypto,
    readonly transport: IdentityTransport,
    readonly verifier: OfflineJwksVerifier,
    readonly now: () => number = () => Date.now(),
  ) {
    this.#config = validateOidcConfiguration(config);
  }

  async beginAuthorization(
    redirectUri: string,
    scopes: readonly string[] = this.#config.allowedScopes,
  ): Promise<AuthorizationRequest> {
    const canonicalRedirect = exactRedirect(redirectUri);
    if (!this.#config.redirectUris.includes(canonicalRedirect))
      throw new Error("Redirect URI is not allowlisted");
    if (
      !scopes.length ||
      scopes.some((scope) => !this.#config.allowedScopes.includes(scope)) ||
      !scopes.includes("openid")
    )
      throw new Error("Requested scopes are not allowlisted");
    const state = base64Url(this.crypto.randomBytes(32));
    const nonce = base64Url(this.crypto.randomBytes(32));
    const verifier = base64Url(this.crypto.randomBytes(64));
    if (
      state.length < 43 ||
      nonce.length < 43 ||
      verifier.length < 43 ||
      verifier.length > 128
    )
      throw new Error("Crypto provider returned insufficient entropy");
    const challenge = base64Url(
      await this.crypto.sha256(encoder.encode(verifier)),
    );
    const expiresAt = this.now() + this.#config.transactionTtlMs;
    this.#transaction = {
      state,
      nonce,
      verifier,
      redirectUri: canonicalRedirect,
      expiresAt,
    };
    const url = new URL(this.#config.authorizationEndpoint);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("client_id", this.#config.clientId);
    url.searchParams.set("redirect_uri", canonicalRedirect);
    url.searchParams.set("scope", [...new Set(scopes)].join(" "));
    url.searchParams.set("state", state);
    url.searchParams.set("nonce", nonce);
    url.searchParams.set("code_challenge", challenge);
    url.searchParams.set("code_challenge_method", "S256");
    return { url: url.href, state, nonce, expiresAt };
  }

  async handleCallback(callbackUrl: string): Promise<ValidatedIdentity> {
    const transaction = this.#transaction;
    this.#transaction = undefined;
    if (!transaction || transaction.expiresAt <= this.now())
      throw new Error("Authorization transaction is missing or expired");
    let callback: URL;
    try {
      callback = new URL(callbackUrl);
    } catch {
      throw new Error("Invalid callback URL");
    }
    if (
      `${callback.origin}${callback.pathname}` !== transaction.redirectUri ||
      callback.hash
    )
      throw new Error("Callback redirect URI mismatch");
    if (callback.searchParams.get("state") !== transaction.state)
      throw new Error("Authorization state mismatch");
    if (callback.searchParams.has("error"))
      throw new Error("Authorization provider returned an error");
    const code = callback.searchParams.get("code");
    if (
      !boundedString(code, 2_048) ||
      callback.searchParams.getAll("code").length !== 1 ||
      callback.searchParams.getAll("state").length !== 1
    )
      throw new Error("Authorization code is invalid");
    const tokens = await this.transport.exchange({
      tokenEndpoint: this.#config.tokenEndpoint,
      clientId: this.#config.clientId,
      code,
      redirectUri: transaction.redirectUri,
      codeVerifier: transaction.verifier,
    });
    if (
      tokens.token_type.toLowerCase() !== "bearer" ||
      !boundedString(tokens.access_token, 8_192) ||
      !Number.isFinite(tokens.expires_in) ||
      tokens.expires_in <= 0
    )
      throw new Error("Token response is invalid");
    const identity = await validateIdToken(tokens.id_token, {
      issuer: this.#config.issuer,
      clientId: this.#config.clientId,
      nonce: transaction.nonce,
      now: this.now(),
      clockSkewSeconds: this.#config.clockSkewSeconds,
      jwksUri: this.#config.jwksUri,
      verifier: this.verifier,
    });
    const ttl = Math.min(
      tokens.expires_in * 1000,
      this.#config.maxTokenTtlMs,
      identity.expiresAt - this.now(),
    );
    if (
      ttl <= 0 ||
      (tokens.refresh_token !== undefined &&
        !boundedString(tokens.refresh_token, 8_192))
    )
      throw new Error("Token lifetime or refresh token is invalid");
    this.#session = {
      identity,
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token,
      accessExpiresAt: this.now() + ttl,
    };
    return identity;
  }

  status(): IdentitySessionStatus {
    if (
      this.#session &&
      Math.min(
        this.#session.accessExpiresAt,
        this.#session.identity.expiresAt,
      ) <= this.now()
    ) {
      this.#session = undefined;
      return { status: "expired", signatureVerified: false };
    }
    if (this.#session)
      return {
        status: "authenticated",
        subject: this.#session.identity.subject,
        expiresAt: Math.min(
          this.#session.accessExpiresAt,
          this.#session.identity.expiresAt,
        ),
        signatureVerified: true,
      };
    return {
      status: this.#transaction ? "authorizing" : "signed-out",
      signatureVerified: false,
    };
  }

  accessToken(): string | undefined {
    return this.status().status === "authenticated"
      ? this.#session?.accessToken
      : undefined;
  }

  async logout(): Promise<void> {
    const session = this.#session;
    this.#session = undefined;
    this.#transaction = undefined;
    if (!session || !this.#config.revocationEndpoint || !this.transport.revoke)
      return;
    const attempts: Promise<void>[] = [
      this.transport.revoke(
        this.#config.revocationEndpoint,
        session.accessToken,
        "access_token",
      ),
    ];
    if (session.refreshToken)
      attempts.push(
        this.transport.revoke(
          this.#config.revocationEndpoint,
          session.refreshToken,
          "refresh_token",
        ),
      );
    await Promise.allSettled(attempts);
  }
}
