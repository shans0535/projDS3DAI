import type { Project, SheetView } from "./model";
import { planViewportWindow, sheetFramesOverlap } from "./sheet-viewports";

export type DocumentationDiagnosticSeverity = "error" | "warning" | "info";

export type DocumentationDiagnostic = {
  severity: DocumentationDiagnosticSeverity;
  code: string;
  sheetId: string;
  viewId?: string;
  message: string;
};

const PRINTABLE_BOUNDS = { position: [10, 10], size: [400, 277] };
const TITLE_BLOCK = { position: [260, 252], size: [150, 35] } as {
  position: [number, number];
  size: [number, number];
};
const SUPPORTED_SCALES = new Set([50, 100, 200]);
const severityRank: Record<DocumentationDiagnosticSeverity, number> = {
  error: 0,
  warning: 1,
  info: 2,
};
const normalized = (value: unknown) =>
  typeof value === "string" ? value.trim().toLocaleLowerCase() : "";
const validDate = (value: unknown) =>
  typeof value === "string" &&
  value.trim() !== "" &&
  Number.isFinite(Date.parse(value));
const displayView = (view: SheetView) =>
  view.name.trim() || view.id.trim() || "Unnamed view";

export const analyzeDocumentation = (
  project: Project,
): DocumentationDiagnostic[] => {
  const diagnostics: DocumentationDiagnostic[] = [];
  const sheetNumbers = new Map<string, string>();
  const viewIds = new Map<string, string>();
  const viewNames = new Map<string, string>();
  const levelIds = new Set(project.levels.map(({ id }) => id));
  const add = (diagnostic: DocumentationDiagnostic) =>
    diagnostics.push(diagnostic);

  for (const sheet of project.sheets) {
    const number = normalized(sheet.number);
    if (!number)
      add({
        severity: "error",
        code: "SHEET_NUMBER_BLANK",
        sheetId: sheet.id,
        message: "Sheet number is blank",
      });
    else if (sheetNumbers.has(number))
      add({
        severity: "error",
        code: "SHEET_NUMBER_DUPLICATE",
        sheetId: sheet.id,
        message: `Sheet number ${sheet.number.trim()} duplicates sheet ${sheetNumbers.get(number)}`,
      });
    else sheetNumbers.set(number, sheet.id);

    if (sheet.views.length === 0)
      add({
        severity: "warning",
        code: "SHEET_EMPTY",
        sheetId: sheet.id,
        message: "Sheet has no model-linked views",
      });

    const revisions = sheet.revisions ?? [];
    if (
      !revisions.some(
        ({ code }) => normalized(code) === normalized(sheet.revision),
      )
    )
      add({
        severity: "error",
        code: "REVISION_CURRENT_MISSING",
        sheetId: sheet.id,
        message: `Current revision ${sheet.revision.trim() || "(blank)"} is not represented in the revision history`,
      });
    let previousRevisionTime = Number.NEGATIVE_INFINITY;
    for (const revision of revisions) {
      if (!validDate(revision.issuedAt)) {
        add({
          severity: "error",
          code: "REVISION_DATE_INVALID",
          sheetId: sheet.id,
          message: `Revision ${revision.code.trim() || "(blank)"} has an invalid issue date`,
        });
        continue;
      }
      const revisionTime = Date.parse(revision.issuedAt);
      if (revisionTime < previousRevisionTime)
        add({
          severity: "error",
          code: "REVISION_DATE_NON_MONOTONIC",
          sheetId: sheet.id,
          message: `Revision ${revision.code.trim() || "(blank)"} is dated before the preceding revision`,
        });
      previousRevisionTime = revisionTime;
    }

    for (let index = 0; index < sheet.views.length; index += 1) {
      const view = sheet.views[index];
      const viewId = normalized(view.id);
      const viewName = normalized(view.name);
      const label = displayView(view);
      if (!viewId)
        add({
          severity: "error",
          code: "VIEW_ID_BLANK",
          sheetId: sheet.id,
          viewId: view.id,
          message: `${label} has a blank view ID`,
        });
      else if (viewIds.has(viewId))
        add({
          severity: "error",
          code: "VIEW_ID_DUPLICATE",
          sheetId: sheet.id,
          viewId: view.id,
          message: `${label} duplicates a view ID on sheet ${viewIds.get(viewId)}`,
        });
      else viewIds.set(viewId, sheet.id);
      if (!viewName)
        add({
          severity: "error",
          code: "VIEW_NAME_BLANK",
          sheetId: sheet.id,
          viewId: view.id,
          message: "View name is blank",
        });
      else if (viewNames.has(viewName))
        add({
          severity: "warning",
          code: "VIEW_NAME_DUPLICATE",
          sheetId: sheet.id,
          viewId: view.id,
          message: `${label} duplicates a view name on sheet ${viewNames.get(viewName)}`,
        });
      else viewNames.set(viewName, sheet.id);

      const frame = { position: view.position, size: view.size };
      const insidePrintable =
        view.position[0] >= PRINTABLE_BOUNDS.position[0] &&
        view.position[1] >= PRINTABLE_BOUNDS.position[1] &&
        view.size[0] > 0 &&
        view.size[1] > 0 &&
        view.position[0] + view.size[0] <=
          PRINTABLE_BOUNDS.position[0] + PRINTABLE_BOUNDS.size[0] &&
        view.position[1] + view.size[1] <=
          PRINTABLE_BOUNDS.position[1] + PRINTABLE_BOUNDS.size[1];
      if (!insidePrintable)
        add({
          severity: "error",
          code: "VIEW_FRAME_OUTSIDE_PRINTABLE",
          sheetId: sheet.id,
          viewId: view.id,
          message: `${label} frame is outside A3 printable bounds`,
        });
      if (sheetFramesOverlap(frame, TITLE_BLOCK))
        add({
          severity: "error",
          code: "VIEW_TITLE_BLOCK_COLLISION",
          sheetId: sheet.id,
          viewId: view.id,
          message: `${label} frame collides with the title block`,
        });
      for (let otherIndex = 0; otherIndex < index; otherIndex += 1) {
        if (sheetFramesOverlap(frame, sheet.views[otherIndex]))
          add({
            severity: "error",
            code: "VIEWPORT_OVERLAP",
            sheetId: sheet.id,
            viewId: view.id,
            message: `${label} overlaps ${displayView(sheet.views[otherIndex])}`,
          });
      }

      const scale = view.scale as number;
      const scaleValid = Number.isFinite(scale) && SUPPORTED_SCALES.has(scale);
      if (!scaleValid)
        add({
          severity: "error",
          code: "VIEW_SCALE_INVALID",
          sheetId: sheet.id,
          viewId: view.id,
          message: `${label} has unsupported scale ${String(scale)}`,
        });
      if (
        (view.kind === "plan" || view.kind === "section") &&
        !levelIds.has(view.levelId)
      )
        add({
          severity: "error",
          code: "VIEW_LEVEL_MISSING",
          sheetId: sheet.id,
          viewId: view.id,
          message: `${label} references a missing level`,
        });
      if (view.kind === "schedule") {
        if (view.scheduleScope !== "project" && view.scheduleScope !== "level")
          add({
            severity: "error",
            code: "SCHEDULE_SCOPE_INVALID",
            sheetId: sheet.id,
            viewId: view.id,
            message: `${label} has an invalid schedule scope`,
          });
        else if (view.scheduleScope === "level" && !levelIds.has(view.levelId))
          add({
            severity: "error",
            code: "SCHEDULE_LEVEL_MISSING",
            sheetId: sheet.id,
            viewId: view.id,
            message: `${label} level scope references a missing level`,
          });
      }
      if (
        view.kind === "plan" &&
        scaleValid &&
        !planViewportWindow(project, view).contentFits
      )
        add({
          severity: "warning",
          code: "VIEW_CROPPED",
          sheetId: sheet.id,
          viewId: view.id,
          message: `${label} is cropped at 1:${view.scale}`,
        });
      if (view.kind !== "schedule" && !view.locked)
        add({
          severity: "info",
          code: "VIEW_UNLOCKED",
          sheetId: sheet.id,
          viewId: view.id,
          message: `${label} is not locked`,
        });
    }
  }

  return diagnostics.sort(
    (left, right) =>
      severityRank[left.severity] - severityRank[right.severity] ||
      left.code.localeCompare(right.code) ||
      left.sheetId.localeCompare(right.sheetId) ||
      (left.viewId ?? "").localeCompare(right.viewId ?? "") ||
      left.message.localeCompare(right.message),
  );
};
