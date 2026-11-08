import { describe, expect, it } from "vitest";
import {
  MAX_ARCHIVE_FILES,
  MAX_ASSET_BYTES,
  MAX_EXPANDED_PACKAGE_BYTES,
  loadVerifiedExtensionPackage,
  type ArchiveDecoder,
  type DecodedArchiveFile,
} from "./extension-package-loader";
import {
  PublisherTrustStore,
  type CatalogEntry,
  type InstalledExtension,
} from "./extension-marketplace";

const encoder = new TextEncoder();
const archive = encoder.encode("deterministic archive fixture");
const manifest = {
  schemaVersion: 1 as const,
  id: "acme.tools",
  version: "1.0.0",
  name: "Acme tools",
  entrypoint: "dist/main.js",
  permissions: ["readProject"] as const,
  contributes: { commands: [], panels: [] },
};
const hash = async (bytes: Uint8Array) => {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return [...new Uint8Array(await crypto.subtle.digest("SHA-256", copy.buffer))]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
};
const entry = async (
  overrides: Partial<CatalogEntry> = {},
): Promise<CatalogEntry> => ({
  extensionId: "acme.tools",
  version: "1.0.0",
  publisher: "acme.publisher",
  keyId: "development-key",
  manifest: { ...manifest, permissions: [...manifest.permissions] },
  package: {
    size: archive.byteLength,
    sha256: await hash(archive),
    signature: "",
  },
  releaseChannel: "development",
  minHostVersion: "1.0.0",
  permissions: ["readProject"],
  ...overrides,
});
const files = async (): Promise<DecodedArchiveFile[]> => {
  const script = encoder.encode("self.onmessage = () => {};");
  const icon = encoder.encode("icon");
  return [
    { path: "extension.json", bytes: encoder.encode(JSON.stringify(manifest)) },
    {
      path: "files.json",
      bytes: encoder.encode(
        JSON.stringify({
          schemaVersion: 1,
          files: [
            {
              path: "dist/main.js",
              size: script.byteLength,
              sha256: await hash(script),
              role: "entrypoint",
            },
            {
              path: "assets/icon.svg",
              size: icon.byteLength,
              sha256: await hash(icon),
              role: "asset",
            },
          ],
        }),
      ),
    },
    { path: "dist/main.js", bytes: script },
    { path: "assets/icon.svg", bytes: icon },
  ];
};
const decoder =
  (values: readonly DecodedArchiveFile[]): ArchiveDecoder =>
  (_archive, limits) => {
    expect(limits).toEqual({
      maxEntries: MAX_ARCHIVE_FILES,
      maxEntryBytes: MAX_ASSET_BYTES,
      maxTotalBytes: MAX_EXPANDED_PACKAGE_BYTES,
    });
    return values;
  };
const load = async (
  decoded: readonly DecodedArchiveFile[],
  packageEntry?: CatalogEntry,
  options: Record<string, unknown> = {},
) =>
  loadVerifiedExtensionPackage(
    packageEntry ?? (await entry()),
    archive,
    new PublisherTrustStore(),
    decoder(decoded),
    {
      hostVersion: "1.2.0",
      registryRevision: 4,
      permissionApproved: true,
      allowUnsignedDevelopment: true,
      ...options,
    },
  );

describe("extension production package loader foundation", () => {
  it("binds verified archive, catalog manifest, entrypoint, assets, plan, and rollback", async () => {
    const installed: InstalledExtension = {
      extensionId: "acme.tools",
      version: "0.9.0",
      publisher: "acme.publisher",
      keyId: "old-key",
      packageSha256: "0".repeat(64),
      permissions: ["readProject"],
      installedAt: "2026-01-01T00:00:00.000Z",
    };
    const plan = await load(await files(), undefined, { installed });
    expect(plan).toMatchObject({
      extensionId: "acme.tools",
      version: "1.0.0",
      verificationStatus: "unsigned-development",
      entrypoint: { path: "dist/main.js", role: "entrypoint" },
      assets: [{ path: "assets/icon.svg", role: "asset" }],
      rollbackTo: installed,
      changePlan: { expectedRegistryRevision: 4, compatible: true },
    });
  });

  it.each([
    ["../escape.js", "Invalid extension package path"],
    ["C:/escape.js", "Invalid extension package path"],
    ["dist\\main.js", "Invalid extension package path"],
  ])("rejects unsafe archive path %s", async (path, message) => {
    await expect(
      load([...(await files()), { path, bytes: encoder.encode("x") }]),
    ).rejects.toThrow(message);
  });

  it("rejects portable duplicate names and undeclared files", async () => {
    await expect(
      load([
        ...(await files()),
        { path: "DIST/main.js", bytes: encoder.encode("x") },
      ]),
    ).rejects.toThrow("Duplicate extension package path");
    await expect(
      load([
        ...(await files()),
        { path: "notes.txt", bytes: encoder.encode("x") },
      ]),
    ).rejects.toThrow("Unknown extension package file");
  });

  it("rejects decoder limit violations and oversized expanded files", async () => {
    const tooMany = Array.from(
      { length: MAX_ARCHIVE_FILES + 1 },
      (_, index) => ({
        path: `asset-${index}.bin`,
        bytes: new Uint8Array(),
      }),
    );
    await expect(load(tooMany)).rejects.toThrow("too many files");
    await expect(
      load([
        { path: "extension.json", bytes: new Uint8Array(MAX_ASSET_BYTES + 1) },
      ]),
    ).rejects.toThrow("file is too large");
  });

  it("rejects manifest, entrypoint, size, hash, and unknown-role tampering", async () => {
    const base = await files();
    const wrongManifest = base.map((file) =>
      file.path === "extension.json"
        ? {
            ...file,
            bytes: encoder.encode(
              JSON.stringify({ ...manifest, name: "Tampered" }),
            ),
          }
        : file,
    );
    await expect(load(wrongManifest)).rejects.toThrow("does not match catalog");

    const declaration = JSON.parse(new TextDecoder().decode(base[1].bytes));
    declaration.files[0].sha256 = "0".repeat(64);
    await expect(
      load(
        base.map((file) =>
          file.path === "files.json"
            ? { ...file, bytes: encoder.encode(JSON.stringify(declaration)) }
            : file,
        ),
      ),
    ).rejects.toThrow("hash mismatch");

    declaration.files[0].role = "native";
    await expect(
      load(
        base.map((file) =>
          file.path === "files.json"
            ? { ...file, bytes: encoder.encode(JSON.stringify(declaration)) }
            : file,
        ),
      ),
    ).rejects.toThrow("Invalid package file role");
  });

  it("fails closed on compatibility, permissions, identity, unsigned policy, and archive integrity", async () => {
    await expect(
      load(await files(), await entry({ minHostVersion: "9.0.0" })),
    ).rejects.toThrow("incompatible");
    await expect(
      load(await files(), undefined, { permissionApproved: false }),
    ).rejects.toThrow("explicit approval");
    await expect(
      load(await files(), undefined, {
        installed: {
          extensionId: "other.tools",
          version: "0.9.0",
          publisher: "acme.publisher",
          keyId: "old",
          packageSha256: "0".repeat(64),
          permissions: [],
          installedAt: "2026-01-01T00:00:00.000Z",
        },
      }),
    ).rejects.toThrow("identity");
    await expect(
      load(await files(), undefined, { allowUnsignedDevelopment: false }),
    ).rejects.toThrow("Package verification failed: unsigned-development");
    const valid = await entry();
    valid.package.sha256 = "0".repeat(64);
    await expect(load(await files(), valid)).rejects.toThrow("SHA-256");
  });
});
