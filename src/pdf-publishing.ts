import type { Project } from "./model";
import { createPrintableHtml, type PublicationPackage } from "./publishing";

export const PDF_RENDERER_PROTOCOL = "formai.pdf-renderer/1" as const;
export const PDF_LIMITS = {
  inputBytes: 8 * 1024 * 1024,
  outputBytes: 64 * 1024 * 1024,
  pages: 100,
  timeoutMs: 120_000,
} as const;

export type PdfVerificationStatus =
  "unverified" | "basic-validated" | "externally-certified";
export type PdfStandardsIntent = "none" | "PDF/A-1b" | "PDF/A-2b" | "PDF/A-3b";

export type PdfRenderPackage = {
  schemaVersion: 1;
  protocol: typeof PDF_RENDERER_PROTOCOL;
  manifestHashSha256: string;
  project: { id: string; revision: string };
  input: { format: "printable-html"; html: string; byteLength: number };
  output: {
    pageCount: number;
    widthMm: number;
    heightMm: number;
    standardsIntent: PdfStandardsIntent;
    maxBytes: number;
  };
  provenance: {
    deterministicPackage: true;
    generator: "FORM AI Studio";
    certificationClaimed: false;
  };
};

export type PdfAdapterOutput = {
  protocol: typeof PDF_RENDERER_PROTOCOL;
  manifestHashSha256: string;
  projectRevision: string;
  bytes: Uint8Array;
  pageCount: number;
  widthMm: number;
  heightMm: number;
  renderer: { id: string; version: string; licensed: boolean };
  diagnostics: string[];
  externalCertification?: {
    validator: string;
    standard: string;
    reportId: string;
  };
  cleanup?: () => void | Promise<void>;
};

export interface PdfRendererAdapter {
  readonly route: "bundled-browser-print" | "external-process";
  render(
    request: PdfRenderPackage,
    signal: AbortSignal,
  ): Promise<PdfAdapterOutput | { kind: "user-print-flow" }>;
}

export type PdfRenderResult =
  | {
      kind: "user-print-flow";
      html: string;
      manifestHashSha256: string;
      verificationStatus: "unverified";
      diagnostics: string[];
    }
  | {
      kind: "pdf";
      bytes: Uint8Array;
      sha256: string;
      verificationStatus: PdfVerificationStatus;
      metadata: {
        manifestHashSha256: string;
        projectRevision: string;
        pageCount: number;
        dimensionsMm: { width: number; height: number };
        standardsIntent: PdfStandardsIntent;
        standardsComplianceClaimed: false;
        renderer: PdfAdapterOutput["renderer"];
        certification?: PdfAdapterOutput["externalCertification"];
      };
      diagnostics: string[];
    };

const encoder = new TextEncoder();
const decoder = new TextDecoder("latin1");
const ownedBuffer = (bytes: Uint8Array) =>
  bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength,
  ) as ArrayBuffer;
const hex = (bytes: Uint8Array) =>
  [...bytes].map((value) => value.toString(16).padStart(2, "0")).join("");
const sha256Bytes = async (bytes: Uint8Array) =>
  hex(
    new Uint8Array(await crypto.subtle.digest("SHA-256", ownedBuffer(bytes))),
  );

export async function createPdfRenderPackage(
  publication: PublicationPackage,
  standardsIntent: PdfStandardsIntent = "none",
): Promise<PdfRenderPackage> {
  const html = createPrintableHtml(publication);
  const byteLength = encoder.encode(html).byteLength;
  if (byteLength > PDF_LIMITS.inputBytes)
    throw new Error("PDF render input exceeds the bounded input size");
  if (
    !publication.sheets.length ||
    publication.sheets.length > PDF_LIMITS.pages
  )
    throw new Error("PDF render page count exceeds bounds");
  return {
    schemaVersion: 1,
    protocol: PDF_RENDERER_PROTOCOL,
    manifestHashSha256: publication.integrity.packageChecksumSha256,
    project: {
      id: publication.project.id,
      revision: publication.project.revision,
    },
    input: { format: "printable-html", html, byteLength },
    output: {
      pageCount: publication.sheets.length,
      widthMm: publication.profile.paper.widthMm,
      heightMm: publication.profile.paper.heightMm,
      standardsIntent,
      maxBytes: PDF_LIMITS.outputBytes,
    },
    provenance: {
      deterministicPackage: true,
      generator: "FORM AI Studio",
      certificationClaimed: false,
    },
  };
}

export function validatePdfBytes(bytes: Uint8Array): {
  version: string;
  pageCount: number;
} {
  if (!bytes.byteLength)
    throw new Error("PDF renderer returned an empty output");
  if (bytes.byteLength > PDF_LIMITS.outputBytes)
    throw new Error("PDF renderer output exceeds the bounded output size");
  const text = decoder.decode(bytes);
  const header = /^%PDF-(1\.[0-7]|2\.0)(?:\r?\n|\r)/.exec(text);
  if (!header) throw new Error("PDF output has invalid magic or version");
  if (!/%%EOF[\t \r\n]*$/.test(text))
    throw new Error("PDF output is truncated or has trailing polyglot content");
  if (!/\bstartxref\s+\d+\s+%%EOF[\t \r\n]*$/.test(text))
    throw new Error("PDF output has no valid trailer marker");
  const pageCount = (text.match(/\/Type\s*\/Page(?!s)\b/g) ?? []).length;
  if (!pageCount || pageCount > PDF_LIMITS.pages)
    throw new Error("PDF output page count is invalid");
  return { version: header[1], pageCount };
}

export const browserPrintAdapter: PdfRendererAdapter = {
  route: "bundled-browser-print",
  async render(_request, signal) {
    if (signal.aborted)
      throw new DOMException("PDF render cancelled", "AbortError");
    return { kind: "user-print-flow" };
  },
};

export async function renderPdfPackage(
  request: PdfRenderPackage,
  currentProject: Pick<Project, "id" | "updatedAt">,
  adapter: PdfRendererAdapter = browserPrintAdapter,
  options: { timeoutMs?: number; signal?: AbortSignal } = {},
): Promise<PdfRenderResult> {
  if (request.protocol !== PDF_RENDERER_PROTOCOL || request.schemaVersion !== 1)
    throw new Error("PDF render package protocol is incompatible");
  const actualInputBytes = encoder.encode(request.input.html).byteLength;
  if (
    request.input.format !== "printable-html" ||
    request.input.byteLength !== actualInputBytes ||
    actualInputBytes > PDF_LIMITS.inputBytes ||
    request.output.maxBytes !== PDF_LIMITS.outputBytes ||
    request.output.pageCount < 1 ||
    request.output.pageCount > PDF_LIMITS.pages ||
    !/^[a-f0-9]{64}$/.test(request.manifestHashSha256)
  )
    throw new Error(
      "PDF render package bounds or integrity metadata are invalid",
    );
  if (
    currentProject.id !== request.project.id ||
    currentProject.updatedAt !== request.project.revision
  )
    throw new Error("PDF render rejected a stale project revision");
  const timeoutMs = Math.min(
    Math.max(options.timeoutMs ?? PDF_LIMITS.timeoutMs, 1),
    PDF_LIMITS.timeoutMs,
  );
  const controller = new AbortController();
  const cancel = () =>
    controller.abort(
      options.signal?.reason ??
        new DOMException("PDF render cancelled", "AbortError"),
    );
  options.signal?.addEventListener("abort", cancel, { once: true });
  const timer = setTimeout(
    () =>
      controller.abort(
        new DOMException("PDF render timed out", "TimeoutError"),
      ),
    timeoutMs,
  );
  let output: PdfAdapterOutput | { kind: "user-print-flow" } | undefined;
  try {
    const aborted = new Promise<never>((_resolve, reject) => {
      if (controller.signal.aborted) reject(controller.signal.reason);
      else
        controller.signal.addEventListener(
          "abort",
          () => reject(controller.signal.reason),
          { once: true },
        );
    });
    output = await Promise.race([
      adapter.render(request, controller.signal),
      aborted,
    ]);
    if (controller.signal.aborted) throw controller.signal.reason;
    if (
      currentProject.id !== request.project.id ||
      currentProject.updatedAt !== request.project.revision
    )
      throw new Error("PDF render rejected a stale project revision");
    if ("kind" in output) {
      return {
        kind: "user-print-flow",
        html: request.input.html,
        manifestHashSha256: request.manifestHashSha256,
        verificationStatus: "unverified",
        diagnostics: [
          "Browser API does not expose safe PDF bytes; use the explicit Print → Save as PDF flow.",
        ],
      };
    }
    if (output.protocol !== PDF_RENDERER_PROTOCOL)
      throw new Error("PDF adapter protocol is incompatible");
    if (output.manifestHashSha256 !== request.manifestHashSha256)
      throw new Error("PDF adapter returned the wrong manifest hash");
    if (output.projectRevision !== request.project.revision)
      throw new Error("PDF adapter returned a stale project revision");
    if (output.pageCount !== request.output.pageCount)
      throw new Error("PDF adapter returned the wrong page count");
    if (
      output.widthMm !== request.output.widthMm ||
      output.heightMm !== request.output.heightMm
    )
      throw new Error("PDF adapter returned the wrong page dimensions");
    const basic = validatePdfBytes(output.bytes);
    if (basic.pageCount !== request.output.pageCount)
      throw new Error("PDF content page count does not match the manifest");
    const certification = output.externalCertification;
    const externallyCertified =
      Boolean(certification) && adapter.route === "external-process";
    return {
      kind: "pdf",
      bytes: output.bytes,
      sha256: await sha256Bytes(output.bytes),
      verificationStatus: externallyCertified
        ? "externally-certified"
        : "basic-validated",
      metadata: {
        manifestHashSha256: request.manifestHashSha256,
        projectRevision: request.project.revision,
        pageCount: basic.pageCount,
        dimensionsMm: {
          width: request.output.widthMm,
          height: request.output.heightMm,
        },
        standardsIntent: request.output.standardsIntent,
        standardsComplianceClaimed: false,
        renderer: output.renderer,
        ...(certification ? { certification } : {}),
      },
      diagnostics: [
        ...output.diagnostics,
        `Basic PDF ${basic.version} structure validated; standards intent is not a compliance claim.`,
      ],
    };
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", cancel);
    if (output && !("kind" in output)) await output.cleanup?.();
  }
}
