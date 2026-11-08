import { useMemo, useState } from "react";
import { RuntimeReadinessPanel } from "./RuntimeReadinessPanel";
import {
  RELEASE_EVIDENCE_LIMITS,
  RELEASE_GATES,
  browserLocalEvidenceReader,
  createReleaseReadiness,
  exportReleaseReadinessReport,
  gateStatus,
  importReleaseEvidence,
  removeReleaseEvidence,
  revokeReleaseEvidence,
  setGateBlocker,
  type LocalEvidenceReader,
} from "./release-readiness";

const GROUPS = [...new Set(RELEASE_GATES.map(({ group }) => group))];
const utcNow = () => new Date().toISOString();

export function ReleaseReadinessPanel({
  projectId,
  projectRevision,
  evidenceReader = browserLocalEvidenceReader,
  now = utcNow,
  onExport = (name, json) => {
    const url = URL.createObjectURL(
      new Blob([json], { type: "application/json" }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    link.click();
    URL.revokeObjectURL(url);
  },
}: {
  projectId: string;
  projectRevision: string;
  evidenceReader?: LocalEvidenceReader;
  now?: () => string;
  onExport?: (name: string, json: string) => void;
}) {
  const [state, setState] = useState(() =>
    createReleaseReadiness(projectId, projectRevision),
  );
  const [selected, setSelected] = useState(RELEASE_GATES[0].id);
  const [file, setFile] = useState<File>();
  const [reviewer, setReviewer] = useState("");
  const [provenance, setProvenance] = useState("");
  const [expiresAt, setExpiresAt] = useState("");
  const [blocker, setBlocker] = useState("");
  const [notice, setNotice] = useState(
    "Evidence stays local until the deterministic report is explicitly exported.",
  );
  const currentTime = now();
  const summary = useMemo(() => {
    const statuses = state.decisions.map((decision) =>
      gateStatus(decision, currentTime),
    );
    return {
      passed: statuses.filter((status) => status === "pass").length,
      blocked: statuses.filter((status) => status !== "pass").length,
    };
  }, [state, currentTime]);
  const active = state.decisions.find(({ gateId }) => gateId === selected)!;
  const activeGate = RELEASE_GATES.find(({ id }) => id === selected)!;

  const importEvidence = async () => {
    if (!file) return;
    try {
      setState(
        await importReleaseEvidence({
          state,
          gateId: selected,
          file,
          reader: evidenceReader,
          reviewer,
          provenance,
          expiresAt: expiresAt
            ? new Date(`${expiresAt}T23:59:59.999Z`).toISOString()
            : undefined,
          now: now(),
        }),
      );
      setFile(undefined);
      setNotice(`${file.name} hashed and bound to ${activeGate.title}.`);
    } catch (error) {
      setNotice(
        error instanceof Error ? error.message : "Evidence import failed",
      );
    }
  };

  return (
    <section className="readiness-console" aria-labelledby="readiness-title">
      <div className="readiness-hero">
        <div>
          <span className="eyebrow">RELEASE CONTROL / LOCAL EVIDENCE</span>
          <h3 id="readiness-title">Qualification readiness</h3>
          <p>
            External sign-off register for claims that cannot be qualified by
            repository tests alone.
          </p>
        </div>
        <div
          className="readiness-score"
          aria-label={`${summary.passed} of ${RELEASE_GATES.length} gates passed`}
        >
          <strong>
            {summary.passed}
            <small>/{RELEASE_GATES.length}</small>
          </strong>
          <span>{summary.blocked ? "HOLD" : "READY"}</span>
        </div>
      </div>
      <RuntimeReadinessPanel />
      <div className="readiness-layout">
        <nav className="gate-register" aria-label="External release gates">
          {GROUPS.map((group) => (
            <section key={group} aria-labelledby={`group-${group}`}>
              <h4 id={`group-${group}`}>{group}</h4>
              {RELEASE_GATES.filter((gate) => gate.group === group).map(
                (gate) => {
                  const decision = state.decisions.find(
                    ({ gateId }) => gateId === gate.id,
                  )!;
                  const status = gateStatus(decision, currentTime);
                  return (
                    <button
                      key={gate.id}
                      className={selected === gate.id ? "selected" : ""}
                      onClick={() => {
                        setSelected(gate.id);
                        setBlocker(decision.blocker);
                      }}
                      aria-current={selected === gate.id ? "true" : undefined}
                    >
                      <span
                        className={`gate-status ${status}`}
                        aria-hidden="true"
                      />
                      <span>
                        <strong>{gate.title}</strong>
                        <small>{status}</small>
                      </span>
                    </button>
                  );
                },
              )}
            </section>
          ))}
        </nav>
        <article className="evidence-inspector">
          <header>
            <div>
              <span
                className={`status-pill ${gateStatus(active, currentTime)}`}
              >
                {gateStatus(active, currentTime)}
              </span>
              <h4>{activeGate.title}</h4>
            </div>
            <span className="mono-label">{activeGate.id}</span>
          </header>
          <p className="gate-requirement">{activeGate.requirement}</p>
          {active.evidence ? (
            <div className="provenance-card">
              <div>
                <span>Evidence</span>
                <strong>{active.evidence.name}</strong>
              </div>
              <dl>
                <div>
                  <dt>SHA-256</dt>
                  <dd title={active.evidence.sha256}>
                    {active.evidence.sha256}
                  </dd>
                </div>
                <div>
                  <dt>Reviewed by</dt>
                  <dd>{active.evidence.reviewer}</dd>
                </div>
                <div>
                  <dt>Provenance</dt>
                  <dd>{active.evidence.provenance}</dd>
                </div>
                <div>
                  <dt>Review time</dt>
                  <dd>{active.evidence.reviewedAt}</dd>
                </div>
                {active.evidence.expiresAt && (
                  <div>
                    <dt>Expires</dt>
                    <dd>{active.evidence.expiresAt}</dd>
                  </div>
                )}
                {active.evidence.revocationReason && (
                  <div>
                    <dt>Revoked</dt>
                    <dd>{active.evidence.revocationReason}</dd>
                  </div>
                )}
              </dl>
              <div className="action-row">
                <button
                  disabled={Boolean(active.evidence.revokedAt)}
                  onClick={() => {
                    try {
                      setState(removeReleaseEvidence(state, selected));
                      setNotice(
                        "Evidence removed before release qualification.",
                      );
                    } catch (error) {
                      setNotice((error as Error).message);
                    }
                  }}
                >
                  Remove evidence
                </button>
                <button
                  disabled={Boolean(active.evidence.revokedAt)}
                  onClick={() => {
                    try {
                      setState(
                        revokeReleaseEvidence(state, selected, blocker, now()),
                      );
                      setNotice("Evidence revoked and retained for audit.");
                    } catch (error) {
                      setNotice((error as Error).message);
                    }
                  }}
                >
                  Revoke evidence
                </button>
              </div>
            </div>
          ) : (
            <div className="evidence-empty">
              <strong>No reviewed evidence</strong>
              <span>
                This gate fails closed until a local artifact is reviewed.
              </span>
            </div>
          )}
          {!active.evidence && (
            <div className="evidence-form">
              <label>
                Local evidence file
                <input
                  aria-label="Local evidence file"
                  type="file"
                  accept={RELEASE_EVIDENCE_LIMITS.allowedExtensions
                    .map((value) => `.${value}`)
                    .join(",")}
                  onChange={(event) => setFile(event.target.files?.[0])}
                />
              </label>
              <div className="form-pair">
                <label>
                  Reviewer
                  <input
                    value={reviewer}
                    onChange={(event) => setReviewer(event.target.value)}
                  />
                </label>
                <label>
                  Expiry (optional)
                  <input
                    aria-label="Expiry (optional)"
                    type="date"
                    value={expiresAt}
                    onChange={(event) => setExpiresAt(event.target.value)}
                  />
                </label>
              </div>
              <label>
                Source / provenance
                <input
                  value={provenance}
                  onChange={(event) => setProvenance(event.target.value)}
                  placeholder="Issuer, fixture set, review reference"
                />
              </label>
              <button
                className="primary-action"
                disabled={!file || !reviewer.trim() || !provenance.trim()}
                onClick={() => void importEvidence()}
              >
                Hash & review evidence
              </button>
              <small>
                Accepted: JSON, PDF, TXT, CSV, HTML, XML · max{" "}
                {RELEASE_EVIDENCE_LIMITS.maximumBytes / 1024 / 1024} MiB · no
                upload
              </small>
            </div>
          )}
          <label className="blocker-field">
            Blocker / revocation detail
            <textarea
              value={blocker || active.blocker}
              onChange={(event) => setBlocker(event.target.value)}
            />
          </label>
          <button
            onClick={() => {
              setState(setGateBlocker(state, selected, blocker));
              setNotice("Blocker detail saved.");
            }}
          >
            Save blocker
          </button>
        </article>
      </div>
      <footer className="readiness-footer">
        <span role="status">{notice}</span>
        <button
          className="primary-action"
          onClick={() =>
            onExport(
              `release-readiness-${projectId}.json`,
              exportReleaseReadinessReport(state, now()),
            )
          }
        >
          Export readiness report
        </button>
      </footer>
    </section>
  );
}
