import { describe, expect, it } from "vitest";
import { validateProjectDocument } from "./project-document";
import { evaluateConstructionQualification } from "./construction-qualification";
import { createNorthlightCompleteWorkflowDemo } from "./demo-projects";
import { createPresentationContext } from "./presentation-context";

describe("complete workflow demonstration", () => {
  it("contains a complete synthetic multidisciplinary dataset", () => {
    const demo = createNorthlightCompleteWorkflowDemo();
    expect(validateProjectDocument(demo.project)).toEqual([]);
    expect(demo.manifest.status).toBe("synthetic-complete-workflow-demo");
    expect(demo.manifest.transferableApproval).toBe(false);
    expect(demo.manifest.datasets).toHaveLength(12);
    expect(demo.manifest.deliverables).toHaveLength(7);
    expect(demo.project.sheets.length).toBeGreaterThanOrEqual(4);
    expect(demo.project.propertySets.length).toBeGreaterThanOrEqual(4);
  });

  it("presents recognizable hospital arrival, facade, and helipad cues", () => {
    const demo = createNorthlightCompleteWorkflowDemo();
    const context = createPresentationContext(demo.project);
    const ids = new Set(context.map((primitive) => primitive.id));
    expect(ids).toContain("hospital-arrival-road");
    expect(ids).toContain("hospital-emergency-sign-band");
    expect(ids).toContain("hospital-main-vestibule");
    expect(ids).toContain("hospital-helipad-disc");
    expect(
      context.filter((primitive) =>
        primitive.id.startsWith("hospital-glazing-"),
      ),
    ).toHaveLength(16);
  });

  it("never converts synthetic demo data into construction authority", () => {
    const demo = createNorthlightCompleteWorkflowDemo();
    const result = evaluateConstructionQualification(
      demo.project,
      demo.qualification,
    );
    expect(result.qualified).toBe(false);
    expect(result.blockers.length).toBeGreaterThan(10);
    expect(demo.manifest.disclaimer).toContain("do not authorize construction");
  });
});
