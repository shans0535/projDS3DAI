import { describe, expect, it } from "vitest";
import {
  ExtensionRegistry,
  MAX_EXTENSION_MESSAGE_BYTES,
} from "./extension-sdk";
import {
  InMemoryExtensionTransport,
  packageSigningPayload,
  SandboxedExtensionHost,
  verifyExtensionPackage,
  type InMemoryExtensionEndpoint,
} from "./extension-host";
import { createEmptyProject } from "./model";

const manifest = (
  permissions = ["readProject", "proposeModelTransaction"],
) => ({
  schemaVersion: 1,
  id: "acme.sandbox",
  version: "1.0.0",
  name: "Sandbox test",
  entrypoint: "dist/main.js",
  permissions,
  contributes: { commands: [], panels: [] },
});

const request = (type: string, extra: Record<string, unknown> = {}) => ({
  protocolVersion: 1,
  requestId: `${type}-1`,
  type,
  ...extra,
});

const proposal = (revision: string) => ({
  schemaVersion: 1,
  expectedUpdatedAt: revision,
  commands: [
    {
      schemaVersion: 1,
      type: "create_wall",
      start: [0, 0, 0],
      end: [4, 0, 0],
    },
  ],
});

const setup = (
  extension: (message: unknown, endpoint: InMemoryExtensionEndpoint) => void,
  options: Record<string, unknown> = {},
) => {
  const project = createEmptyProject();
  project.updatedAt = "revision-1";
  const registry = new ExtensionRegistry();
  registry.register(
    manifest((options.permissions as string[] | undefined) ?? undefined),
  );
  const transport = new InMemoryExtensionTransport(extension);
  const proposals: unknown[] = [];
  const host = new SandboxedExtensionHost({
    extensionId: "acme.sandbox",
    registry,
    project: () => project,
    transport,
    trust: { status: "unsigned-development" },
    onProposal: (value) => {
      proposals.push(value);
    },
    ...(options as object),
  });
  return { host, transport, project, proposals };
};

const acknowledgeLifecycle =
  (
    handler: (
      message: Record<string, unknown>,
      endpoint: InMemoryExtensionEndpoint,
    ) => void,
  ) =>
  (message: unknown, endpoint: InMemoryExtensionEndpoint) => {
    const value = message as Record<string, unknown>;
    if (value.type === "start")
      endpoint.post({ protocolVersion: 1, type: "ready" });
    else if (value.type === "stop")
      endpoint.post({ protocolVersion: 1, type: "stopped" });
    else handler(value, endpoint);
  };

const waitFor = async (predicate: () => boolean) => {
  for (let index = 0; index < 20 && !predicate(); index++)
    await new Promise((resolve) => setTimeout(resolve, 0));
};

describe("sandboxed extension host", () => {
  it("routes valid revision-bound proposals to review without mutation", async () => {
    const { host, project, proposals, transport } = setup(
      acknowledgeLifecycle((message, endpoint) => {
        if (message.ok === true) return;
        endpoint.post(
          request("proposeModelTransaction", {
            baseRevision: "revision-1",
            transaction: proposal("revision-1"),
          }),
        );
      }),
    );
    await host.start();
    transport.post(request("readProject"));
    await waitFor(() => proposals.length === 1);
    expect(proposals).toHaveLength(1);
    expect(proposals[0]).toMatchObject({ baseRevision: "revision-1" });
    expect(project.walls).toHaveLength(0);
    expect(host.status).toBe("running");
    await host.stop();
    expect(host.status).toBe("stopped");
  });

  it("fails closed on permission bypass and stale revisions", async () => {
    for (const [permissions, malicious] of [
      [
        ["readProject"],
        request("proposeModelTransaction", {
          baseRevision: "revision-1",
          transaction: proposal("revision-1"),
        }),
      ],
      [
        ["readProject", "proposeModelTransaction"],
        request("proposeModelTransaction", {
          baseRevision: "revision-0",
          transaction: proposal("revision-0"),
        }),
      ],
    ] as const) {
      const { host, transport } = setup(
        acknowledgeLifecycle((_message, endpoint) => endpoint.post(malicious)),
        { permissions },
      );
      await host.start();
      transport.post(request("readProject"));
      await waitFor(() => host.status === "failed");
      expect(host.status).toBe("failed");
      expect(transport.terminated).toBe(true);
    }
  });

  it("terminates on malformed and oversized messages", async () => {
    const messages = [
      {
        protocolVersion: 1,
        requestId: "bad",
        type: "readProject",
        extra: true,
      },
      {
        protocolVersion: 1,
        requestId: "huge",
        type: "readProject",
        padding: "x".repeat(MAX_EXTENSION_MESSAGE_BYTES),
      },
    ];
    for (const malicious of messages) {
      const { host, transport } = setup(
        acknowledgeLifecycle((_message, endpoint) => endpoint.post(malicious)),
      );
      await host.start();
      transport.post(request("readProject"));
      await waitFor(() => host.status === "failed");
      expect(host.status).toBe("failed");
    }
  });

  it("terminates extensions that exceed the message rate quota", async () => {
    const { host, transport } = setup(
      acknowledgeLifecycle((_message, endpoint) => {
        endpoint.post(request("readProject", { requestId: "one" }));
        endpoint.post(request("readProject", { requestId: "two" }));
      }),
      { rateLimit: 1 },
    );
    await host.start();
    transport.post(request("readProject"));
    await waitFor(() => host.status === "failed");
    expect(host.status).toBe("failed");
  });

  it("bounds start and stop and terminates on timeout", async () => {
    const startCase = setup(() => undefined, { startTimeoutMs: 5 });
    await expect(startCase.host.start()).rejects.toThrow("start timed out");
    expect(startCase.host.status).toBe("failed");
    const stopCase = setup(
      (message, endpoint) => {
        if ((message as Record<string, unknown>).type === "start")
          endpoint.post({ protocolVersion: 1, type: "ready" });
      },
      { stopTimeoutMs: 5 },
    );
    await stopCase.host.start();
    await expect(stopCase.host.stop()).rejects.toThrow("stop timed out");
    expect(stopCase.transport.terminated).toBe(true);
  });

  it("terminates when proposal review routing times out", async () => {
    const project = createEmptyProject();
    project.updatedAt = "revision-1";
    const registry = new ExtensionRegistry();
    registry.register(manifest());
    const transport = new InMemoryExtensionTransport(
      acknowledgeLifecycle((_message, endpoint) =>
        endpoint.post(
          request("proposeModelTransaction", {
            baseRevision: "revision-1",
            transaction: proposal("revision-1"),
          }),
        ),
      ),
    );
    const host = new SandboxedExtensionHost({
      extensionId: "acme.sandbox",
      registry,
      project: () => project,
      transport,
      trust: { status: "unsigned-development" },
      onProposal: () => new Promise(() => undefined),
      requestTimeoutMs: 5,
    });
    await host.start();
    transport.post(request("readProject"));
    await waitFor(() => host.status === "failed");
    expect(host.status).toBe("failed");
  });
});

describe("extension package trust", () => {
  it("verifies ECDSA P-256 signatures over manifest and entrypoint", async () => {
    const keys = await crypto.subtle.generateKey(
      { name: "ECDSA", namedCurve: "P-256" },
      true,
      ["sign", "verify"],
    );
    const entrypoint = new TextEncoder().encode(
      "export const activate = () => 1;",
    );
    const parsedManifest = new ExtensionRegistry().register(manifest());
    const signingPayload = packageSigningPayload(parsedManifest, entrypoint);
    const signature = new Uint8Array(
      await crypto.subtle.sign(
        { name: "ECDSA", hash: "SHA-256" },
        keys.privateKey,
        new Uint8Array(signingPayload).buffer,
      ),
    );
    await expect(
      verifyExtensionPackage({
        manifest: parsedManifest,
        entrypoint,
        signature,
        publicKey: keys.publicKey,
        keyId: "test-key-1",
      }),
    ).resolves.toMatchObject({
      trust: { status: "verified", keyId: "test-key-1" },
    });
    entrypoint[0] ^= 1;
    await expect(
      verifyExtensionPackage({
        manifest: parsedManifest,
        entrypoint,
        signature,
        publicKey: keys.publicKey,
        keyId: "test-key-1",
      }),
    ).rejects.toThrow("verification failed");
  });

  it("labels unsigned development packages and denies them by default", async () => {
    const pkg = { manifest: manifest(), entrypoint: new Uint8Array([1, 2, 3]) };
    await expect(verifyExtensionPackage(pkg)).rejects.toThrow("denied");
    await expect(
      verifyExtensionPackage(pkg, "development-only"),
    ).resolves.toMatchObject({ trust: { status: "unsigned-development" } });
  });
});
