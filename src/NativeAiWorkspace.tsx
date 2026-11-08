import { useMemo, useRef, useState } from "react";
import {
  Archive,
  Download,
  FileSearch,
  GitBranch,
  History,
  Mic,
  Pin,
  RotateCcw,
  Search,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import type { AiCapabilities } from "./DesignAssistantPanel";
import {
  negotiateAiCapability,
  type AiModelDescriptor,
} from "./ai-capability-negotiation";
import {
  buildLocalDocumentContext,
  documentBytesHash,
  type LocalDocumentExtractor,
} from "./ai-document-context";
import type { AiPlan } from "./ai-plan";
import {
  archiveAiSession,
  branchAiSession,
  createAiSession,
  deleteAiSession,
  exportAiSession,
  loadAiSessionArchive,
  saveAiSessionArchive,
  type AiConversationSession,
  type AiSessionArchive,
} from "./ai-native-session";
import {
  applyToolWorkflow,
  checkpointToolWorkflow,
  createToolWorkflow,
  undoToolWorkflow,
  type WorkflowAdapter,
  type WorkflowState,
} from "./ai-tool-workflow";
import {
  retrieveProjectSources,
  type EmbeddingAdapter,
  type ProjectSource,
  type RetrievalHit,
} from "./ai-project-retrieval";
import {
  AiContextSourceManager,
  loadConversationPins,
  saveConversationPins,
  setConversationPinned,
} from "./ai-conversation-management";
import { transcribeLocalVoice, type LocalTranscriber } from "./ai-local-voice";
import { explainCapabilityHealth } from "./ai-capability-health";

export type NativeAiRuntimeBoundaries = {
  documentExtractor?: LocalDocumentExtractor;
  workflowAdapter?: WorkflowAdapter;
  embeddingAdapter?: EmbeddingAdapter;
  transcriber?: LocalTranscriber;
  projectSources?: ProjectSource[];
};
type PendingDocument = {
  name: string;
  mediaType: "image/png" | "image/jpeg" | "application/pdf";
  bytes: Uint8Array;
};
type ReviewedDocument = ReturnType<typeof buildLocalDocumentContext>;
const uniqueId = (prefix: string) =>
  `${prefix}-${globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`}`;

export function NativeAiWorkspace({
  projectId,
  revision,
  capabilities,
  plan,
  runtimeBoundaries = {},
}: {
  projectId: string;
  revision: string;
  capabilities: AiCapabilities | null;
  plan: AiPlan | null;
  runtimeBoundaries?: NativeAiRuntimeBoundaries;
}) {
  const loaded = useMemo(
    () => loadAiSessionArchive(window.localStorage, projectId),
    [projectId],
  );
  const [archive, setArchive] = useState<AiSessionArchive>(loaded.archive);
  const [selected, setSelected] = useState<string | null>(
    () =>
      loaded.archive.sessions[loaded.archive.sessions.length - 1]?.id ?? null,
  );
  const [notice, setNotice] = useState(
    loaded.integrity === "rejected"
      ? "Stored conversation history failed integrity checks and was not loaded."
      : "Local history is integrity checked before use.",
  );
  const [pendingDocument, setPendingDocument] = useState<PendingDocument>();
  const [documentConsent, setDocumentConsent] = useState(false);
  const [reviewedDocument, setReviewedDocument] = useState<ReviewedDocument>();
  const [workflow, setWorkflow] = useState<WorkflowState>();
  const [conversationQuery, setConversationQuery] = useState("");
  const [pinned, setPinned] = useState<string[]>(() => {
    try {
      return loadConversationPins(window.localStorage, projectId);
    } catch {
      return [];
    }
  });
  const [renaming, setRenaming] = useState(false);
  const [contextSources, setContextSources] = useState(() => {
    try {
      return new AiContextSourceManager(
        window.localStorage,
        projectId,
        revision,
      ).list();
    } catch {
      return [];
    }
  });
  const [retrievalQuery, setRetrievalQuery] = useState("");
  const [retrievalHits, setRetrievalHits] = useState<RetrievalHit[]>([]);
  const [voiceConsent, setVoiceConsent] = useState(false);
  const [voiceText, setVoiceText] = useState("");
  const voiceInput = useRef<HTMLInputElement>(null);
  const active = archive.sessions.find(({ id }) => id === selected);
  const visibleSessions = useMemo(() => {
    const terms = conversationQuery
      .toLocaleLowerCase()
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    return archive.sessions
      .filter((session) =>
        terms.every((term) =>
          `${session.title} ${session.messages.map(({ text }) => text).join(" ")}`
            .toLocaleLowerCase()
            .includes(term),
        ),
      )
      .sort(
        (a, b) =>
          Number(pinned.includes(b.id)) - Number(pinned.includes(a.id)) ||
          b.updatedAt.localeCompare(a.updatedAt),
      );
  }, [archive.sessions, conversationQuery, pinned]);
  const models = useMemo<AiModelDescriptor[]>(
    () =>
      (capabilities?.providers ?? []).map((provider, priority) => ({
        providerId: provider.id,
        modelId:
          provider.id === "local"
            ? capabilities?.model.name || "local-model"
            : "configured-model",
        capabilities: provider.supportsImages ? ["text", "vision"] : ["text"],
        local: provider.id === "local",
        enabled: provider.available,
        priority,
      })),
    [capabilities],
  );
  const negotiation = useMemo(
    () =>
      negotiateAiCapability(models, {
        required: ["text"],
        preferred: ["vision"],
        allowExternal: capabilities?.cloudAllowed ?? false,
      }),
    [capabilities?.cloudAllowed, models],
  );
  const capabilityHealth = useMemo(
    () =>
      explainCapabilityHealth(
        {
          capabilityId: "assistant-text",
          health: negotiation.selected ? "healthy" : "unavailable",
          observedAt: "2026-01-01T00:00:00.000Z",
          detail: negotiation.reason,
          fallbackCapabilityId: "manual-review",
        },
        [
          {
            capabilityId: "manual-review",
            health: "healthy",
            observedAt: "2026-01-01T00:00:00.000Z",
            detail:
              "Review and bounded tools remain available without a model.",
          },
        ],
      ),
    [negotiation],
  );

  const persist = (next: AiSessionArchive) => {
    if (!saveAiSessionArchive(window.localStorage, next)) {
      setNotice("Conversation history could not be persisted.");
      return false;
    }
    setArchive(next);
    return true;
  };
  const add = () => {
    const now = new Date().toISOString();
    const session = createAiSession({
      id: uniqueId("session"),
      projectId,
      revision,
      title: `Design review ${archive.sessions.length + 1}`,
      at: now,
    });
    if (persist({ ...archive, sessions: [...archive.sessions, session] })) {
      setSelected(session.id);
      setNotice("Conversation created at the current project revision.");
    }
  };
  const replace = (session: AiConversationSession) => {
    if (
      persist({
        ...archive,
        sessions: archive.sessions.map((item) =>
          item.id === session.id ? session : item,
        ),
      })
    )
      setNotice("Conversation archived and made read-only.");
  };
  const download = () => {
    if (!active) return;
    const url = URL.createObjectURL(
      new Blob([exportAiSession(active)], { type: "application/json" }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = `${active.id}.json`;
    link.click();
    URL.revokeObjectURL(url);
    setNotice("Verified conversation exported as JSON.");
  };
  const selectDocument = async (file?: File) => {
    setReviewedDocument(undefined);
    setDocumentConsent(false);
    if (!file) return setPendingDocument(undefined);
    if (!["image/png", "image/jpeg", "application/pdf"].includes(file.type)) {
      setNotice("Choose a PNG, JPEG, or PDF document.");
      return;
    }
    setPendingDocument({
      name: file.name,
      mediaType: file.type as PendingDocument["mediaType"],
      bytes: new Uint8Array(await file.arrayBuffer()),
    });
    setNotice(
      "Document remains local. Review and grant consent to extract context.",
    );
  };
  const reviewDocument = () => {
    if (!pendingDocument || !runtimeBoundaries.documentExtractor) return;
    const requestId = uniqueId("document");
    try {
      const context = buildLocalDocumentContext({
        requestId,
        mediaType: pendingDocument.mediaType,
        bytes: pendingDocument.bytes,
        sensitivity: "internal",
        consent: {
          granted: true,
          requestId,
          documentSha256: documentBytesHash(pendingDocument.bytes),
          allowSensitivity: "internal",
        },
        extractor: runtimeBoundaries.documentExtractor,
        redactSensitive: true,
      });
      setReviewedDocument(context);
      setNotice("Local extraction complete; review quoted regions before use.");
    } catch (error) {
      setNotice(
        error instanceof Error ? error.message : "Document review failed.",
      );
    }
  };
  const prepareWorkflow = () => {
    if (!plan) return;
    const steps = plan.stages.flatMap((stage) =>
      stage.operations.map((operation, index) => ({
        id: `${stage.id}-${index + 1}`,
        operation,
      })),
    );
    if (!steps.length) return setNotice("The current plan has no operations.");
    try {
      setWorkflow(
        createToolWorkflow({
          id: uniqueId("workflow"),
          projectId,
          revision,
          steps,
          budget: steps.length,
        }),
      );
      setNotice("Workflow prepared. Checkpoint every operation before apply.");
    } catch (error) {
      setNotice(
        error instanceof Error ? error.message : "Workflow preparation failed.",
      );
    }
  };
  const checkpoint = (cancel = false) => {
    if (!workflow) return;
    const controller = new AbortController();
    if (cancel) controller.abort();
    setWorkflow(checkpointToolWorkflow(workflow, revision, controller.signal));
  };
  const apply = () => {
    if (workflow && runtimeBoundaries.workflowAdapter)
      setWorkflow(
        applyToolWorkflow(
          workflow,
          revision,
          runtimeBoundaries.workflowAdapter,
        ),
      );
  };
  const undo = () => {
    if (workflow && runtimeBoundaries.workflowAdapter)
      setWorkflow(
        undoToolWorkflow(
          workflow,
          workflow.revision,
          runtimeBoundaries.workflowAdapter,
        ),
      );
  };
  const rename = () => {
    if (!active) return;
    const title = voiceText.trim();
    if (!title || title.length > 200) {
      setNotice("Enter a conversation name of 1–200 characters.");
      return;
    }
    if (
      persist({
        ...archive,
        sessions: archive.sessions.map((session) =>
          session.id === active.id
            ? { ...session, title, updatedAt: new Date().toISOString() }
            : session,
        ),
      })
    ) {
      setVoiceText("");
      setRenaming(false);
      setNotice("Conversation renamed and integrity checked.");
    }
  };
  const addContextSource = () => {
    if (!reviewedDocument) return;
    try {
      const manager = new AiContextSourceManager(
        window.localStorage,
        projectId,
        revision,
      );
      manager.upsert({
        id: `document-${reviewedDocument.document.sha256.slice(0, 16)}`,
        label: pendingDocument?.name ?? "Reviewed document",
        content: reviewedDocument.documentContext.data
          .map(({ text }) => text)
          .join("\n"),
      });
      setContextSources(manager.list());
      setNotice("Reviewed document added as a revision-bound context source.");
    } catch (error) {
      setNotice(
        error instanceof Error ? error.message : "Context source failed.",
      );
    }
  };
  const searchProject = async () => {
    if (!runtimeBoundaries.embeddingAdapter) return;
    try {
      const sources = [
        ...(runtimeBoundaries.projectSources ?? []),
        ...contextSources.map((source) => ({ ...source })),
      ];
      const result = await retrieveProjectSources(
        {
          binding: { projectId, revision },
          query: retrievalQuery,
          sources,
          topK: 5,
        },
        runtimeBoundaries.embeddingAdapter,
      );
      setRetrievalHits(result.hits);
      setNotice(
        "Hybrid retrieval completed; results are untrusted data with citations.",
      );
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Retrieval failed.");
    }
  };
  const transcribe = async (file?: File) => {
    if (!file || !runtimeBoundaries.transcriber) return;
    try {
      const result = await transcribeLocalVoice(
        {
          audio: new Uint8Array(await file.arrayBuffer()),
          mimeType: file.type,
          consent: voiceConsent,
          requestId: uniqueId("voice"),
          projectId,
          revision,
        },
        runtimeBoundaries.transcriber,
      );
      setRetrievalQuery(result.text);
      setVoiceConsent(false);
      setNotice(
        `Local transcript ready · proof ${result.provenanceHash.slice(0, 10)}`,
      );
    } catch (error) {
      setNotice(
        error instanceof Error ? error.message : "Transcription failed.",
      );
    }
  };

  return (
    <section className="native-ai-workspace" aria-label="Native AI workspace">
      <header>
        <span>
          <ShieldCheck size={13} /> Local control
        </span>
        <strong>Native AI desk</strong>
      </header>
      <section
        className="native-ai-block native-ai-conversations"
        aria-labelledby="native-ai-conversations-title"
      >
        <div className="native-ai-block-heading">
          <span>
            <History size={12} />
            <strong id="native-ai-conversations-title">Conversations</strong>
          </span>
          <button onClick={add}>New</button>
        </div>
        <label className="native-ai-search">
          <Search size={11} aria-hidden="true" />
          <span className="sr-only">Search conversations</span>
          <input
            aria-label="Search conversations"
            placeholder="Search title or messages"
            value={conversationQuery}
            onChange={(event) => setConversationQuery(event.target.value)}
          />
        </label>
        <nav aria-label="AI conversation history">
          {visibleSessions.length === 0 && (
            <small>No matching local conversations.</small>
          )}
          {visibleSessions.map((session) => (
            <button
              aria-pressed={session.id === selected}
              className={session.id === selected ? "active" : ""}
              key={session.id}
              onClick={() => setSelected(session.id)}
            >
              <span>
                {pinned.includes(session.id) ? "◆ " : ""}
                {session.title}
              </span>
              <small>
                {session.status} · {session.revision}
              </small>
            </button>
          ))}
        </nav>
        {active && (
          <div className="native-ai-session-actions">
            <button
              disabled={active.status === "archived"}
              onClick={() => replace(archiveAiSession(active))}
            >
              <Archive size={10} />
              Archive
            </button>
            <button
              onClick={() => {
                const now = new Date().toISOString();
                const next = branchAiSession(active, {
                  id: uniqueId("session"),
                  revision,
                  title: `${active.title} branch`,
                  at: now,
                });
                if (
                  persist({ ...archive, sessions: [...archive.sessions, next] })
                )
                  setSelected(next.id);
              }}
            >
              <GitBranch size={10} />
              Branch
            </button>
            <button
              aria-label={pinned.includes(active.id) ? "Unpin" : "Pin"}
              onClick={() =>
                setPinned((value) => {
                  const next = setConversationPinned(
                    value,
                    active.id,
                    !value.includes(active.id),
                  );
                  saveConversationPins(window.localStorage, projectId, next);
                  return next;
                })
              }
            >
              <Pin size={10} />
              {pinned.includes(active.id) ? "Unpin" : "Pin"}
            </button>
            <button
              onClick={() => {
                setRenaming(true);
                setVoiceText(active.title);
              }}
            >
              Rename
            </button>
            <button onClick={download}>
              <Download size={10} />
              Export
            </button>
            <button
              onClick={() => {
                const next = deleteAiSession(
                  window.localStorage,
                  archive,
                  active.id,
                );
                setArchive(next);
                setSelected(
                  next.sessions[next.sessions.length - 1]?.id ?? null,
                );
                setNotice("Conversation deleted from local storage.");
              }}
            >
              <Trash2 size={10} />
              Delete
            </button>
          </div>
        )}
        {renaming && active && (
          <div className="native-ai-inline-editor">
            <input
              aria-label="Conversation name"
              value={voiceText}
              maxLength={200}
              onChange={(event) => setVoiceText(event.target.value)}
            />
            <button onClick={rename}>Save name</button>
          </div>
        )}
      </section>
      <section
        className="native-ai-block native-ai-capabilities"
        aria-labelledby="native-ai-capabilities-title"
      >
        <div className="native-ai-block-heading">
          <strong id="native-ai-capabilities-title">
            Provider negotiation
          </strong>
          <span
            className={
              negotiation.selected
                ? "native-ai-state-ok"
                : "native-ai-state-warn"
            }
          >
            {negotiation.selected ? "matched" : negotiation.fallback}
          </span>
        </div>
        <p>
          {negotiation.selected
            ? `${negotiation.selected.providerId} / ${negotiation.selected.modelId}`
            : negotiation.reason}
        </p>
        <small>
          Requires text · prefers vision · external providers{" "}
          {capabilities?.cloudAllowed ? "allowed" : "blocked"}
        </small>
        <small>{capabilityHealth.explanation}</small>
        <small>
          Retrieval{" "}
          {runtimeBoundaries.embeddingAdapter
            ? "ready"
            : "keyword/vector runtime not injected"}{" "}
          · voice{" "}
          {runtimeBoundaries.transcriber ? "ready" : "transcriber not injected"}{" "}
          · atomic tools{" "}
          {runtimeBoundaries.workflowAdapter ? "ready" : "adapter not injected"}
        </small>
        <code title={negotiation.digest}>
          proof {negotiation.digest.slice(0, 10)}
        </code>
      </section>
      <section
        className="native-ai-block native-ai-documents"
        aria-labelledby="native-ai-document-title"
      >
        <div className="native-ai-block-heading">
          <span>
            <FileSearch size={12} />
            <strong id="native-ai-document-title">
              Local document context
            </strong>
          </span>
        </div>
        <input
          aria-label="Document for local context"
          type="file"
          accept=".pdf,.png,.jpg,.jpeg"
          onChange={(event) => void selectDocument(event.target.files?.[0])}
        />
        {pendingDocument && (
          <label>
            <input
              type="checkbox"
              checked={documentConsent}
              onChange={(event) => setDocumentConsent(event.target.checked)}
            />{" "}
            Allow local extraction of {pendingDocument.name}
          </label>
        )}
        <button
          disabled={
            !pendingDocument ||
            !documentConsent ||
            !runtimeBoundaries.documentExtractor
          }
          onClick={reviewDocument}
        >
          Review extracted context
        </button>
        {!runtimeBoundaries.documentExtractor && (
          <small>
            No extractor injected. Document bytes cannot leave this boundary.
          </small>
        )}
        {reviewedDocument && (
          <div className="native-ai-document-review">
            <strong>
              {reviewedDocument.documentContext.data.length} quoted regions
            </strong>
            <button onClick={addContextSource}>Add to context sources</button>
            {reviewedDocument.documentContext.data.slice(0, 4).map((region) => (
              <blockquote key={region.id}>
                <span>Page {region.region.page}</span>
                {region.text}
              </blockquote>
            ))}
          </div>
        )}
      </section>
      <section
        className="native-ai-block native-ai-retrieval"
        aria-labelledby="native-ai-retrieval-title"
      >
        <div className="native-ai-block-heading">
          <span>
            <Search size={12} />
            <strong id="native-ai-retrieval-title">Project context</strong>
          </span>
          <span>{contextSources.length} managed</span>
        </div>
        <div className="native-ai-query-row">
          <input
            aria-label="Search project context"
            placeholder="Search project sources"
            value={retrievalQuery}
            onChange={(event) => setRetrievalQuery(event.target.value)}
          />
          <button
            disabled={
              !runtimeBoundaries.embeddingAdapter || !retrievalQuery.trim()
            }
            onClick={() => void searchProject()}
          >
            Retrieve
          </button>
        </div>
        <label className="native-ai-consent">
          <input
            type="checkbox"
            checked={voiceConsent}
            onChange={(event) => setVoiceConsent(event.target.checked)}
          />
          Allow one local transcription
        </label>
        <input
          ref={voiceInput}
          hidden
          type="file"
          accept="audio/*"
          aria-label="Voice note"
          onChange={(event) => void transcribe(event.target.files?.[0])}
        />
        <button
          disabled={!voiceConsent || !runtimeBoundaries.transcriber}
          onClick={() => voiceInput.current?.click()}
        >
          <Mic size={10} /> Transcribe voice note
        </button>
        {!runtimeBoundaries.embeddingAdapter && (
          <small>
            No embedding adapter injected; project retrieval remains disabled.
          </small>
        )}
        {retrievalHits.map((hit) => (
          <blockquote key={hit.sourceId}>
            <span>
              {hit.citation.label} · {hit.citation.revision} ·{" "}
              {hit.citation.contentHash.slice(0, 8)}
            </span>
            {hit.untrustedContent.slice(0, 240)}
          </blockquote>
        ))}
      </section>
      <section
        className="native-ai-block native-ai-checkpoints"
        aria-labelledby="native-ai-workflow-title"
      >
        <div className="native-ai-block-heading">
          <strong id="native-ai-workflow-title">Bounded workflow</strong>
          <span>{workflow?.status ?? "not prepared"}</span>
        </div>
        {workflow ? (
          <>
            <progress
              className="native-ai-progress"
              value={workflow.nextStep}
              max={workflow.steps.length}
              aria-label="Bounded workflow progress"
            >
              {workflow.nextStep} / {workflow.steps.length}
            </progress>
            <small>
              {workflow.nextStep} / {workflow.steps.length} checkpoints ·{" "}
              {workflow.used} / {workflow.budget} budget
            </small>
            <div className="native-ai-workflow-actions">
              <button
                disabled={
                  !["ready", "running"].includes(workflow.status) ||
                  workflow.nextStep >= workflow.steps.length
                }
                onClick={() => checkpoint()}
              >
                Checkpoint next
              </button>
              <button
                disabled={!["ready", "running"].includes(workflow.status)}
                onClick={() => checkpoint(true)}
              >
                Cancel
              </button>
              <button
                disabled={
                  workflow.status !== "running" ||
                  workflow.nextStep !== workflow.steps.length ||
                  !runtimeBoundaries.workflowAdapter
                }
                onClick={apply}
              >
                Apply
              </button>
              <button
                disabled={
                  workflow.status !== "applied" ||
                  !runtimeBoundaries.workflowAdapter
                }
                onClick={undo}
              >
                <RotateCcw size={10} />
                Undo
              </button>
            </div>
          </>
        ) : (
          <button disabled={!plan} onClick={prepareWorkflow}>
            Prepare current plan
          </button>
        )}
        {!runtimeBoundaries.workflowAdapter && (
          <small>
            Apply and undo require an injected atomic workflow adapter.
          </small>
        )}
      </section>
      <output className="native-ai-notice" aria-live="polite">
        {notice}
      </output>
    </section>
  );
}
