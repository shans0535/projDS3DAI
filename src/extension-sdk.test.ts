import { describe, expect, it } from "vitest";
import { createEmptyProject } from "./model";
import {
  createExtensionProjectSnapshot,
  ExtensionRegistry,
  ExtensionRuntimeCoordinator,
  MAX_EXTENSION_COMMANDS,
  MAX_EXTENSION_MESSAGE_BYTES,
  parseExtensionHostRequest,
  parseExtensionHostResponse,
  parseExtensionManifest,
} from "./extension-sdk";

const manifest = (overrides: Record<string, unknown> = {}) => ({
  schemaVersion: 1,
  id: "acme.tools",
  version: "1.2.3-beta.1+build.7",
  name: "Acme tools",
  entrypoint: "dist/main.js",
  permissions: ["readProject", "proposeModelTransaction", "registerCommands"],
  contributes: {
    commands: [{ id: "acme.tools.inspect", title: "Inspect model" }],
    panels: [],
  },
  ...overrides,
});

const proposal = (revision: string) => ({
  schemaVersion: 1,
  expectedUpdatedAt: revision,
  commands: [
    { schemaVersion: 1, type: "create_wall", start: [0, 0, 0], end: [4, 0, 0] },
  ],
});

describe("extension manifest v1", () => {
  it("parses a strict, versioned, least-privilege manifest", () => {
    expect(parseExtensionManifest(JSON.stringify(manifest()))).toEqual(
      manifest(),
    );
  });

  it.each([
    ["unknown fields", { ...manifest(), extra: true }],
    ["unsafe IDs", manifest({ id: "Acme/Tools" })],
    ["non-semver versions", manifest({ version: "01.2.3" })],
    ["control characters", manifest({ name: "Acme\ntools" })],
    ["unknown permissions", manifest({ permissions: ["filesystem"] })],
    [
      "duplicate permissions",
      manifest({ permissions: ["readProject", "readProject"] }),
    ],
    ["path traversal", manifest({ entrypoint: "../main.js" })],
    ["absolute paths", manifest({ entrypoint: "C:/main.js" })],
    ["URLs", manifest({ entrypoint: "https://example.test/main.js" })],
    [
      "unscoped contribution IDs",
      manifest({
        contributes: {
          commands: [{ id: "other.inspect", title: "Inspect" }],
          panels: [],
        },
      }),
    ],
    [
      "undeclared command contribution",
      manifest({
        permissions: ["readProject"],
        contributes: {
          commands: [{ id: "acme.tools.inspect", title: "Inspect" }],
          panels: [],
        },
      }),
    ],
  ])("rejects %s", (_label, value) => {
    expect(() => parseExtensionManifest(value)).toThrow();
  });

  it("bounds contributions and rejects duplicates", () => {
    const commands = Array.from(
      { length: MAX_EXTENSION_COMMANDS + 1 },
      (_, index) => ({
        id: `acme.tools.command-${index}`,
        title: `Command ${index}`,
      }),
    );
    expect(() =>
      parseExtensionManifest(
        manifest({ contributes: { commands, panels: [] } }),
      ),
    ).toThrow("Too many");
    expect(() =>
      parseExtensionManifest(
        manifest({
          contributes: {
            commands: [
              { id: "acme.tools.same", title: "One" },
              { id: "acme.tools.same", title: "Two" },
            ],
            panels: [],
          },
        }),
      ),
    ).toThrow("Duplicate");
  });
});

describe("extension snapshots and host protocol", () => {
  it("provides an immutable sanitized snapshot detached from the project", () => {
    const project = createEmptyProject("Private customer project");
    project.updatedAt = "revision-1";
    project.aiAuditRecords.push({
      id: "audit-1",
      label: "secret",
      source: "ai",
      appliedAt: "revision-1",
      baseRevision: "revision-0",
      resultingRevision: "revision-1",
      commandTypes: ["create_wall"],
      affectedIds: [],
    });
    const snapshot = createExtensionProjectSnapshot(project);
    expect(snapshot.project).toMatchObject({
      id: project.id,
      revision: "revision-1",
    });
    expect(JSON.stringify(snapshot)).not.toContain("Private customer project");
    expect(JSON.stringify(snapshot)).not.toContain("secret");
    expect(Object.isFrozen(snapshot)).toBe(true);
    expect(Object.isFrozen(snapshot.project)).toBe(true);
    project.walls.push({
      id: "later",
      name: "Later",
      start: [0, 0, 0],
      end: [1, 0, 0],
      height: 3,
      thickness: 0.2,
      material: "plaster",
      levelId: project.activeLevelId,
    });
    expect(snapshot.project.walls).toEqual([]);
  });

  it("strictly validates bounded requests and responses", () => {
    expect(
      parseExtensionHostRequest({
        protocolVersion: 1,
        requestId: "request-1",
        type: "readProject",
      }),
    ).toMatchObject({ type: "readProject" });
    expect(() =>
      parseExtensionHostRequest({
        protocolVersion: 1,
        requestId: "request-1",
        type: "readProject",
        extra: true,
      }),
    ).toThrow();
    expect(() =>
      parseExtensionHostRequest({
        protocolVersion: 1,
        requestId: "request-1",
        type: "readProject",
        padding: "x".repeat(MAX_EXTENSION_MESSAGE_BYTES),
      }),
    ).toThrow("too large");
    expect(
      parseExtensionHostResponse({
        protocolVersion: 1,
        requestId: "request-1",
        ok: false,
        error: "Denied",
      }),
    ).toMatchObject({ ok: false });
    expect(() =>
      parseExtensionHostResponse({
        protocolVersion: 1,
        requestId: "request-1",
        ok: false,
        error: "x".repeat(241),
      }),
    ).toThrow();
    expect(() =>
      parseExtensionHostResponse({
        protocolVersion: 1,
        requestId: "request-1",
        ok: true,
        type: "modelTransactionProposal",
        proposal: { schemaVersion: 1, commands: [] },
      }),
    ).toThrow("Current revision");
  });
});

describe("extension registry and runtime coordinator", () => {
  it("rejects duplicate registrations", () => {
    const registry = new ExtensionRegistry();
    registry.register(manifest());
    expect(() => registry.register(manifest())).toThrow(
      "Duplicate extension ID",
    );
  });

  it("enforces permissions and returns proposals without mutating", () => {
    const project = createEmptyProject();
    project.updatedAt = "revision-1";
    const registry = new ExtensionRegistry();
    registry.register(manifest());
    registry.register(
      manifest({
        id: "viewer.only",
        name: "Viewer",
        permissions: ["readProject"],
        contributes: { commands: [], panels: [] },
      }),
    );
    const runtime = new ExtensionRuntimeCoordinator(registry, () => project);
    const response = runtime.handle("acme.tools", {
      protocolVersion: 1,
      requestId: "proposal-1",
      type: "proposeModelTransaction",
      baseRevision: "revision-1",
      transaction: proposal("revision-1"),
    });
    expect(response).toMatchObject({
      ok: true,
      type: "modelTransactionProposal",
    });
    expect(project.walls).toHaveLength(0);
    expect(() =>
      runtime.handle("viewer.only", {
        protocolVersion: 1,
        requestId: "proposal-2",
        type: "proposeModelTransaction",
        baseRevision: "revision-1",
        transaction: proposal("revision-1"),
      }),
    ).toThrow("lacks declared permission");
  });

  it("rejects stale and out-of-contract proposals at the AI constraint boundary", () => {
    const project = createEmptyProject();
    project.updatedAt = "revision-2";
    const registry = new ExtensionRegistry();
    registry.register(manifest());
    const runtime = new ExtensionRuntimeCoordinator(registry, () => project);
    expect(() =>
      runtime.handle("acme.tools", {
        protocolVersion: 1,
        requestId: "stale",
        type: "proposeModelTransaction",
        baseRevision: "revision-1",
        transaction: proposal("revision-1"),
      }),
    ).toThrow("stale project revision");
    expect(() =>
      runtime.handle("acme.tools", {
        protocolVersion: 1,
        requestId: "unsafe",
        type: "proposeModelTransaction",
        baseRevision: "revision-2",
        transaction: {
          schemaVersion: 1,
          expectedUpdatedAt: "revision-2",
          commands: [{ schemaVersion: 1, type: "run_shell", command: "dir" }],
        },
      }),
    ).toThrow("constrained tool contract");
    expect(project.walls).toHaveLength(0);
  });
});
