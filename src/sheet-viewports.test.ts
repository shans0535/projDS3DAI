import { describe, expect, it } from "vitest";
import { createInitialProject } from "./initial-project";
import {
  isValidSheetFrame,
  panPlanViewportCenter,
  planViewportWindow,
  sheetFramesOverlap,
  sheetPanMoved,
} from "./sheet-viewports";

describe("model-linked sheet viewports", () => {
  it("rejects frames outside printable space or overlapping reserved content", () => {
    expect(
      isValidSheetFrame({ position: [10, 10], size: [100, 100] }, []),
    ).toBe(true);
    expect(isValidSheetFrame({ position: [5, 10], size: [100, 100] }, [])).toBe(
      false,
    );
    expect(
      isValidSheetFrame({ position: [300, 260], size: [50, 20] }, []),
    ).toBe(false);
    expect(
      isValidSheetFrame({ position: [100, 100], size: [100, 100] }, [
        { position: [150, 150], size: [30, 30] },
      ]),
    ).toBe(false);
  });

  it("allows adjacent frames without treating touching edges as overlap", () => {
    expect(
      sheetFramesOverlap(
        { position: [10, 10], size: [100, 100] },
        { position: [110, 10], size: [100, 100] },
      ),
    ).toBe(false);
  });

  it("derives real-world viewport extents from paper size and drawing scale", () => {
    const project = createInitialProject();
    const view = {
      ...project.sheets[0].views.find(({ kind }) => kind === "plan")!,
      size: [200, 150] as [number, number],
      scale: 100 as const,
    };

    const window = planViewportWindow(project, view);
    expect(window.width).toBe(20);
    expect(window.height).toBe(15);
    expect(window.scale).toBe(100);
  });

  it("persists an explicit model crop center independently of the frame", () => {
    const project = createInitialProject();
    const view = {
      ...project.sheets[0].views.find(({ kind }) => kind === "plan")!,
      size: [200, 150] as [number, number],
      scale: 100 as const,
      cropCenter: [12, -4] as [number, number],
    };

    const window = planViewportWindow(project, view);
    expect(window.minX + window.width / 2).toBe(12);
    expect(window.minY + window.height / 2).toBe(-4);
  });

  it("treats a short pointer press as a click rather than a crop pan", () => {
    expect(sheetPanMoved([1, 1])).toBe(false);
    expect(sheetPanMoved([4, 0])).toBe(true);
  });

  it("converts pointer drag distance into a scale-accurate model crop center", () => {
    const center = panPlanViewportCenter(
      {
        minX: 0,
        minY: -5,
        width: 20,
        height: 10,
        scale: 100,
        contentFits: true,
      },
      [50, -20],
      [200, 100],
    );

    expect(center).toEqual([5, 2]);
  });

  it("ignores panning when the displayed viewport has no dimensions", () => {
    expect(
      panPlanViewportCenter(
        {
          minX: 0,
          minY: -5,
          width: 20,
          height: 10,
          scale: 100,
          contentFits: true,
        },
        [50, 20],
        [0, 100],
      ),
    ).toEqual([10, 0]);
  });

  it("reports when linked model content exceeds the scale-accurate viewport", () => {
    const project = createInitialProject();
    const view = {
      ...project.sheets[0].views.find(({ kind }) => kind === "plan")!,
      size: [20, 20] as [number, number],
      scale: 50 as const,
    };

    expect(planViewportWindow(project, view).contentFits).toBe(false);
  });
});
