// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AiPlan } from "./ai-plan";
import { NativeAiWorkspace } from "./NativeAiWorkspace";

const capabilities = {
  activeProvider: "local" as const,
  cloudAllowed: false,
  openaiDestinationOrigin: "https://api.openai.com",
  openaiDestinationHost: "api.openai.com",
  model: {
    name: "Local model",
    installed: true,
    bytes: 1,
    sha256: "a".repeat(64),
    source: "fixture",
    license: "test",
    custom: false,
  },
  providers: [
    {
      id: "local" as const,
      available: true,
      credentialConfigured: false,
      supportsImages: true,
      message: "Ready",
    },
    {
      id: "anthropic" as const,
      available: true,
      credentialConfigured: true,
      supportsImages: true,
      message: "Ready",
    },
  ],
};

const plan: AiPlan = {
  schemaVersion: 1,
  id: "plan-1",
  projectId: "project-1",
  baseRevision: "revision-1",
  currentRevision: "revision-1",
  goal: "Review",
  constraints: [],
  assumptions: [],
  evidenceIds: [],
  status: "active",
  audit: [],
  stages: [
    {
      id: "stage-1",
      title: "Walls",
      rationale: "Review",
      assumptions: [],
      evidenceIds: [],
      dependencies: [],
      expectedEntityTypes: ["wall"],
      expectedToolTypes: ["create_wall"],
      risk: "low",
      confidence: 1,
      verificationCriteria: [],
      status: "approved",
      operations: [
        {
          schemaVersion: 1,
          type: "create_wall",
          start: [0, 0, 0],
          end: [1, 0, 0],
        },
      ],
    },
  ],
};

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal("URL", {
    createObjectURL: vi.fn(() => "blob:test"),
    revokeObjectURL: vi.fn(),
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const renderWorkspace = (runtimeBoundaries = {}) =>
  render(
    <NativeAiWorkspace
      projectId="project-1"
      revision="revision-1"
      capabilities={capabilities}
      plan={plan}
      runtimeBoundaries={runtimeBoundaries}
    />,
  );

describe("NativeAiWorkspace", () => {
  it("creates, selects, branches, archives, exports and deletes bounded conversations", () => {
    renderWorkspace();
    fireEvent.click(screen.getByRole("button", { name: "New" }));
    expect(
      screen.getByRole("button", { name: /Design review 1/ }),
    ).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: /Branch/ }));
    expect(
      screen.getAllByRole("button", { name: /Design review 1/ }),
    ).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: /Archive/ }));
    expect(screen.getByRole("button", { name: /Archive/ })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: /Export/ }));
    expect(URL.createObjectURL).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: /Delete/ }));
    expect(
      screen.getAllByRole("button", { name: /Design review 1/ }),
    ).toHaveLength(1);
  });

  it("shows policy-bound provider negotiation and reviews only injected local extraction", async () => {
    const extractor = vi.fn(() => [
      {
        text: "Contact a@b.com token=secret",
        region: { page: 2, x: 1, y: 1, width: 10, height: 5 },
      },
    ]);
    renderWorkspace({ documentExtractor: extractor });
    expect(screen.getByText("local / Local model")).toBeInTheDocument();
    expect(screen.getByText(/external providers blocked/i)).toBeInTheDocument();
    const file = new File([new Uint8Array([1, 2, 3])], "brief.pdf", {
      type: "application/pdf",
    });
    fireEvent.change(screen.getByLabelText("Document for local context"), {
      target: { files: [file] },
    });
    await screen.findByText(/Allow local extraction of brief.pdf/);
    fireEvent.click(
      screen.getByRole("checkbox", {
        name: /Allow local extraction of brief.pdf/,
      }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Review extracted context" }),
    );
    expect(extractor).toHaveBeenCalledOnce();
    expect(screen.getByText("Page 2")).toBeInTheDocument();
    expect(screen.getByText(/\[REDACTED\]/)).toBeInTheDocument();
  });

  it("checkpoints, applies and undoes a multi-step workflow through the injected adapter", async () => {
    const adapter = {
      apply: vi.fn(() => ({
        revision: "revision-2",
        receipt: { id: "receipt" },
      })),
      undo: vi.fn(() => ({ revision: "revision-3" })),
    };
    renderWorkspace({ workflowAdapter: adapter });
    fireEvent.click(
      screen.getByRole("button", { name: "Prepare current plan" }),
    );
    expect(screen.getByText("ready")).toBeInTheDocument();
    expect(
      screen.getByRole("progressbar", { name: "Bounded workflow progress" }),
    ).toHaveAttribute("value", "0");
    fireEvent.click(screen.getByRole("button", { name: "Checkpoint next" }));
    await waitFor(() =>
      expect(screen.getByText("running")).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(screen.getByText("applied")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Undo/ }));
    expect(screen.getByText("undone")).toBeInTheDocument();
    expect(adapter.apply).toHaveBeenCalledOnce();
    expect(adapter.undo).toHaveBeenCalledOnce();
  });

  it("searches, pins, renames, retrieves cited project context, and gates local voice", async () => {
    const embeddingAdapter = vi.fn(async ({ text }: { text: string }) =>
      text.includes("wall") ? [1, 0] : [0, 1],
    );
    const transcriber = vi.fn(async () => ({
      text: "wall fire rating",
      durationSeconds: 2,
    }));
    const source = {
      id: "wall-spec",
      projectId: "project-1",
      revision: "revision-1",
      content: "wall fire rating specification",
      contentHash: "",
      embedding: [1, 0],
      label: "Wall specification",
    };
    const { sha256CanonicalSync } = await import("./deterministic-hash");
    source.contentHash = sha256CanonicalSync(source.content);
    renderWorkspace({
      embeddingAdapter,
      transcriber,
      projectSources: [source],
    });
    fireEvent.click(screen.getByRole("button", { name: "New" }));
    fireEvent.click(screen.getByRole("button", { name: "Pin" }));
    expect(screen.getByRole("button", { name: "Unpin" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Rename" }));
    fireEvent.change(screen.getByLabelText("Conversation name"), {
      target: { value: "Envelope decisions" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save name" }));
    expect(
      screen.getByRole("button", { name: /Envelope decisions/ }),
    ).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Search conversations"), {
      target: { value: "missing" },
    });
    expect(
      screen.getByText("No matching local conversations."),
    ).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Search project context"), {
      target: { value: "wall" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Retrieve" }));
    expect(await screen.findByText(/Wall specification/)).toBeInTheDocument();
    const voiceButton = screen.getByRole("button", {
      name: /Transcribe voice note/,
    });
    expect(voiceButton).toBeDisabled();
    fireEvent.click(screen.getByLabelText("Allow one local transcription"));
    expect(voiceButton).toBeEnabled();
  });

  it("cancels before apply and keeps mutation controls disabled without injected runtimes", () => {
    renderWorkspace();
    expect(
      screen.getByRole("button", { name: "Review extracted context" }),
    ).toBeDisabled();
    fireEvent.click(
      screen.getByRole("button", { name: "Prepare current plan" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByText("cancelled")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Apply" })).toBeDisabled();
  });
});
