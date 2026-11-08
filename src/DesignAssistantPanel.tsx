import { useState } from "react";
import {
  ImagePlus,
  Settings2,
  Sparkles,
  Trash2,
  WandSparkles,
} from "lucide-react";
import type { AiContextDisclosure, AiContextScope } from "./ai-context";
import type { AiImageAttachment, AiImagePurpose } from "./ai-images";
import type { ProposalImpact } from "./ai-proposal";
import type { AiPlan } from "./ai-plan";
import type { DesignReviewResult } from "./design-review";
import type { ModelTransaction } from "./model-command";
import type { AiAuditDashboard } from "./ai-governance";
import { AiAuditDashboardView } from "./AiAuditDashboard";
import {
  NativeAiWorkspace,
  type NativeAiRuntimeBoundaries,
} from "./NativeAiWorkspace";

export type AiProviderId = "local" | "openai_compatible" | "anthropic";

export type AiSettings = {
  schemaVersion: 1;
  provider: AiProviderId;
  contextScope: AiContextScope;
  openaiModel: string;
  openaiBaseUrl: string;
  anthropicModel: string;
};

export type AiCapabilities = {
  activeProvider: AiProviderId;
  cloudAllowed: boolean;
  openaiDestinationOrigin?: string;
  openaiDestinationHost?: string;
  model: {
    name: string;
    installed: boolean;
    bytes: number;
    sha256: string;
    source: string;
    license: string;
    custom: boolean;
  };
  providers: Array<{
    id: AiProviderId;
    available: boolean;
    credentialConfigured: boolean;
    supportsImages: boolean;
    message: string;
  }>;
};

const normalizedOpenAiDestination = (value: string) => {
  try {
    const url = new URL(value);
    return { origin: url.origin, host: url.hostname.toLowerCase() };
  } catch {
    return null;
  }
};

export const openAiEndpointRequiresConsent = (value: string) => {
  const destination = normalizedOpenAiDestination(value);
  if (!destination) return true;
  return !(
    destination.host === "api.openai.com" ||
    destination.host === "localhost" ||
    destination.host === "127.0.0.1" ||
    destination.host === "[::1]"
  );
};

export const AI_PROVIDER_LABELS: Record<AiProviderId, string> = {
  local: "Local llama.cpp",
  openai_compatible: "OpenAI compatible",
  anthropic: "Anthropic",
};

type DesignAssistantPanelProps = {
  settings: AiSettings;
  capabilities: AiCapabilities | null;
  message: string;
  configOpen: boolean;
  credential: string;
  modelLicenseAccepted: boolean;
  modelBusy: boolean;
  running: boolean;
  available: boolean;
  prompt: string;
  proposal: ModelTransaction | null;
  impact: ProposalImpact | null;
  designReview: DesignReviewResult | null;
  plan: AiPlan | null;
  disclosure: AiContextDisclosure;
  images: AiImageAttachment[];
  imagePurpose: AiImagePurpose;
  imageStatus: string;
  externalImageConsent: boolean;
  auditDashboard?: AiAuditDashboard;
  auditIntegrity?: "verified" | "empty" | "rejected";
  auditAllRevisions?: boolean;
  projectId: string;
  projectRevision: string;
  nativeAiRuntimeBoundaries?: NativeAiRuntimeBoundaries;
  onAuditAllRevisionsChange?: (value: boolean) => void;
  onImagePurposeChange: (purpose: AiImagePurpose) => void;
  onAddImages: (files: FileList) => void;
  onRemoveImage: (id: string) => void;
  onExternalImageConsentChange: (consent: boolean) => void;
  onToggleConfig: () => void;
  onSettingsChange: (settings: AiSettings) => void;
  onPersistSettings: (settings: AiSettings) => Promise<void>;
  onError: (error: unknown) => void;
  onCredentialChange: (credential: string) => void;
  onSaveCredential: () => void;
  onDeleteCredential: () => void;
  onLicenseAcceptedChange: (accepted: boolean) => void;
  onInstallModel: () => void;
  onImportModel: () => void;
  onRemoveModel: () => void;
  onPromptChange: (prompt: string) => void;
  onRequestProposal: () => void;
  onCancelRequest: () => void;
  onConfirmProposal: () => void;
  onDiscardProposal: () => void;
  onRunDesignReview: () => void;
  onExportDesignReview: () => void;
  onProposeFinding: (findingId: string) => void;
  onCreatePlan: () => void;
  onApprovePlanStage: (stageId: string) => void;
  onProposePlanStage: (stageId: string) => void;
  onCancelPlan: () => void;
};

export function DesignAssistantPanel({
  settings,
  capabilities,
  message,
  configOpen,
  credential,
  modelLicenseAccepted,
  modelBusy,
  running,
  available,
  prompt,
  proposal,
  impact,
  designReview,
  plan,
  disclosure,
  images,
  imagePurpose,
  imageStatus,
  externalImageConsent,
  auditDashboard,
  auditIntegrity,
  auditAllRevisions,
  projectId,
  projectRevision,
  nativeAiRuntimeBoundaries,
  onAuditAllRevisionsChange,
  onImagePurposeChange,
  onAddImages,
  onRemoveImage,
  onExternalImageConsentChange,
  onToggleConfig,
  onSettingsChange,
  onPersistSettings,
  onError,
  onCredentialChange,
  onSaveCredential,
  onDeleteCredential,
  onLicenseAcceptedChange,
  onInstallModel,
  onImportModel,
  onRemoveModel,
  onPromptChange,
  onRequestProposal,
  onCancelRequest,
  onConfirmProposal,
  onDiscardProposal,
  onRunDesignReview,
  onExportDesignReview,
  onProposeFinding,
  onCreatePlan,
  onApprovePlanStage,
  onProposePlanStage,
  onCancelPlan,
}: DesignAssistantPanelProps) {
  const activeCapability = capabilities?.providers.find(
    (provider) => provider.id === settings.provider,
  );
  const [acknowledgedOrigin, setAcknowledgedOrigin] = useState<string | null>(
    null,
  );
  const editedDestination = normalizedOpenAiDestination(settings.openaiBaseUrl);
  const requiresEndpointConsent =
    settings.provider === "openai_compatible" &&
    openAiEndpointRequiresConsent(settings.openaiBaseUrl);
  const endpointAcknowledged =
    !requiresEndpointConsent ||
    editedDestination?.origin === acknowledgedOrigin;
  const disclosedOrigin =
    editedDestination?.origin ??
    capabilities?.openaiDestinationOrigin ??
    "Invalid destination";
  const disclosedHost =
    editedDestination?.host ??
    capabilities?.openaiDestinationHost ??
    "unknown host";
  const persist = (next: AiSettings) => {
    if (
      next.provider === "openai_compatible" &&
      openAiEndpointRequiresConsent(next.openaiBaseUrl) &&
      normalizedOpenAiDestination(next.openaiBaseUrl)?.origin !==
        acknowledgedOrigin
    ) {
      onError(
        new Error(
          "Acknowledge the non-default AI destination before saving it.",
        ),
      );
      return;
    }
    void onPersistSettings(next).catch(onError);
  };

  return (
    <div className="ai-panel">
      <div className="ai-heading">
        <WandSparkles size={16} />
        <strong>Design assistant</strong>
        <span>{AI_PROVIDER_LABELS[settings.provider]}</span>
        <button
          className="ai-config-toggle"
          onClick={onToggleConfig}
          title="Configure AI provider"
        >
          <Settings2 size={13} />
        </button>
      </div>
      <p title={message}>
        AI proposes validated commands; you confirm before execution.
      </p>
      <NativeAiWorkspace
        projectId={projectId}
        revision={projectRevision}
        capabilities={capabilities}
        plan={plan}
        runtimeBoundaries={nativeAiRuntimeBoundaries}
      />
      <details className="ai-tool-help">
        <summary>Supported proposal tools</summary>
        <small>
          Walls, slabs, roofs, hosted doors/windows, columns, beams, dimensions,
          notes, room tags, bounded property edits, materials, moves, and
          deletes. Example: “Add concrete columns on this level” or “Dimension
          the selected wall and add a review note.” Unsupported code and direct
          mutation are rejected.
        </small>
      </details>
      {configOpen && (
        <div className="ai-config">
          <label>
            Provider
            <select
              value={settings.provider}
              disabled={running}
              onChange={(event) =>
                persist({
                  ...settings,
                  provider: event.target.value as AiProviderId,
                })
              }
            >
              <option value="local">Local llama.cpp</option>
              {capabilities?.cloudAllowed !== false && (
                <>
                  <option value="openai_compatible">OpenAI compatible</option>
                  <option value="anthropic">Anthropic</option>
                </>
              )}
            </select>
          </label>
          <label>
            Context sent
            <select
              value={settings.contextScope}
              disabled={running}
              onChange={(event) =>
                persist({
                  ...settings,
                  contextScope: event.target.value as AiContextScope,
                })
              }
            >
              <option value="selected">Selected objects</option>
              <option value="active_level">Current level</option>
              <option value="summary">Sanitized summary</option>
              <option value="whole_project">Entire project</option>
            </select>
          </label>
          {settings.provider === "openai_compatible" && (
            <>
              <label>
                Model
                <input
                  value={settings.openaiModel}
                  onChange={(event) =>
                    onSettingsChange({
                      ...settings,
                      openaiModel: event.target.value,
                    })
                  }
                  onBlur={() => persist(settings)}
                />
              </label>
              <label>
                Base URL
                <input
                  value={settings.openaiBaseUrl}
                  onChange={(event) =>
                    onSettingsChange({
                      ...settings,
                      openaiBaseUrl: event.target.value,
                    })
                  }
                  onBlur={() => persist(settings)}
                />
              </label>
              <div className="ai-endpoint-disclosure">
                <strong>AI request destination</strong>
                <span>{disclosedOrigin}</span>
                <small>Host: {disclosedHost}</small>
                {requiresEndpointConsent && (
                  <label>
                    <input
                      type="checkbox"
                      checked={endpointAcknowledged}
                      onChange={(event) =>
                        setAcknowledgedOrigin(
                          event.target.checked
                            ? (editedDestination?.origin ?? null)
                            : null,
                        )
                      }
                    />
                    I understand project context and prompts will be sent to
                    this non-default host
                  </label>
                )}
              </div>
            </>
          )}
          {settings.provider === "anthropic" && (
            <label>
              Model
              <input
                value={settings.anthropicModel}
                onChange={(event) =>
                  onSettingsChange({
                    ...settings,
                    anthropicModel: event.target.value,
                  })
                }
                onBlur={() => persist(settings)}
              />
            </label>
          )}
          {settings.provider === "local" && capabilities?.model && (
            <div className="ai-model-manager">
              <strong>{capabilities.model.name}</strong>
              <small>
                {(capabilities.model.bytes / 1024 ** 3).toFixed(2)} GiB ·{" "}
                {capabilities.model.license} · SHA-256 verified
              </small>
              {capabilities.model.custom ? (
                <small>Managed by FORMAI_AI_MODEL.</small>
              ) : capabilities.model.installed ? (
                <button disabled={modelBusy} onClick={onRemoveModel}>
                  Remove model
                </button>
              ) : (
                <>
                  <label className="ai-model-license">
                    <input
                      type="checkbox"
                      checked={modelLicenseAccepted}
                      onChange={(event) =>
                        onLicenseAcceptedChange(event.target.checked)
                      }
                    />
                    I accept the Apache-2.0 model license
                  </label>
                  <div className="ai-model-actions">
                    <button
                      disabled={!modelLicenseAccepted || modelBusy}
                      onClick={onInstallModel}
                    >
                      {modelBusy ? "Working…" : "Download model"}
                    </button>
                    <button
                      disabled={!modelLicenseAccepted || modelBusy}
                      onClick={onImportModel}
                    >
                      Import offline file
                    </button>
                  </div>
                </>
              )}
            </div>
          )}
          {settings.provider !== "local" && (
            <div className="ai-credential">
              <input
                type="password"
                autoComplete="off"
                placeholder="API key (stored by the OS)"
                value={credential}
                onChange={(event) => onCredentialChange(event.target.value)}
              />
              <button disabled={!credential} onClick={onSaveCredential}>
                Save key
              </button>
              {activeCapability?.credentialConfigured && (
                <button onClick={onDeleteCredential}>Remove key</button>
              )}
            </div>
          )}
        </div>
      )}
      <small className={settings.provider === "local" ? "" : "ai-cloud-notice"}>
        {settings.provider === "local"
          ? `${disclosure.label} and ${disclosure.readOnlyTools.length} read-only tool results stay on this device.`
          : `${disclosure.label} · ${disclosure.entityCount} supported objects · ${disclosure.readOnlyTools.length} read-only tool results · ${disclosure.categories.join(", ")} · ${(disclosure.serializedBytes / 1024).toFixed(1)} KiB will leave this device.`}
      </small>
      <div className="design-review">
        <button onClick={onRunDesignReview}>Run local design review</button>
        {designReview && (
          <>
            <small>
              {designReview.findings.length} of {designReview.totalBeforeLimit}{" "}
              findings · revision {designReview.modelRevision}
            </small>
            {designReview.compliance && (
              <small>
                Illustrative screening · {designReview.compliance.summary.pass}{" "}
                pass · {designReview.compliance.summary.fail} fail ·{" "}
                {designReview.compliance.summary["insufficient-data"]}{" "}
                insufficient data · not certified
              </small>
            )}
            <small>{designReview.disclaimer}</small>
            <button onClick={onExportDesignReview}>Export review JSON</button>
            <div className="design-review-list">
              {designReview.findings.slice(0, 8).map((finding) => (
                <article key={finding.id} className={finding.severity}>
                  <strong>
                    {finding.domain} · {finding.severity}
                  </strong>
                  <span>{finding.explanation}</span>
                  <small>{finding.recommendedAction}</small>
                  {!finding.advisoryOnly && (
                    <button onClick={() => onProposeFinding(finding.id)}>
                      Review safe proposal
                    </button>
                  )}
                </article>
              ))}
            </div>
          </>
        )}
      </div>
      <div className="ai-images">
        <div className="ai-image-toolbar">
          <select
            value={imagePurpose}
            disabled={running}
            aria-label="Image purpose"
            onChange={(event) =>
              onImagePurposeChange(event.target.value as AiImagePurpose)
            }
          >
            <option value="screenshot">Screenshot</option>
            <option value="render">Render</option>
            <option value="reference">Reference</option>
          </select>
          <label className="ai-image-picker">
            <ImagePlus size={13} /> Attach images
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              multiple
              disabled={running || !activeCapability?.supportsImages}
              onChange={(event) => {
                if (event.target.files?.length) onAddImages(event.target.files);
                event.target.value = "";
              }}
            />
          </label>
        </div>
        <small>
          {activeCapability?.supportsImages
            ? imageStatus
            : "This provider is text-only; images will never be sent."}
        </small>
        {images.map((image) => (
          <div className="ai-image-row" key={image.id}>
            <span>
              {image.purpose} · {image.width}×{image.height} ·{" "}
              {(image.bytes / 1024).toFixed(0)} KiB
            </span>
            <button
              title="Remove image"
              onClick={() => onRemoveImage(image.id)}
            >
              <Trash2 size={12} />
            </button>
          </div>
        ))}
        {images.length > 0 && settings.provider !== "local" && (
          <label className="ai-image-consent">
            <input
              type="checkbox"
              checked={externalImageConsent}
              onChange={(event) =>
                onExternalImageConsentChange(event.target.checked)
              }
            />
            Send these {images.length} sanitized image
            {images.length === 1 ? "" : "s"} (
            {(
              images.reduce((sum, image) => sum + image.bytes, 0) / 1024
            ).toFixed(0)}{" "}
            KiB) externally for this request only
          </label>
        )}
      </div>
      {auditDashboard && (
        <AiAuditDashboardView
          dashboard={auditDashboard}
          integrity={auditIntegrity}
          allRevisions={auditAllRevisions}
          onAllRevisionsChange={onAuditAllRevisionsChange}
        />
      )}
      <input
        value={prompt}
        disabled={running}
        onChange={(event) => onPromptChange(event.target.value)}
        aria-label="AI design request"
      />
      <div className="ai-plan-review">
        <button disabled={running || !!proposal} onClick={onCreatePlan}>
          Create local staged plan
        </button>
        {plan && (
          <>
            <small>
              {plan.goal} · revision {plan.currentRevision} · {plan.status}
            </small>
            {plan.stages.map((stage) => (
              <article key={stage.id} className={stage.status}>
                <strong>{stage.title}</strong>
                <span>{stage.rationale}</span>
                <small>
                  {stage.operations.length} operation
                  {stage.operations.length === 1 ? "" : "s"} · {stage.risk} risk
                  · {Math.round(stage.confidence * 100)}% confidence
                </small>
                <small>
                  {stage.dependencies.length
                    ? `After ${stage.dependencies.join(", ")}`
                    : "No dependencies"}{" "}
                  · {stage.verificationCriteria.join(" · ")}
                </small>
                {stage.status === "pending" && (
                  <button onClick={() => onApprovePlanStage(stage.id)}>
                    Approve this stage
                  </button>
                )}
                {stage.status === "approved" && (
                  <button onClick={() => onProposePlanStage(stage.id)}>
                    Review stage impact
                  </button>
                )}
              </article>
            ))}
            {plan.status !== "completed" && plan.status !== "cancelled" && (
              <button onClick={onCancelPlan}>Cancel plan</button>
            )}
          </>
        )}
      </div>
      {proposal && impact ? (
        <div className="ai-proposal">
          <small>{proposal.label ?? "Proposed model transaction"}</small>
          <div className="ai-impact-grid">
            <span>
              <strong>{impact.created.length}</strong> create
            </span>
            <span>
              <strong>{impact.changed.length}</strong> change
            </span>
            <span>
              <strong>{impact.deleted.length}</strong> delete
            </span>
          </div>
          {[...impact.created, ...impact.changed, ...impact.deleted].length >
            0 && (
            <small>
              {[...impact.created, ...impact.changed, ...impact.deleted]
                .slice(0, 5)
                .join(" · ")}
            </small>
          )}
          {impact.warnings.map((warning) => (
            <small className="ai-warning" key={warning}>
              {warning}
            </small>
          ))}
          {!impact.valid && (
            <small className="ai-warning">{impact.error}</small>
          )}
          <details>
            <summary>
              {proposal.commands.length} validated command
              {proposal.commands.length === 1 ? "" : "s"}
            </summary>
            <small>
              {proposal.commands.map((command) => command.type).join(" · ")}
            </small>
          </details>
          <button disabled={!impact.valid} onClick={onConfirmProposal}>
            <Sparkles size={14} /> Confirm complete proposal
          </button>
          <button onClick={onDiscardProposal}>Discard</button>
        </div>
      ) : running ? (
        <button onClick={onCancelRequest}>Cancel request</button>
      ) : (
        <button
          disabled={!available || !endpointAcknowledged}
          onClick={onRequestProposal}
        >
          <Sparkles size={14} />
          {settings.provider === "local"
            ? "Propose changes"
            : "Send context and propose"}
        </button>
      )}
    </div>
  );
}
