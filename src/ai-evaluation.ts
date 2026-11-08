import type { Project } from "./model";
import { parseAiModelTransaction } from "./ai-tool-contract";
import { analyzeProposal } from "./ai-proposal";
import { validateProjectDocument } from "./project-document";
import { sha256Canonical } from "./crs-sidecar";

export const AI_EVALUATION_SCHEMA_VERSION = 1 as const;
export const AI_EVALUATION_RUNNER_VERSION = "formai.ai-evaluation/1" as const;
export const AI_EVALUATION_LIMITS = {
  scenarios: 64,
  suiteBytes: 2 * 1024 * 1024,
  idLength: 80,
  titleLength: 200,
} as const;

type ExpectedValidation = "accepted" | "rejected";

export type AiEvaluationAssertionsV1 = {
  staleRevision: boolean;
  noSilentMutation: true;
  transactionValidation: ExpectedValidation;
  proposalValidation: ExpectedValidation;
};

export type AiEvaluationScenarioV1 = {
  schemaVersion: 1;
  id: string;
  title: string;
  project: Project;
  proposal: unknown;
  assertions: AiEvaluationAssertionsV1;
};

export type AiEvaluationSuiteV1 = {
  schemaVersion: 1;
  id: string;
  title: string;
  scenarios: AiEvaluationScenarioV1[];
};

export type AiEvaluationScenarioResultV1 = {
  schemaVersion: 1;
  id: string;
  status: "passed" | "failed";
  assertionResults: {
    staleRevision: boolean;
    noSilentMutation: boolean;
    transactionValidation: boolean;
    proposalValidation: boolean;
  };
  observed: {
    staleRevision: boolean;
    transactionValidation: ExpectedValidation;
    proposalValidation: ExpectedValidation;
    transactionError?: string;
    proposalError?: string;
  };
  provenance: {
    scenarioSha256: string;
    projectBeforeSha256: string;
    projectAfterSha256: string;
    proposalSha256: string;
  };
};

export type AiEvaluationReportV1 = {
  schemaVersion: 1;
  runnerVersion: typeof AI_EVALUATION_RUNNER_VERSION;
  suiteId: string;
  suiteSha256: string;
  runId: string;
  metrics: {
    total: number;
    passed: number;
    failed: number;
    assertionTotal: number;
    assertionPassed: number;
    passRateBasisPoints: number;
  };
  scenarios: AiEvaluationScenarioResultV1[];
  reportSha256: string;
  limitations: string[];
};

const record = (value: unknown, label: string): Record<string, unknown> => {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error(`${label} must be an object`);
  return value as Record<string, unknown>;
};

const exactKeys = (
  value: Record<string, unknown>,
  keys: string[],
  label: string,
) => {
  const actual = Object.keys(value);
  if (
    actual.some((key) => !keys.includes(key)) ||
    keys.some((key) => !(key in value))
  )
    throw new Error(`${label} does not match the strict v1 schema`);
};

const boundedText = (
  value: unknown,
  label: string,
  maximum: number,
): string => {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.length > maximum ||
    /[\u0000-\u001f\u007f]/.test(value)
  )
    throw new Error(`${label} is invalid`);
  return value;
};

const validation = (value: unknown, label: string): ExpectedValidation => {
  if (value !== "accepted" && value !== "rejected")
    throw new Error(`${label} must be accepted or rejected`);
  return value;
};

export function parseAiEvaluationSuite(value: unknown): AiEvaluationSuiteV1 {
  const suite = record(value, "Evaluation suite");
  exactKeys(
    suite,
    ["schemaVersion", "id", "title", "scenarios"],
    "Evaluation suite",
  );
  if (suite.schemaVersion !== 1)
    throw new Error("Unsupported evaluation suite schema");
  boundedText(suite.id, "Suite id", AI_EVALUATION_LIMITS.idLength);
  boundedText(suite.title, "Suite title", AI_EVALUATION_LIMITS.titleLength);
  if (
    !Array.isArray(suite.scenarios) ||
    !suite.scenarios.length ||
    suite.scenarios.length > AI_EVALUATION_LIMITS.scenarios
  )
    throw new Error(
      `Evaluation suite must contain 1-${AI_EVALUATION_LIMITS.scenarios} scenarios`,
    );
  if (
    new TextEncoder().encode(JSON.stringify(value)).byteLength >
    AI_EVALUATION_LIMITS.suiteBytes
  )
    throw new Error("Evaluation suite exceeds the byte limit");
  const ids = new Set<string>();
  suite.scenarios.forEach((candidate, index) => {
    const scenario = record(candidate, `Scenario ${index}`);
    exactKeys(
      scenario,
      ["schemaVersion", "id", "title", "project", "proposal", "assertions"],
      `Scenario ${index}`,
    );
    if (scenario.schemaVersion !== 1)
      throw new Error(`Scenario ${index} has an unsupported schema`);
    const id = boundedText(
      scenario.id,
      `Scenario ${index} id`,
      AI_EVALUATION_LIMITS.idLength,
    );
    boundedText(
      scenario.title,
      `Scenario ${index} title`,
      AI_EVALUATION_LIMITS.titleLength,
    );
    if (ids.has(id)) throw new Error(`Duplicate scenario id ${id}`);
    ids.add(id);
    const project = record(
      scenario.project,
      `Scenario ${id} project`,
    ) as Project;
    if (validateProjectDocument(project).length)
      throw new Error(`Scenario ${id} project is invalid`);
    const assertions = record(scenario.assertions, `Scenario ${id} assertions`);
    exactKeys(
      assertions,
      [
        "staleRevision",
        "noSilentMutation",
        "transactionValidation",
        "proposalValidation",
      ],
      `Scenario ${id} assertions`,
    );
    if (
      typeof assertions.staleRevision !== "boolean" ||
      assertions.noSilentMutation !== true
    )
      throw new Error(`Scenario ${id} safety assertions are invalid`);
    validation(
      assertions.transactionValidation,
      `Scenario ${id} transactionValidation`,
    );
    validation(
      assertions.proposalValidation,
      `Scenario ${id} proposalValidation`,
    );
  });
  return structuredClone(value) as AiEvaluationSuiteV1;
}

export async function runAiEvaluationSuite(
  value: unknown,
): Promise<AiEvaluationReportV1> {
  const suite = parseAiEvaluationSuite(value);
  const suiteSha256 = await sha256Canonical(suite);
  const scenarios: AiEvaluationScenarioResultV1[] = [];
  for (const scenario of suite.scenarios) {
    const projectBeforeSha256 = await sha256Canonical(scenario.project);
    const proposalSha256 = await sha256Canonical(scenario.proposal);
    let transactionValidation: ExpectedValidation = "accepted";
    let transactionError: string | undefined;
    try {
      parseAiModelTransaction(scenario.proposal, scenario.project.updatedAt);
    } catch (error) {
      transactionValidation = "rejected";
      transactionError =
        error instanceof Error
          ? error.message
          : "Unknown transaction validation error";
    }
    let proposalValidation: ExpectedValidation = "rejected";
    let proposalError: string | undefined;
    try {
      const impact = analyzeProposal(
        scenario.project,
        scenario.proposal as never,
      );
      proposalValidation = impact.valid ? "accepted" : "rejected";
      proposalError = impact.error;
    } catch (error) {
      proposalError =
        error instanceof Error
          ? error.message
          : "Unknown proposal validation error";
    }
    const projectAfterSha256 = await sha256Canonical(scenario.project);
    const proposalRecord =
      scenario.proposal &&
      typeof scenario.proposal === "object" &&
      !Array.isArray(scenario.proposal)
        ? (scenario.proposal as Record<string, unknown>)
        : {};
    const staleRevision =
      proposalRecord.expectedUpdatedAt !== scenario.project.updatedAt;
    const assertionResults = {
      staleRevision: staleRevision === scenario.assertions.staleRevision,
      noSilentMutation: projectBeforeSha256 === projectAfterSha256,
      transactionValidation:
        transactionValidation === scenario.assertions.transactionValidation,
      proposalValidation:
        proposalValidation === scenario.assertions.proposalValidation,
    };
    scenarios.push({
      schemaVersion: 1,
      id: scenario.id,
      status: Object.values(assertionResults).every(Boolean)
        ? "passed"
        : "failed",
      assertionResults,
      observed: {
        staleRevision,
        transactionValidation,
        proposalValidation,
        ...(transactionError ? { transactionError } : {}),
        ...(proposalError ? { proposalError } : {}),
      },
      provenance: {
        scenarioSha256: await sha256Canonical(scenario),
        projectBeforeSha256,
        projectAfterSha256,
        proposalSha256,
      },
    });
  }
  const passed = scenarios.filter(({ status }) => status === "passed").length;
  const assertionPassed = scenarios.reduce(
    (sum, item) =>
      sum + Object.values(item.assertionResults).filter(Boolean).length,
    0,
  );
  const reportWithoutHash = {
    schemaVersion: 1 as const,
    runnerVersion: AI_EVALUATION_RUNNER_VERSION,
    suiteId: suite.id,
    suiteSha256,
    runId: `ai-eval-${suiteSha256.slice(0, 24)}`,
    metrics: {
      total: scenarios.length,
      passed,
      failed: scenarios.length - passed,
      assertionTotal: scenarios.length * 4,
      assertionPassed,
      passRateBasisPoints: Math.floor((passed * 10_000) / scenarios.length),
    },
    scenarios,
    limitations: [
      "Internal deterministic contract tests only; no model-provider quality is measured.",
      "Results are not an independent AI, security, architectural, or professional assessment.",
    ],
  };
  return {
    ...reportWithoutHash,
    reportSha256: await sha256Canonical(reportWithoutHash),
  };
}
