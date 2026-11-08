export const JWKS_LIMITS = Object.freeze({
  bytes: 64 * 1024,
  keys: 16,
  members: 10,
  string: 2_048,
  kid: 128,
  rsaModulusBytes: 1_024,
  cacheTtlMs: 24 * 60 * 60_000,
} as const);

export type SupportedJwsAlgorithm = "RS256" | "ES256";

export interface JwksEnvelope {
  issuer: string;
  fetchedAt: number;
  expiresAt: number;
  jwks: unknown;
}

export interface JwksAdapter {
  load(issuer: string, jwksUri?: string): Promise<JwksEnvelope>;
}

interface ParsedKey {
  kid: string;
  alg: SupportedJwsAlgorithm;
  jwk: JsonWebKey;
}

interface CachedJwks {
  issuer: string;
  fetchedAt: number;
  expiresAt: number;
  keys: ReadonlyMap<string, ParsedKey>;
}

const decoder = new TextDecoder("utf-8", { fatal: true });
const encoder = new TextEncoder();

function object(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.getPrototypeOf(value) === Object.prototype
  );
}

function string(
  value: unknown,
  max: number = JWKS_LIMITS.string,
): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= max;
}

function decodeBase64Url(value: unknown, maxBytes: number): Uint8Array {
  if (
    !string(value, Math.ceil((maxBytes * 4) / 3) + 4) ||
    !/^[A-Za-z0-9_-]+$/.test(value)
  )
    throw new Error("Invalid JWKS key encoding");
  const padded =
    value.replace(/-/g, "+").replace(/_/g, "/") +
    "===".slice((value.length + 3) % 4);
  let binary: string;
  try {
    binary = atob(padded);
  } catch {
    throw new Error("Invalid JWKS key encoding");
  }
  if (!binary.length || binary.length > maxBytes)
    throw new Error("JWKS key material exceeds bounds");
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function normalizeInput(input: unknown): unknown {
  if (typeof input !== "string") return input;
  if (encoder.encode(input).byteLength > JWKS_LIMITS.bytes)
    throw new Error("JWKS exceeds byte limit");
  try {
    return JSON.parse(decoder.decode(encoder.encode(input)));
  } catch {
    throw new Error("Malformed JWKS JSON");
  }
}

export function parseJwks(input: unknown): ReadonlyMap<string, ParsedKey> {
  const root = normalizeInput(input);
  if (
    !object(root) ||
    Object.keys(root).length !== 1 ||
    !Array.isArray(root.keys) ||
    !root.keys.length ||
    root.keys.length > JWKS_LIMITS.keys
  )
    throw new Error("Invalid JWKS schema or key count");
  const parsed = new Map<string, ParsedKey>();
  for (const raw of root.keys) {
    if (!object(raw) || Object.keys(raw).length > JWKS_LIMITS.members)
      throw new Error("Invalid JWK schema");
    if (!string(raw.kid, JWKS_LIMITS.kid) || parsed.has(raw.kid))
      throw new Error("Missing or duplicate JWK kid");
    if (raw.use !== undefined && raw.use !== "sig")
      throw new Error("JWK use is incompatible with signatures");
    if (
      raw.key_ops !== undefined &&
      (!Array.isArray(raw.key_ops) ||
        raw.key_ops.length !== 1 ||
        raw.key_ops[0] !== "verify")
    )
      throw new Error("JWK key_ops is incompatible with verification");
    if (raw.alg === "RS256") {
      if (raw.kty !== "RSA" || raw.e !== "AQAB")
        throw new Error("RS256 JWK type or exponent is unsupported");
      const modulus = decodeBase64Url(raw.n, JWKS_LIMITS.rsaModulusBytes);
      if (modulus.length < 256) throw new Error("RSA modulus is too small");
      if (raw.ext !== undefined && raw.ext !== true)
        throw new Error("RSA JWK extractability metadata is invalid");
      if (
        Object.keys(raw).some(
          (key) =>
            !["kid", "kty", "alg", "use", "key_ops", "n", "e", "ext"].includes(
              key,
            ),
        )
      )
        throw new Error("Unsupported RSA JWK member");
      parsed.set(raw.kid, {
        kid: raw.kid,
        alg: "RS256",
        jwk: {
          kty: "RSA",
          alg: "RS256",
          use: "sig",
          key_ops: ["verify"],
          n: raw.n as string,
          e: raw.e,
        } as JsonWebKey,
      });
    } else if (raw.alg === "ES256") {
      if (raw.kty !== "EC" || raw.crv !== "P-256")
        throw new Error("ES256 JWK type or curve is unsupported");
      if (
        decodeBase64Url(raw.x, 32).length !== 32 ||
        decodeBase64Url(raw.y, 32).length !== 32
      )
        throw new Error("Invalid P-256 coordinates");
      if (raw.ext !== undefined && raw.ext !== true)
        throw new Error("EC JWK extractability metadata is invalid");
      if (
        Object.keys(raw).some(
          (key) =>
            ![
              "kid",
              "kty",
              "alg",
              "use",
              "key_ops",
              "crv",
              "x",
              "y",
              "ext",
            ].includes(key),
        )
      )
        throw new Error("Unsupported EC JWK member");
      parsed.set(raw.kid, {
        kid: raw.kid,
        alg: "ES256",
        jwk: {
          kty: "EC",
          alg: "ES256",
          use: "sig",
          key_ops: ["verify"],
          crv: "P-256",
          x: raw.x as string,
          y: raw.y as string,
        } as JsonWebKey,
      });
    } else {
      throw new Error("Unsupported JWK algorithm");
    }
  }
  return parsed;
}

export class OfflineJwksVerifier {
  #cache?: CachedJwks;
  constructor(
    readonly adapter: JwksAdapter,
    readonly now: () => number = () => Date.now(),
  ) {}

  async #load(issuer: string, jwksUri?: string): Promise<CachedJwks> {
    const envelope = await this.adapter.load(issuer, jwksUri);
    const now = this.now();
    if (
      envelope.issuer !== issuer ||
      !Number.isSafeInteger(envelope.fetchedAt) ||
      !Number.isSafeInteger(envelope.expiresAt) ||
      envelope.fetchedAt > now ||
      envelope.expiresAt <= envelope.fetchedAt ||
      envelope.expiresAt <= now ||
      envelope.expiresAt - envelope.fetchedAt > JWKS_LIMITS.cacheTtlMs
    )
      throw new Error("JWKS provenance is invalid or stale");
    const cache = {
      issuer,
      fetchedAt: envelope.fetchedAt,
      expiresAt: envelope.expiresAt,
      keys: parseJwks(envelope.jwks),
    };
    this.#cache = cache;
    return cache;
  }

  async verify(
    issuer: string,
    jwksUri: string | undefined,
    alg: string,
    kid: string,
    signingInput: Uint8Array,
    signature: Uint8Array,
  ): Promise<{
    algorithm: SupportedJwsAlgorithm;
    keyId: string;
    fetchedAt: number;
    expiresAt: number;
  }> {
    if ((alg !== "RS256" && alg !== "ES256") || !string(kid, JWKS_LIMITS.kid))
      throw new Error("Unsupported JWT algorithm or missing kid");
    let cache = this.#cache;
    if (!cache || cache.issuer !== issuer || cache.expiresAt <= this.now())
      cache = await this.#load(issuer, jwksUri);
    let key = cache.keys.get(kid);
    if (!key) {
      cache = await this.#load(issuer, jwksUri);
      key = cache.keys.get(kid);
    }
    if (!key) throw new Error("No exact JWKS key matches JWT kid");
    if (key.alg !== alg)
      throw new Error("JWT algorithm and JWK are incompatible");
    const importAlgorithm:
      AlgorithmIdentifier | RsaHashedImportParams | EcKeyImportParams =
      alg === "RS256"
        ? { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }
        : { name: "ECDSA", namedCurve: "P-256" };
    let cryptoKey: CryptoKey;
    try {
      cryptoKey = await crypto.subtle.importKey(
        "jwk",
        key.jwk,
        importAlgorithm,
        false,
        ["verify"],
      );
    } catch {
      throw new Error("JWK import failed");
    }
    const verifyAlgorithm: AlgorithmIdentifier | EcdsaParams =
      alg === "RS256"
        ? { name: "RSASSA-PKCS1-v1_5" }
        : { name: "ECDSA", hash: "SHA-256" };
    const verified = await crypto.subtle.verify(
      verifyAlgorithm,
      cryptoKey,
      new Uint8Array(signature).buffer,
      new Uint8Array(signingInput).buffer,
    );
    if (!verified) throw new Error("ID token signature verification failed");
    return {
      algorithm: alg,
      keyId: kid,
      fetchedAt: cache.fetchedAt,
      expiresAt: cache.expiresAt,
    };
  }
}
