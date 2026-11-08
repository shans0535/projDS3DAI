import type { ValidatedIdentity } from "./cde-identity";

export const OIDC_BROKER_PROTOCOL = "formai.oidc-broker/1" as const;
export const OIDC_BROKER_LIMITS = Object.freeze({
  timeoutMs: 15_000,
  ticketTtlMs: 5 * 60_000,
  text: 2_048,
  identifier: 128,
  code: 4_096,
  scopes: 16,
  sessionTtlMs: 60 * 60_000,
} as const);

export interface OidcBrokerBinding {
  issuer: string;
  clientId: string;
  redirectUri: string;
  state: string;
  nonce: string;
}

export interface OidcBrokerAuthorizationRequest {
  protocol: typeof OIDC_BROKER_PROTOCOL;
  issuer: string;
  clientId: string;
  redirectUri: string;
  scopes: string[];
}

export interface OidcBrokerAuthorizationResult {
  protocol: typeof OIDC_BROKER_PROTOCOL;
  authorizationUrl: string;
  ticket: string;
  binding: OidcBrokerBinding;
  issuedAt: number;
  expiresAt: number;
  provenance: OidcBrokerProvenance;
}

export interface OidcBrokerExchangeRequest {
  protocol: typeof OIDC_BROKER_PROTOCOL;
  ticket: string;
  code: string;
  binding: OidcBrokerBinding;
}

export interface OidcBrokerSessionResult {
  protocol: typeof OIDC_BROKER_PROTOCOL;
  sessionId: string;
  subject: string;
  issuedAt: number;
  expiresAt: number;
  provenance: OidcBrokerProvenance & {
    keyId: string;
    keyAlgorithm: "RS256" | "ES256";
    jwksFetchedAt: number;
    jwksExpiresAt: number;
  };
}

export interface OidcBrokerProvenance {
  providerId: string;
  providerVersion: string;
  protocolVersion: typeof OIDC_BROKER_PROTOCOL;
  issuer: string;
  clientId: string;
  jwksUri: string;
  keyRotation: "jwks-kid-refresh";
  tokenStorage: "memory-only";
}

export interface OidcBrokerProviderCapabilities {
  protocol: typeof OIDC_BROKER_PROTOCOL;
  providerId: string;
  providerVersion: string;
  issuer: string;
  clientId: string;
  redirectUris: string[];
  jwksUri: string;
  keyRotation: "jwks-kid-refresh";
  maxTicketTtlMs: number;
}

export interface OidcProviderTokenSet {
  accessToken: string;
  idToken: string;
  refreshToken?: string;
  expiresInSeconds: number;
}

export interface OidcBrokerProvider {
  advertise(signal: AbortSignal): Promise<unknown>;
  authorizationUrl(
    input: OidcBrokerBinding & {
      scopes: readonly string[];
      codeChallenge: string;
    },
    signal: AbortSignal,
  ): Promise<unknown>;
  exchange(
    input: OidcBrokerBinding & { code: string; codeVerifier: string },
    signal: AbortSignal,
  ): Promise<OidcProviderTokenSet>;
}

export interface OidcBrokerTokenVerifier {
  verify(
    idToken: string,
    binding: OidcBrokerBinding,
  ): Promise<ValidatedIdentity>;
}

export interface OidcBrokerSessionStore {
  create(input: {
    identity: ValidatedIdentity;
    accessToken: string;
    refreshToken?: string;
    accessExpiresAt: number;
  }): Promise<{ sessionId: string; expiresAt: number }>;
}

export class OidcBrokerError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OidcBrokerError";
  }
}

type TicketRecord = OidcBrokerBinding & {
  verifier: string;
  issuedAt: number;
  expiresAt: number;
  used: boolean;
};

const encoder = new TextEncoder();
const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" &&
  value !== null &&
  !Array.isArray(value) &&
  Object.getPrototypeOf(value) === Object.prototype;
const exact = (value: Record<string, unknown>, keys: readonly string[]) =>
  Object.keys(value).length === keys.length &&
  Object.keys(value).every((key) => keys.includes(key));
const identifier = (value: unknown) =>
  typeof value === "string" &&
  /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value);
const opaque = (value: unknown, maximum: number = OIDC_BROKER_LIMITS.text) =>
  typeof value === "string" &&
  value.length >= 32 &&
  value.length <= maximum &&
  /^[A-Za-z0-9._~-]+$/.test(value);

function https(value: unknown, label: string): string {
  if (
    typeof value !== "string" ||
    !value.length ||
    value.length > OIDC_BROKER_LIMITS.text
  )
    throw new OidcBrokerError(`${label} is invalid`);
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.hash)
      throw new Error();
    return url.href.replace(label === "issuer" ? /\/$/ : /$^/, "");
  } catch {
    throw new OidcBrokerError(`${label} must be a credential-free HTTPS URL`);
  }
}

function binding(value: unknown): OidcBrokerBinding {
  if (
    !record(value) ||
    !exact(value, ["issuer", "clientId", "redirectUri", "state", "nonce"])
  )
    throw new OidcBrokerError("OIDC binding schema is invalid");
  const issuer = https(value.issuer, "issuer");
  const redirectUri = https(value.redirectUri, "redirect URI");
  if (
    !identifier(value.clientId) ||
    !opaque(value.state, 256) ||
    !opaque(value.nonce, 256)
  )
    throw new OidcBrokerError("OIDC binding values are invalid");
  return {
    issuer,
    clientId: value.clientId as string,
    redirectUri,
    state: value.state as string,
    nonce: value.nonce as string,
  };
}

function sameBinding(
  left: OidcBrokerBinding,
  right: OidcBrokerBinding,
): boolean {
  return (
    left.issuer === right.issuer &&
    left.clientId === right.clientId &&
    left.redirectUri === right.redirectUri &&
    left.state === right.state &&
    left.nonce === right.nonce
  );
}

function base64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

function randomOpaque(length: number): string {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return base64Url(bytes);
}

async function challenge(verifier: string): Promise<string> {
  return base64Url(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", encoder.encode(verifier)),
    ),
  );
}

export function parseOidcBrokerCapabilities(
  value: unknown,
): OidcBrokerProviderCapabilities {
  if (
    !record(value) ||
    !exact(value, [
      "protocol",
      "providerId",
      "providerVersion",
      "issuer",
      "clientId",
      "redirectUris",
      "jwksUri",
      "keyRotation",
      "maxTicketTtlMs",
    ])
  )
    throw new OidcBrokerError("OIDC broker capabilities schema is invalid");
  const issuer = https(value.issuer, "issuer");
  const jwksUri = https(value.jwksUri, "JWKS URI");
  if (
    value.protocol !== OIDC_BROKER_PROTOCOL ||
    !identifier(value.providerId) ||
    !identifier(value.providerVersion) ||
    !identifier(value.clientId) ||
    value.keyRotation !== "jwks-kid-refresh"
  )
    throw new OidcBrokerError("OIDC broker provider provenance is invalid");
  if (
    !Array.isArray(value.redirectUris) ||
    !value.redirectUris.length ||
    value.redirectUris.length > 8 ||
    !value.redirectUris.every((item) => typeof item === "string") ||
    new Set(value.redirectUris).size !== value.redirectUris.length
  )
    throw new OidcBrokerError("OIDC broker redirect allowlist is invalid");
  const redirectUris = value.redirectUris.map((item) =>
    https(item, "redirect URI"),
  );
  if (
    !Number.isInteger(value.maxTicketTtlMs) ||
    (value.maxTicketTtlMs as number) < 1_000 ||
    (value.maxTicketTtlMs as number) > OIDC_BROKER_LIMITS.ticketTtlMs
  )
    throw new OidcBrokerError("OIDC broker ticket lifetime is invalid");
  return {
    protocol: OIDC_BROKER_PROTOCOL,
    providerId: value.providerId as string,
    providerVersion: value.providerVersion as string,
    issuer,
    clientId: value.clientId as string,
    redirectUris,
    jwksUri,
    keyRotation: "jwks-kid-refresh",
    maxTicketTtlMs: value.maxTicketTtlMs as number,
  };
}

function parseAuthorizationRequest(
  value: unknown,
): OidcBrokerAuthorizationRequest {
  if (
    !record(value) ||
    !exact(value, [
      "protocol",
      "issuer",
      "clientId",
      "redirectUri",
      "scopes",
    ]) ||
    value.protocol !== OIDC_BROKER_PROTOCOL
  )
    throw new OidcBrokerError("OIDC authorization request schema is invalid");
  const issuer = https(value.issuer, "issuer");
  const redirectUri = https(value.redirectUri, "redirect URI");
  if (
    !identifier(value.clientId) ||
    !Array.isArray(value.scopes) ||
    !value.scopes.includes("openid") ||
    !value.scopes.length ||
    value.scopes.length > OIDC_BROKER_LIMITS.scopes ||
    new Set(value.scopes).size !== value.scopes.length ||
    !value.scopes.every(
      (scope) =>
        typeof scope === "string" && /^[A-Za-z0-9._:-]{1,80}$/.test(scope),
    )
  )
    throw new OidcBrokerError("OIDC authorization request values are invalid");
  return {
    protocol: OIDC_BROKER_PROTOCOL,
    issuer,
    clientId: value.clientId as string,
    redirectUri,
    scopes: value.scopes as string[],
  };
}

function parseExchangeRequest(value: unknown): OidcBrokerExchangeRequest {
  if (
    !record(value) ||
    !exact(value, ["protocol", "ticket", "code", "binding"]) ||
    value.protocol !== OIDC_BROKER_PROTOCOL ||
    !opaque(value.ticket, 256) ||
    typeof value.code !== "string" ||
    !value.code.length ||
    value.code.length > OIDC_BROKER_LIMITS.code
  )
    throw new OidcBrokerError(
      "OIDC exchange request schema or values are invalid",
    );
  return {
    protocol: OIDC_BROKER_PROTOCOL,
    ticket: value.ticket as string,
    code: value.code,
    binding: binding(value.binding),
  };
}

function validateTokens(value: OidcProviderTokenSet): OidcProviderTokenSet {
  if (
    !record(value) ||
    !exact(value, [
      "accessToken",
      "idToken",
      "expiresInSeconds",
      ...(value.refreshToken === undefined ? [] : ["refreshToken"]),
    ]) ||
    typeof value.accessToken !== "string" ||
    !value.accessToken.length ||
    value.accessToken.length > 8_192 ||
    typeof value.idToken !== "string" ||
    !value.idToken.length ||
    value.idToken.length > 16_384 ||
    (value.refreshToken !== undefined &&
      (typeof value.refreshToken !== "string" ||
        !value.refreshToken.length ||
        value.refreshToken.length > 8_192)) ||
    !Number.isFinite(value.expiresInSeconds) ||
    value.expiresInSeconds <= 0
  )
    throw new OidcBrokerError("OIDC provider token result is invalid");
  return value;
}

export class OidcBackendSessionBroker {
  readonly #tickets = new Map<string, TicketRecord>();
  constructor(
    private readonly provider: OidcBrokerProvider,
    private readonly verifier: OidcBrokerTokenVerifier,
    private readonly sessions: OidcBrokerSessionStore,
    private readonly now: () => number = () => Date.now(),
  ) {}

  async authorize(
    input: unknown,
    options: { signal?: AbortSignal; timeoutMs?: number } = {},
  ): Promise<OidcBrokerAuthorizationResult> {
    const request = parseAuthorizationRequest(input);
    return this.#bounded(options, async (signal) => {
      const capabilities = parseOidcBrokerCapabilities(
        await this.provider.advertise(signal),
      );
      if (
        request.issuer !== capabilities.issuer ||
        request.clientId !== capabilities.clientId ||
        !capabilities.redirectUris.includes(request.redirectUri)
      )
        throw new OidcBrokerError(
          "OIDC issuer, client, or redirect does not match provider configuration",
        );
      const ticket = randomOpaque(32);
      const state = randomOpaque(32);
      const nonce = randomOpaque(32);
      const verifier = randomOpaque(64);
      const issuedAt = this.now();
      const expiresAt =
        issuedAt +
        Math.min(capabilities.maxTicketTtlMs, OIDC_BROKER_LIMITS.ticketTtlMs);
      const bound = {
        issuer: request.issuer,
        clientId: request.clientId,
        redirectUri: request.redirectUri,
        state,
        nonce,
      };
      const rawUrl = await this.provider.authorizationUrl(
        {
          ...bound,
          scopes: request.scopes,
          codeChallenge: await challenge(verifier),
        },
        signal,
      );
      const authorizationUrl = https(rawUrl, "authorization URL");
      const parsed = new URL(authorizationUrl);
      if (
        parsed.searchParams.get("client_id") !== bound.clientId ||
        parsed.searchParams.get("redirect_uri") !== bound.redirectUri ||
        parsed.searchParams.get("state") !== state ||
        parsed.searchParams.get("nonce") !== nonce ||
        parsed.searchParams.get("code_challenge_method") !== "S256"
      )
        throw new OidcBrokerError(
          "Provider authorization URL is not exactly bound",
        );
      this.#tickets.set(ticket, {
        ...bound,
        verifier,
        issuedAt,
        expiresAt,
        used: false,
      });
      return {
        protocol: OIDC_BROKER_PROTOCOL,
        authorizationUrl,
        ticket,
        binding: bound,
        issuedAt,
        expiresAt,
        provenance: this.#provenance(capabilities),
      };
    });
  }

  async exchange(
    input: unknown,
    options: { signal?: AbortSignal; timeoutMs?: number } = {},
  ): Promise<OidcBrokerSessionResult> {
    const request = parseExchangeRequest(input);
    return this.#bounded(options, async (signal) => {
      const ticket = this.#tickets.get(request.ticket);
      if (!ticket || ticket.used || ticket.expiresAt <= this.now())
        throw new OidcBrokerError(
          "Exchange ticket is missing, expired, or already used",
        );
      ticket.used = true;
      if (!sameBinding(ticket, request.binding))
        throw new OidcBrokerError("Exchange binding mismatch");
      const capabilities = parseOidcBrokerCapabilities(
        await this.provider.advertise(signal),
      );
      if (
        ticket.issuer !== capabilities.issuer ||
        ticket.clientId !== capabilities.clientId ||
        !capabilities.redirectUris.includes(ticket.redirectUri)
      )
        throw new OidcBrokerError(
          "Provider configuration changed after authorization",
        );
      const tokens = validateTokens(
        await this.provider.exchange(
          {
            ...request.binding,
            code: request.code,
            codeVerifier: ticket.verifier,
          },
          signal,
        ),
      );
      const identity = await this.verifier.verify(
        tokens.idToken,
        request.binding,
      );
      if (
        identity.issuer !== ticket.issuer ||
        !identity.audience.includes(ticket.clientId)
      )
        throw new OidcBrokerError(
          "Verified identity is not bound to issuer and client",
        );
      const expiresAt = Math.min(
        this.now() + tokens.expiresInSeconds * 1000,
        identity.expiresAt,
        this.now() + OIDC_BROKER_LIMITS.sessionTtlMs,
      );
      if (expiresAt <= this.now())
        throw new OidcBrokerError("OIDC session lifetime is invalid");
      const session = await this.sessions.create({
        identity,
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
        accessExpiresAt: expiresAt,
      });
      if (
        !opaque(session.sessionId, 256) ||
        !Number.isSafeInteger(session.expiresAt) ||
        session.expiresAt > expiresAt ||
        session.expiresAt <= this.now()
      )
        throw new OidcBrokerError("Session store result is invalid");
      this.#tickets.delete(request.ticket);
      return {
        protocol: OIDC_BROKER_PROTOCOL,
        sessionId: session.sessionId,
        subject: identity.subject,
        issuedAt: this.now(),
        expiresAt: session.expiresAt,
        provenance: {
          ...this.#provenance(capabilities),
          keyId: identity.jwt.keyId,
          keyAlgorithm: identity.jwt.algorithm,
          jwksFetchedAt: identity.jwt.jwksFetchedAt,
          jwksExpiresAt: identity.jwt.jwksExpiresAt,
        },
      };
    });
  }

  #provenance(
    capabilities: OidcBrokerProviderCapabilities,
  ): OidcBrokerProvenance {
    return {
      providerId: capabilities.providerId,
      providerVersion: capabilities.providerVersion,
      protocolVersion: OIDC_BROKER_PROTOCOL,
      issuer: capabilities.issuer,
      clientId: capabilities.clientId,
      jwksUri: capabilities.jwksUri,
      keyRotation: capabilities.keyRotation,
      tokenStorage: "memory-only",
    };
  }

  async #bounded<T>(
    options: { signal?: AbortSignal; timeoutMs?: number },
    operation: (signal: AbortSignal) => Promise<T>,
  ): Promise<T> {
    const timeoutMs = options.timeoutMs ?? OIDC_BROKER_LIMITS.timeoutMs;
    if (
      !Number.isInteger(timeoutMs) ||
      timeoutMs < 1 ||
      timeoutMs > OIDC_BROKER_LIMITS.timeoutMs
    )
      throw new OidcBrokerError("OIDC broker timeout is invalid");
    const controller = new AbortController();
    const cancel = () => controller.abort(options.signal?.reason);
    options.signal?.addEventListener("abort", cancel, { once: true });
    const timer = setTimeout(
      () => controller.abort(new Error("timeout")),
      timeoutMs,
    );
    if (options.signal?.aborted) controller.abort(options.signal.reason);
    try {
      if (controller.signal.aborted)
        throw new OidcBrokerError("OIDC broker request cancelled");
      const aborted = new Promise<never>((_, reject) =>
        controller.signal.addEventListener(
          "abort",
          () =>
            reject(
              new OidcBrokerError(
                options.signal?.aborted
                  ? "OIDC broker request cancelled"
                  : "OIDC broker request timed out",
              ),
            ),
          { once: true },
        ),
      );
      return await Promise.race([operation(controller.signal), aborted]);
    } finally {
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", cancel);
    }
  }
}
