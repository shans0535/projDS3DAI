import type { AiModelTransaction } from "./ai-tool-contract";
import {
  EXTENSION_PROTOCOL_VERSION,
  ExtensionRegistry,
  ExtensionRuntimeCoordinator,
  MAX_EXTENSION_MESSAGE_BYTES,
  parseExtensionHostRequest,
  parseExtensionManifest,
  type ExtensionHostResponse,
  type ExtensionManifest,
} from "./extension-sdk";
import type { Project } from "./model";

export const DEFAULT_EXTENSION_START_TIMEOUT_MS = 2_000;
export const DEFAULT_EXTENSION_STOP_TIMEOUT_MS = 1_000;
export const DEFAULT_EXTENSION_REQUEST_TIMEOUT_MS = 2_000;
export const DEFAULT_EXTENSION_RATE_LIMIT = 30;
export const DEFAULT_EXTENSION_RATE_WINDOW_MS = 1_000;

export type ExtensionTrust =
  | { status: "verified"; algorithm: "ECDSA-P256-SHA256"; keyId: string }
  | { status: "unsigned-development" };

export type ExtensionPackage = {
  manifest: unknown;
  entrypoint: Uint8Array;
  signature?: Uint8Array;
  publicKey?: CryptoKey;
  keyId?: string;
};

export type UnsignedExtensionPolicy = "deny" | "development-only";

export async function verifyExtensionPackage(
  pkg: ExtensionPackage,
  unsignedPolicy: UnsignedExtensionPolicy = "deny",
): Promise<{ manifest: ExtensionManifest; trust: ExtensionTrust }> {
  const manifest = parseExtensionManifest(pkg.manifest);
  const hasAnySignatureMaterial = !!(
    pkg.signature ||
    pkg.publicKey ||
    pkg.keyId
  );
  const hasAllSignatureMaterial = !!(
    pkg.signature &&
    pkg.publicKey &&
    pkg.keyId
  );
  if (hasAnySignatureMaterial && !hasAllSignatureMaterial)
    throw new Error("Incomplete extension signature metadata");
  if (!hasAllSignatureMaterial) {
    if (unsignedPolicy !== "development-only")
      throw new Error("Unsigned extension packages are denied");
    return { manifest, trust: { status: "unsigned-development" } };
  }
  if (!globalThis.crypto?.subtle)
    throw new Error("Web Crypto signature verification is unavailable");
  if (
    pkg.publicKey!.algorithm.name !== "ECDSA" ||
    !("namedCurve" in pkg.publicKey!.algorithm) ||
    pkg.publicKey!.algorithm.namedCurve !== "P-256"
  )
    throw new Error("Unsupported extension signature algorithm");
  const payload = packageSigningPayload(manifest, pkg.entrypoint);
  let verified = false;
  try {
    verified = await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      pkg.publicKey!,
      ownedBuffer(pkg.signature!),
      ownedBuffer(payload),
    );
  } catch {
    throw new Error("Extension signature verification failed");
  }
  if (!verified) throw new Error("Extension signature verification failed");
  return {
    manifest,
    trust: {
      status: "verified",
      algorithm: "ECDSA-P256-SHA256",
      keyId: pkg.keyId!,
    },
  };
}

export function packageSigningPayload(
  manifest: ExtensionManifest,
  entrypoint: Uint8Array,
): Uint8Array {
  const manifestBytes = new TextEncoder().encode(stableJson(manifest));
  const payload = new Uint8Array(8 + manifestBytes.length + entrypoint.length);
  const view = new DataView(payload.buffer);
  view.setUint32(0, manifestBytes.length);
  payload.set(manifestBytes, 4);
  view.setUint32(4 + manifestBytes.length, entrypoint.length);
  payload.set(entrypoint, 8 + manifestBytes.length);
  return payload;
}

const ownedBuffer = (bytes: Uint8Array): ArrayBuffer => {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
};

const stableJson = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object")
    return `{${Object.entries(value as Record<string, unknown>)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, child]) => `${JSON.stringify(key)}:${stableJson(child)}`)
      .join(",")}}`;
  return JSON.stringify(value);
};

export type ExtensionTransport = {
  start(
    onMessage: (message: unknown) => void,
    onError: (error: Error) => void,
  ): void;
  post(message: unknown): void;
  terminate(): void;
};

export class BrowserWorkerTransport implements ExtensionTransport {
  constructor(private readonly worker: Worker) {}

  start(
    onMessage: (message: unknown) => void,
    onError: (error: Error) => void,
  ) {
    this.worker.onmessage = (event) => onMessage(event.data);
    this.worker.onerror = () => onError(new Error("Extension worker failed"));
    this.worker.onmessageerror = () =>
      onError(new Error("Extension worker emitted an unreadable message"));
  }

  post(message: unknown) {
    this.worker.postMessage(message);
  }

  terminate() {
    this.worker.onmessage = null;
    this.worker.onerror = null;
    this.worker.onmessageerror = null;
    this.worker.terminate();
  }
}

export type InMemoryExtensionEndpoint = {
  post(message: unknown): void;
  fail(error: Error): void;
};

export class InMemoryExtensionTransport implements ExtensionTransport {
  #onMessage?: (message: unknown) => void;
  #onError?: (error: Error) => void;
  #terminated = false;
  readonly hostMessages: unknown[] = [];

  constructor(
    private readonly extension: (
      message: unknown,
      endpoint: InMemoryExtensionEndpoint,
    ) => void | Promise<void>,
  ) {}

  start(
    onMessage: (message: unknown) => void,
    onError: (error: Error) => void,
  ) {
    this.#onMessage = onMessage;
    this.#onError = onError;
  }

  post(message: unknown) {
    if (this.#terminated) throw new Error("Extension transport is terminated");
    const cloned = structuredClone(message);
    this.hostMessages.push(cloned);
    queueMicrotask(() => {
      if (this.#terminated) return;
      Promise.resolve(
        this.extension(cloned, {
          post: (reply) => {
            if (!this.#terminated)
              queueMicrotask(() => this.#onMessage?.(structuredClone(reply)));
          },
          fail: (error) => this.#onError?.(error),
        }),
      ).catch((error) =>
        this.#onError?.(
          error instanceof Error
            ? error
            : new Error("Extension transport failed"),
        ),
      );
    });
  }

  terminate() {
    this.#terminated = true;
    this.#onMessage = undefined;
    this.#onError = undefined;
  }

  get terminated() {
    return this.#terminated;
  }
}

export type ExtensionHostStatus =
  "created" | "starting" | "running" | "stopping" | "stopped" | "failed";

export type ExtensionProposalForReview = {
  extensionId: string;
  requestId: string;
  baseRevision: string;
  proposal: AiModelTransaction;
};

type HostOptions = {
  extensionId: string;
  registry: ExtensionRegistry;
  project: () => Project;
  transport: ExtensionTransport;
  trust: ExtensionTrust;
  onProposal: (proposal: ExtensionProposalForReview) => void | Promise<void>;
  now?: () => number;
  startTimeoutMs?: number;
  stopTimeoutMs?: number;
  requestTimeoutMs?: number;
  rateLimit?: number;
  rateWindowMs?: number;
};

export class SandboxedExtensionHost {
  status: ExtensionHostStatus = "created";
  readonly trust: ExtensionTrust;
  #startResolve?: () => void;
  #stopResolve?: () => void;
  #timestamps: number[] = [];
  #generation = 0;

  constructor(private readonly options: HostOptions) {
    this.trust = options.trust;
    if (!options.registry.get(options.extensionId))
      throw new Error("Extension is not registered");
  }

  async start(): Promise<void> {
    if (this.status !== "created" && this.status !== "stopped")
      throw new Error("Extension host cannot start from its current state");
    this.status = "starting";
    const generation = ++this.#generation;
    this.options.transport.start(
      (message) => void this.#receive(message, generation),
      () => this.#fail(),
    );
    const ready = new Promise<void>(
      (resolve) => (this.#startResolve = resolve),
    );
    try {
      this.options.transport.post({
        protocolVersion: EXTENSION_PROTOCOL_VERSION,
        type: "start",
        extensionId: this.options.extensionId,
      });
      await withTimeout(
        ready,
        this.options.startTimeoutMs ?? DEFAULT_EXTENSION_START_TIMEOUT_MS,
        "Extension start timed out",
      );
      if (this.status !== "starting")
        throw new Error("Extension failed to start");
      this.status = "running";
    } catch (error) {
      this.#fail();
      throw error;
    } finally {
      this.#startResolve = undefined;
    }
  }

  async stop(): Promise<void> {
    if (this.status === "stopped") return;
    if (this.status !== "running") {
      this.#fail();
      return;
    }
    this.status = "stopping";
    const stopped = new Promise<void>(
      (resolve) => (this.#stopResolve = resolve),
    );
    try {
      this.options.transport.post({
        protocolVersion: EXTENSION_PROTOCOL_VERSION,
        type: "stop",
      });
      await withTimeout(
        stopped,
        this.options.stopTimeoutMs ?? DEFAULT_EXTENSION_STOP_TIMEOUT_MS,
        "Extension stop timed out",
      );
      this.options.transport.terminate();
      this.status = "stopped";
    } catch (error) {
      this.#fail();
      throw error;
    } finally {
      this.#stopResolve = undefined;
    }
  }

  #fail() {
    if (this.status === "failed") return;
    this.status = "failed";
    this.#generation++;
    this.options.transport.terminate();
  }

  async #receive(untrusted: unknown, generation: number) {
    if (generation !== this.#generation || this.status === "failed") return;
    try {
      if (messageBytes(untrusted) > MAX_EXTENSION_MESSAGE_BYTES)
        throw new Error("Extension message is too large");
      if (isControl(untrusted, "ready") && this.status === "starting") {
        this.#startResolve?.();
        return;
      }
      if (isControl(untrusted, "stopped") && this.status === "stopping") {
        this.#stopResolve?.();
        return;
      }
      if (this.status !== "running")
        throw new Error("Unexpected extension message");
      this.#enforceRateLimit();
      const request = parseExtensionHostRequest(untrusted);
      const runtime = new ExtensionRuntimeCoordinator(
        this.options.registry,
        this.options.project,
      );
      const response = runtime.handle(this.options.extensionId, request);
      if (response.ok && response.type === "modelTransactionProposal") {
        await withTimeout(
          Promise.resolve(
            this.options.onProposal({
              extensionId: this.options.extensionId,
              requestId: request.requestId,
              baseRevision:
                request.type === "proposeModelTransaction"
                  ? request.baseRevision
                  : "",
              proposal: response.proposal,
            }),
          ),
          this.options.requestTimeoutMs ?? DEFAULT_EXTENSION_REQUEST_TIMEOUT_MS,
          "Extension proposal review routing timed out",
        );
      }
      this.#postResponse(response);
    } catch (error) {
      this.#postResponse({
        protocolVersion: 1,
        requestId: requestIdOf(untrusted),
        ok: false,
        error: safeError(error),
      });
      this.#fail();
    }
  }

  #enforceRateLimit() {
    const now = (this.options.now ?? Date.now)();
    const windowMs =
      this.options.rateWindowMs ?? DEFAULT_EXTENSION_RATE_WINDOW_MS;
    this.#timestamps = this.#timestamps.filter((time) => now - time < windowMs);
    if (
      this.#timestamps.length >=
      (this.options.rateLimit ?? DEFAULT_EXTENSION_RATE_LIMIT)
    )
      throw new Error("Extension message rate limit exceeded");
    this.#timestamps.push(now);
  }

  #postResponse(response: ExtensionHostResponse) {
    if (this.status !== "failed") this.options.transport.post(response);
  }
}

const isControl = (value: unknown, type: "ready" | "stopped") =>
  !!value &&
  typeof value === "object" &&
  !Array.isArray(value) &&
  Object.keys(value).length === 2 &&
  (value as Record<string, unknown>).protocolVersion ===
    EXTENSION_PROTOCOL_VERSION &&
  (value as Record<string, unknown>).type === type;

const messageBytes = (value: unknown) => {
  try {
    return new TextEncoder().encode(JSON.stringify(value)).length;
  } catch {
    throw new Error("Extension message is not serializable");
  }
};

const requestIdOf = (value: unknown) => {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const id = (value as Record<string, unknown>).requestId;
    if (typeof id === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(id))
      return id;
  }
  return "invalid-message";
};

const safeError = (error: unknown) =>
  (error instanceof Error ? error.message : "Extension request failed").slice(
    0,
    240,
  );

const withTimeout = <T>(
  promise: Promise<T>,
  milliseconds: number,
  message: string,
) =>
  new Promise<T>((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error(message)), milliseconds);
    promise.then(
      (value) => {
        clearTimeout(timeout);
        resolve(value);
      },
      (error) => {
        clearTimeout(timeout);
        reject(error);
      },
    );
  });
