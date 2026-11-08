export const CDE_DURABLE_PROTOCOL = "formai.cde-durable/1" as const;
export const CDE_SCHEMA_VERSION = 1 as const;

export const CDE_DURABLE_LIMITS = Object.freeze({
  maxKeyBytes: 256,
  maxValueBytes: 8 * 1024 * 1024,
  maxAuditBytes: 16 * 1024,
  maxBackupObjects: 10_000,
  maxJobInputBytes: 1024 * 1024,
  maxJobOutputBytes: 8 * 1024 * 1024,
  maxTimeoutMs: 300_000,
});

export interface DurableCapabilities {
  protocol: typeof CDE_DURABLE_PROTOCOL;
  provider: string;
  providerVersion: string;
  schema: { minimum: number; current: number; maximum: number };
  features: {
    optimisticRevisions: true;
    appendOnlyAudit: true;
    contentAddressedObjects: true;
    backgroundJobs: true;
    backupRestore: true;
    cancellation: true;
  };
  limits: typeof CDE_DURABLE_LIMITS;
}

export interface DurableRecord {
  key: string;
  value: Uint8Array;
  revision: string;
  sha256: string;
}

export interface RevisionPutRequest {
  protocol: typeof CDE_DURABLE_PROTOCOL;
  requestId: string;
  key: string;
  value: Uint8Array;
  valueSha256: string;
  expectedRevision: string;
}

export interface RevisionPutResult {
  protocol: typeof CDE_DURABLE_PROTOCOL;
  requestId: string;
  key: string;
  valueSha256: string;
  previousRevision: string;
  revision: string;
}

export interface AuditAppendRequest {
  protocol: typeof CDE_DURABLE_PROTOCOL;
  requestId: string;
  stream: string;
  expectedIndex: number;
  expectedPreviousHash: string;
  entry: Uint8Array;
  entrySha256: string;
}

export interface AuditAppendResult {
  protocol: typeof CDE_DURABLE_PROTOCOL;
  requestId: string;
  stream: string;
  index: number;
  previousHash: string;
  entrySha256: string;
  hash: string;
}

export interface ObjectPutRequest {
  protocol: typeof CDE_DURABLE_PROTOCOL;
  requestId: string;
  key: string;
  bytes: Uint8Array;
  sha256: string;
}

export interface ObjectPutResult {
  protocol: typeof CDE_DURABLE_PROTOCOL;
  requestId: string;
  key: string;
  sha256: string;
  bytes: number;
}

export interface BackupManifest {
  protocol: typeof CDE_DURABLE_PROTOCOL;
  schemaVersion: typeof CDE_SCHEMA_VERSION;
  backupId: string;
  createdAt: string;
  objects: Array<{ key: string; bytes: number; sha256: string }>;
  manifestSha256: string;
}

export interface JobRequest {
  protocol: typeof CDE_DURABLE_PROTOCOL;
  requestId: string;
  jobId: string;
  kind: string;
  input: Uint8Array;
  inputSha256: string;
  timeoutMs: number;
}

export interface JobResult {
  protocol: typeof CDE_DURABLE_PROTOCOL;
  requestId: string;
  jobId: string;
  kind: string;
  inputSha256: string;
  output: Uint8Array;
  outputSha256: string;
}

export interface DurableCdeProvider {
  capabilities(): Promise<DurableCapabilities>;
  get(key: string, signal: AbortSignal): Promise<DurableRecord | undefined>;
  put(
    request: RevisionPutRequest,
    signal: AbortSignal,
  ): Promise<RevisionPutResult>;
  appendAudit(
    request: AuditAppendRequest,
    signal: AbortSignal,
  ): Promise<AuditAppendResult>;
  putObject(
    request: ObjectPutRequest,
    signal: AbortSignal,
  ): Promise<ObjectPutResult>;
  getObject(key: string, signal: AbortSignal): Promise<Uint8Array | undefined>;
  runJob(request: JobRequest, signal: AbortSignal): Promise<JobResult>;
}

export class DurableCdeError extends Error {
  constructor(
    readonly code:
      | "invalid"
      | "incompatible"
      | "integrity"
      | "stale"
      | "timeout"
      | "cancelled",
    message: string,
  ) {
    super(message);
    this.name = "DurableCdeError";
  }
}

const encoder = new TextEncoder();
const idPattern = /^[A-Za-z0-9][A-Za-z0-9._:/-]*$/;
const hashPattern = /^[a-f0-9]{64}$/;

const validId = (value: string) =>
  value.length > 0 &&
  encoder.encode(value).byteLength <= CDE_DURABLE_LIMITS.maxKeyBytes &&
  idPattern.test(value);
const validHash = (value: string) => hashPattern.test(value);
const cloneBytes = (value: Uint8Array) => new Uint8Array(value);

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableJson(record[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

export async function durableSha256(
  value: Uint8Array | string,
): Promise<string> {
  const bytes = typeof value === "string" ? encoder.encode(value) : value;
  const copy = Uint8Array.from(bytes);
  return Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", copy.buffer)),
    (byte) => byte.toString(16).padStart(2, "0"),
  ).join("");
}

function assertBytes(value: Uint8Array, maximum: number, label: string): void {
  if (!(value instanceof Uint8Array) || value.byteLength > maximum)
    throw new DurableCdeError("invalid", `${label} exceeds its byte limit`);
}

function assertCapabilities(value: DurableCapabilities): void {
  if (
    value.protocol !== CDE_DURABLE_PROTOCOL ||
    !validId(value.provider) ||
    !value.providerVersion ||
    value.schema.minimum > CDE_SCHEMA_VERSION ||
    value.schema.maximum < CDE_SCHEMA_VERSION ||
    value.schema.current !== CDE_SCHEMA_VERSION ||
    stableJson(value.limits) !== stableJson(CDE_DURABLE_LIMITS) ||
    Object.values(value.features).some((enabled) => enabled !== true)
  )
    throw new DurableCdeError(
      "incompatible",
      "Provider does not advertise the required durable CDE contract",
    );
}

function linkedController(
  signal: AbortSignal | undefined,
  timeoutMs: number,
): { signal: AbortSignal; dispose: () => void; timedOut: () => boolean } {
  const controller = new AbortController();
  let timeout = false;
  const abort = () => controller.abort(signal?.reason);
  if (signal?.aborted) abort();
  else signal?.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(() => {
    timeout = true;
    controller.abort();
  }, timeoutMs);
  return {
    signal: controller.signal,
    timedOut: () => timeout,
    dispose: () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
    },
  };
}

async function boundedCall<T>(
  signal: AbortSignal | undefined,
  timeoutMs: number,
  call: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  if (
    !Number.isSafeInteger(timeoutMs) ||
    timeoutMs < 1 ||
    timeoutMs > CDE_DURABLE_LIMITS.maxTimeoutMs
  )
    throw new DurableCdeError("invalid", "Timeout is outside contract limits");
  const linked = linkedController(signal, timeoutMs);
  try {
    if (linked.signal.aborted)
      throw new DurableCdeError(
        linked.timedOut() ? "timeout" : "cancelled",
        linked.timedOut() ? "Operation timed out" : "Operation cancelled",
      );
    return await Promise.race([
      call(linked.signal),
      new Promise<never>((_, reject) =>
        linked.signal.addEventListener(
          "abort",
          () =>
            reject(
              new DurableCdeError(
                linked.timedOut() ? "timeout" : "cancelled",
                linked.timedOut()
                  ? "Operation timed out"
                  : "Operation cancelled",
              ),
            ),
          { once: true },
        ),
      ),
    ]);
  } finally {
    linked.dispose();
  }
}

export class DurableCdeFoundation {
  private constructor(
    readonly provider: DurableCdeProvider,
    readonly advertised: DurableCapabilities,
  ) {}

  static async connect(
    provider: DurableCdeProvider,
  ): Promise<DurableCdeFoundation> {
    const advertised = await provider.capabilities();
    assertCapabilities(advertised);
    return new DurableCdeFoundation(provider, structuredClone(advertised));
  }

  async put(
    request: Omit<RevisionPutRequest, "protocol" | "valueSha256">,
    options: { timeoutMs: number; signal?: AbortSignal },
  ): Promise<RevisionPutResult> {
    if (
      !validId(request.requestId) ||
      !validId(request.key) ||
      !request.expectedRevision
    )
      throw new DurableCdeError("invalid", "Invalid revision request");
    assertBytes(request.value, CDE_DURABLE_LIMITS.maxValueBytes, "Value");
    const valueSha256 = await durableSha256(request.value);
    const bound = {
      ...request,
      value: cloneBytes(request.value),
      protocol: CDE_DURABLE_PROTOCOL,
      valueSha256,
    } as RevisionPutRequest;
    const result = await boundedCall(
      options.signal,
      options.timeoutMs,
      (signal) => this.provider.put(bound, signal),
    );
    if (
      result.protocol !== CDE_DURABLE_PROTOCOL ||
      result.requestId !== request.requestId ||
      result.key !== request.key ||
      result.valueSha256 !== valueSha256 ||
      result.previousRevision !== request.expectedRevision ||
      !result.revision
    )
      throw new DurableCdeError(
        "integrity",
        "Revision result is not exactly bound to its request",
      );
    return structuredClone(result);
  }

  async appendAudit(
    request: Omit<AuditAppendRequest, "protocol" | "entrySha256">,
    options: { timeoutMs: number; signal?: AbortSignal },
  ): Promise<AuditAppendResult> {
    if (
      !validId(request.requestId) ||
      !validId(request.stream) ||
      !Number.isSafeInteger(request.expectedIndex) ||
      request.expectedIndex < 0 ||
      !validHash(request.expectedPreviousHash)
    )
      throw new DurableCdeError("invalid", "Invalid audit append request");
    assertBytes(request.entry, CDE_DURABLE_LIMITS.maxAuditBytes, "Audit entry");
    const entrySha256 = await durableSha256(request.entry);
    const bound = {
      ...request,
      entry: cloneBytes(request.entry),
      protocol: CDE_DURABLE_PROTOCOL,
      entrySha256,
    } as AuditAppendRequest;
    const result = await boundedCall(
      options.signal,
      options.timeoutMs,
      (signal) => this.provider.appendAudit(bound, signal),
    );
    const expectedHash = await durableSha256(
      stableJson({
        stream: request.stream,
        index: request.expectedIndex,
        previousHash: request.expectedPreviousHash,
        entrySha256,
      }),
    );
    if (
      result.protocol !== CDE_DURABLE_PROTOCOL ||
      result.requestId !== request.requestId ||
      result.stream !== request.stream ||
      result.index !== request.expectedIndex ||
      result.previousHash !== request.expectedPreviousHash ||
      result.entrySha256 !== entrySha256 ||
      result.hash !== expectedHash
    )
      throw new DurableCdeError(
        "integrity",
        "Audit result is not exactly bound or hash-linked",
      );
    return structuredClone(result);
  }

  async putObject(
    requestId: string,
    key: string,
    bytes: Uint8Array,
    options: { timeoutMs: number; signal?: AbortSignal },
  ): Promise<ObjectPutResult> {
    if (!validId(requestId) || !validId(key))
      throw new DurableCdeError("invalid", "Invalid object request");
    assertBytes(bytes, CDE_DURABLE_LIMITS.maxValueBytes, "Object");
    const sha256 = await durableSha256(bytes);
    const request: ObjectPutRequest = {
      protocol: CDE_DURABLE_PROTOCOL,
      requestId,
      key,
      bytes: cloneBytes(bytes),
      sha256,
    };
    const result = await boundedCall(
      options.signal,
      options.timeoutMs,
      (signal) => this.provider.putObject(request, signal),
    );
    if (
      result.protocol !== CDE_DURABLE_PROTOCOL ||
      result.requestId !== requestId ||
      result.key !== key ||
      result.sha256 !== sha256 ||
      result.bytes !== bytes.byteLength
    )
      throw new DurableCdeError(
        "integrity",
        "Object result is not exactly bound to its request",
      );
    return structuredClone(result);
  }

  async runJob(
    request: Omit<JobRequest, "protocol" | "inputSha256">,
    options: { signal?: AbortSignal },
  ): Promise<JobResult> {
    if (
      !validId(request.requestId) ||
      !validId(request.jobId) ||
      !validId(request.kind)
    )
      throw new DurableCdeError("invalid", "Invalid job request");
    assertBytes(
      request.input,
      CDE_DURABLE_LIMITS.maxJobInputBytes,
      "Job input",
    );
    const inputSha256 = await durableSha256(request.input);
    const bound: JobRequest = {
      ...request,
      input: cloneBytes(request.input),
      protocol: CDE_DURABLE_PROTOCOL,
      inputSha256,
    };
    const result = await boundedCall(
      options.signal,
      request.timeoutMs,
      (signal) => this.provider.runJob(bound, signal),
    );
    assertBytes(
      result.output,
      CDE_DURABLE_LIMITS.maxJobOutputBytes,
      "Job output",
    );
    if (
      result.protocol !== CDE_DURABLE_PROTOCOL ||
      result.requestId !== request.requestId ||
      result.jobId !== request.jobId ||
      result.kind !== request.kind ||
      result.inputSha256 !== inputSha256 ||
      result.outputSha256 !== (await durableSha256(result.output))
    )
      throw new DurableCdeError(
        "integrity",
        "Job result is not exactly bound to its request and output",
      );
    return { ...structuredClone(result), output: cloneBytes(result.output) };
  }
}

export async function createBackupManifest(
  backupId: string,
  createdAt: string,
  objects: Array<{ key: string; bytes: Uint8Array }>,
): Promise<BackupManifest> {
  if (
    !validId(backupId) ||
    !Number.isFinite(Date.parse(createdAt)) ||
    objects.length > CDE_DURABLE_LIMITS.maxBackupObjects
  )
    throw new DurableCdeError("invalid", "Invalid backup manifest input");
  const keys = new Set<string>();
  const entries: BackupManifest["objects"] = [];
  for (const object of objects) {
    if (!validId(object.key) || keys.has(object.key))
      throw new DurableCdeError(
        "invalid",
        "Backup object keys must be valid and unique",
      );
    assertBytes(
      object.bytes,
      CDE_DURABLE_LIMITS.maxValueBytes,
      "Backup object",
    );
    keys.add(object.key);
    entries.push({
      key: object.key,
      bytes: object.bytes.byteLength,
      sha256: await durableSha256(object.bytes),
    });
  }
  entries.sort((a, b) => a.key.localeCompare(b.key));
  const body = {
    protocol: CDE_DURABLE_PROTOCOL,
    schemaVersion: CDE_SCHEMA_VERSION,
    backupId,
    createdAt,
    objects: entries,
  };
  return { ...body, manifestSha256: await durableSha256(stableJson(body)) };
}

export async function verifyRestoreManifest(
  manifest: BackupManifest,
  load: (key: string) => Promise<Uint8Array | undefined>,
): Promise<void> {
  if (
    manifest.protocol !== CDE_DURABLE_PROTOCOL ||
    manifest.schemaVersion !== CDE_SCHEMA_VERSION ||
    manifest.objects.length > CDE_DURABLE_LIMITS.maxBackupObjects
  )
    throw new DurableCdeError("incompatible", "Backup schema is unsupported");
  const { manifestSha256, ...body } = manifest;
  if (
    !validHash(manifestSha256) ||
    (await durableSha256(stableJson(body))) !== manifestSha256
  )
    throw new DurableCdeError("integrity", "Backup manifest hash mismatch");
  const keys = new Set<string>();
  for (const entry of manifest.objects) {
    if (
      !validId(entry.key) ||
      keys.has(entry.key) ||
      !Number.isSafeInteger(entry.bytes) ||
      entry.bytes < 0 ||
      entry.bytes > CDE_DURABLE_LIMITS.maxValueBytes ||
      !validHash(entry.sha256)
    )
      throw new DurableCdeError("invalid", "Backup object metadata is invalid");
    keys.add(entry.key);
    const bytes = await load(entry.key);
    if (
      !bytes ||
      bytes.byteLength !== entry.bytes ||
      (await durableSha256(bytes)) !== entry.sha256
    )
      throw new DurableCdeError(
        "integrity",
        `Backup object ${entry.key} failed verification`,
      );
  }
}
