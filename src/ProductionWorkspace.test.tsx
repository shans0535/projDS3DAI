// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { DecodedArchiveFile } from "./extension-package-loader";
import {
  packageMetadataPayload,
  PublisherTrustStore,
  type CatalogEntry,
} from "./extension-marketplace";
import { createEmptyProject, synchronizeExtrusionGeometry } from "./model";
import {
  ProductionWorkspace,
  type ProductionRuntimeBoundaries,
} from "./ProductionWorkspace";

afterEach(cleanup);

let extensionKeys: CryptoKeyPair;

beforeAll(async () => {
  extensionKeys = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  );
});

const renderWorkspace = (
  project = createEmptyProject("Production test"),
  replaceProjectUndoable = vi.fn(),
  runtimeBoundaries: ProductionRuntimeBoundaries = {},
) => {
  return render(
    <ProductionWorkspace
      project={project}
      onClose={vi.fn()}
      replaceProjectUndoable={replaceProjectUndoable}
      runtimeBoundaries={runtimeBoundaries}
    />,
  );
};

describe("ProductionWorkspace", () => {
  it("opens an initial tab and reports controlled tab changes", () => {
    const onTabChange = vi.fn();
    const project = createEmptyProject("Controlled production");
    const { rerender } = render(
      <ProductionWorkspace
        project={project}
        replaceProjectUndoable={vi.fn()}
        initialTab="terrain"
        onTabChange={onTabChange}
        embedded
      />,
    );
    expect(screen.getByRole("tab", { name: "terrain" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    fireEvent.click(screen.getByRole("tab", { name: "openbim" }));
    expect(onTabChange).toHaveBeenCalledWith("openbim");
    rerender(
      <ProductionWorkspace
        project={project}
        replaceProjectUndoable={vi.fn()}
        activeTab="documents"
        onTabChange={onTabChange}
        embedded
      />,
    );
    expect(screen.getByRole("tab", { name: "documents" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });

  it("exposes the bounded production workflow tabs and limitations", () => {
    renderWorkspace();
    expect(
      screen.getByRole("dialog", { name: "Integrated production workspace" }),
    ).toBeTruthy();
    for (const name of [
      "authoring",
      "modeling",
      "openbim",
      "terrain",
      "documents",
      "locomotion",
      "point clouds",
      "extensions",
      "compliance",
      "readiness",
    ]) {
      expect(screen.getByRole("tab", { name })).toBeTruthy();
    }
    expect(document.body.textContent).toMatch(/civil-design certification/i);
  });

  it("integrates outliner tags, scenes, transforms, arrays, and catalog placement", () => {
    const project = createEmptyProject("Authoring UI");
    const solid = {
      id: "solid-a",
      name: "Massing",
      profile: [
        [0, 0, 0],
        [1, 0, 0],
        [1, 0, 1],
      ] as [number, number, number][],
      holes: [],
      height: 1,
      material: "plaster" as const,
      levelId: project.activeLevelId,
    };
    project.directSolids = [synchronizeExtrusionGeometry(solid)];
    const replaceProjectUndoable = vi.fn();
    renderWorkspace(project, replaceProjectUndoable);
    expect(screen.getByRole("tree", { name: "Project outliner" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Massing" }));
    fireEvent.click(screen.getByRole("button", { name: "Tag selection" }));
    expect(replaceProjectUndoable.mock.calls[0][0].authoring.tags).toHaveLength(
      1,
    );
    fireEvent.click(screen.getByRole("button", { name: "Save current scene" }));
    expect(
      replaceProjectUndoable.mock.calls[1][0].authoring.scenes,
    ).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: /Studio chair/ }));
    expect(
      replaceProjectUndoable.mock.calls[2][0].authoring.embeddedAssets[0].id,
    ).toBe("asset-chair");
  });

  it("previews and applies follow-path sweep and compatible-section loft through undo", () => {
    const replaceProjectUndoable = vi.fn();
    renderWorkspace(createEmptyProject("Modeling"), replaceProjectUndoable);
    fireEvent.click(screen.getByRole("tab", { name: "modeling" }));
    fireEvent.click(screen.getByRole("button", { name: "Preview geometry" }));
    expect(screen.getAllByText(/Follow-path sweep/).length).toBeGreaterThan(0);
    fireEvent.click(
      screen.getByRole("button", { name: "Apply reviewed geometry" }),
    );
    expect(
      replaceProjectUndoable.mock.calls[0][0].directSolids[0].geometry.recipe
        .kind,
    ).toBe("sweep");

    fireEvent.change(screen.getByLabelText("Modeling operation"), {
      target: { value: "loft" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Preview geometry" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Apply reviewed geometry" }),
    );
    expect(
      replaceProjectUndoable.mock.calls[1][0].directSolids[0].geometry.recipe
        .kind,
    ).toBe("loft");
  });

  it("keeps invalid modeling input out of the undo boundary", () => {
    const replaceProjectUndoable = vi.fn();
    renderWorkspace(createEmptyProject("Modeling"), replaceProjectUndoable);
    fireEvent.click(screen.getByRole("tab", { name: "modeling" }));
    fireEvent.change(screen.getByLabelText("Path points JSON"), {
      target: { value: "[[0,0,0]]" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Preview geometry" }));
    expect(screen.getByText(/requires at least 2 points/i)).toBeTruthy();
    expect(replaceProjectUndoable).not.toHaveBeenCalled();
  });

  it("previews locomotion without claiming viewport camera integration", () => {
    const { container } = renderWorkspace();
    fireEvent.click(screen.getByRole("tab", { name: "locomotion" }));
    const before = container.querySelector("output")?.textContent;
    fireEvent.click(screen.getByRole("button", { name: "Forward" }));
    expect(container.querySelector("output")?.textContent).not.toBe(before);
    expect(screen.getByText(/does not replace orbit controls/i)).toBeTruthy();
  });

  it("requires document preview before one atomic title-block and schedule apply", () => {
    const project = createEmptyProject("Production test");
    project.sheets[0].views.push({
      id: "schedule-1",
      name: "Room schedule",
      kind: "schedule",
      levelId: project.activeLevelId,
      scale: 100,
      position: [20, 20],
      size: [120, 80],
      scheduleScope: "project",
    });
    const replaceProjectUndoable = vi.fn();
    renderWorkspace(project, replaceProjectUndoable);
    fireEvent.click(screen.getByRole("tab", { name: "documents" }));
    const titleBlockPreview = screen.getByRole("img", {
      name: "Graphical A3 title block preview",
    });
    expect(titleBlockPreview).toHaveAttribute("viewBox", "0 0 420 297");
    expect(titleBlockPreview.querySelector("foreignObject")).toHaveAttribute(
      "x",
      "10",
    );
    fireEvent.change(screen.getByLabelText("Project number"), {
      target: { value: "P-42" },
    });
    fireEvent.change(screen.getByLabelText("Room schedule schedule name"), {
      target: { value: "Level rooms" },
    });
    expect(replaceProjectUndoable).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getByRole("button", { name: "Preview document changes" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Apply reviewed changes" }),
    );
    expect(replaceProjectUndoable).toHaveBeenCalledTimes(1);
    expect(
      replaceProjectUndoable.mock.calls[0][0].publishing.profiles[0].metadata
        .projectNumber,
    ).toBe("P-42");
    expect(
      replaceProjectUndoable.mock.calls[0][0].sheets[0].views.find(
        ({ id }: { id: string }) => id === "schedule-1",
      ).name,
    ).toBe("Level rooms");
  });

  it("previews and applies deterministic semantic proposals through the undoable project boundary", () => {
    const project = createEmptyProject("Production test");
    const cloud = {
      id: "scan",
      name: "Scan",
      sourceName: "scan.xyz",
      format: "xyz" as const,
      importedAt: "2026-01-01T00:00:00.000Z",
      visible: true,
      translation: [0, 0, 0] as [number, number, number],
      pointCount: 4,
      positions: [0, 0, 0, 1, 0, 0, 0, 2, 1, 1, 4, 1],
      bounds: {
        minimum: [0, 0, 0] as [number, number, number],
        maximum: [1, 4, 1] as [number, number, number],
      },
    };
    project.pointCloudDatasets = [cloud];
    const replaceProjectUndoable = vi.fn();
    renderWorkspace(project, replaceProjectUndoable);
    fireEvent.click(screen.getByRole("tab", { name: "point clouds" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Preview semantic classification" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Apply reviewed semantics" }),
    );
    expect(
      replaceProjectUndoable.mock.calls[0][0].pointCloudDatasets[0]
        .semanticClassification.qualification,
    ).toBe("reviewed-proposal-not-certified");
  });

  it("reviews and applies SKP semantics only through the injected runtime", async () => {
    const project = createEmptyProject("SKP UI");
    const replaceProjectUndoable = vi.fn();
    const sha = "a".repeat(64);
    const transport = {
      capabilities: vi.fn(async () => ({
        protocol: "formai.skp-adapter/1" as const,
        providerId: "fixture.adapter",
        adapterVersion: "1.0.0",
        skpVersions: ["2024"],
        operations: ["import" as const],
        features: ["tags" as const],
        license: { state: "licensed" as const, message: "fixture" },
        limits: (await import("./skp")).SKP_LIMITS,
      })),
      run: vi.fn(async (request: { jobId: string }) => ({
        protocol: "formai.skp-adapter/1" as const,
        operation: "import" as const,
        jobId: request.jobId,
        projectId: project.id,
        projectRevision: project.updatedAt,
        skpVersion: "2024",
        input: { path: "fixture.skp", sha256: sha },
        output: { path: "fixture.json", sha256: sha },
        scene: {
          version: 1 as const,
          tags: [{ id: "tag-a", name: "A", visible: true }],
          definitions: [],
          roots: [],
          pages: [],
          styles: [],
          sectionPlanes: [],
          materialMappings: [],
        },
        diagnostics: [],
        provenance: {
          providerId: "fixture.adapter",
          adapterVersion: "1.0.0",
          completedAt: "2026-01-01T00:00:00.000Z",
          durationMs: 1,
        },
      })),
    };
    render(
      <ProductionWorkspace
        project={project}
        onClose={vi.fn()}
        replaceProjectUndoable={replaceProjectUndoable}
        runtimeBoundaries={{ skpTransport: transport }}
      />,
    );
    fireEvent.click(screen.getByRole("tab", { name: "skp" }));
    fireEvent.change(screen.getByLabelText("Local SKP path"), {
      target: { value: "fixture.skp" },
    });
    fireEvent.change(screen.getByLabelText("SKP source SHA-256"), {
      target: { value: sha },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Review adapter manifest" }),
    );
    expect(await screen.findByText(/1 tags/)).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", { name: "Apply reviewed SKP import" }),
    );
    expect(replaceProjectUndoable.mock.calls[0][0].skpScene.tags[0].id).toBe(
      "tag-a",
    );
  });

  it("shows extension permissions and host lifecycle boundaries", () => {
    renderWorkspace();
    fireEvent.click(screen.getByRole("tab", { name: "extensions" }));
    expect(screen.getByLabelText("readProject")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Validate & start" }),
    ).toBeTruthy();
    expect(screen.getByText(/no package installed/i)).toBeTruthy();
    expect(
      screen.getByText(/inject an archive decoder and publisher trust store/i),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Verify & review change plan" }),
    ).toBeDisabled();
  });

  it("reviews, installs, and rolls back a verified extension package", async () => {
    const encoder = new TextEncoder();
    const bytes = (value: string) => new Uint8Array([...encoder.encode(value)]);
    const archive = bytes("signed package archive");
    const digest = async (bytes: Uint8Array) =>
      [
        ...new Uint8Array(
          await crypto.subtle.digest(
            "SHA-256",
            new Uint8Array([...bytes]).buffer,
          ),
        ),
      ]
        .map((byte) => byte.toString(16).padStart(2, "0"))
        .join("");
    const manifest = {
      schemaVersion: 1 as const,
      id: "acme.tools",
      version: "1.0.0",
      name: "Acme tools",
      entrypoint: "dist/main.js",
      permissions: ["readProject" as const],
      contributes: { commands: [], panels: [] },
    };
    const script = bytes("self.onmessage = () => {};");
    const decodedFiles: DecodedArchiveFile[] = [
      {
        path: "extension.json",
        bytes: bytes(JSON.stringify(manifest)),
      },
      {
        path: "files.json",
        bytes: bytes(
          JSON.stringify({
            schemaVersion: 1,
            files: [
              {
                path: "dist/main.js",
                size: script.byteLength,
                sha256: await digest(script),
                role: "entrypoint",
              },
            ],
          }),
        ),
      },
      { path: "dist/main.js", bytes: script },
    ];
    const entry: CatalogEntry = {
      extensionId: manifest.id,
      version: manifest.version,
      publisher: "acme.publisher",
      keyId: "acme-key",
      manifest,
      package: {
        size: archive.byteLength,
        sha256: await digest(archive),
        signature: "",
      },
      releaseChannel: "stable",
      minHostVersion: "0.1.0",
      permissions: ["readProject"],
    };
    const signature = await crypto.subtle.sign(
      { name: "ECDSA", hash: "SHA-256" },
      extensionKeys.privateKey,
      new Uint8Array([...packageMetadataPayload(entry)]).buffer,
    );
    entry.package.signature = btoa(
      String.fromCharCode(...new Uint8Array(signature)),
    );
    const trustStore = new PublisherTrustStore();
    trustStore.add({
      keyId: entry.keyId,
      publicKey: extensionKeys.publicKey,
      expiresAt: "2099-01-01T00:00:00.000Z",
      scope: {
        publishers: [entry.publisher],
        extensionIds: [entry.extensionId],
        releaseChannels: [entry.releaseChannel],
      },
    });
    renderWorkspace(undefined, undefined, {
      extensionTrustStore: trustStore,
      extensionArchiveDecoder: () => decodedFiles,
    });
    fireEvent.click(screen.getByRole("tab", { name: "extensions" }));
    fireEvent.change(screen.getByLabelText("Signed catalog JSON"), {
      target: {
        value: JSON.stringify({
          schemaVersion: 1,
          generatedAt: "2026-10-26T00:00:00.000Z",
          publisher: entry.publisher,
          keyId: entry.keyId,
          entries: [entry],
          signature: "catalog-signature-reviewed-out-of-band",
        }),
      },
    });
    fireEvent.change(screen.getByLabelText("Package archive"), {
      target: {
        files: [
          new File([archive], "acme-tools.formai-extension", {
            type: "application/octet-stream",
          }),
        ],
      },
    });
    fireEvent.click(
      screen.getByLabelText("Approve reviewed permission changes"),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Verify & review change plan" }),
    );
    await waitFor(() => {
      const statuses = screen.getAllByRole("status");
      expect(statuses[statuses.length - 1]).toHaveTextContent(
        /ready for review/i,
      );
    });
    expect(screen.getByText("Compatible")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Apply plan" }));
    expect(await screen.findByText(/acme\.tools@1\.0\.0/)).toBeTruthy();
    const rollback = screen.getByRole("button", {
      name: "Rollback last registry change",
    });
    expect(rollback).toBeEnabled();
    fireEvent.click(rollback);
    await waitFor(() =>
      expect(screen.getByText(/^Installed:/).parentElement).toHaveTextContent(
        "Installed: none",
      ),
    );
  });

  it("evaluates revision-bound compliance evidence in the production workflow", () => {
    renderWorkspace();
    fireEvent.click(screen.getByRole("tab", { name: "compliance" }));
    fireEvent.click(screen.getByRole("button", { name: "Run screening" }));
    expect(screen.getAllByText(/Model revision/i).length).toBeGreaterThan(0);
    expect(
      screen.getByRole("button", { name: "Download evidence JSON" }),
    ).toBeTruthy();
    expect(
      screen.getByText(/professional compliance determination/i),
    ).toBeTruthy();
  });
});
