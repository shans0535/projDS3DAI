import { Settings2, Sparkles, WandSparkles } from "lucide-react";
import type { AiContextDisclosure, AiContextScope } from "./ai-context";
import type { ProposalImpact } from "./ai-proposal";
import type { ModelTransaction } from "./model-command";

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
    message: string;
  }>;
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
  disclosure: AiContextDisclosure;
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
  disclosure,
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
}: DesignAssistantPanelProps) {
  const activeCapability = capabilities?.providers.find(
    (provider) => provider.id === settings.provider,
  );
  const persist = (next: AiSettings) => {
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
      <input
        value={prompt}
        disabled={running}
        onChange={(event) => onPromptChange(event.target.value)}
        aria-label="AI design request"
      />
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
        <button disabled={!available} onClick={onRequestProposal}>
          <Sparkles size={14} />
          {settings.provider === "local"
            ? "Propose changes"
            : "Send context and propose"}
        </button>
      )}
    </div>
  );
}
