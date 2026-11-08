import { ShieldCheck, ShieldX } from "lucide-react";
import type { AiAuditDashboard } from "./ai-governance";

export function AiAuditDashboardView({
  dashboard,
  allRevisions,
  integrity,
  onAllRevisionsChange,
}: {
  dashboard: AiAuditDashboard;
  allRevisions?: boolean;
  integrity?: "verified" | "empty" | "rejected";
  onAllRevisionsChange?: (value: boolean) => void;
}) {
  return (
    <section className="ai-audit" aria-label="AI audit dashboard">
      <header>
        <span>Governance evidence</span>
        <strong>{dashboard.total} events</strong>
      </header>
      {integrity === "rejected" ? (
        <p role="alert">
          Stored evidence failed integrity checks. Unverified records are
          hidden.
        </p>
      ) : (
        <label className="ai-audit-filter">
          <input
            type="checkbox"
            checked={allRevisions ?? false}
            onChange={(event) => onAllRevisionsChange?.(event.target.checked)}
          />
          Include prior revisions{" "}
          {dashboard.stale ? `(${dashboard.stale} stale)` : ""}
        </label>
      )}
      <div className="ai-audit-metrics">
        <span>
          <ShieldCheck size={12} />
          <b>{dashboard.allowed}</b> allowed
        </span>
        <span>
          <ShieldX size={12} />
          <b>{dashboard.denied}</b> denied
        </span>
        <span>
          <b>{dashboard.external}</b> external
        </span>
        <span>
          <b>{dashboard.retrievalSources}</b> sources
        </span>
      </div>
      {dashboard.recent.length ? (
        <ol>
          {dashboard.recent.map((record) => (
            <li
              key={record.id}
              className={record.event === "policy_denied" ? "denied" : ""}
            >
              <i aria-hidden="true" />
              <div>
                <strong>{record.event.replace(/_/g, " ")}</strong>
                <small>
                  {record.provider} · revision {record.projectRevision}
                </small>
              </div>
              <time dateTime={record.at}>{record.at.slice(0, 10)}</time>
            </li>
          ))}
        </ol>
      ) : (
        <p>
          No governed AI request evidence has been recorded in this session.
        </p>
      )}
      <small>
        Local workflow evidence only · not an independent assessment
      </small>
    </section>
  );
}
