import { JWKS_LIMITS, type JwksAdapter, type JwksEnvelope } from "./cde-jwks";
import type { OidcDiscoveryMetadata } from "./cde-identity";

export const OIDC_DISCOVERY_LIMITS = Object.freeze({
  bytes: 64 * 1024,
  timeoutMs: 10_000,
  cacheTtlMs: 60 * 60_000,
  minimumCacheTtlMs: 1_000,
  hosts: 16,
} as const);

export interface OidcHttpResponse {
  status: number;
  contentType: string;
  body: Uint8Array;
  cacheMaxAgeSeconds?: number;
  finalUrl: string;
}

export interface OidcHttpTransport {
  get(url: string, signal: AbortSignal): Promise<OidcHttpResponse>;
}

export interface RemoteOidcOptions {
  allowedHosts: readonly string[];
  timeoutMs?: number;
  maxCacheTtlMs?: number;
  now?: () => number;
}

type CachedDiscovery = {
  metadata: OidcDiscoveryMetadata;
  fetchedAt: number;
  expiresAt: number;
};

const decoder = new TextDecoder("utf-8", { fatal: true });

function httpsUrl(raw: string, label: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`${label} is invalid`);
  }
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.hash ||
    raw.length > 2_048
  )
    throw new Error(
      `${label} must be bounded HTTPS without credentials or fragment`,
    );
  return url;
}

function object(value: unknown): value is Record<string, unknown> {
  return (
    !!value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.getPrototypeOf(value) === Object.prototype
  );
}

function text(value: unknown, label: string): string {
  if (
    typeof value !== "string" ||
    !value ||
    value.length > 2_048 ||
    /[\0\r\n]/.test(value)
  )
    throw new Error(`${label} is invalid`);
  return value;
}

function parseJson(
  response: OidcHttpResponse,
  limit: number,
  label: string,
): unknown {
  if (response.status !== 200)
    throw new Error(`${label} returned HTTP ${response.status}`);
  if (
    !/^application\/(?:[A-Za-z0-9.+-]*\+)?json(?:\s*;|$)/i.test(
      response.contentType,
    )
  )
    throw new Error(`${label} content type is not JSON`);
  if (!response.body.byteLength || response.body.byteLength > limit)
    throw new Error(`${label} exceeds byte bounds`);
  try {
    return JSON.parse(decoder.decode(response.body));
  } catch {
    throw new Error(`${label} contains malformed JSON`);
  }
}

export class RemoteOidcMetadataClient implements JwksAdapter {
  readonly now: () => number;
  readonly timeoutMs: number;
  readonly maxCacheTtlMs: number;
  readonly allowedHosts: ReadonlySet<string>;
  #discovery = new Map<string, CachedDiscovery>();

  constructor(
    readonly transport: OidcHttpTransport,
    options: RemoteOidcOptions,
  ) {
    if (
      !options.allowedHosts.length ||
      options.allowedHosts.length > OIDC_DISCOVERY_LIMITS.hosts
    )
      throw new Error("OIDC host allowlist is invalid");
    this.allowedHosts = new Set(
      options.allowedHosts.map((host) => {
        if (!/^[A-Za-z0-9.-]+$/.test(host) || host.length > 253)
          throw new Error("OIDC allowlisted host is invalid");
        return host.toLowerCase();
      }),
    );
    this.timeoutMs = options.timeoutMs ?? OIDC_DISCOVERY_LIMITS.timeoutMs;
    this.maxCacheTtlMs =
      options.maxCacheTtlMs ?? OIDC_DISCOVERY_LIMITS.cacheTtlMs;
    if (
      !Number.isSafeInteger(this.timeoutMs) ||
      this.timeoutMs < 1 ||
      this.timeoutMs > 60_000
    )
      throw new Error("OIDC discovery timeout is invalid");
    if (
      !Number.isSafeInteger(this.maxCacheTtlMs) ||
      this.maxCacheTtlMs < OIDC_DISCOVERY_LIMITS.minimumCacheTtlMs ||
      this.maxCacheTtlMs > JWKS_LIMITS.cacheTtlMs
    )
      throw new Error("OIDC cache TTL is invalid");
    this.now = options.now ?? (() => Date.now());
  }

  #allowed(raw: string, label: string): URL {
    const url = httpsUrl(raw, label);
    if (!this.allowedHosts.has(url.hostname.toLowerCase()))
      throw new Error(`${label} host is not allowlisted`);
    return url;
  }

  async #request(
    url: URL,
    signal?: AbortSignal,
  ): Promise<{
    response: OidcHttpResponse;
    fetchedAt: number;
    expiresAt: number;
  }> {
    const controller = new AbortController();
    const timer = setTimeout(
      () => controller.abort(new DOMException("Timed out", "TimeoutError")),
      this.timeoutMs,
    );
    const abort = () => controller.abort(signal?.reason);
    signal?.addEventListener("abort", abort, { once: true });
    try {
      const response = await this.transport.get(url.href, controller.signal);
      const finalUrl = this.#allowed(response.finalUrl, "OIDC response URL");
      if (finalUrl.href !== url.href)
        throw new Error("OIDC redirects are not allowed");
      const fetchedAt = this.now();
      const requestedTtl = Number.isFinite(response.cacheMaxAgeSeconds)
        ? Number(response.cacheMaxAgeSeconds) * 1_000
        : this.maxCacheTtlMs;
      const ttl = Math.max(
        OIDC_DISCOVERY_LIMITS.minimumCacheTtlMs,
        Math.min(this.maxCacheTtlMs, requestedTtl),
      );
      return { response, fetchedAt, expiresAt: fetchedAt + ttl };
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
    }
  }

  async discover(
    issuerRaw: string,
    signal?: AbortSignal,
  ): Promise<CachedDiscovery> {
    const issuer = this.#allowed(issuerRaw, "OIDC issuer").href.replace(
      /\/$/,
      "",
    );
    const cached = this.#discovery.get(issuer);
    if (cached && cached.expiresAt > this.now()) return structuredClone(cached);
    const url = this.#allowed(
      `${issuer}/.well-known/openid-configuration`,
      "OIDC discovery URL",
    );
    const { response, fetchedAt, expiresAt } = await this.#request(url, signal);
    const raw = parseJson(
      response,
      OIDC_DISCOVERY_LIMITS.bytes,
      "OIDC discovery",
    );
    if (!object(raw)) throw new Error("OIDC discovery schema is invalid");
    const metadata: OidcDiscoveryMetadata = {
      issuer: this.#allowed(
        text(raw.issuer, "Discovery issuer"),
        "Discovery issuer",
      ).href.replace(/\/$/, ""),
      authorization_endpoint: this.#allowed(
        text(raw.authorization_endpoint, "Authorization endpoint"),
        "Authorization endpoint",
      ).href,
      token_endpoint: this.#allowed(
        text(raw.token_endpoint, "Token endpoint"),
        "Token endpoint",
      ).href,
      jwks_uri: this.#allowed(text(raw.jwks_uri, "JWKS URI"), "JWKS URI").href,
      ...(raw.revocation_endpoint === undefined
        ? {}
        : {
            revocation_endpoint: this.#allowed(
              text(raw.revocation_endpoint, "Revocation endpoint"),
              "Revocation endpoint",
            ).href,
          }),
      ...(raw.code_challenge_methods_supported === undefined
        ? {}
        : {
            code_challenge_methods_supported:
              raw.code_challenge_methods_supported as string[],
          }),
    };
    if (metadata.issuer !== issuer)
      throw new Error("OIDC discovery issuer mismatch");
    if (
      !Array.isArray(metadata.code_challenge_methods_supported) ||
      metadata.code_challenge_methods_supported.length > 16 ||
      !metadata.code_challenge_methods_supported.every(
        (method) => typeof method === "string" && method.length <= 32,
      ) ||
      !metadata.code_challenge_methods_supported.includes("S256")
    )
      throw new Error(
        "OIDC discovery must advertise bounded PKCE S256 support",
      );
    const entry = { metadata, fetchedAt, expiresAt };
    this.#discovery.set(issuer, entry);
    return structuredClone(entry);
  }

  async load(issuerRaw: string, jwksUri?: string): Promise<JwksEnvelope> {
    const discovery = await this.discover(issuerRaw);
    if (
      !jwksUri ||
      this.#allowed(jwksUri, "JWKS URI").href !== discovery.metadata.jwks_uri
    )
      throw new Error("JWKS URI is not bound to current discovery metadata");
    const { response, fetchedAt, expiresAt } = await this.#request(
      this.#allowed(jwksUri, "JWKS URI"),
    );
    return {
      issuer: discovery.metadata.issuer,
      fetchedAt,
      expiresAt,
      jwks: parseJson(response, JWKS_LIMITS.bytes, "JWKS"),
    };
  }
}
