import { describe, expect, it } from "vitest";
import { createEmptyProject, normalizeProject } from "./model";
import {
  FakeSkpTransport,
  SKP_LIMITS,
  SKP_PROTOCOL,
  runSkpJob,
  validateSkpCapabilities,
  validateSkpManifest,
  type SkpCapabilities,
  type SkpManifest,
} from "./skp";

const sha = "a".repeat(64);
const capabilities: SkpCapabilities = {
  protocol: SKP_PROTOCOL,
  providerId: "fixture.adapter",
  adapterVersion: "1.0.0",
  skpVersions: ["2024"],
  operations: ["import", "export"],
  features: [
    "tags",
    "groups",
    "components",
    "scenes",
    "styles",
    "section-planes",
    "materials",
  ],
  license: { state: "licensed", message: "test fixture" },
  limits: SKP_LIMITS,
};
const project = createEmptyProject("SKP fixture");
const manifest: SkpManifest = {
  protocol: SKP_PROTOCOL,
  operation: "import",
  jobId: "job-1",
  projectId: project.id,
  projectRevision: project.updatedAt,
  skpVersion: "2024",
  input: { path: "fixture.skp", sha256: sha },
  output: { path: "fixture.scene.json", sha256: sha },
  scene: {
    version: 1,
    tags: [{ id: "tag-a", name: "Architecture", visible: true }],
    definitions: [{ id: "definition-a", name: "Chair" }],
    roots: [
      {
        id: "group-a",
        kind: "group",
        name: "Room",
        tagId: "tag-a",
        visible: true,
        transform: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
        children: [],
      },
    ],
    pages: [
      {
        id: "page-a",
        name: "Plan",
        visibleTagIds: ["tag-a"],
        styleId: "style-a",
        activeSectionPlaneIds: ["section-a"],
      },
    ],
    styles: [{ id: "style-a", name: "Lines", settings: { edges: true } }],
    sectionPlanes: [
      {
        id: "section-a",
        name: "Plan cut",
        normal: [0, 1, 0],
        offset: 1,
        active: true,
      },
    ],
    materialMappings: [
      {
        id: "material-a",
        sourceName: "Wood",
        projectMaterial: "timber",
        visible: true,
      },
    ],
  },
  diagnostics: [],
  provenance: {
    providerId: "fixture.adapter",
    adapterVersion: "1.0.0",
    completedAt: "2026-01-01T00:00:00.000Z",
    durationMs: 12,
  },
};

describe("provider-neutral SKP adapter", () => {
  it("validates and runs a licensed bounded manifest", async () => {
    const result = await runSkpJob(
      new FakeSkpTransport(capabilities, manifest),
      {
        operation: "import",
        jobId: "job-1",
        path: "fixture.skp",
        project,
        sourceSha256: sha,
      },
    );
    expect(result.scene.roots[0].id).toBe("group-a");
  });
  it("fails closed for license, hash, provenance, and depth attacks", () => {
    expect(() =>
      validateSkpCapabilities({
        ...capabilities,
        license: { state: "expired", message: "expired" },
      }),
    ).toThrow(/not licensed/);
    expect(() =>
      validateSkpManifest(
        { ...manifest, input: { ...manifest.input, sha256: "bad" } },
        capabilities,
        {
          operation: "import",
          jobId: "job-1",
          projectId: project.id,
          projectRevision: project.updatedAt,
        },
      ),
    ).toThrow(/SHA-256/);
    expect(() =>
      validateSkpManifest(
        {
          ...manifest,
          provenance: { ...manifest.provenance, providerId: "spoof" },
        },
        capabilities,
        {
          operation: "import",
          jobId: "job-1",
          projectId: project.id,
          projectRevision: project.updatedAt,
        },
      ),
    ).toThrow(/provenance/);
    const root = structuredClone(manifest.scene.roots[0]);
    let cursor = root;
    for (let index = 0; index < 33; index += 1) {
      const child = {
        ...structuredClone(root),
        id: `nested-${index}`,
        children: [],
      };
      cursor.children = [child];
      cursor = child;
    }
    expect(() =>
      validateSkpManifest(
        { ...manifest, scene: { ...manifest.scene, roots: [root] } },
        capabilities,
        {
          operation: "import",
          jobId: "job-1",
          projectId: project.id,
          projectRevision: project.updatedAt,
        },
      ),
    ).toThrow(/bounds/);
  });
  it("cancels timed out jobs", async () => {
    await expect(
      runSkpJob(
        new FakeSkpTransport(capabilities, manifest, 50),
        {
          operation: "import",
          jobId: "job-1",
          path: "fixture.skp",
          project,
          sourceSha256: sha,
        },
        { timeoutMs: 1 },
      ),
    ).rejects.toThrow();
  });
  it("migrates legacy layers with deterministic stable ids", () => {
    const legacy = structuredClone(project) as unknown as Record<
      string,
      unknown
    >;
    legacy.skpScene = { version: 1, layers: [{ name: "Layer A" }] };
    const first = normalizeProject(legacy as never);
    const second = normalizeProject(legacy as never);
    expect(first.skpScene?.tags[0].id).toBe(second.skpScene?.tags[0].id);
    expect(first.skpScene?.roots).toEqual([]);
  });
});
