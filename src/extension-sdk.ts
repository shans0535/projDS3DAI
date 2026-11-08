import { createAiProjectContext, type AiProjectContext } from "./ai-context";
import {
  parseAiModelTransaction,
  type AiModelTransaction,
} from "./ai-tool-contract";
import type { Project } from "./model";

export const EXTENSION_MANIFEST_SCHEMA_VERSION = 1 as const;
export const EXTENSION_PROTOCOL_VERSION = 1 as const;
export const MAX_EXTENSION_MANIFEST_BYTES = 32 * 1024;
export const MAX_EXTENSION_MESSAGE_BYTES = 256 * 1024;
export const MAX_EXTENSION_COMMANDS = 32;
export const MAX_EXTENSION_PANELS = 8;

export const EXTENSION_PERMISSIONS = [
  "readProject",
  "proposeModelTransaction",
  "registerCommands",
  "registerPanels",
] as const;
export type ExtensionPermission = (typeof EXTENSION_PERMISSIONS)[number];

export type ExtensionContribution = { id: string; title: string };
export type ExtensionManifest = {
  schemaVersion: 1;
  id: string;
  version: string;
  name: string;
  entrypoint: string;
  permissions: ExtensionPermission[];
  contributes: {
    commands: ExtensionContribution[];
    panels: ExtensionContribution[];
  };
};

const ID = /^[a-z][a-z0-9]*(?:[.-][a-z0-9]+)*$/;
const SEMVER =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
const REQUEST_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const keysAre = (value: Record<string, unknown>, keys: string[]) =>
  Object.keys(value).length === keys.length &&
  keys.every((key) => key in value);
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const byteLength = (value: unknown) =>
  new TextEncoder().encode(
    typeof value === "string" ? value : JSON.stringify(value),
  ).length;
const boundedText = (value: unknown, maximum: number): value is string =>
  typeof value === "string" &&
  value === value.trim() &&
  value.length > 0 &&
  value.length <= maximum &&
  !/[\u0000-\u001f\u007f]/.test(value);

const parseContribution = (value: unknown): ExtensionContribution => {
  if (!record(value) || !keysAre(value, ["id", "title"]))
    throw new Error("Invalid extension contribution");
  if (!boundedText(value.id, 100) || !ID.test(value.id))
    throw new Error("Invalid extension contribution ID");
  if (!boundedText(value.title, 80))
    throw new Error("Invalid extension contribution title");
  return { id: value.id, title: value.title };
};

export function parseExtensionManifest(
  input: string | unknown,
): ExtensionManifest {
  if (byteLength(input) > MAX_EXTENSION_MANIFEST_BYTES)
    throw new Error("Extension manifest is too large");
  let value: unknown = input;
  if (typeof input === "string") {
    try {
      value = JSON.parse(input);
    } catch {
      throw new Error("Extension manifest is not valid JSON");
    }
  }
  if (
    !record(value) ||
    !keysAre(value, [
      "schemaVersion",
      "id",
      "version",
      "name",
      "entrypoint",
      "permissions",
      "contributes",
    ])
  )
    throw new Error("Invalid extension manifest shape");
  if (value.schemaVersion !== EXTENSION_MANIFEST_SCHEMA_VERSION)
    throw new Error("Unsupported extension manifest version");
  if (!boundedText(value.id, 80) || value.id.length < 3 || !ID.test(value.id))
    throw new Error("Invalid extension ID");
  if (
    typeof value.version !== "string" ||
    value.version.length > 64 ||
    !SEMVER.test(value.version)
  )
    throw new Error("Invalid extension semantic version");
  if (!boundedText(value.name, 80)) throw new Error("Invalid extension name");
  if (!isSafeExtensionEntrypoint(value.entrypoint))
    throw new Error("Unsafe extension entrypoint");
  if (
    !Array.isArray(value.permissions) ||
    value.permissions.length > EXTENSION_PERMISSIONS.length
  )
    throw new Error("Invalid extension permissions");
  const permissions = value.permissions.map((permission) => {
    if (!EXTENSION_PERMISSIONS.includes(permission as ExtensionPermission))
      throw new Error("Unknown extension permission");
    return permission as ExtensionPermission;
  });
  if (new Set(permissions).size !== permissions.length)
    throw new Error("Duplicate extension permission");
  if (
    !record(value.contributes) ||
    !keysAre(value.contributes, ["commands", "panels"])
  )
    throw new Error("Invalid extension contributions");
  const { commands, panels } = value.contributes;
  if (!Array.isArray(commands) || commands.length > MAX_EXTENSION_COMMANDS)
    throw new Error("Too many extension commands");
  if (!Array.isArray(panels) || panels.length > MAX_EXTENSION_PANELS)
    throw new Error("Too many extension panels");
  const parsedCommands = commands.map(parseContribution);
  const parsedPanels = panels.map(parseContribution);
  const contributionIds = [...parsedCommands, ...parsedPanels].map(
    ({ id }) => id,
  );
  if (new Set(contributionIds).size !== contributionIds.length)
    throw new Error("Duplicate extension contribution ID");
  if (parsedCommands.some(({ id }) => !id.startsWith(`${value.id}.`)))
    throw new Error("Extension command IDs must be namespaced");
  if (parsedPanels.some(({ id }) => !id.startsWith(`${value.id}.`)))
    throw new Error("Extension panel IDs must be namespaced");
  if (parsedCommands.length > 0 !== permissions.includes("registerCommands"))
    throw new Error("Command contributions and permission must agree");
  if (parsedPanels.length > 0 !== permissions.includes("registerPanels"))
    throw new Error("Panel contributions and permission must agree");
  return {
    schemaVersion: 1,
    id: value.id,
    version: value.version,
    name: value.name,
    entrypoint: value.entrypoint,
    permissions: [...permissions],
    contributes: { commands: parsedCommands, panels: parsedPanels },
  };
}

export function isSafeExtensionEntrypoint(value: unknown): value is string {
  if (
    !boundedText(value, 160) ||
    !value.endsWith(".js") ||
    value.includes("\\")
  )
    return false;
  if (/^(?:[a-z]+:|\/|\.|~)/i.test(value)) return false;
  const segments = value.split("/");
  return segments.every(
    (segment) =>
      segment.length > 0 &&
      segment !== "." &&
      segment !== ".." &&
      /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(segment),
  );
}

export type ExtensionProjectSnapshot = Readonly<AiProjectContext>;
const deepFreeze = <T>(value: T): T => {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value as Record<string, unknown>))
      deepFreeze(child);
  }
  return value;
};

export function createExtensionProjectSnapshot(
  project: Project,
): ExtensionProjectSnapshot {
  const snapshot = createAiProjectContext(project, "whole_project");
  return deepFreeze(structuredClone(snapshot));
}

export type ExtensionHostRequest =
  | { protocolVersion: 1; requestId: string; type: "readProject" }
  | {
      protocolVersion: 1;
      requestId: string;
      type: "proposeModelTransaction";
      baseRevision: string;
      transaction: unknown;
    };
export type ExtensionHostResponse =
  | {
      protocolVersion: 1;
      requestId: string;
      ok: true;
      type: "projectSnapshot";
      snapshot: ExtensionProjectSnapshot;
    }
  | {
      protocolVersion: 1;
      requestId: string;
      ok: true;
      type: "modelTransactionProposal";
      proposal: AiModelTransaction;
    }
  | { protocolVersion: 1; requestId: string; ok: false; error: string };

export function parseExtensionHostRequest(
  value: unknown,
): ExtensionHostRequest {
  if (byteLength(value) > MAX_EXTENSION_MESSAGE_BYTES)
    throw new Error("Extension message is too large");
  if (
    !record(value) ||
    value.protocolVersion !== EXTENSION_PROTOCOL_VERSION ||
    !REQUEST_ID.test(String(value.requestId ?? ""))
  )
    throw new Error("Invalid extension request envelope");
  if (
    value.type === "readProject" &&
    keysAre(value, ["protocolVersion", "requestId", "type"])
  )
    return value as ExtensionHostRequest;
  if (
    value.type === "proposeModelTransaction" &&
    keysAre(value, [
      "protocolVersion",
      "requestId",
      "type",
      "baseRevision",
      "transaction",
    ]) &&
    boundedText(value.baseRevision, 80)
  )
    return value as ExtensionHostRequest;
  throw new Error("Invalid extension request");
}

export function parseExtensionHostResponse(
  value: unknown,
  currentRevision?: string,
): ExtensionHostResponse {
  if (byteLength(value) > MAX_EXTENSION_MESSAGE_BYTES)
    throw new Error("Extension response is too large");
  if (
    !record(value) ||
    value.protocolVersion !== 1 ||
    !REQUEST_ID.test(String(value.requestId ?? "")) ||
    typeof value.ok !== "boolean"
  )
    throw new Error("Invalid extension response envelope");
  if (
    !value.ok &&
    keysAre(value, ["protocolVersion", "requestId", "ok", "error"]) &&
    boundedText(value.error, 240)
  )
    return value as ExtensionHostResponse;
  if (
    value.ok &&
    value.type === "projectSnapshot" &&
    keysAre(value, [
      "protocolVersion",
      "requestId",
      "ok",
      "type",
      "snapshot",
    ]) &&
    record(value.snapshot)
  )
    return value as ExtensionHostResponse;
  if (
    value.ok &&
    value.type === "modelTransactionProposal" &&
    keysAre(value, [
      "protocolVersion",
      "requestId",
      "ok",
      "type",
      "proposal",
    ]) &&
    record(value.proposal)
  ) {
    if (!currentRevision)
      throw new Error(
        "Current revision is required to validate a proposal response",
      );
    return {
      ...value,
      proposal: parseAiModelTransaction(value.proposal, currentRevision),
    } as ExtensionHostResponse;
  }
  throw new Error("Invalid extension response");
}

export class ExtensionRegistry {
  readonly #manifests = new Map<string, ExtensionManifest>();
  readonly #contributionIds = new Set<string>();

  register(input: string | unknown): ExtensionManifest {
    const manifest = parseExtensionManifest(input);
    if (this.#manifests.has(manifest.id))
      throw new Error(`Duplicate extension ID: ${manifest.id}`);
    for (const { id } of [
      ...manifest.contributes.commands,
      ...manifest.contributes.panels,
    ]) {
      if (this.#contributionIds.has(id))
        throw new Error(`Duplicate extension contribution ID: ${id}`);
    }
    this.#manifests.set(manifest.id, manifest);
    for (const { id } of [
      ...manifest.contributes.commands,
      ...manifest.contributes.panels,
    ])
      this.#contributionIds.add(id);
    return manifest;
  }

  get(id: string): ExtensionManifest | undefined {
    return this.#manifests.get(id);
  }
}

export class ExtensionRuntimeCoordinator {
  constructor(
    private readonly registry: ExtensionRegistry,
    private readonly project: () => Project,
  ) {}

  handle(
    extensionId: string,
    untrustedRequest: unknown,
  ): ExtensionHostResponse {
    const manifest = this.registry.get(extensionId);
    if (!manifest) throw new Error("Extension is not registered");
    const request = parseExtensionHostRequest(untrustedRequest);
    const permission: ExtensionPermission = request.type;
    if (!manifest.permissions.includes(permission))
      throw new Error(`Extension lacks declared permission: ${permission}`);
    const current = this.project();
    let response: ExtensionHostResponse;
    if (request.type === "readProject") {
      response = {
        protocolVersion: 1,
        requestId: request.requestId,
        ok: true,
        type: "projectSnapshot",
        snapshot: createExtensionProjectSnapshot(current),
      };
    } else {
      if (request.baseRevision !== current.updatedAt)
        throw new Error("Extension proposal targets a stale project revision");
      const proposal = parseAiModelTransaction(
        request.transaction,
        current.updatedAt,
      );
      response = {
        protocolVersion: 1,
        requestId: request.requestId,
        ok: true,
        type: "modelTransactionProposal",
        proposal,
      };
    }
    return parseExtensionHostResponse(response, current.updatedAt);
  }
}
