import { describe, expect, it } from "vitest";
import { analyzeDocumentation } from "./documentation-diagnostics";
import { createInitialProject } from "./initial-project";
import type { DrawingSheet, SheetView } from "./model";

const diagnosticCodes = (project: ReturnType<typeof createInitialProject>) =>
  analyzeDocumentation(project).map(({ code }) => code);

const baseSheet = (views: SheetView[] = []): DrawingSheet => ({
  id: "sheet-test",
  number: "A-001",
  name: "Test sheet",
  paper: "A3",
  revision: "01",
  revisions: [
    {
      id: "revision-01",
      code: "01",
      description: "Issue",
      issuedAt: "2026-01-01T00:00:00.000Z",
    },
  ],
  views,
});

const baseView = (overrides: Partial<SheetView> = {}): SheetView => ({
  id: "view-test",
  name: "Test plan",
  kind: "plan",
  levelId: "level-ground",
  scale: 100,
  position: [20, 20],
  size: [100, 100],
  locked: true,
  ...overrides,
});

describe("AI-readable documentation diagnostics", () => {
  it("reports cropped and unlocked model-linked views with structured codes", () => {
    const project = createInitialProject();
    const plan = project.sheets
      .flatMap(({ views }) => views)
      .find(({ kind }) => kind === "plan")!;
    plan.size = [20, 20];
    plan.scale = 50;
    plan.locked = false;

    const diagnostics = analyzeDocumentation(project).filter(
      ({ viewId }) => viewId === plan.id,
    );
    expect(diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          severity: "warning",
          code: "VIEW_CROPPED",
          sheetId: expect.any(String),
          viewId: plan.id,
        }),
        expect.objectContaining({
          severity: "info",
          code: "VIEW_UNLOCKED",
          sheetId: expect.any(String),
          viewId: plan.id,
        }),
      ]),
    );
  });

  it("reports blank and duplicate sheet numbers and view identities", () => {
    const project = createInitialProject();
    const levelId = project.levels[0].id;
    project.sheets = [
      baseSheet([baseView({ levelId, id: "shared", name: "Shared" })]),
      {
        ...baseSheet([
          baseView({
            levelId,
            id: "shared",
            name: "Shared",
            position: [130, 20],
          }),
        ]),
        id: "sheet-two",
        number: "a-001",
      },
      {
        ...baseSheet(),
        id: "sheet-three",
        number: " ",
        views: [baseView({ id: " ", name: " ", levelId })],
      },
    ];
    expect(diagnosticCodes(project)).toEqual(
      expect.arrayContaining([
        "SHEET_NUMBER_BLANK",
        "SHEET_NUMBER_DUPLICATE",
        "VIEW_ID_BLANK",
        "VIEW_ID_DUPLICATE",
        "VIEW_NAME_BLANK",
        "VIEW_NAME_DUPLICATE",
      ]),
    );
  });

  it("checks printable bounds, title-block collisions, and each viewport pair", () => {
    const project = createInitialProject();
    const levelId = project.levels[0].id;
    project.sheets = [
      baseSheet([
        baseView({
          id: "outside",
          name: "Outside",
          levelId,
          position: [5, 20],
        }),
        baseView({ id: "first", name: "First", levelId, position: [20, 20] }),
        baseView({ id: "second", name: "Second", levelId, position: [50, 50] }),
        baseView({
          id: "title",
          name: "Title",
          levelId,
          position: [300, 255],
          size: [50, 20],
        }),
      ]),
    ];
    const diagnostics = analyzeDocumentation(project);
    expect(
      diagnostics.find(
        ({ viewId, code }) =>
          viewId === "outside" && code === "VIEW_FRAME_OUTSIDE_PRINTABLE",
      ),
    ).toBeDefined();
    expect(
      diagnostics.find(
        ({ viewId, code }) =>
          viewId === "title" && code === "VIEW_TITLE_BLOCK_COLLISION",
      ),
    ).toBeDefined();
    expect(
      diagnostics.find(
        ({ viewId, code }) =>
          viewId === "second" && code === "VIEWPORT_OVERLAP",
      )?.message,
    ).toContain("First");
  });

  it("validates levels, runtime scales, and schedule scope without throwing", () => {
    const project = createInitialProject();
    project.sheets = [
      baseSheet([
        baseView({
          id: "plan",
          name: "Plan",
          levelId: "missing",
          scale: 75 as SheetView["scale"],
        }),
        baseView({
          id: "section",
          name: "Section",
          kind: "section",
          levelId: "missing",
          position: [130, 20],
        }),
        baseView({
          id: "schedule",
          name: "Schedule",
          kind: "schedule",
          levelId: "missing",
          position: [240, 20],
          scheduleScope: "invalid" as SheetView["scheduleScope"],
        }),
        baseView({
          id: "level-schedule",
          name: "Level schedule",
          kind: "schedule",
          levelId: "missing",
          position: [20, 130],
          scheduleScope: "level",
        }),
      ]),
    ];
    expect(diagnosticCodes(project)).toEqual(
      expect.arrayContaining([
        "VIEW_SCALE_INVALID",
        "VIEW_LEVEL_MISSING",
        "VIEW_LEVEL_MISSING",
        "SCHEDULE_SCOPE_INVALID",
        "SCHEDULE_LEVEL_MISSING",
      ]),
    );
  });

  it("validates current revision coverage and chronological valid dates", () => {
    const project = createInitialProject();
    project.sheets = [
      {
        ...baseSheet(),
        revision: "03",
        revisions: [
          {
            id: "r1",
            code: "01",
            description: "First",
            issuedAt: "2026-02-01",
          },
          {
            id: "r2",
            code: "02",
            description: "Second",
            issuedAt: "2026-01-01",
          },
          {
            id: "r3",
            code: "04",
            description: "Invalid",
            issuedAt: "not-a-date",
          },
        ],
      },
    ];
    expect(diagnosticCodes(project)).toEqual(
      expect.arrayContaining([
        "REVISION_CURRENT_MISSING",
        "REVISION_DATE_NON_MONOTONIC",
        "REVISION_DATE_INVALID",
      ]),
    );
  });

  it("returns stable severity/code/sheet/view ordering", () => {
    const project = createInitialProject();
    project.sheets = [
      baseSheet([baseView({ locked: false, scale: 75 as SheetView["scale"] })]),
    ];
    const first = analyzeDocumentation(project);
    const second = analyzeDocumentation(structuredClone(project));
    expect(second).toEqual(first);
    expect(first.map(({ severity }) => severity)).toEqual(["error", "info"]);
    expect(
      first.every(({ code, sheetId, message }) =>
        Boolean(code && sheetId && message),
      ),
    ).toBe(true);
  });

  it("reports empty sheets", () => {
    const project = createInitialProject();
    project.sheets = [baseSheet()];
    expect(diagnosticCodes(project)).toContain("SHEET_EMPTY");
  });
});
