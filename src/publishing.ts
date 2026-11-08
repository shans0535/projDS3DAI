import {
  analyzeDocumentation,
  type DocumentationDiagnostic,
} from "./documentation-diagnostics";
import { validateProjectDocument } from "./project-document";
import { sha256Text } from "./federation-reference";
import { createQuantitySchedule, type QuantityRow } from "./quantities";
import type {
  DrawingIssue,
  Project,
  PublishingStandardsProfile,
} from "./model";

export const PUBLISHING_LIMITS = {
  profiles: 8,
  selectedSheets: 100,
  text: 120,
} as const;

export type PublishingPreflight = {
  errors: string[];
  warnings: string[];
  diagnostics: DocumentationDiagnostic[];
};

export type PublishedSheet = {
  id: string;
  number: string;
  name: string;
  revision: string;
  issue: { code: string; description: string; issuedAt: string };
  revisionHistory: Array<{
    id: string;
    code: string;
    description: string;
    issuedAt: string;
  }>;
  views: Array<{
    id: string;
    name: string;
    kind: string;
    scale: string;
    scheduleRows?: QuantityRow[];
  }>;
  checksumSha256: string;
};

export type PublicationPackage = {
  schemaVersion: 1;
  format: "formai-print-package";
  artifactKind: "printable-html-not-certified-pdf";
  project: { id: string; name: string; revision: string };
  profile: PublishingStandardsProfile;
  issueRegister: DrawingIssue[];
  sheets: PublishedSheet[];
  warnings: string[];
  integrity: { algorithm: "SHA-256"; packageChecksumSha256: string };
};

export class PublishingPreflightError extends Error {
  constructor(readonly preflight: PublishingPreflight) {
    super(
      `Publishing preflight failed with ${preflight.errors.length} error(s)`,
    );
    this.name = "PublishingPreflightError";
  }
}

const canonical = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object")
    return `{${Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`)
      .join(",")}}`;
  return JSON.stringify(value);
};

const escapeHtml = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (character) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[character]!,
  );

const activeProfile = (project: Project) =>
  project.publishing.profiles.find(
    ({ id }) => id === project.publishing.activeProfileId,
  );

export function preflightPublication(
  project: Project,
  selectedSheetIds: string[],
): PublishingPreflight {
  const selected = new Set(selectedSheetIds);
  const errors: string[] = [];
  if (!selectedSheetIds.length)
    errors.push("At least one sheet must be selected");
  if (selectedSheetIds.length > PUBLISHING_LIMITS.selectedSheets)
    errors.push(
      `A publication is limited to ${PUBLISHING_LIMITS.selectedSheets} sheets`,
    );
  if (selected.size !== selectedSheetIds.length)
    errors.push("Selected sheet IDs must be unique");
  const sheets = project.sheets.filter(({ id }) => selected.has(id));
  if (sheets.length !== selected.size)
    errors.push("Every selected sheet must exist in the project");
  const profile = activeProfile(project);
  if (!profile) errors.push("The active publishing profile does not exist");
  else
    profile.requiredMetadata.forEach((key) => {
      const value = profile.metadata[key].trim();
      if (!value || value === "UNASSIGNED")
        errors.push(`Required issue metadata ${key} is not complete`);
    });
  for (const drawingIssue of project.drawingIssues) {
    if (drawingIssue.status !== "issued") continue;
    drawingIssue.sheetRevisions
      .filter(({ sheetId }) => selected.has(sheetId))
      .forEach((binding) => {
        const sheet = sheets.find(({ id }) => id === binding.sheetId)!;
        if (sheet.revision !== binding.revisionCode)
          errors.push(
            `Issued register entry ${drawingIssue.code} does not bind the current revision of sheet ${sheet.number}`,
          );
      });
  }
  const documentIssues = validateProjectDocument(project);
  errors.push(
    ...documentIssues.map(({ path, message }) => `${path}: ${message}`),
  );
  const diagnostics = analyzeDocumentation({ ...project, sheets });
  errors.push(
    ...diagnostics
      .filter(({ severity }) => severity === "error")
      .map(({ code, message }) => `${code}: ${message}`),
  );
  const warnings = diagnostics
    .filter(({ severity }) => severity !== "error")
    .map(({ code, message }) => `${code}: ${message}`);
  return {
    errors: [...new Set(errors)].sort(),
    warnings: [...new Set(warnings)].sort(),
    diagnostics,
  };
}

export async function createPublicationPackage(
  project: Project,
  selectedSheetIds: string[],
): Promise<PublicationPackage> {
  const preflight = preflightPublication(project, selectedSheetIds);
  if (preflight.errors.length) throw new PublishingPreflightError(preflight);
  const profile = structuredClone(activeProfile(project)!);
  const selected = new Set(selectedSheetIds);
  const orderedSheets = project.sheets
    .filter(({ id }) => selected.has(id))
    .sort(
      (left, right) =>
        left.number.localeCompare(right.number) ||
        left.id.localeCompare(right.id),
    );
  const sheets: PublishedSheet[] = [];
  const quantityRows = createQuantitySchedule(project);
  for (const sheet of orderedSheets) {
    const issue = (sheet.revisions ?? []).find(
      ({ code }) => code === sheet.revision,
    )!;
    const revisionHistory = [...(sheet.revisions ?? [])].sort(
      (left, right) =>
        Date.parse(left.issuedAt) - Date.parse(right.issuedAt) ||
        left.code.localeCompare(right.code) ||
        left.id.localeCompare(right.id),
    );
    const sheetPayload = {
      id: sheet.id,
      number: sheet.number,
      name: sheet.name,
      revision: sheet.revision,
      issue: {
        code: issue.code,
        description: issue.description,
        issuedAt: issue.issuedAt,
      },
      revisionHistory,
      views: [...sheet.views]
        .sort(
          (left, right) =>
            left.name.localeCompare(right.name) ||
            left.id.localeCompare(right.id),
        )
        .map((view) => ({
          id: view.id,
          name: view.name,
          kind: view.kind,
          scale: view.kind === "schedule" ? "NTS" : `1:${view.scale}`,
          ...(view.kind === "schedule"
            ? {
                scheduleRows: quantityRows.filter(
                  (row) =>
                    view.scheduleScope !== "level" ||
                    row.levelId === view.levelId,
                ),
              }
            : {}),
        })),
    };
    sheets.push({
      ...sheetPayload,
      checksumSha256: await sha256Text(canonical(sheetPayload)),
    });
  }
  const payload = {
    schemaVersion: 1 as const,
    format: "formai-print-package" as const,
    artifactKind: "printable-html-not-certified-pdf" as const,
    project: {
      id: project.id,
      name: project.name,
      revision: project.updatedAt,
    },
    profile,
    issueRegister: [...project.drawingIssues]
      .filter((drawingIssue) =>
        drawingIssue.sheetRevisions.some(({ sheetId }) =>
          selected.has(sheetId),
        ),
      )
      .sort(
        (left, right) =>
          Date.parse(left.issuedAt) - Date.parse(right.issuedAt) ||
          left.code.localeCompare(right.code) ||
          left.id.localeCompare(right.id),
      )
      .map((drawingIssue) => ({
        ...structuredClone(drawingIssue),
        sheetRevisions: [...drawingIssue.sheetRevisions]
          .filter(({ sheetId }) => selected.has(sheetId))
          .sort(
            (left, right) =>
              left.sheetId.localeCompare(right.sheetId) ||
              left.revisionCode.localeCompare(right.revisionCode),
          ),
      })),
    sheets,
    warnings: preflight.warnings,
  };
  return {
    ...payload,
    integrity: {
      algorithm: "SHA-256",
      packageChecksumSha256: await sha256Text(canonical(payload)),
    },
  };
}

export function createPrintableHtml(publication: PublicationPackage): string {
  const { widthMm, heightMm, marginsMm } = publication.profile.paper;
  const pages = publication.sheets
    .map(
      (sheet) => `
<section class="sheet">
  <header><b>${escapeHtml(sheet.number)} · ${escapeHtml(sheet.name)}</b><span>REV ${escapeHtml(sheet.revision)}</span></header>
  <main>${sheet.views.map((view) => `<article><b>${escapeHtml(view.name)}</b><span>${escapeHtml(view.kind)} · ${escapeHtml(view.scale)}</span>${view.scheduleRows ? `<table><tbody>${view.scheduleRows.map((row) => `<tr><td>${escapeHtml(row.levelName)}</td><td>${escapeHtml(row.category)}</td><td>${row.count}</td></tr>`).join("")}</tbody></table>` : ""}</article>`).join("")}</main>
  <footer><span>${escapeHtml(publication.project.name)} · ${escapeHtml(publication.profile.metadata.projectNumber)} · ${escapeHtml(publication.profile.metadata.client)} · ${escapeHtml(publication.profile.metadata.author)}</span><span>${escapeHtml(publication.profile.titleBlockTemplateName)} · ${escapeHtml(sheet.issue.issuedAt)}</span><small>${sheet.revisionHistory.map((revision) => `${escapeHtml(revision.code)} ${escapeHtml(revision.issuedAt.slice(0, 10))} ${escapeHtml(revision.description)}`).join(" · ")}<br>SHA-256 ${sheet.checksumSha256}</small></footer>
</section>`,
    )
    .join("");
  return `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(publication.project.name)} print package</title><style>@page{size:${widthMm}mm ${heightMm}mm;margin:0}*{box-sizing:border-box}body{margin:0;font:10pt Arial;color:#111}.sheet{position:relative;width:${widthMm}mm;height:${heightMm}mm;padding:${marginsMm.top}mm ${marginsMm.right}mm ${marginsMm.bottom}mm ${marginsMm.left}mm;page-break-after:always}.sheet>header,.sheet>footer{display:flex;justify-content:space-between;border:1px solid #111;padding:3mm}.sheet>main{height:235mm;display:grid;grid-template-columns:repeat(2,1fr);gap:4mm;padding:4mm 0}.sheet article{border:1px solid #777;padding:4mm;display:flex;justify-content:space-between}.sheet>footer{display:grid;grid-template-columns:1fr 1fr}.sheet>footer small{grid-column:1/-1;overflow-wrap:anywhere}</style></head><body>${pages}</body></html>`;
}
