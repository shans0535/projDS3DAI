/// <reference types="node" />
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DurableCdeFoundation } from "./cde-durable";
import { LocalDurableCdeProvider } from "./cde-durable-local";

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const bytes = (value: string) => encoder.encode(value);
const roots: string[] = [];

async function root(name: string): Promise<string> {
  const path = resolve(".vitest-local-cde", `${name}-${crypto.randomUUID()}`);
  roots.push(path);
  await mkdir(path, { recursive: true });
  return path;
}

async function open(path: string, jobs = {}) {
  const provider = await LocalDurableCdeProvider.open({
    rootDirectory: path,
    jobHandlers: jobs,
  });
  return { provider, foundation: await DurableCdeFoundation.connect(provider) };
}

afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((path) => rm(path, { recursive: true, force: true })),
  );
});

describe("local durable CDE adapter", () => {
  it("persists records and objects across provider restart", async () => {
    const path = await root("restart");
    const first = await open(path);
    await first.foundation.put(
      {
        requestId: "put-1",
        key: "project/model",
        value: bytes("model-v1"),
        expectedRevision: "r0",
      },
      { timeoutMs: 1000 },
    );
    await first.foundation.putObject(
      "object-1",
      "models/blob",
      bytes("geometry"),
      { timeoutMs: 1000 },
    );

    const restarted = await open(path);
    await expect(
      restarted.provider.get("project/model", new AbortController().signal),
    ).resolves.toMatchObject({ revision: "r1" });
    expect(
      decoder.decode(
        await restarted.provider.getObject(
          "models/blob",
          new AbortController().signal,
        ),
      ),
    ).toBe("geometry");
  });

  it("serializes concurrent writes and rejects a stale revision", async () => {
    const path = await root("concurrency");
    const left = await open(path);
    const right = await open(path);
    const writes = await Promise.allSettled([
      left.foundation.put(
        {
          requestId: "left",
          key: "same",
          value: bytes("left"),
          expectedRevision: "r0",
        },
        { timeoutMs: 2000 },
      ),
      right.foundation.put(
        {
          requestId: "right",
          key: "same",
          value: bytes("right"),
          expectedRevision: "r0",
        },
        { timeoutMs: 2000 },
      ),
    ]);
    expect(writes.filter(({ status }) => status === "fulfilled")).toHaveLength(
      1,
    );
    const rejected = writes.find(({ status }) => status === "rejected");
    expect(rejected).toMatchObject({
      status: "rejected",
      reason: { code: "stale" },
    });
  });

  it("backs up and restores only hash-verified state", async () => {
    const path = await root("backup");
    const { provider, foundation } = await open(path);
    await foundation.put(
      {
        requestId: "put-1",
        key: "model",
        value: bytes("original"),
        expectedRevision: "r0",
      },
      { timeoutMs: 1000 },
    );
    const backupPath = await provider.backup("known-good");
    await foundation.put(
      {
        requestId: "put-2",
        key: "model",
        value: bytes("changed"),
        expectedRevision: "r1",
      },
      { timeoutMs: 1000 },
    );
    await provider.restore("known-good");
    expect(
      decoder.decode(
        (await provider.get("model", new AbortController().signal))?.value,
      ),
    ).toBe("original");

    const stored = resolve(backupPath, "store.json");
    await writeFile(
      stored,
      Buffer.concat([await readFile(stored), Buffer.from("tamper")]),
    );
    await expect(provider.restore("known-good")).rejects.toMatchObject({
      code: "integrity",
    });
  });

  it("propagates cancellation to bounded local jobs", async () => {
    const path = await root("cancel");
    let observed = false;
    let markStarted: (() => void) | undefined;
    const started = new Promise<void>((resolveStarted) => {
      markStarted = resolveStarted;
    });
    const { foundation } = await open(path, {
      wait: async (_input: Uint8Array, signal: AbortSignal) =>
        new Promise<Uint8Array>((_resolve, reject) => {
          markStarted?.();
          signal.addEventListener(
            "abort",
            () => {
              observed = true;
              reject(new Error("aborted"));
            },
            { once: true },
          );
        }),
    });
    const controller = new AbortController();
    const running = foundation.runJob(
      {
        requestId: "job-request",
        jobId: "job-1",
        kind: "wait",
        input: bytes("input"),
        timeoutMs: 2000,
      },
      { signal: controller.signal },
    );
    await started;
    controller.abort();
    await expect(running).rejects.toMatchObject({ code: "cancelled" });
    expect(observed).toBe(true);
  });

  it("migrates the legacy local schema on open", async () => {
    const path = await root("migration");
    await writeFile(
      resolve(path, "store.json"),
      JSON.stringify({
        schemaVersion: 0,
        records: {
          legacy: { value: Buffer.from("old").toString("base64"), revision: 3 },
        },
      }),
    );
    const { provider } = await open(path);
    const record = await provider.get("legacy", new AbortController().signal);
    expect(record).toMatchObject({ revision: "r3" });
    expect(decoder.decode(record?.value)).toBe("old");
    expect(
      JSON.parse(await readFile(resolve(path, "store.json"), "utf8")),
    ).toMatchObject({ schemaVersion: 1, records: { legacy: { revision: 3 } } });
  });
});
