import {
  OIDC_BROKER_PROTOCOL,
  OidcBackendSessionBroker,
  OidcBrokerError,
  parseOidcBrokerCapabilities,
  type OidcBrokerAuthorizationRequest,
  type OidcBrokerExchangeRequest,
  type OidcBrokerProvider,
  type OidcBrokerProviderCapabilities,
  type OidcBrokerSessionStore,
  type OidcBrokerTokenVerifier,
} from "./cde-identity-broker";
import type { ValidatedIdentity } from "./cde-identity";

export interface BackendIdentityProviderConfiguration {
  providerId: string;
  providerVersion: string;
  issuer: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  jwksUri: string;
  maxTicketTtlMs?: number;
}

export interface BackendIdentityOperationalMetadata {
  runtime: "backend-reference";
  hostedProduction: false;
  operations: Readonly<{
    authorize: true;
    exchange: true;
    revokeSession: true;
    refresh: false;
  }>;
  binding: Readonly<{ issuer: string; clientId: string; redirectUri: string }>;
  jwks: Readonly<{ uri: string; rotation: "jwks-kid-refresh" }>;
  credentialStorage: "backend-memory-only";
}

interface MemorySession {
  identity: ValidatedIdentity;
  accessToken: string;
  refreshToken?: string;
  expiresAt: number;
}

const exactKeys = (value: object, keys: readonly string[]) => {
  const actual = Object.keys(value);
  return (
    actual.length === keys.length && actual.every((key) => keys.includes(key))
  );
};

function endpoint(raw: string, label: string): string {
  try {
    const value = new URL(raw);
    if (
      value.protocol !== "https:" ||
      value.username ||
      value.password ||
      value.hash ||
      value.search
    )
      throw new Error();
    return value.href;
  } catch {
    throw new OidcBrokerError(
      `${label} must be a credential-free HTTPS URL without query or fragment`,
    );
  }
}

function randomId(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes))
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

function parseConfiguration(
  input: BackendIdentityProviderConfiguration,
): Required<BackendIdentityProviderConfiguration> {
  const allowed = [
    "providerId",
    "providerVersion",
    "issuer",
    "clientId",
    "clientSecret",
    "redirectUri",
    "authorizationEndpoint",
    "tokenEndpoint",
    "jwksUri",
    "maxTicketTtlMs",
  ];
  if (
    !input ||
    typeof input !== "object" ||
    !exactKeys(
      input,
      Object.keys(input).includes("maxTicketTtlMs")
        ? allowed
        : allowed.slice(0, -1),
    )
  )
    throw new OidcBrokerError(
      "Backend identity provider configuration schema is invalid",
    );
  if (
    typeof input.clientSecret !== "string" ||
    !input.clientSecret.length ||
    input.clientSecret.length > 8_192
  )
    throw new OidcBrokerError(
      "Backend identity provider client secret is invalid",
    );
  const capabilities = parseOidcBrokerCapabilities({
    protocol: OIDC_BROKER_PROTOCOL,
    providerId: input.providerId,
    providerVersion: input.providerVersion,
    issuer: input.issuer,
    clientId: input.clientId,
    redirectUris: [input.redirectUri],
    jwksUri: input.jwksUri,
    keyRotation: "jwks-kid-refresh",
    maxTicketTtlMs: input.maxTicketTtlMs ?? 300_000,
  });
  const authorizationEndpoint = endpoint(
    input.authorizationEndpoint,
    "Authorization endpoint",
  );
  const tokenEndpoint = endpoint(input.tokenEndpoint, "Token endpoint");
  if (
    new URL(authorizationEndpoint).origin !==
      new URL(capabilities.issuer).origin ||
    new URL(tokenEndpoint).origin !== new URL(capabilities.issuer).origin
  )
    throw new OidcBrokerError(
      "Identity provider endpoints must be bound to the configured issuer origin",
    );
  return {
    ...input,
    issuer: capabilities.issuer,
    redirectUri: capabilities.redirectUris[0],
    jwksUri: capabilities.jwksUri,
    authorizationEndpoint,
    tokenEndpoint,
    maxTicketTtlMs: capabilities.maxTicketTtlMs,
  };
}

class ConfiguredProvider implements OidcBrokerProvider {
  constructor(
    private readonly configuration: Required<BackendIdentityProviderConfiguration>,
    private readonly request: typeof fetch,
  ) {}

  async advertise(): Promise<OidcBrokerProviderCapabilities> {
    const value = this.configuration;
    return {
      protocol: OIDC_BROKER_PROTOCOL,
      providerId: value.providerId,
      providerVersion: value.providerVersion,
      issuer: value.issuer,
      clientId: value.clientId,
      redirectUris: [value.redirectUri],
      jwksUri: value.jwksUri,
      keyRotation: "jwks-kid-refresh",
      maxTicketTtlMs: value.maxTicketTtlMs,
    };
  }

  async authorizationUrl(
    input: Parameters<OidcBrokerProvider["authorizationUrl"]>[0],
  ): Promise<string> {
    const url = new URL(this.configuration.authorizationEndpoint);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("client_id", input.clientId);
    url.searchParams.set("redirect_uri", input.redirectUri);
    url.searchParams.set("scope", input.scopes.join(" "));
    url.searchParams.set("state", input.state);
    url.searchParams.set("nonce", input.nonce);
    url.searchParams.set("code_challenge", input.codeChallenge);
    url.searchParams.set("code_challenge_method", "S256");
    return url.href;
  }

  async exchange(
    input: Parameters<OidcBrokerProvider["exchange"]>[0],
    signal: AbortSignal,
  ) {
    const body = new URLSearchParams({
      grant_type: "authorization_code",
      code: input.code,
      code_verifier: input.codeVerifier,
      client_id: this.configuration.clientId,
      client_secret: this.configuration.clientSecret,
      redirect_uri: this.configuration.redirectUri,
    });
    const response = await this.request(this.configuration.tokenEndpoint, {
      method: "POST",
      headers: {
        accept: "application/json",
        "content-type": "application/x-www-form-urlencoded",
      },
      body,
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
      signal,
    });
    if (!response.ok)
      throw new OidcBrokerError(
        `Identity provider token exchange failed (${response.status})`,
      );
    const raw: unknown = await response.json();
    if (!raw || typeof raw !== "object" || Array.isArray(raw))
      throw new OidcBrokerError("Identity provider token response is invalid");
    const value = raw as Record<string, unknown>;
    return {
      accessToken: value.access_token as string,
      idToken: value.id_token as string,
      ...(value.refresh_token === undefined
        ? {}
        : { refreshToken: value.refresh_token as string }),
      expiresInSeconds: value.expires_in as number,
    };
  }
}

class MemorySessionStore implements OidcBrokerSessionStore {
  readonly #sessions = new Map<string, MemorySession>();

  async create(input: Parameters<OidcBrokerSessionStore["create"]>[0]) {
    const sessionId = randomId();
    this.#sessions.set(sessionId, {
      identity: input.identity,
      accessToken: input.accessToken,
      refreshToken: input.refreshToken,
      expiresAt: input.accessExpiresAt,
    });
    return { sessionId, expiresAt: input.accessExpiresAt };
  }

  revoke(sessionId: string): boolean {
    return this.#sessions.delete(sessionId);
  }
}

export class BackendIdentityProviderHandler {
  readonly metadata: BackendIdentityOperationalMetadata;
  readonly #broker: OidcBackendSessionBroker;
  readonly #sessions = new MemorySessionStore();

  constructor(
    configuration: BackendIdentityProviderConfiguration,
    verifier: OidcBrokerTokenVerifier,
    request: typeof fetch = fetch,
  ) {
    const parsed = parseConfiguration(configuration);
    this.metadata = Object.freeze({
      runtime: "backend-reference",
      hostedProduction: false,
      operations: Object.freeze({
        authorize: true,
        exchange: true,
        revokeSession: true,
        refresh: false,
      }),
      binding: Object.freeze({
        issuer: parsed.issuer,
        clientId: parsed.clientId,
        redirectUri: parsed.redirectUri,
      }),
      jwks: Object.freeze({
        uri: parsed.jwksUri,
        rotation: "jwks-kid-refresh",
      }),
      credentialStorage: "backend-memory-only",
    });
    this.#broker = new OidcBackendSessionBroker(
      new ConfiguredProvider(parsed, request),
      verifier,
      this.#sessions,
    );
  }

  authorize(
    request: OidcBrokerAuthorizationRequest,
    options?: { signal?: AbortSignal; timeoutMs?: number },
  ) {
    return this.#broker.authorize(request, options);
  }

  exchange(
    request: OidcBrokerExchangeRequest,
    options?: { signal?: AbortSignal; timeoutMs?: number },
  ) {
    return this.#broker.exchange(request, options);
  }

  revokeSession(sessionId: string): boolean {
    return this.#sessions.revoke(sessionId);
  }
}
