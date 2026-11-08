import { useMemo, useState } from "react";
import type { Project } from "./model";
import {
  compareOpenBimProjects,
  diagnoseOpenBimProfile,
  validateOpenBimAuthoring,
  type OpenBimProfile,
} from "./openbim-authoring";

const EDITABLE_KEYS = [
  "propertyTemplates",
  "quantityMappings",
  "propertySets",
  "materialAssociations",
  "distributionSystems",
  "zones",
  "documents",
  "schedules",
  "baseQuantities",
] as const;
const MAX_EDITOR_BYTES = 512 * 1024;

export function OpenBimWorkspace({
  project,
  replaceProjectUndoable,
}: {
  project: Project;
  replaceProjectUndoable: (project: Project) => void;
}) {
  const [profile, setProfile] = useState<OpenBimProfile>("reference-view");
  const [text, setText] = useState(() =>
    JSON.stringify(
      Object.fromEntries(EDITABLE_KEYS.map((key) => [key, project[key] ?? []])),
      null,
      2,
    ),
  );
  const [candidate, setCandidate] = useState<Project>();
  const [message, setMessage] = useState(
    "Edit bounded openBIM metadata, then run preflight before applying.",
  );
  const diagnostics = useMemo(
    () => diagnoseOpenBimProfile(candidate ?? project, profile),
    [candidate, profile, project],
  );
  const delta = candidate
    ? compareOpenBimProjects(project, candidate)
    : undefined;
  const preflight = () => {
    try {
      if (new TextEncoder().encode(text).length > MAX_EDITOR_BYTES)
        throw new Error(
          `openBIM editor payload exceeds ${MAX_EDITOR_BYTES} bytes`,
        );
      const value = JSON.parse(text) as Record<string, unknown>;
      if (
        !value ||
        typeof value !== "object" ||
        Array.isArray(value) ||
        Object.keys(value).some(
          (key) =>
            !EDITABLE_KEYS.includes(key as (typeof EDITABLE_KEYS)[number]),
        )
      )
        throw new Error("Editor accepts only supported openBIM collections");
      const next = structuredClone(project);
      for (const key of EDITABLE_KEYS)
        (next as unknown as Record<string, unknown>)[key] = value[key] ?? [];
      next.updatedAt = new Date(
        Math.max(Date.now(), Date.parse(project.updatedAt) + 1),
      ).toISOString();
      const errors = validateOpenBimAuthoring(next).filter(
        ({ severity }) => severity === "error",
      );
      setCandidate(next);
      setMessage(
        errors.length
          ? `Preflight blocked · ${errors.length} error(s)`
          : `Preflight ready · ${compareOpenBimProjects(project, next).changes.length} reviewed change(s)`,
      );
    } catch (error) {
      setCandidate(undefined);
      setMessage(`Preflight blocked · ${String(error)}`);
    }
  };
  return (
    <>
      <div className="production-heading">
        <div>
          <span className="eyebrow">SUPPORTED IFC4 SUBSET</span>
          <h3>openBIM authoring & preflight</h3>
        </div>
        <span className="status-chip">
          {diagnostics.filter(({ severity }) => severity === "error").length}{" "}
          ERRORS
        </span>
      </div>
      <div className="production-grid">
        <article>
          <h4>Editable semantic model</h4>
          <label>
            Property templates, quantity mappings, materials, systems, zones,
            documents, and schedules JSON
            <textarea
              aria-label="openBIM authoring JSON"
              value={text}
              onChange={(event) => {
                setText(event.target.value);
                setCandidate(undefined);
              }}
            />
          </label>
          <button onClick={preflight}>Run openBIM preflight</button>
          <button
            disabled={
              !candidate ||
              diagnostics.some(({ severity }) => severity === "error")
            }
            onClick={() => {
              if (candidate) {
                replaceProjectUndoable(candidate);
                setCandidate(undefined);
                setMessage(
                  "Reviewed openBIM changes applied through editor undo.",
                );
              }
            }}
          >
            Apply reviewed openBIM changes
          </button>
        </article>
        <article>
          <h4>MVD/profile compatibility</h4>
          <label>
            Target profile
            <select
              aria-label="openBIM target profile"
              value={profile}
              onChange={(event) =>
                setProfile(event.target.value as OpenBimProfile)
              }
            >
              <option value="reference-view">Reference View</option>
              <option value="design-transfer">Design Transfer</option>
              <option value="coordination">Coordination subset</option>
            </select>
          </label>
          <ul aria-label="openBIM diagnostics">
            {diagnostics.length ? (
              diagnostics.map((item) => (
                <li key={`${item.path}:${item.code}`}>
                  <strong>{item.code}</strong> · {item.message}
                </li>
              ))
            ) : (
              <li>PASS · no supported-subset diagnostics</li>
            )}
          </ul>
          {delta && (
            <>
              <h4>Deterministic change-set</h4>
              <output>
                {delta.changes
                  .map(
                    (change) => `${change.kind.toUpperCase()} ${change.path}`,
                  )
                  .join("\n") || "No changes"}
              </output>
              <small>{delta.provenance.algorithm} · revision-bound</small>
            </>
          )}
        </article>
      </div>
      <p className="limitation">
        {message} This preflight covers a bounded repository-controlled subset;
        it is not complete IFC schema validation, an official MVD checker, or
        buildingSMART certification.
      </p>
    </>
  );
}
