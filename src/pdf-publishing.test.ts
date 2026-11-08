import { describe, expect, it, vi } from "vitest";
import { createEmptyProject } from "./model";
import { createPublicationPackage } from "./publishing";
import {
  createPdfRenderPackage,
  PDF_LIMITS,
  PDF_RENDERER_PROTOCOL,
  renderPdfPackage,
  type PdfAdapterOutput,
  type PdfRendererAdapter,
} from "./pdf-publishing";

const fixture = async () => {
  const project = createEmptyProject("PDF test");
  project.updatedAt = "revision-1";
  project.publishing.profiles[0].metadata = {
    projectNumber: "P-1",
    client: "Client",
    author: "Author",
  };
  const sheet = project.sheets[0];
  sheet.revision = "01";
  sheet.revisions = [
    {
      id: "revision",
      code: "01",
      description: "Issue",
      issuedAt: "2026-10-26T00:00:00.000Z",
    },
  ];
  sheet.views[0].locked = true;
  const publication = await createPublicationPackage(project, [sheet.id]);
  return {
    project,
    request: await createPdfRenderPackage(publication, "PDF/A-2b"),
  };
};

const pdf = (pages = 1, suffix = "") =>
  new TextEncoder().encode(
    `%PDF-1.7\n${Array.from({ length: pages }, () => "1 0 obj<</Type /Page>>endobj").join("\n")}\nstartxref\n0\n%%EOF\n${suffix}`,
  );

const adapter = (
  overrides: Partial<PdfAdapterOutput> = {},
): PdfRendererAdapter => ({
  route: "external-process",
  async render(request) {
    return {
      protocol: PDF_RENDERER_PROTOCOL,
      manifestHashSha256: request.manifestHashSha256,
      projectRevision: request.project.revision,
      bytes: pdf(request.output.pageCount),
      pageCount: request.output.pageCount,
      widthMm: request.output.widthMm,
      heightMm: request.output.heightMm,
      renderer: { id: "fake", version: "1.0", licensed: false },
      diagnostics: ["fake renderer"],
      ...overrides,
    };
  },
});

describe("deterministic PDF publishing", () => {
  it("validates a basic PDF and binds manifest, dimensions, hash, intent, and provenance", async () => {
    const { project, request } = await fixture();
    const result = await renderPdfPackage(request, project, adapter());
    expect(result.kind).toBe("pdf");
    if (result.kind !== "pdf") return;
    expect(result.verificationStatus).toBe("basic-validated");
    expect(result.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(result.metadata).toMatchObject({
      manifestHashSha256: request.manifestHashSha256,
      pageCount: 1,
      dimensionsMm: { width: 420, height: 297 },
      standardsIntent: "PDF/A-2b",
      standardsComplianceClaimed: false,
    });
  });

  it.each([
    ["bad magic", new TextEncoder().encode("not-pdf\nstartxref\n0\n%%EOF\n")],
    [
      "truncated",
      new TextEncoder().encode("%PDF-1.7\n1 0 obj<</Type /Page>>endobj"),
    ],
    ["polyglot", pdf(1, "<script>bad</script>")],
  ])("rejects malformed %s output", async (_label, bytes) => {
    const { project, request } = await fixture();
    await expect(
      renderPdfPackage(request, project, adapter({ bytes })),
    ).rejects.toThrow();
  });

  it("rejects oversized output before parsing", async () => {
    const { project, request } = await fixture();
    await expect(
      renderPdfPackage(
        request,
        project,
        adapter({ bytes: new Uint8Array(PDF_LIMITS.outputBytes + 1) }),
      ),
    ).rejects.toThrow(/output size/);
  });

  it("rejects wrong manifest hash, declared pages, content pages, and dimensions", async () => {
    const { project, request } = await fixture();
    await expect(
      renderPdfPackage(
        request,
        project,
        adapter({ manifestHashSha256: "0".repeat(64) }),
      ),
    ).rejects.toThrow(/manifest hash/);
    await expect(
      renderPdfPackage(request, project, adapter({ pageCount: 2 })),
    ).rejects.toThrow(/page count/);
    await expect(
      renderPdfPackage(request, project, adapter({ bytes: pdf(2) })),
    ).rejects.toThrow(/content page count/);
    await expect(
      renderPdfPackage(request, project, adapter({ widthMm: 1 })),
    ).rejects.toThrow(/dimensions/);
  });

  it("rejects stale projects before rendering", async () => {
    const { project, request } = await fixture();
    const render = vi.fn();
    await expect(
      renderPdfPackage(
        request,
        { ...project, updatedAt: "revision-2" },
        { route: "external-process", render },
      ),
    ).rejects.toThrow(/stale/);
    expect(render).not.toHaveBeenCalled();
  });

  it("enforces timeout and caller cancellation", async () => {
    const { project, request } = await fixture();
    const pending: PdfRendererAdapter = {
      route: "external-process",
      render: () => new Promise(() => {}),
    };
    await expect(
      renderPdfPackage(request, project, pending, { timeoutMs: 5 }),
    ).rejects.toMatchObject({ name: "TimeoutError" });
    const controller = new AbortController();
    const promise = renderPdfPackage(request, project, pending, {
      signal: controller.signal,
    });
    controller.abort(new DOMException("cancelled", "AbortError"));
    await expect(promise).rejects.toMatchObject({ name: "AbortError" });
  });

  it("preserves explicit browser print fallback without claiming generated bytes", async () => {
    const { project, request } = await fixture();
    const result = await renderPdfPackage(request, project);
    expect(result).toMatchObject({
      kind: "user-print-flow",
      verificationStatus: "unverified",
    });
    expect(result.kind === "user-print-flow" && result.html).toContain(
      "<!doctype html>",
    );
  });

  it("runs adapter cleanup on success and validation failure", async () => {
    const { project, request } = await fixture();
    const successCleanup = vi.fn();
    await renderPdfPackage(
      request,
      project,
      adapter({ cleanup: successCleanup }),
    );
    expect(successCleanup).toHaveBeenCalledOnce();
    const failureCleanup = vi.fn();
    await expect(
      renderPdfPackage(
        request,
        project,
        adapter({ bytes: new Uint8Array(), cleanup: failureCleanup }),
      ),
    ).rejects.toThrow();
    expect(failureCleanup).toHaveBeenCalledOnce();
  });

  it("only reports external certification when an external adapter supplies formal evidence", async () => {
    const { project, request } = await fixture();
    const result = await renderPdfPackage(
      request,
      project,
      adapter({
        renderer: { id: "qualified-provider", version: "2.0", licensed: true },
        externalCertification: {
          validator: "Qualified validator",
          standard: "PDF/A-2b",
          reportId: "report-1",
        },
      }),
    );
    expect(result.kind === "pdf" && result.verificationStatus).toBe(
      "externally-certified",
    );
  });
});
