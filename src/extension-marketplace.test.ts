import { beforeAll, describe, expect, it } from "vitest";
import {
  MAX_CATALOG_ENTRIES,
  InstalledExtensionRegistry,
  PublisherTrustStore,
  compareSemver,
  createInstallPlan,
  createRemovePlan,
  packageMetadataPayload,
  parseExtensionCatalog,
  selectUpdate,
  stableJson,
  verifyCatalog,
  verifyCatalogPackage,
  type CatalogEntry,
  type ExtensionCatalog,
} from "./extension-marketplace";

let keys: CryptoKeyPair;
const bytes = new TextEncoder().encode("offline extension package");
const b64 = (value: ArrayBuffer) =>
  btoa(String.fromCharCode(...new Uint8Array(value)));
const manifest = (
  version = "1.0.0",
  permissions = ["readProject"] as string[],
) => ({
  schemaVersion: 1,
  id: "acme.tools",
  version,
  name: "Acme tools",
  entrypoint: "dist/main.js",
  permissions,
  contributes: { commands: [], panels: [] },
});
const ownedBuffer = (value: Uint8Array): ArrayBuffer => {
  const copy = new Uint8Array(value.byteLength);
  copy.set(value);
  return copy.buffer;
};
const digest = async (value: Uint8Array) =>
  [...new Uint8Array(await crypto.subtle.digest("SHA-256", ownedBuffer(value)))]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
const sign = async (value: Uint8Array) =>
  b64(
    await crypto.subtle.sign(
      { name: "ECDSA", hash: "SHA-256" },
      keys.privateKey,
      ownedBuffer(value),
    ),
  );
const makeEntry = async (
  version = "1.0.0",
  overrides: Record<string, unknown> = {},
): Promise<CatalogEntry> => {
  const entry = {
    extensionId: "acme.tools",
    version,
    publisher: "acme.publisher",
    keyId: "acme-key",
    manifest: manifest(version),
    package: { size: bytes.length, sha256: await digest(bytes), signature: "" },
    releaseChannel: "stable",
    minHostVersion: "1.0.0",
    permissions: ["readProject"],
    ...overrides,
  } as CatalogEntry;
  entry.package = {
    ...entry.package,
    signature: await sign(packageMetadataPayload(entry)),
  };
  return entry;
};
const makeCatalog = async (
  entries: CatalogEntry[],
  overrides: Record<string, unknown> = {},
): Promise<ExtensionCatalog> => {
  const catalog = {
    schemaVersion: 1,
    generatedAt: "2026-01-01T00:00:00.000Z",
    publisher: "acme.publisher",
    keyId: "acme-key",
    entries,
    signature: "",
    ...overrides,
  } as ExtensionCatalog;
  const payload = { ...catalog } as Record<string, unknown>;
  delete payload.signature;
  catalog.signature = await sign(new TextEncoder().encode(stableJson(payload)));
  return catalog;
};
const store = (
  publicKey = keys.publicKey,
  expiresAt = "2027-01-01T00:00:00.000Z",
) => {
  const value = new PublisherTrustStore();
  value.add({
    keyId: "acme-key",
    publicKey,
    expiresAt,
    scope: {
      publishers: ["acme.publisher"],
      extensionIds: ["acme.tools"],
      releaseChannels: ["stable"],
    },
  });
  return value;
};

beforeAll(async () => {
  keys = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  );
});

describe("offline extension marketplace", () => {
  it("verifies catalog and package signatures and detects tampering", async () => {
    const entry = await makeEntry();
    const catalog = await makeCatalog([entry]);
    const trust = store();
    expect(
      (await verifyCatalog(catalog, trust, new Date("2026-02-01"))).status,
    ).toBe("trusted");
    expect(
      (await verifyCatalogPackage(entry, bytes, trust, new Date("2026-02-01")))
        .status,
    ).toBe("trusted");
    expect(
      (
        await verifyCatalogPackage(
          entry,
          new TextEncoder().encode("tampered extension package"),
          trust,
        )
      ).status,
    ).toBe("invalid");
    expect(
      (
        await verifyCatalog(
          { ...catalog, generatedAt: "2026-01-02T00:00:00.000Z" },
          trust,
        )
      ).status,
    ).toBe("invalid");
  });

  it("rejects key substitution, expiry, revocation, and out-of-scope keys", async () => {
    const entry = await makeEntry();
    const catalog = await makeCatalog([entry]);
    const attacker = await crypto.subtle.generateKey(
      { name: "ECDSA", namedCurve: "P-256" },
      true,
      ["sign", "verify"],
    );
    expect(
      (await verifyCatalog(catalog, store(attacker.publicKey))).status,
    ).toBe("invalid");
    expect(
      (
        await verifyCatalog(
          catalog,
          store(keys.publicKey, "2025-01-01T00:00:00.000Z"),
          new Date("2026-01-01"),
        )
      ).status,
    ).toBe("expired");
    const revoked = store();
    revoked.revoke("acme-key", "2025-01-01T00:00:00.000Z");
    expect(
      (
        await verifyCatalogPackage(
          entry,
          bytes,
          revoked,
          new Date("2026-01-01"),
        )
      ).status,
    ).toBe("revoked");
    const untrusted = new PublisherTrustStore();
    untrusted.add({
      keyId: "acme-key",
      publicKey: keys.publicKey,
      expiresAt: "2027-01-01T00:00:00.000Z",
      scope: {
        publishers: ["other.publisher"],
        extensionIds: ["*"],
        releaseChannels: ["stable"],
      },
    });
    expect((await verifyCatalog(catalog, untrusted)).status).toBe("untrusted");
  });

  it("labels only explicit unsigned development releases", async () => {
    const entry = await makeEntry("1.0.0", {
      releaseChannel: "development",
    });
    entry.package.signature = "";
    expect(
      (await verifyCatalogPackage(entry, bytes, new PublisherTrustStore()))
        .status,
    ).toBe("unsigned-development");
    const catalog = { ...(await makeCatalog([entry])), signature: "" };
    expect(
      (await verifyCatalog(catalog, new PublisherTrustStore())).status,
    ).toBe("unsigned-development");
  });

  it("orders semver safely and never selects downgrade or incompatible updates", async () => {
    expect(compareSemver("1.0.0-beta.11", "1.0.0-beta.2")).toBeGreaterThan(0);
    expect(compareSemver("1.0.0", "1.0.0-rc.1")).toBeGreaterThan(0);
    expect(compareSemver("1.0.0+two", "1.0.0+one")).toBe(0);
    const entries = [
      await makeEntry("1.1.0"),
      await makeEntry("2.0.0", { minHostVersion: "3.0.0" }),
      await makeEntry("0.9.0"),
    ];
    expect(selectUpdate(entries, "acme.tools", "1.0.0", "2.0.0")?.version).toBe(
      "1.1.0",
    );
    expect(
      selectUpdate(entries, "acme.tools", "1.1.0", "2.0.0"),
    ).toBeUndefined();
  });

  it("requires review for permission escalation and blocks incompatible hosts", async () => {
    const elevated = await makeEntry("1.1.0", {
      manifest: manifest("1.1.0", ["readProject", "proposeModelTransaction"]),
      permissions: ["readProject", "proposeModelTransaction"],
    });
    const installed = {
      extensionId: "acme.tools",
      version: "1.0.0",
      publisher: "acme.publisher",
      keyId: "acme-key",
      packageSha256: "0".repeat(64),
      permissions: ["readProject"] as const,
      installedAt: "2026-01-01T00:00:00.000Z",
    };
    const plan = createInstallPlan(
      elevated,
      { ...installed, permissions: [...installed.permissions] },
      "2.0.0",
      0,
    );
    expect(plan.permissionReview.added).toEqual(["proposeModelTransaction"]);
    expect(plan.requiresPermissionApproval).toBe(true);
    const registry = new InstalledExtensionRegistry();
    expect(() =>
      registry.apply(plan, elevated, { at: "2026-02-01T00:00:00.000Z" }),
    ).toThrow("explicit approval");
    const incompatible = createInstallPlan(
      await makeEntry("1.0.0", { minHostVersion: "9.0.0" }),
      undefined,
      "2.0.0",
      0,
    );
    const compatibleEntry = await makeEntry();
    expect(() =>
      registry.apply(incompatible, compatibleEntry, {
        permissionApproved: true,
        at: "2026-02-01T00:00:00.000Z",
      }),
    ).toThrow("incompatible");
  });

  it("creates deterministic plans and atomically persists upgrades, removal, rollback, and audit", async () => {
    const snapshots: unknown[] = [];
    const registry = new InstalledExtensionRegistry((snapshot) =>
      snapshots.push(structuredClone(snapshot)),
    );
    const one = await makeEntry();
    const install = createInstallPlan(
      one,
      undefined,
      "2.0.0",
      registry.revision,
    );
    expect(createInstallPlan(one, undefined, "2.0.0", 0)).toEqual(install);
    registry.apply(install, one, {
      permissionApproved: true,
      at: "2026-02-01T00:00:00.000Z",
    });
    const two = await makeEntry("1.1.0");
    registry.apply(
      createInstallPlan(two, registry.list()[0], "2.0.0", registry.revision),
      two,
      { at: "2026-02-02T00:00:00.000Z" },
    );
    expect(registry.list()[0].version).toBe("1.1.0");
    expect(registry.rollbackMetadata()?.previous[0].version).toBe("1.0.0");
    registry.rollback("2026-02-03T00:00:00.000Z");
    expect(registry.list()[0].version).toBe("1.0.0");
    registry.apply(
      createRemovePlan(registry.list()[0], registry.revision),
      undefined,
      { at: "2026-02-04T00:00:00.000Z" },
    );
    expect(registry.list()).toEqual([]);
    expect(registry.auditEvents().map((event) => event.action)).toEqual([
      "install",
      "upgrade",
      "rollback",
      "remove",
    ]);
    expect(snapshots).toHaveLength(4);
    const failing = new InstalledExtensionRegistry(() => {
      throw new Error("disk failure");
    });
    expect(() =>
      failing.apply(install, one, {
        permissionApproved: true,
        at: "2026-02-01T00:00:00.000Z",
      }),
    ).toThrow("disk failure");
    expect(failing.list()).toEqual([]);
    expect(failing.revision).toBe(0);
  });

  it("strictly bounds catalogs and validates manifest identity and metadata", async () => {
    const entry = await makeEntry();
    const catalog = await makeCatalog([entry]);
    expect(() => parseExtensionCatalog({ ...catalog, extra: true })).toThrow(
      "shape",
    );
    expect(() =>
      parseExtensionCatalog({
        ...catalog,
        entries: Array(MAX_CATALOG_ENTRIES + 1).fill(entry),
      }),
    ).toThrow("Too many");
    expect(() =>
      parseExtensionCatalog({
        ...catalog,
        entries: [{ ...entry, extensionId: "other.tools" }],
      }),
    ).toThrow("identity");
  });
});
