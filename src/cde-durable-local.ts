/// <reference types="node" />
import {
  mkdir,
  open,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve } from "node:path";
import {
  CDE_DURABLE_LIMITS,
  CDE_DURABLE_PROTOCOL,
  CDE_SCHEMA_VERSION,
  DurableCdeError,
  createBackupManifest,
  durableSha256,
  verifyRestoreManifest,
  type AuditAppendRequest,
  type DurableCapabilities,
  type DurableCdeProvider,
  type DurableRecord,
  type JobRequest,
  type JobResult,
  type ObjectPutRequest,
  type ObjectPutResult,
  type RevisionPutRequest,
  type RevisionPutResult,
} from "./cde-durable";

const MAX_STORE_BYTES = 128 * 1024 * 1024;
const LOCK_WAIT_MS = 10;
const LOCK_ATTEMPTS = 500;
const ZERO_HASH = "0".repeat(64);

type StoredRecord = { value: string; revision: number; sha256: string };
type StoredAudit = {
  entry: string;
  entrySha256: string;
  previousHash: string;
  hash: string;
};
type StoreV1 = {
  schemaVersion: 1;
  records: Record<string, StoredRecord>;
  audit: Record<string, StoredAudit[]>;
  objects: Record<string, { bytes: string; sha256: string }>;
};
type StoreV0 = {
  schemaVersion: 0;
  records?: Record<string, { value: string; revision?: number }>;
};

export type LocalJobHandler = (
  input: Uint8Array,
  signal: AbortSignal,
) => Promise<Uint8Array> | Uint8Array;
export interface LocalDurableOptions {
  rootDirectory: string;
  jobHandlers?: Readonly<Record<string, LocalJobHandler>>;
}

const emptyStore = (): StoreV1 => ({
  schemaVersion: 1,
  records: {},
  audit: {},
  objects: {},
});
const encode = (value: Uint8Array) => Buffer.from(value).toString("base64");
const decode = (value: string) => new Uint8Array(Buffer.from(value, "base64"));
const clone = (value: Uint8Array) => new Uint8Array(value);

function assertSignal(signal: AbortSignal): void {
  if (signal.aborted)
    throw new DurableCdeError("cancelled", "Operation cancelled");
}

function safeRoot(path: string): string {
  if (!path || path.includes("\0"))
    throw new DurableCdeError("invalid", "Invalid storage path");
  return resolve(path);
}

function childPath(root: string, ...parts: string[]): string {
  const path = resolve(root, ...parts);
  const rel = relative(root, path);
  if (rel.startsWith("..") || isAbsolute(rel))
    throw new DurableCdeError("invalid", "Path escapes storage root");
  return path;
}

async function checkedRead(
  path: string,
  maximum = MAX_STORE_BYTES,
): Promise<Uint8Array> {
  const info = await stat(path);
  if (info.size > maximum)
    throw new DurableCdeError("invalid", "Stored input exceeds its byte limit");
  return new Uint8Array(await readFile(path));
}

async function migrate(raw: unknown): Promise<StoreV1> {
  if (!raw || typeof raw !== "object")
    throw new DurableCdeError("integrity", "Invalid local store");
  const source = raw as StoreV0 | StoreV1;
  if (source.schemaVersion === 1) return source as StoreV1;
  if (source.schemaVersion !== 0)
    throw new DurableCdeError(
      "incompatible",
      "Local store schema is unsupported",
    );
  const target = emptyStore();
  for (const [key, record] of Object.entries(source.records ?? {})) {
    const value = decode(record.value);
    target.records[key] = {
      value: record.value,
      revision: record.revision ?? 1,
      sha256: await durableSha256(value),
    };
  }
  return target;
}

async function atomicJson(path: string, value: unknown): Promise<void> {
  const bytes = Buffer.from(JSON.stringify(value));
  if (bytes.byteLength > MAX_STORE_BYTES)
    throw new DurableCdeError("invalid", "Local store exceeds its byte limit");
  const temporary = `${path}.${process.pid}.${crypto.randomUUID()}.tmp`;
  await writeFile(temporary, bytes, { flag: "wx" });
  try {
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
}

export class LocalDurableCdeProvider implements DurableCdeProvider {
  private readonly root: string;
  private readonly storePath: string;
  private readonly lockPath: string;
  private readonly jobs: Readonly<Record<string, LocalJobHandler>>;

  private constructor(options: LocalDurableOptions) {
    this.root = safeRoot(options.rootDirectory);
    this.storePath = childPath(this.root, "store.json");
    this.lockPath = childPath(this.root, "store.lock");
    this.jobs = options.jobHandlers ?? {};
  }

  static async open(
    options: LocalDurableOptions,
  ): Promise<LocalDurableCdeProvider> {
    const provider = new LocalDurableCdeProvider(options);
    await mkdir(provider.root, { recursive: true });
    await provider.withLock(new AbortController().signal, async () => {
      try {
        const store = await provider.readStore();
        await provider.writeStore(store);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        await provider.writeStore(emptyStore());
      }
    });
    return provider;
  }

  async capabilities(): Promise<DurableCapabilities> {
    return {
      protocol: CDE_DURABLE_PROTOCOL,
      provider: "local-reference",
      providerVersion: "1.0.0",
      schema: { minimum: 1, current: CDE_SCHEMA_VERSION, maximum: 1 },
      features: {
        optimisticRevisions: true,
        appendOnlyAudit: true,
        contentAddressedObjects: true,
        backgroundJobs: true,
        backupRestore: true,
        cancellation: true,
      },
      limits: CDE_DURABLE_LIMITS,
    };
  }

  async get(
    key: string,
    signal: AbortSignal,
  ): Promise<DurableRecord | undefined> {
    assertSignal(signal);
    const item = (await this.readStore()).records[key];
    return (
      item && {
        key,
        value: decode(item.value),
        revision: `r${item.revision}`,
        sha256: item.sha256,
      }
    );
  }

  async put(
    request: RevisionPutRequest,
    signal: AbortSignal,
  ): Promise<RevisionPutResult> {
    return this.withLock(signal, async () => {
      const store = await this.readStore();
      const current = store.records[request.key];
      const previousRevision = `r${current?.revision ?? 0}`;
      if (request.expectedRevision !== previousRevision)
        throw new DurableCdeError("stale", "Stale revision");
      if ((await durableSha256(request.value)) !== request.valueSha256)
        throw new DurableCdeError("integrity", "Value hash mismatch");
      const revision = (current?.revision ?? 0) + 1;
      store.records[request.key] = {
        value: encode(request.value),
        revision,
        sha256: request.valueSha256,
      };
      await this.writeStore(store);
      return {
        protocol: CDE_DURABLE_PROTOCOL,
        requestId: request.requestId,
        key: request.key,
        valueSha256: request.valueSha256,
        previousRevision,
        revision: `r${revision}`,
      };
    });
  }

  async appendAudit(request: AuditAppendRequest, signal: AbortSignal) {
    return this.withLock(signal, async () => {
      const store = await this.readStore();
      const entries = store.audit[request.stream] ?? [];
      const previousHash =
        entries.length > 0 ? entries[entries.length - 1].hash : ZERO_HASH;
      if (
        entries.length !== request.expectedIndex ||
        previousHash !== request.expectedPreviousHash
      )
        throw new DurableCdeError("stale", "Stale audit position");
      if ((await durableSha256(request.entry)) !== request.entrySha256)
        throw new DurableCdeError("integrity", "Audit hash mismatch");
      const hash = await durableSha256(
        JSON.stringify({
          entrySha256: request.entrySha256,
          index: request.expectedIndex,
          previousHash,
          stream: request.stream,
        }),
      );
      entries.push({
        entry: encode(request.entry),
        entrySha256: request.entrySha256,
        previousHash,
        hash,
      });
      store.audit[request.stream] = entries;
      await this.writeStore(store);
      return {
        protocol: CDE_DURABLE_PROTOCOL,
        requestId: request.requestId,
        stream: request.stream,
        index: request.expectedIndex,
        previousHash,
        entrySha256: request.entrySha256,
        hash,
      };
    });
  }

  async putObject(
    request: ObjectPutRequest,
    signal: AbortSignal,
  ): Promise<ObjectPutResult> {
    return this.withLock(signal, async () => {
      const store = await this.readStore();
      if ((await durableSha256(request.bytes)) !== request.sha256)
        throw new DurableCdeError("integrity", "Object hash mismatch");
      const existing = store.objects[request.key];
      if (existing && existing.sha256 !== request.sha256)
        throw new DurableCdeError(
          "stale",
          "Object key already contains different content",
        );
      store.objects[request.key] = {
        bytes: encode(request.bytes),
        sha256: request.sha256,
      };
      await this.writeStore(store);
      return {
        protocol: CDE_DURABLE_PROTOCOL,
        requestId: request.requestId,
        key: request.key,
        sha256: request.sha256,
        bytes: request.bytes.byteLength,
      };
    });
  }

  async getObject(
    key: string,
    signal: AbortSignal,
  ): Promise<Uint8Array | undefined> {
    assertSignal(signal);
    const item = (await this.readStore()).objects[key];
    return item && decode(item.bytes);
  }

  async runJob(request: JobRequest, signal: AbortSignal): Promise<JobResult> {
    assertSignal(signal);
    if ((await durableSha256(request.input)) !== request.inputSha256)
      throw new DurableCdeError("integrity", "Job input hash mismatch");
    const handler = this.jobs[request.kind];
    if (!handler)
      throw new DurableCdeError(
        "invalid",
        `Unsupported local job kind: ${request.kind}`,
      );
    const output = clone(await handler(clone(request.input), signal));
    assertSignal(signal);
    if (output.byteLength > CDE_DURABLE_LIMITS.maxJobOutputBytes)
      throw new DurableCdeError("invalid", "Job output exceeds its byte limit");
    return {
      protocol: CDE_DURABLE_PROTOCOL,
      requestId: request.requestId,
      jobId: request.jobId,
      kind: request.kind,
      inputSha256: request.inputSha256,
      output,
      outputSha256: await durableSha256(output),
    };
  }

  async backup(backupId: string): Promise<string> {
    return this.withLock(new AbortController().signal, async () => {
      const storeBytes = new Uint8Array(
        Buffer.from(JSON.stringify(await this.readStore())),
      );
      const manifest = await createBackupManifest(
        backupId,
        new Date().toISOString(),
        [{ key: "store.json", bytes: storeBytes }],
      );
      const backups = childPath(this.root, "backups");
      await mkdir(backups, { recursive: true });
      const directory = childPath(backups, backupId);
      await mkdir(directory, { recursive: false });
      await writeFile(childPath(directory, "store.json"), storeBytes, {
        flag: "wx",
      });
      await atomicJson(childPath(directory, "manifest.json"), manifest);
      return directory;
    });
  }

  async restore(backupId: string): Promise<void> {
    await this.withLock(new AbortController().signal, async () => {
      const directory = childPath(this.root, "backups", backupId);
      const manifest = JSON.parse(
        Buffer.from(
          await checkedRead(childPath(directory, "manifest.json"), 1024 * 1024),
        ).toString("utf8"),
      );
      await verifyRestoreManifest(manifest, async (key) =>
        key === "store.json"
          ? checkedRead(childPath(directory, key))
          : undefined,
      );
      const restored = await migrate(
        JSON.parse(
          Buffer.from(
            await checkedRead(childPath(directory, "store.json")),
          ).toString("utf8"),
        ),
      );
      await this.writeStore(restored);
    });
  }

  private async readStore(): Promise<StoreV1> {
    const bytes = await checkedRead(this.storePath);
    let raw: unknown;
    try {
      raw = JSON.parse(Buffer.from(bytes).toString("utf8"));
    } catch {
      throw new DurableCdeError("integrity", "Local store is not valid JSON");
    }
    return migrate(raw);
  }

  private writeStore(store: StoreV1): Promise<void> {
    return atomicJson(this.storePath, store);
  }

  private async withLock<T>(
    signal: AbortSignal,
    operation: () => Promise<T>,
  ): Promise<T> {
    await mkdir(dirname(this.lockPath), { recursive: true });
    for (let attempt = 0; attempt < LOCK_ATTEMPTS; attempt++) {
      assertSignal(signal);
      try {
        const handle = await open(this.lockPath, "wx");
        try {
          return await operation();
        } finally {
          await handle.close();
          await rm(this.lockPath, { force: true });
        }
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        await new Promise<void>((resolveWait) =>
          setTimeout(resolveWait, LOCK_WAIT_MS),
        );
      }
    }
    throw new DurableCdeError(
      "timeout",
      "Timed out waiting for local store lock",
    );
  }
}
