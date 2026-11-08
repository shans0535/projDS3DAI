import { describe, expect, it } from "vitest";
import { createInitialProject } from "./initial-project";
import {
  evaluateCompliance,
  exportComplianceEvaluationJson,
  exportComplianceRulePackJson,
  ILLUSTRATIVE_COMPLIANCE_PROFILE,
  markComplianceStale,
  parseComplianceRulePackJson,
  type ComplianceRulePack,
} from "./compliance-engine";

const packWith = (
  rule: ComplianceRulePack["rules"][number],
): ComplianceRulePack => ({
  ...structuredClone(ILLUSTRATIVE_COMPLIANCE_PROFILE),
  id: "test-pack",
  profileKind: "user-supplied",
  rules: [rule],
});
const baseRule = (
  type: ComplianceRulePack["rules"][number]["type"],
  value: number,
  unit: ComplianceRulePack["rules"][number]["threshold"]["unit"],
): ComplianceRulePack["rules"][number] => ({
  id: "test-rule",
  type,
  description: "Test threshold",
  severity: "warning",
  threshold: { value, unit },
  sourceCitationIds: ["illustrative-guidance"],
});

describe("bounded deterministic compliance engine", () => {
  it("normalizes units and treats exact boundary values as passing", () => {
    const project = createInitialProject();
    const door = project.openings.find(({ type }) => type === "door")!;
    door.width = 0.9;
    const result = evaluateCompliance(
      project,
      packWith(baseRule("door-clear-width-min", 900, "mm")),
      { asOf: "2026-06-01" },
    ).results[0];
    expect(result).toMatchObject({
      status: "pass",
      evidence: { measuredValue: 0.9, requiredValue: 0.9, unit: "m" },
    });
  });

  it("reports fail, applicability, not-applicable and missing data distinctly", () => {
    const project = createInitialProject();
    const door = project.openings.find(({ type }) => type === "door")!;
    door.width = 0.8;
    let rule = {
      ...baseRule("door-clear-width-min", 0.9, "m"),
      applicability: { entityIds: [door.id] },
    };
    expect(
      evaluateCompliance(project, packWith(rule), { asOf: "2026-06-01" })
        .results[0].status,
    ).toBe("fail");
    rule = { ...rule, applicability: { entityIds: ["missing"] } };
    expect(
      evaluateCompliance(project, packWith(rule), { asOf: "2026-06-01" })
        .results[0].status,
    ).toBe("not-applicable");
    expect(
      evaluateCompliance(
        project,
        packWith(baseRule("room-headroom-min", 2.1, "m")),
        { asOf: "2026-06-01" },
      ).results[0].status,
    ).toBe("insufficient-data");
    expect(
      evaluateCompliance(
        project,
        packWith(baseRule("door-clear-width-min", 0.9, "m")),
        { asOf: "2025-01-01" },
      ).results[0].status,
    ).toBe("not-applicable");
  });

  it("evaluates modeled stair, daylight, and early-energy values", () => {
    const project = createInitialProject();
    project.site = {
      location: {
        latitude: 51.5,
        longitude: 0,
        elevation: 0,
        trueNorth: 0,
        timeZone: "UTC",
      },
      terrainPoints: [],
      climateSummary: {
        sourceName: "fixture",
        locationName: "Fixture",
        recordCount: 8760,
        dryBulbMean: 10,
        dryBulbMinimum: -5,
        dryBulbMaximum: 28,
        relativeHumidityMean: 60,
        globalHorizontalRadiation: 900000,
        directNormalRadiation: 700000,
        diffuseHorizontalRadiation: 300000,
        heatingDegreeHours: 50000,
        coolingDegreeHours: 5000,
      },
    };
    const selected = ILLUSTRATIVE_COMPLIANCE_PROFILE.rules.filter(({ type }) =>
      [
        "stair-riser-max",
        "stair-tread-min",
        "daylight-ratio-min",
        "energy-intensity-max",
      ].includes(type),
    );
    const evaluation = evaluateCompliance(
      project,
      { ...ILLUSTRATIVE_COMPLIANCE_PROFILE, rules: selected },
      { asOf: "2026-06-01" },
    );
    expect(new Set(evaluation.results.map(({ ruleType }) => ruleType))).toEqual(
      new Set(selected.map(({ type }) => type)),
    );
    expect(
      evaluation.results.every(({ status }) =>
        ["pass", "fail", "not-applicable", "insufficient-data"].includes(
          status,
        ),
      ),
    ).toBe(true);
  });

  it("rejects malformed, unknown, mismatched-unit, and over-limit packs", () => {
    expect(() => parseComplianceRulePackJson("{")).toThrow("valid JSON");
    const unknown = {
      ...structuredClone(ILLUSTRATIVE_COMPLIANCE_PROFILE),
      rules: [{ ...baseRule("door-clear-width-min", 1, "m"), type: "script" }],
    };
    expect(() => parseComplianceRulePackJson(JSON.stringify(unknown))).toThrow(
      "unsupported",
    );
    expect(() =>
      parseComplianceRulePackJson(
        JSON.stringify(packWith(baseRule("room-area-min", 2, "mm"))),
      ),
    ).toThrow("units or bounds");
    const extra = {
      ...structuredClone(ILLUSTRATIVE_COMPLIANCE_PROFILE),
      executable: "no",
    };
    expect(() => parseComplianceRulePackJson(JSON.stringify(extra))).toThrow(
      "not supported",
    );
    const missingLicense = structuredClone(
      ILLUSTRATIVE_COMPLIANCE_PROFILE,
    ) as any;
    delete missingLicense.provenance.license;
    expect(() =>
      parseComplianceRulePackJson(JSON.stringify(missingLicense)),
    ).toThrow("license is required");
    const badHash = structuredClone(ILLUSTRATIVE_COMPLIANCE_PROFILE);
    badHash.provenance.contentSha256 = "sha256-example";
    expect(() => parseComplianceRulePackJson(JSON.stringify(badHash))).toThrow(
      "lowercase SHA-256",
    );
    const tooMany = {
      ...structuredClone(ILLUSTRATIVE_COMPLIANCE_PROFILE),
      rules: Array.from({ length: 101 }, (_, index) => ({
        ...baseRule("door-clear-width-min", 1, "m"),
        id: `r-${index}`,
      })),
    };
    expect(() => parseComplianceRulePackJson(JSON.stringify(tooMany))).toThrow(
      "1 to 100",
    );
  });

  it("is deterministic, bounded, revision-bound, stale-aware, and JSON-exportable", () => {
    const project = createInitialProject();
    const first = evaluateCompliance(project, ILLUSTRATIVE_COMPLIANCE_PROFILE, {
      asOf: "2026-06-01",
      maxResults: 2,
    });
    const second = evaluateCompliance(
      project,
      ILLUSTRATIVE_COMPLIANCE_PROFILE,
      { asOf: "2026-06-01", maxResults: 2 },
    );
    expect(first).toEqual(second);
    expect(first.results).toHaveLength(2);
    expect(first.truncated).toBe(true);
    expect(
      first.results.every(
        ({ modelRevision }) => modelRevision === project.updatedAt,
      ),
    ).toBe(true);
    expect(JSON.parse(exportComplianceEvaluationJson(first))).toEqual(first);
    expect(
      parseComplianceRulePackJson(
        exportComplianceRulePackJson(ILLUSTRATIVE_COMPLIANCE_PROFILE),
      ),
    ).toEqual(ILLUSTRATIVE_COMPLIANCE_PROFILE);
    expect(
      markComplianceStale(first, { ...project, updatedAt: "new-revision" })
        .stale,
    ).toBe(true);
  });
});
