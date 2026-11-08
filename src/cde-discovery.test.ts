import { describe, expect, it } from "vitest";
import {
  RemoteOidcMetadataClient,
  type OidcHttpResponse,
  type OidcHttpTransport,
} from "./cde-discovery";

const encode = (value: unknown) =>
  new TextEncoder().encode(JSON.stringify(value));
const issuer = "https://identity.example.test";
const discoveryUrl = `${issuer}/.well-known/openid-configuration`;
const metadata = {
  issuer,
  authorization_endpoint: `${issuer}/authorize`,
  token_endpoint: `${issuer}/token`,
  jwks_uri: `${issuer}/jwks`,
  code_challenge_methods_supported: ["S256"],
};
const response = (
  finalUrl: string,
  body: unknown,
  overrides: Partial<OidcHttpResponse> = {},
): OidcHttpResponse => ({
  status: 200,
  contentType: "application/json",
  body: encode(body),
  finalUrl,
  cacheMaxAgeSeconds: 60,
  ...overrides,
});

class Transport implements OidcHttpTransport {
  calls: string[] = [];
  constructor(
    readonly handler: (
      url: string,
      signal: AbortSignal,
    ) => Promise<OidcHttpResponse>,
  ) {}
  get(url: string, signal: AbortSignal) {
    this.calls.push(url);
    return this.handler(url, signal);
  }
}

const client = (transport: OidcHttpTransport, now = () => 1_000) =>
  new RemoteOidcMetadataClient(transport, {
    allowedHosts: ["identity.example.test"],
    now,
  });

describe("remote OIDC discovery and JWKS transport", () => {
  it("discovers issuer-bound HTTPS metadata, caches it, and loads the bound JWKS", async () => {
    const transport = new Transport(async (url) =>
      url === discoveryUrl
        ? response(url, metadata)
        : response(url, { keys: [{ kid: "k" }] }),
    );
    const remote = client(transport);
    const first = await remote.discover(issuer);
    const second = await remote.discover(`${issuer}/`);
    expect(first.metadata).toEqual(metadata);
    expect(second).toEqual(first);
    expect(transport.calls).toEqual([discoveryUrl]);
    const envelope = await remote.load(issuer, `${issuer}/jwks`);
    expect(envelope).toMatchObject({
      issuer,
      fetchedAt: 1000,
      expiresAt: 61_000,
      jwks: { keys: [{ kid: "k" }] },
    });
  });

  it("rejects non-HTTPS, unallowlisted hosts, redirects, issuer mismatch, and unbound JWKS", async () => {
    const transport = new Transport(async (url) => response(url, metadata));
    const remote = client(transport);
    await expect(
      remote.discover("http://identity.example.test"),
    ).rejects.toThrow(/HTTPS/i);
    await expect(remote.discover("https://evil.example.test")).rejects.toThrow(
      /allowlisted/i,
    );
    const redirected = client(
      new Transport(async () =>
        response("https://identity.example.test/other", metadata),
      ),
    );
    await expect(redirected.discover(issuer)).rejects.toThrow(/redirect/i);
    const mismatch = client(
      new Transport(async (url) =>
        response(url, { ...metadata, issuer: "https://evil.example.test" }),
      ),
    );
    await expect(mismatch.discover(issuer)).rejects.toThrow(
      /allowlisted|mismatch/i,
    );
    await remote.discover(issuer);
    await expect(remote.load(issuer, `${issuer}/other-jwks`)).rejects.toThrow(
      /not bound/i,
    );
  });

  it("rejects malformed status, content type, JSON, oversized bodies, and missing S256", async () => {
    const run = (
      overrides: Partial<OidcHttpResponse>,
      body: unknown = metadata,
    ) =>
      client(
        new Transport(async (url) => response(url, body, overrides)),
      ).discover(issuer);
    await expect(run({ status: 500 })).rejects.toThrow(/HTTP 500/);
    await expect(run({ contentType: "text/html" })).rejects.toThrow(
      /content type/i,
    );
    await expect(run({ body: new TextEncoder().encode("{") })).rejects.toThrow(
      /malformed JSON/i,
    );
    await expect(run({ body: new Uint8Array(64 * 1024 + 1) })).rejects.toThrow(
      /byte bounds/i,
    );
    await expect(
      run({}, { ...metadata, code_challenge_methods_supported: ["plain"] }),
    ).rejects.toThrow(/S256/i);
  });

  it("supports cancellation and enforces timeout", async () => {
    const hanging = new Transport(
      (_url, signal) =>
        new Promise((_resolve, reject) =>
          signal.addEventListener("abort", () => reject(signal.reason), {
            once: true,
          }),
        ),
    );
    const remote = new RemoteOidcMetadataClient(hanging, {
      allowedHosts: ["identity.example.test"],
      timeoutMs: 10,
    });
    await expect(remote.discover(issuer)).rejects.toThrow();
    const controller = new AbortController();
    const pending = remote.discover(issuer, controller.signal);
    controller.abort(new DOMException("Cancelled", "AbortError"));
    await expect(pending).rejects.toThrow(/Cancelled/);
  });

  it("expires discovery cache deterministically", async () => {
    let now = 1_000;
    const transport = new Transport(async (url) =>
      response(url, metadata, { cacheMaxAgeSeconds: 1 }),
    );
    const remote = client(transport, () => now);
    await remote.discover(issuer);
    now = 2_001;
    await remote.discover(issuer);
    expect(transport.calls).toEqual([discoveryUrl, discoveryUrl]);
  });
});
