import {
  EXTENSION_PERMISSIONS,
  parseExtensionManifest,
  type ExtensionManifest,
  type ExtensionPermission,
} from "./extension-sdk";

export const EXTENSION_CATALOG_SCHEMA_VERSION = 1 as const;
export const MAX_CATALOG_BYTES = 1024 * 1024;
export const MAX_CATALOG_ENTRIES = 512;
export const MAX_PACKAGE_BYTES = 64 * 1024 * 1024;
export const MAX_TRUST_KEYS = 256;
export const MAX_INSTALLED_EXTENSIONS = 256;

export type ReleaseChannel = "stable" | "beta" | "development";
export type VerificationStatus =
  | "trusted"
  | "untrusted"
  | "expired"
  | "revoked"
  | "invalid"
  | "unsigned-development";

export type CatalogPackage = {
  size: number;
  sha256: string;
  signature: string;
};
export type CatalogEntry = {
  extensionId: string;
  version: string;
  publisher: string;
  keyId: string;
  manifest: ExtensionManifest;
  package: CatalogPackage;
  releaseChannel: ReleaseChannel;
  minHostVersion: string;
  permissions: ExtensionPermission[];
};
export type ExtensionCatalog = {
  schemaVersion: 1;
  generatedAt: string;
  publisher: string;
  keyId: string;
  entries: CatalogEntry[];
  signature: string;
};

export type PublisherKeyScope = {
  publishers: string[];
  extensionIds: string[];
  releaseChannels: ReleaseChannel[];
};
export type PublisherTrustKey = {
  keyId: string;
  publicKey: CryptoKey;
  scope: PublisherKeyScope;
  expiresAt: string;
  revokedAt?: string;
};

export type VerificationResult<T> = {
  status: VerificationStatus;
  value?: T;
  reason?: string;
  keyId?: string;
};

const ID = /^[a-z][a-z0-9]*(?:[.-][a-z0-9]+)*$/;
const KEY_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const SHA256 = /^[a-f0-9]{64}$/;
const SEMVER =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const keysAre = (value: Record<string, unknown>, keys: string[]) =>
  Object.keys(value).length === keys.length &&
  keys.every((key) => key in value);
const boundedText = (value: unknown, max: number): value is string =>
  typeof value === "string" &&
  value === value.trim() &&
  value.length > 0 &&
  value.length <= max &&
  !/[\u0000-\u001f\u007f]/.test(value);
const byteLength = (value: unknown) =>
  new TextEncoder().encode(
    typeof value === "string" ? value : JSON.stringify(value),
  ).length;
const validDate = (value: unknown): value is string =>
  typeof value === "string" &&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value) &&
  Number.isFinite(Date.parse(value));
const validSemver = (value: unknown): value is string =>
  typeof value === "string" && value.length <= 64 && SEMVER.test(value);

function parsePermissions(value: unknown): ExtensionPermission[] {
  if (!Array.isArray(value) || value.length > EXTENSION_PERMISSIONS.length)
    throw new Error("Invalid catalog permissions");
  const permissions = value.map((permission) => {
    if (!EXTENSION_PERMISSIONS.includes(permission as ExtensionPermission))
      throw new Error("Unknown catalog permission");
    return permission as ExtensionPermission;
  });
  if (new Set(permissions).size !== permissions.length)
    throw new Error("Duplicate catalog permission");
  return permissions;
}

function parseEntry(value: unknown): CatalogEntry {
  if (
    !record(value) ||
    !keysAre(value, [
      "extensionId",
      "version",
      "publisher",
      "keyId",
      "manifest",
      "package",
      "releaseChannel",
      "minHostVersion",
      "permissions",
    ])
  )
    throw new Error("Invalid catalog entry shape");
  if (!boundedText(value.extensionId, 80) || !ID.test(value.extensionId))
    throw new Error("Invalid catalog extension ID");
  if (!validSemver(value.version) || !validSemver(value.minHostVersion))
    throw new Error("Invalid catalog semantic version");
  if (!boundedText(value.publisher, 80) || !ID.test(value.publisher))
    throw new Error("Invalid catalog publisher");
  if (!boundedText(value.keyId, 128) || !KEY_ID.test(value.keyId))
    throw new Error("Invalid catalog key ID");
  if (
    !(["stable", "beta", "development"] as unknown[]).includes(
      value.releaseChannel,
    )
  )
    throw new Error("Invalid release channel");
  const manifest = parseExtensionManifest(value.manifest);
  const permissions = parsePermissions(value.permissions);
  if (manifest.id !== value.extensionId || manifest.version !== value.version)
    throw new Error("Catalog entry does not match its manifest identity");
  if (stableJson(manifest.permissions) !== stableJson(permissions))
    throw new Error("Catalog permissions do not match manifest permissions");
  if (
    !record(value.package) ||
    !keysAre(value.package, ["size", "sha256", "signature"]) ||
    !Number.isSafeInteger(value.package.size) ||
    (value.package.size as number) < 0 ||
    (value.package.size as number) > MAX_PACKAGE_BYTES ||
    typeof value.package.sha256 !== "string" ||
    !SHA256.test(value.package.sha256) ||
    typeof value.package.signature !== "string" ||
    value.package.signature.length > 1024
  )
    throw new Error("Invalid catalog package metadata");
  return {
    extensionId: value.extensionId,
    version: value.version,
    publisher: value.publisher,
    keyId: value.keyId,
    manifest,
    package: value.package as CatalogPackage,
    releaseChannel: value.releaseChannel as ReleaseChannel,
    minHostVersion: value.minHostVersion,
    permissions,
  };
}

export function parseExtensionCatalog(
  input: string | unknown,
): ExtensionCatalog {
  if (byteLength(input) > MAX_CATALOG_BYTES)
    throw new Error("Extension catalog is too large");
  let value: unknown = input;
  if (typeof input === "string") {
    try {
      value = JSON.parse(input);
    } catch {
      throw new Error("Extension catalog is not valid JSON");
    }
  }
  if (
    !record(value) ||
    !keysAre(value, [
      "schemaVersion",
      "generatedAt",
      "publisher",
      "keyId",
      "entries",
      "signature",
    ])
  )
    throw new Error("Invalid extension catalog shape");
  if (value.schemaVersion !== 1)
    throw new Error("Unsupported extension catalog version");
  if (!validDate(value.generatedAt))
    throw new Error("Invalid catalog generation time");
  if (!boundedText(value.publisher, 80) || !ID.test(value.publisher))
    throw new Error("Invalid catalog publisher");
  if (!boundedText(value.keyId, 128) || !KEY_ID.test(value.keyId))
    throw new Error("Invalid catalog key ID");
  if (
    !Array.isArray(value.entries) ||
    value.entries.length > MAX_CATALOG_ENTRIES
  )
    throw new Error("Too many catalog entries");
  if (typeof value.signature !== "string" || value.signature.length > 1024)
    throw new Error("Invalid catalog signature");
  const entries = value.entries.map(parseEntry);
  const identities = entries.map(
    (entry) => `${entry.extensionId}@${entry.version}:${entry.releaseChannel}`,
  );
  if (new Set(identities).size !== identities.length)
    throw new Error("Duplicate catalog entry");
  if (entries.some((entry) => entry.publisher !== value.publisher))
    throw new Error("Catalog publisher does not match entry publisher");
  return {
    schemaVersion: 1,
    generatedAt: value.generatedAt,
    publisher: value.publisher,
    keyId: value.keyId,
    entries,
    signature: value.signature,
  };
}

export class PublisherTrustStore {
  readonly #keys = new Map<string, PublisherTrustKey>();

  add(key: PublisherTrustKey): void {
    if (this.#keys.size >= MAX_TRUST_KEYS && !this.#keys.has(key.keyId))
      throw new Error("Publisher trust store is full");
    if (
      !KEY_ID.test(key.keyId) ||
      !validDate(key.expiresAt) ||
      (key.revokedAt !== undefined && !validDate(key.revokedAt))
    )
      throw new Error("Invalid publisher trust key metadata");
    if (
      key.publicKey.algorithm.name !== "ECDSA" ||
      !("namedCurve" in key.publicKey.algorithm) ||
      key.publicKey.algorithm.namedCurve !== "P-256"
    )
      throw new Error("Unsupported publisher key algorithm");
    const scope = normalizeScope(key.scope);
    this.#keys.set(key.keyId, { ...key, scope });
  }

  get(keyId: string): PublisherTrustKey | undefined {
    return this.#keys.get(keyId);
  }
  revoke(keyId: string, revokedAt: string): void {
    if (!validDate(revokedAt)) throw new Error("Invalid revocation time");
    const current = this.#keys.get(keyId);
    if (!current) throw new Error("Publisher key is not trusted");
    this.#keys.set(keyId, { ...current, revokedAt });
  }
}

function normalizeScope(scope: PublisherKeyScope): PublisherKeyScope {
  if (
    !record(scope) ||
    !keysAre(scope, ["publishers", "extensionIds", "releaseChannels"]) ||
    !Array.isArray(scope.publishers) ||
    scope.publishers.length > 64 ||
    !scope.publishers.every((id) => boundedText(id, 80) && ID.test(id)) ||
    !Array.isArray(scope.extensionIds) ||
    scope.extensionIds.length > 256 ||
    !scope.extensionIds.every(
      (id) => id === "*" || (boundedText(id, 80) && ID.test(id)),
    ) ||
    !Array.isArray(scope.releaseChannels) ||
    scope.releaseChannels.length > 3 ||
    !scope.releaseChannels.every((channel) =>
      ["stable", "beta", "development"].includes(channel),
    )
  )
    throw new Error("Invalid publisher key scope");
  if (
    !scope.publishers.length ||
    !scope.extensionIds.length ||
    !scope.releaseChannels.length
  )
    throw new Error("Publisher key scope cannot be empty");
  return {
    publishers: [...new Set(scope.publishers)].sort(),
    extensionIds: [...new Set(scope.extensionIds)].sort(),
    releaseChannels: [
      ...new Set(scope.releaseChannels),
    ].sort() as ReleaseChannel[],
  };
}

const inScope = (
  key: PublisherTrustKey,
  publisher: string,
  extensionId: string,
  channel: ReleaseChannel,
) =>
  key.scope.publishers.includes(publisher) &&
  (key.scope.extensionIds.includes("*") ||
    key.scope.extensionIds.includes(extensionId)) &&
  key.scope.releaseChannels.includes(channel);

export async function verifyCatalog(
  input: string | unknown,
  trustStore: PublisherTrustStore,
  now = new Date(),
): Promise<VerificationResult<ExtensionCatalog>> {
  let catalog: ExtensionCatalog;
  try {
    catalog = parseExtensionCatalog(input);
  } catch (error) {
    return invalid(error);
  }
  if (
    !catalog.signature &&
    catalog.entries.every((entry) => entry.releaseChannel === "development")
  )
    return { status: "unsigned-development", value: catalog };
  const key = trustStore.get(catalog.keyId);
  if (!key)
    return {
      status: "untrusted",
      value: catalog,
      reason: "Catalog key is not trusted",
      keyId: catalog.keyId,
    };
  if (key.revokedAt && Date.parse(key.revokedAt) <= now.getTime())
    return {
      status: "revoked",
      value: catalog,
      reason: "Catalog key is revoked",
      keyId: key.keyId,
    };
  if (Date.parse(key.expiresAt) <= now.getTime())
    return {
      status: "expired",
      value: catalog,
      reason: "Catalog key is expired",
      keyId: key.keyId,
    };
  if (
    catalog.entries.some(
      (entry) =>
        !inScope(
          key,
          catalog.publisher,
          entry.extensionId,
          entry.releaseChannel,
        ),
    )
  )
    return {
      status: "untrusted",
      value: catalog,
      reason: "Catalog is outside publisher key scope",
      keyId: key.keyId,
    };
  const payload = { ...catalog, signature: undefined } as Record<
    string,
    unknown
  >;
  delete payload.signature;
  const verified = await verifySignature(
    key.publicKey,
    fromBase64(catalog.signature),
    new TextEncoder().encode(stableJson(payload)),
  );
  return verified
    ? { status: "trusted", value: catalog, keyId: key.keyId }
    : {
        status: "invalid",
        value: catalog,
        reason: "Catalog signature verification failed",
        keyId: key.keyId,
      };
}

export async function verifyCatalogPackage(
  entry: CatalogEntry,
  bytes: Uint8Array,
  trustStore: PublisherTrustStore,
  now = new Date(),
): Promise<VerificationResult<CatalogEntry>> {
  if (
    bytes.byteLength !== entry.package.size ||
    bytes.byteLength > MAX_PACKAGE_BYTES
  )
    return {
      status: "invalid",
      reason: "Package size does not match catalog",
      value: entry,
    };
  const digest = toHex(
    new Uint8Array(await crypto.subtle.digest("SHA-256", ownedBuffer(bytes))),
  );
  if (digest !== entry.package.sha256)
    return {
      status: "invalid",
      reason: "Package SHA-256 does not match catalog",
      value: entry,
    };
  if (!entry.package.signature && entry.releaseChannel === "development")
    return { status: "unsigned-development", value: entry };
  const key = trustStore.get(entry.keyId);
  if (!key)
    return {
      status: "untrusted",
      reason: "Package key is not trusted",
      value: entry,
      keyId: entry.keyId,
    };
  if (key.revokedAt && Date.parse(key.revokedAt) <= now.getTime())
    return {
      status: "revoked",
      reason: "Package key is revoked",
      value: entry,
      keyId: key.keyId,
    };
  if (Date.parse(key.expiresAt) <= now.getTime())
    return {
      status: "expired",
      reason: "Package key is expired",
      value: entry,
      keyId: key.keyId,
    };
  if (!inScope(key, entry.publisher, entry.extensionId, entry.releaseChannel))
    return {
      status: "untrusted",
      reason: "Package is outside publisher key scope",
      value: entry,
      keyId: key.keyId,
    };
  const verified = await verifySignature(
    key.publicKey,
    fromBase64(entry.package.signature),
    packageMetadataPayload(entry),
  );
  return verified
    ? { status: "trusted", value: entry, keyId: key.keyId }
    : {
        status: "invalid",
        reason: "Package signature verification failed",
        value: entry,
        keyId: key.keyId,
      };
}

export function packageMetadataPayload(entry: CatalogEntry): Uint8Array {
  const metadata = {
    ...entry,
    package: { size: entry.package.size, sha256: entry.package.sha256 },
  };
  return new TextEncoder().encode(stableJson(metadata));
}

const invalid = (error: unknown): VerificationResult<never> => ({
  status: "invalid",
  reason: error instanceof Error ? error.message : "Invalid catalog",
});
async function verifySignature(
  key: CryptoKey,
  signature: Uint8Array,
  payload: Uint8Array,
): Promise<boolean> {
  if (!globalThis.crypto?.subtle || !signature.length) return false;
  try {
    return await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      key,
      ownedBuffer(signature),
      ownedBuffer(payload),
    );
  } catch {
    return false;
  }
}
const ownedBuffer = (bytes: Uint8Array): ArrayBuffer => {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
};
const fromBase64 = (value: string): Uint8Array => {
  if (
    !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(
      value,
    )
  )
    return new Uint8Array();
  try {
    const binary = atob(value);
    return Uint8Array.from(binary, (character) => character.charCodeAt(0));
  } catch {
    return new Uint8Array();
  }
};
const toHex = (bytes: Uint8Array) =>
  [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
export const stableJson = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object")
    return `{${Object.entries(value as Record<string, unknown>)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, child]) => `${JSON.stringify(key)}:${stableJson(child)}`)
      .join(",")}}`;
  return JSON.stringify(value);
};

type ParsedSemver = { core: [number, number, number]; prerelease: string[] };
const parseSemver = (value: string): ParsedSemver => {
  const match = SEMVER.exec(value);
  if (!match) throw new Error(`Invalid semantic version: ${value}`);
  return {
    core: [Number(match[1]), Number(match[2]), Number(match[3])],
    prerelease: match[4]?.split(".") ?? [],
  };
};
export function compareSemver(left: string, right: string): number {
  const a = parseSemver(left);
  const b = parseSemver(right);
  for (let index = 0; index < 3; index++)
    if (a.core[index] !== b.core[index])
      return a.core[index] < b.core[index] ? -1 : 1;
  if (!a.prerelease.length || !b.prerelease.length)
    return a.prerelease.length === b.prerelease.length
      ? 0
      : a.prerelease.length
        ? -1
        : 1;
  for (
    let index = 0;
    index < Math.max(a.prerelease.length, b.prerelease.length);
    index++
  ) {
    const x = a.prerelease[index];
    const y = b.prerelease[index];
    if (x === undefined || y === undefined) return x === undefined ? -1 : 1;
    if (x === y) continue;
    const xn = /^\d+$/.test(x);
    const yn = /^\d+$/.test(y);
    if (xn !== yn) return xn ? -1 : 1;
    if (xn) {
      const xi = BigInt(x);
      const yi = BigInt(y);
      if (xi !== yi) return xi < yi ? -1 : 1;
    } else return x < y ? -1 : 1;
  }
  return 0;
}

export type PermissionReview = {
  added: ExtensionPermission[];
  removed: ExtensionPermission[];
  unchanged: ExtensionPermission[];
  requiresReview: boolean;
};
export function diffPermissions(
  current: ExtensionPermission[],
  next: ExtensionPermission[],
): PermissionReview {
  const order = new Map(
    EXTENSION_PERMISSIONS.map((permission, index) => [permission, index]),
  );
  const sort = (values: ExtensionPermission[]) =>
    [...values].sort((a, b) => order.get(a)! - order.get(b)!);
  return {
    added: sort(next.filter((item) => !current.includes(item))),
    removed: sort(current.filter((item) => !next.includes(item))),
    unchanged: sort(next.filter((item) => current.includes(item))),
    requiresReview: next.some((item) => !current.includes(item)),
  };
}

export function selectUpdate(
  entries: CatalogEntry[],
  extensionId: string,
  currentVersion: string,
  hostVersion: string,
  channels: ReleaseChannel[] = ["stable"],
): CatalogEntry | undefined {
  parseSemver(currentVersion);
  parseSemver(hostVersion);
  return entries
    .filter(
      (entry) =>
        entry.extensionId === extensionId &&
        channels.includes(entry.releaseChannel) &&
        compareSemver(entry.version, currentVersion) > 0 &&
        compareSemver(hostVersion, entry.minHostVersion) >= 0,
    )
    .sort(
      (a, b) =>
        compareSemver(b.version, a.version) ||
        a.releaseChannel.localeCompare(b.releaseChannel) ||
        a.package.sha256.localeCompare(b.package.sha256),
    )[0];
}

export type InstalledExtension = {
  extensionId: string;
  version: string;
  publisher: string;
  keyId: string;
  packageSha256: string;
  permissions: ExtensionPermission[];
  installedAt: string;
};
export type InstallOperation = {
  action: "install" | "upgrade" | "remove";
  extensionId: string;
  fromVersion?: string;
  toVersion?: string;
  packageSha256?: string;
};
export type ExtensionChangePlan = {
  schemaVersion: 1;
  expectedRegistryRevision: number;
  operations: InstallOperation[];
  permissionReview: PermissionReview;
  compatible: boolean;
  requiresPermissionApproval: boolean;
};

export function createInstallPlan(
  entry: CatalogEntry,
  installed: InstalledExtension | undefined,
  hostVersion: string,
  registryRevision: number,
): ExtensionChangePlan {
  const compatible = compareSemver(hostVersion, entry.minHostVersion) >= 0;
  if (installed && compareSemver(entry.version, installed.version) <= 0)
    throw new Error("Install plan cannot downgrade or reinstall an extension");
  const review = diffPermissions(
    installed?.permissions ?? [],
    entry.permissions,
  );
  return {
    schemaVersion: 1,
    expectedRegistryRevision: registryRevision,
    operations: [
      {
        action: installed ? "upgrade" : "install",
        extensionId: entry.extensionId,
        ...(installed ? { fromVersion: installed.version } : {}),
        toVersion: entry.version,
        packageSha256: entry.package.sha256,
      },
    ],
    permissionReview: review,
    compatible,
    requiresPermissionApproval: review.requiresReview,
  };
}
export function createRemovePlan(
  installed: InstalledExtension,
  registryRevision: number,
): ExtensionChangePlan {
  return {
    schemaVersion: 1,
    expectedRegistryRevision: registryRevision,
    operations: [
      {
        action: "remove",
        extensionId: installed.extensionId,
        fromVersion: installed.version,
      },
    ],
    permissionReview: diffPermissions(installed.permissions, []),
    compatible: true,
    requiresPermissionApproval: false,
  };
}

export type RegistryAuditEvent = {
  sequence: number;
  at: string;
  action: InstallOperation["action"] | "rollback";
  extensionId: string;
  fromVersion?: string;
  toVersion?: string;
  registryRevision: number;
};
export type RollbackMetadata = {
  fromRevision: number;
  toRevision: number;
  previous: InstalledExtension[];
  reason: string;
};
type PersistRegistry = (snapshot: {
  revision: number;
  installed: InstalledExtension[];
  audit: RegistryAuditEvent[];
  rollback?: RollbackMetadata;
}) => void;

export class InstalledExtensionRegistry {
  #revision = 0;
  #installed = new Map<string, InstalledExtension>();
  #audit: RegistryAuditEvent[] = [];
  #rollback?: RollbackMetadata;
  constructor(private readonly persist: PersistRegistry = () => {}) {}
  get revision() {
    return this.#revision;
  }
  list(): InstalledExtension[] {
    return [...this.#installed.values()]
      .map((item) => structuredClone(item))
      .sort((a, b) => a.extensionId.localeCompare(b.extensionId));
  }
  auditEvents(): RegistryAuditEvent[] {
    return structuredClone(this.#audit);
  }
  rollbackMetadata(): RollbackMetadata | undefined {
    return this.#rollback && structuredClone(this.#rollback);
  }

  apply(
    plan: ExtensionChangePlan,
    entry: CatalogEntry | undefined,
    options: { permissionApproved?: boolean; at: string },
  ): void {
    if (plan.expectedRegistryRevision !== this.#revision)
      throw new Error("Installed registry revision conflict");
    if (!plan.compatible)
      throw new Error("Extension is incompatible with this host");
    if (plan.requiresPermissionApproval && !options.permissionApproved)
      throw new Error(
        "Extension permission escalation requires explicit approval",
      );
    if (!validDate(options.at) || plan.operations.length !== 1)
      throw new Error("Invalid registry update");
    const operation = plan.operations[0];
    const next = new Map(this.#installed);
    const previous = this.list();
    if (operation.action === "remove") {
      const current = next.get(operation.extensionId);
      if (!current || current.version !== operation.fromVersion)
        throw new Error("Installed extension changed before removal");
      next.delete(operation.extensionId);
    } else {
      if (
        !entry ||
        entry.extensionId !== operation.extensionId ||
        entry.version !== operation.toVersion ||
        entry.package.sha256 !== operation.packageSha256
      )
        throw new Error("Plan package metadata mismatch");
      const current = next.get(operation.extensionId);
      if (operation.action === "install" && current)
        throw new Error("Extension is already installed");
      if (
        operation.action === "upgrade" &&
        (!current || current.version !== operation.fromVersion)
      )
        throw new Error("Installed extension changed before upgrade");
      next.set(entry.extensionId, {
        extensionId: entry.extensionId,
        version: entry.version,
        publisher: entry.publisher,
        keyId: entry.keyId,
        packageSha256: entry.package.sha256,
        permissions: [...entry.permissions],
        installedAt: options.at,
      });
    }
    if (next.size > MAX_INSTALLED_EXTENSIONS)
      throw new Error("Installed extension registry is full");
    const revision = this.#revision + 1;
    const event: RegistryAuditEvent = {
      sequence: this.#audit.length + 1,
      at: options.at,
      action: operation.action,
      extensionId: operation.extensionId,
      ...(operation.fromVersion ? { fromVersion: operation.fromVersion } : {}),
      ...(operation.toVersion ? { toVersion: operation.toVersion } : {}),
      registryRevision: revision,
    };
    const audit = [...this.#audit, event];
    const rollback = {
      fromRevision: revision,
      toRevision: this.#revision,
      previous,
      reason: `${operation.action}:${operation.extensionId}`,
    };
    this.persist({ revision, installed: [...next.values()], audit, rollback });
    this.#installed = next;
    this.#revision = revision;
    this.#audit = audit;
    this.#rollback = rollback;
  }

  rollback(at: string): void {
    if (!this.#rollback || this.#rollback.fromRevision !== this.#revision)
      throw new Error("No current rollback is available");
    if (!validDate(at)) throw new Error("Invalid rollback time");
    const next = new Map(
      this.#rollback.previous.map((item) => [
        item.extensionId,
        structuredClone(item),
      ]),
    );
    const revision = this.#revision + 1;
    const event: RegistryAuditEvent = {
      sequence: this.#audit.length + 1,
      at,
      action: "rollback",
      extensionId: "registry",
      registryRevision: revision,
    };
    const audit = [...this.#audit, event];
    this.persist({ revision, installed: [...next.values()], audit });
    this.#installed = next;
    this.#revision = revision;
    this.#audit = audit;
    this.#rollback = undefined;
  }
}
