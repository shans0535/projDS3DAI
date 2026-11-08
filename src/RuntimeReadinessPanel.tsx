import { useState } from "react";
import {
  assessRuntimeReadiness,
  type RuntimeReadiness,
} from "./runtime-readiness";

export function RuntimeReadinessPanel() {
  const [probeJson, setProbeJson] = useState("");
  const [assessment, setAssessment] = useState<RuntimeReadiness>();
  const [notice, setNotice] = useState(
    "No runtime probe bundle assessed. Runtime availability is not inferred.",
  );

  const assess = () => {
    try {
      const value = assessRuntimeReadiness(JSON.parse(probeJson));
      setAssessment(value);
      setNotice(
        value.ready
          ? `Runtime bundle verified as ${value.status}.`
          : `${value.blockers.length} blocking runtime findings require action.`,
      );
    } catch (error) {
      setAssessment(undefined);
      setNotice(
        error instanceof Error ? error.message : "Runtime assessment failed",
      );
    }
  };

  return (
    <section className="runtime-readiness" aria-labelledby="runtime-title">
      <header>
        <div>
          <span className="eyebrow">LOCAL RUNTIME PROBES</span>
          <h4 id="runtime-title">Operational runtime readiness</h4>
          <p>
            Verify fresh, provenance-bound capability advertisements without
            network calls or inferred qualification.
          </p>
        </div>
        <span className={`status-pill ${assessment?.status ?? "blocked"}`}>
          {assessment?.status ?? "not assessed"}
        </span>
      </header>
      <label>
        Runtime probe bundle (JSON)
        <textarea
          aria-label="Runtime probe bundle (JSON)"
          value={probeJson}
          onChange={(event) => setProbeJson(event.target.value)}
          placeholder="Paste a bounded probe bundle from the desktop runtime smoke tools"
        />
      </label>
      <div className="action-row">
        <button
          className="primary-action"
          disabled={!probeJson.trim()}
          onClick={assess}
        >
          Assess runtime bundle
        </button>
        {assessment && (
          <span className="mono-label" title={assessment.identity}>
            SHA-256 {assessment.identity.slice(0, 12)}…
          </span>
        )}
      </div>
      <span role="status">{notice}</span>
      {assessment && (
        <div className="runtime-capability-grid">
          {assessment.capabilities.map((capability) => (
            <article key={capability.capability}>
              <span className={`gate-status ${capability.status}`} />
              <div>
                <strong>{capability.capability}</strong>
                <small>
                  {capability.status} · {capability.adapter}{" "}
                  {capability.version}
                  {capability.verifiedFallback
                    ? ` · verified ${capability.verifiedFallback.capability}`
                    : ""}
                </small>
              </div>
            </article>
          ))}
        </div>
      )}
      <small>
        A healthy probe is operational evidence only. It does not replace
        licensed-fixture testing, certification, security review, or
        professional approval.
      </small>
    </section>
  );
}
