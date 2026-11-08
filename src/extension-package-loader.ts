import {
  compareSemver,
  createInstallPlan,
  diffPermissions,
  stableJson,
  verifyCatalogPackage,
  type CatalogEntry,
  type ExtensionChangePlan,
  type InstalledExtension,
  type PublisherTrustStore,
  type VerificationStatus,
} from "./extension-marketplace";
import {
  parseExtensionManifest,
  type ExtensionManifest,
} from "./extension-sdk";

export const PACKAGE_MANIFEST_PATH = "extension.json";
export const FILE_MANIFEST_PATH = "files.json";
export const MAX_ARCHIVE_FILES = 128;
export const MAX_FILE_MANIFEST_BYTES = 256 * 1024;
export const MAX_ENTRYPOINT_BYTES = 8 * 1024 * 1024;
export const MAX_ASSET_BYTES = 16 * 1024 * 1024;
export const MAX_EXPANDED_PACKAGE_BYTES = 48 * 1024 * 1024;

export type ArchiveDecodeLimits = {
  maxEntries: number;
  maxEntryBytes: number;
  maxTotalBytes: number;
};
export type DecodedArchiveFile = { path: string; bytes: Uint8Array };
export type ArchiveDecoder = (
  archive: Uint8Array,
  limits: ArchiveDecodeLimits,
) => Promise<readonly DecodedArchiveFile[]> | readonly DecodedArchiveFile[];

type PackageFileRole = "entrypoint" | "asset";
type PackageFileRecord = {
  path: string;
  size: number;
  sha256: string;
  role: PackageFileRole;
};
type PackageFileManifest = {
  schemaVersion: 1;
  files: PackageFileRecord[];
};
export type VerifiedPackageFile = Readonly<PackageFileRecord> & {
  readonly bytes: Uint8Array;
};
export type VerifiedExtensionLoadPlan = {
  schemaVersion: 1;
  extensionId: string;
  version: string;
  packageSha256: string;
  verificationStatus: Extract<
    VerificationStatus,
    "trusted" | "unsigned-development"
  >;
  manifest: ExtensionManifest;
  entrypoint: VerifiedPackageFile;
  assets: readonly VerifiedPackageFile[];
  changePlan: ExtensionChangePlan;
  rollbackTo?: InstalledExtension;
};
export type LoadPackageOptions = {
  hostVersion: string;
  registryRevision: number;
  installed?: InstalledExtension;
  permissionApproved?: boolean;
  allowUnsignedDevelopment?: boolean;
  now?: Date;
};

const SHA256 = /^[a-f0-9]{64}$/;
const FILE_PATH = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,159}$/;
const decoder = new TextDecoder("utf-8", { fatal: true });

export async function loadVerifiedExtensionPackage(
  entry: CatalogEntry,
  archive: Uint8Array,
  trustStore: PublisherTrustStore,
  decodeArchive: ArchiveDecoder,
  options: LoadPackageOptions,
): Promise<VerifiedExtensionLoadPlan> {
  if (
    !Number.isSafeInteger(options.registryRevision) ||
    options.registryRevision < 0
  )
    throw new Error("Invalid installed registry revision");
  const verification = await verifyCatalogPackage(
    entry,
    archive,
    trustStore,
    options.now,
  );
  if (
    verification.status !== "trusted" &&
    !(
      verification.status === "unsigned-development" &&
      options.allowUnsignedDevelopment === true
    )
  )
    throw new Error(
      verification.reason ??
        `Package verification failed: ${verification.status}`,
    );
  if (compareSemver(options.hostVersion, entry.minHostVersion) < 0)
    throw new Error("Extension is incompatible with this host");
  if (
    options.installed &&
    (options.installed.extensionId !== entry.extensionId ||
      options.installed.publisher !== entry.publisher)
  )
    throw new Error("Installed extension identity does not match package");

  const permissionReview = diffPermissions(
    options.installed?.permissions ?? [],
    entry.permissions,
  );
  if (permissionReview.requiresReview && !options.permissionApproved)
    throw new Error(
      "Extension permission escalation requires explicit approval",
    );

  const decoded = await decodeArchive(archive.slice(), {
    maxEntries: MAX_ARCHIVE_FILES,
    maxEntryBytes: MAX_ASSET_BYTES,
    maxTotalBytes: MAX_EXPANDED_PACKAGE_BYTES,
  });
  if (!Array.isArray(decoded))
    throw new Error("Archive decoder returned invalid entries");
  if (decoded.length > MAX_ARCHIVE_FILES)
    throw new Error("Extension package contains too many files");

  const files = new Map<string, Uint8Array>();
  const portableNames = new Set<string>();
  let expandedBytes = 0;
  for (const candidate of decoded) {
    if (
      !candidate ||
      typeof candidate.path !== "string" ||
      !(candidate.bytes instanceof Uint8Array)
    )
      throw new Error("Archive decoder returned an invalid file");
    const path = validatePackagePath(candidate.path);
    const portableName = path.toLocaleLowerCase("en-US");
    if (portableNames.has(portableName))
      throw new Error(`Duplicate extension package path: ${path}`);
    portableNames.add(portableName);
    if (candidate.bytes.byteLength > MAX_ASSET_BYTES)
      throw new Error(`Extension package file is too large: ${path}`);
    expandedBytes += candidate.bytes.byteLength;
    if (
      !Number.isSafeInteger(expandedBytes) ||
      expandedBytes > MAX_EXPANDED_PACKAGE_BYTES
    )
      throw new Error("Extension package expanded size exceeds limit");
    files.set(path, candidate.bytes.slice());
  }

  const packageManifestBytes = requireFile(files, PACKAGE_MANIFEST_PATH);
  const fileManifestBytes = requireFile(files, FILE_MANIFEST_PATH);
  if (packageManifestBytes.byteLength > MAX_FILE_MANIFEST_BYTES)
    throw new Error("Extension manifest is too large");
  if (fileManifestBytes.byteLength > MAX_FILE_MANIFEST_BYTES)
    throw new Error("Extension file manifest is too large");
  const packageManifest = parseExtensionManifest(
    parseJson(packageManifestBytes, "extension manifest"),
  );
  if (stableJson(packageManifest) !== stableJson(entry.manifest))
    throw new Error("Archive extension manifest does not match catalog entry");
  const fileManifest = parseFileManifest(
    parseJson(fileManifestBytes, "file manifest"),
  );

  const declared = new Set([PACKAGE_MANIFEST_PATH, FILE_MANIFEST_PATH]);
  const verified: VerifiedPackageFile[] = [];
  for (const declaration of fileManifest.files) {
    if (declared.has(declaration.path))
      throw new Error(`Duplicate declared package path: ${declaration.path}`);
    declared.add(declaration.path);
    const bytes = requireFile(files, declaration.path);
    const maximum =
      declaration.role === "entrypoint"
        ? MAX_ENTRYPOINT_BYTES
        : MAX_ASSET_BYTES;
    if (declaration.size > maximum || bytes.byteLength !== declaration.size)
      throw new Error(`Package file size mismatch: ${declaration.path}`);
    if ((await sha256(bytes)) !== declaration.sha256)
      throw new Error(`Package file hash mismatch: ${declaration.path}`);
    verified.push(Object.freeze({ ...declaration, bytes: bytes.slice() }));
  }
  for (const path of files.keys())
    if (!declared.has(path))
      throw new Error(`Unknown extension package file: ${path}`);

  const entrypoints = verified.filter(({ role }) => role === "entrypoint");
  if (
    entrypoints.length !== 1 ||
    entrypoints[0].path !== packageManifest.entrypoint
  )
    throw new Error(
      "File manifest entrypoint does not match extension manifest",
    );
  const changePlan = createInstallPlan(
    entry,
    options.installed,
    options.hostVersion,
    options.registryRevision,
  );
  return Object.freeze({
    schemaVersion: 1 as const,
    extensionId: entry.extensionId,
    version: entry.version,
    packageSha256: entry.package.sha256,
    verificationStatus: verification.status,
    manifest: structuredClone(packageManifest),
    entrypoint: entrypoints[0],
    assets: Object.freeze(verified.filter(({ role }) => role === "asset")),
    changePlan,
    ...(options.installed
      ? { rollbackTo: structuredClone(options.installed) }
      : {}),
  });
}

function parseFileManifest(value: unknown): PackageFileManifest {
  if (
    !isRecord(value) ||
    !hasExactKeys(value, ["schemaVersion", "files"]) ||
    value.schemaVersion !== 1
  )
    throw new Error("Invalid extension file manifest shape");
  if (
    !Array.isArray(value.files) ||
    !value.files.length ||
    value.files.length > MAX_ARCHIVE_FILES - 2
  )
    throw new Error("Invalid extension file manifest files");
  const portableNames = new Set<string>();
  const files = value.files.map((candidate): PackageFileRecord => {
    if (
      !isRecord(candidate) ||
      !hasExactKeys(candidate, ["path", "size", "sha256", "role"])
    )
      throw new Error("Invalid extension file declaration");
    const path = validatePackagePath(candidate.path);
    const portableName = path.toLocaleLowerCase("en-US");
    if (portableNames.has(portableName))
      throw new Error(`Duplicate declared package path: ${path}`);
    portableNames.add(portableName);
    if (
      !Number.isSafeInteger(candidate.size) ||
      (candidate.size as number) < 0 ||
      (candidate.size as number) > MAX_ASSET_BYTES
    )
      throw new Error(`Invalid package file size: ${path}`);
    if (typeof candidate.sha256 !== "string" || !SHA256.test(candidate.sha256))
      throw new Error(`Invalid package file hash: ${path}`);
    if (candidate.role !== "entrypoint" && candidate.role !== "asset")
      throw new Error(`Invalid package file role: ${path}`);
    return {
      path,
      size: candidate.size as number,
      sha256: candidate.sha256,
      role: candidate.role,
    };
  });
  return { schemaVersion: 1, files };
}

function validatePackagePath(value: unknown): string {
  if (
    typeof value !== "string" ||
    !FILE_PATH.test(value) ||
    value.includes("\\") ||
    value.includes("//") ||
    value.split("/").some((segment) => segment === "." || segment === "..") ||
    value.includes(":")
  )
    throw new Error("Invalid extension package path");
  return value;
}
function parseJson(bytes: Uint8Array, label: string): unknown {
  try {
    return JSON.parse(decoder.decode(bytes));
  } catch {
    throw new Error(`Extension ${label} is not valid UTF-8 JSON`);
  }
}
function requireFile(files: Map<string, Uint8Array>, path: string): Uint8Array {
  const value = files.get(path);
  if (!value) throw new Error(`Missing extension package file: ${path}`);
  return value;
}
function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
function hasExactKeys(value: Record<string, unknown>, keys: string[]): boolean {
  return (
    Object.keys(value).length === keys.length &&
    keys.every((key) => key in value)
  );
}
async function sha256(bytes: Uint8Array): Promise<string> {
  const buffer = new Uint8Array(bytes.byteLength);
  buffer.set(bytes);
  const digest = new Uint8Array(
    await crypto.subtle.digest("SHA-256", buffer.buffer),
  );
  return [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
