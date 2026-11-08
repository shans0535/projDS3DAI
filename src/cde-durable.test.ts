import { describe, expect, it } from "vitest";
import {
  CDE_DURABLE_LIMITS,
  CDE_DURABLE_PROTOCOL,
  CDE_SCHEMA_VERSION,
  DurableCdeError,
  DurableCdeFoundation,
  createBackupManifest,
  durableSha256,
  verifyRestoreManifest,
  type AuditAppendRequest,
  type DurableCdeProvider,
  type JobRequest,
  type ObjectPutRequest,
  type RevisionPutRequest,
} from "./cde-durable";

const bytes = (value: string) => new TextEncoder().encode(value);

class FakeProvider implements DurableCdeProvider {
  records = new Map<
    string,
    { value: Uint8Array; revision: string; sha256: string }
  >();
  audit = new Map<string, string[]>();
  objects = new Map<string, Uint8Array>();
  corruptBinding = false;
  delay = false;

  async capabilities(): ReturnType<DurableCdeProvider["capabilities"]> {
    return {
      protocol: CDE_DURABLE_PROTOCOL,
      provider: "test-provider",
      providerVersion: "1.0.0",
      schema: { minimum: 1, current: CDE_SCHEMA_VERSION, maximum: 1 },
      features: {
        optimisticRevisions: true as const,
        appendOnlyAudit: true as const,
        contentAddressedObjects: true as const,
        backgroundJobs: true as const,
        backupRestore: true as const,
        cancellation: true as const,
      },
      limits: CDE_DURABLE_LIMITS,
    };
  }
  async get(key: string) {
    const record = this.records.get(key);
    return record && { key, ...record, value: new Uint8Array(record.value) };
  }
  async put(request: RevisionPutRequest) {
    const current = this.records.get(request.key);
    const previousRevision = current?.revision ?? "r0";
    if (request.expectedRevision !== previousRevision)
      throw new DurableCdeError("stale", "stale revision");
    const revision = `r${Number(previousRevision.slice(1)) + 1}`;
    this.records.set(request.key, {
      value: new Uint8Array(request.value),
      revision,
      sha256: request.valueSha256,
    });
    return {
      protocol: CDE_DURABLE_PROTOCOL,
      requestId: this.corruptBinding ? "other" : request.requestId,
      key: request.key,
      valueSha256: request.valueSha256,
      previousRevision,
      revision,
    };
  }
  async appendAudit(request: AuditAppendRequest) {
    const stream = this.audit.get(request.stream) ?? [];
    if (stream.length !== request.expectedIndex)
      throw new DurableCdeError("stale", "stale audit index");
    const hash = await durableSha256(
      JSON.stringify({
        entrySha256: request.entrySha256,
        index: request.expectedIndex,
        previousHash: request.expectedPreviousHash,
        stream: request.stream,
      }),
    );
    stream.push(hash);
    this.audit.set(request.stream, stream);
    return {
      protocol: CDE_DURABLE_PROTOCOL,
      requestId: request.requestId,
      stream: request.stream,
      index: request.expectedIndex,
      previousHash: request.expectedPreviousHash,
      entrySha256: request.entrySha256,
      hash,
    };
  }
  async putObject(request: ObjectPutRequest) {
    this.objects.set(request.key, new Uint8Array(request.bytes));
    return {
      protocol: CDE_DURABLE_PROTOCOL,
      requestId: request.requestId,
      key: request.key,
      sha256: request.sha256,
      bytes: request.bytes.byteLength,
    };
  }
  async getObject(key: string) {
    return this.objects.get(key);
  }
  async runJob(request: JobRequest, signal: AbortSignal) {
    if (this.delay)
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, 500);
        signal.addEventListener(
          "abort",
          () => {
            clearTimeout(timer);
            reject(signal.reason);
          },
          { once: true },
        );
      });
    const output = bytes("done");
    return {
      protocol: CDE_DURABLE_PROTOCOL,
      requestId: this.corruptBinding ? "other" : request.requestId,
      jobId: request.jobId,
      kind: request.kind,
      inputSha256: request.inputSha256,
      output,
      outputSha256: await durableSha256(output),
    };
  }
}

async function foundation(provider = new FakeProvider()) {
  return { provider, value: await DurableCdeFoundation.connect(provider) };
}

describe("durable CDE provider-neutral foundation", () => {
  it("checks schema migration compatibility and advertised capabilities", async () => {
    const provider = new FakeProvider();
    provider.capabilities = async () => ({
      ...(await new FakeProvider().capabilities()),
      schema: { minimum: 2, current: 2, maximum: 2 },
    });
    await expect(DurableCdeFoundation.connect(provider)).rejects.toMatchObject({
      code: "incompatible",
    });
  });

  it("applies optimistic revisions and rejects stale writes", async () => {
    const { value } = await foundation();
    const first = await value.put(
      {
        requestId: "put-1",
        key: "project/model",
        value: bytes("one"),
        expectedRevision: "r0",
      },
      { timeoutMs: 100 },
    );
    expect(first).toMatchObject({ previousRevision: "r0", revision: "r1" });
    await expect(
      value.put(
        {
          requestId: "put-2",
          key: "project/model",
          value: bytes("two"),
          expectedRevision: "r0",
        },
        { timeoutMs: 100 },
      ),
    ).rejects.toMatchObject({ code: "stale" });
  });

  it("appends exactly hash-linked audit entries", async () => {
    const { value } = await foundation();
    const previous = "0".repeat(64);
    const result = await value.appendAudit(
      {
        requestId: "audit-1",
        stream: "project-1",
        expectedIndex: 0,
        expectedPreviousHash: previous,
        entry: bytes("event"),
      },
      { timeoutMs: 100 },
    );
    expect(result).toMatchObject({ index: 0, previousHash: previous });
    await expect(
      value.appendAudit(
        {
          requestId: "audit-2",
          stream: "project-1",
          expectedIndex: 0,
          expectedPreviousHash: previous,
          entry: bytes("replay"),
        },
        { timeoutMs: 100 },
      ),
    ).rejects.toMatchObject({ code: "stale" });
  });

  it("binds object and job results exactly to requests", async () => {
    const { provider, value } = await foundation();
    await expect(
      value.putObject("object-1", "objects/model", bytes("blob"), {
        timeoutMs: 100,
      }),
    ).resolves.toMatchObject({ bytes: 4 });
    provider.corruptBinding = true;
    await expect(
      value.runJob(
        {
          requestId: "request-1",
          jobId: "job-1",
          kind: "snapshot",
          input: bytes("input"),
          timeoutMs: 100,
        },
        {},
      ),
    ).rejects.toMatchObject({ code: "integrity" });
  });

  it("enforces resource limits, cancellation and timeout", async () => {
    const { provider, value } = await foundation();
    await expect(
      value.putObject(
        "object-1",
        "large",
        new Uint8Array(CDE_DURABLE_LIMITS.maxValueBytes + 1),
        { timeoutMs: 100 },
      ),
    ).rejects.toMatchObject({ code: "invalid" });
    provider.delay = true;
    const controller = new AbortController();
    controller.abort();
    await expect(
      value.runJob(
        {
          requestId: "request-1",
          jobId: "job-1",
          kind: "snapshot",
          input: bytes("x"),
          timeoutMs: 100,
        },
        { signal: controller.signal },
      ),
    ).rejects.toMatchObject({ code: "cancelled" });
    await expect(
      value.runJob(
        {
          requestId: "request-2",
          jobId: "job-2",
          kind: "snapshot",
          input: bytes("x"),
          timeoutMs: 1,
        },
        {},
      ),
    ).rejects.toMatchObject({ code: "timeout" });
  });

  it("creates deterministic manifests and rejects tampered restore bytes", async () => {
    const manifest = await createBackupManifest(
      "backup-1",
      "2026-10-26T00:00:00.000Z",
      [
        { key: "b", bytes: bytes("two") },
        { key: "a", bytes: bytes("one") },
      ],
    );
    expect(manifest.objects.map(({ key }) => key)).toEqual(["a", "b"]);
    await expect(
      verifyRestoreManifest(manifest, async (key) =>
        bytes(key === "a" ? "one" : "two"),
      ),
    ).resolves.toBeUndefined();
    await expect(
      verifyRestoreManifest(manifest, async () => bytes("tampered")),
    ).rejects.toMatchObject({ code: "integrity" });
    await expect(
      verifyRestoreManifest(
        { ...manifest, schemaVersion: 2 as 1 },
        async () => undefined,
      ),
    ).rejects.toMatchObject({ code: "incompatible" });
  });
});
