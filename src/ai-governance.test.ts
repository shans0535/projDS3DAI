import { describe, expect, it } from "vitest";
import { createEmptyProject } from "./model";
import { createAiProjectContext } from "./ai-context";
import {
  createAiAuditDashboard,
  createAiAuditRecord,
  createAiRetrievalSource,
  assembleAiGovernedContext,
  DEFAULT_AI_POLICY,
} from "./ai-governance";
import type { AiImageAttachment } from "./ai-images";

const context = () => {
  const project = createEmptyProject("Governed context");
  project.updatedAt = "revision-7";
  return createAiProjectContext(project, "summary");
};
const policy = {
  ...DEFAULT_AI_POLICY,
  retrieval: "consented_only" as const,
  externalProviders: "allow_with_consent" as const,
};
const source = () =>
  createAiRetrievalSource({
    id: "brief",
    kind: "user_note",
    title: "Client brief",
    sourceRevision: "brief-v2",
    projectRevision: "revision-7",
    sensitivity: "internal",
    content:
      "Contact alex@example.com; api_key=do-not-send. Preserve the courtyard.",
  });

const image = (): AiImageAttachment => ({
  id: "img-a",
  purpose: "reference",
  mediaType: "image/png",
  width: 20,
  height: 20,
  bytes: 80,
  sha256: "a".repeat(64),
  projectRevision: "revision-7",
  dataBase64: "raw",
});

describe("AI retrieval and governance contract", () => {
  it("requires exact opt-in consent, redacts personal data, and retains revision-bound provenance", async () => {
    const retrieval = await source();
    const result = await assembleAiGovernedContext({
      requestId: "request-1",
      context: context(),
      sources: [retrieval],
      consent: {
        granted: true,
        requestId: "request-1",
        projectRevision: "revision-7",
        sourceIds: ["brief"],
      },
      images: [image()],
      policy,
      external: true,
    });
    expect(result.retrieval[0].content).toBe(
      "Contact [REDACTED]; [REDACTED] Preserve the courtyard.",
    );
    expect(result.retrievalProvenance[0]).toMatchObject({
      sourceRevision: "brief-v2",
      projectRevision: "revision-7",
      redactions: 2,
      contentSha256: retrieval.contentSha256,
    });
    expect(result.retrievalProvenance[0]).not.toHaveProperty("content");
    expect(result.imageProvenance[0]).not.toHaveProperty("dataBase64");
  });

  it("fails closed for missing or replayed consent, stale sources, tampering, sensitivity, policy, and bounds", async () => {
    const retrieval = await source();
    const base = {
      requestId: "request-1",
      context: context(),
      sources: [retrieval],
      policy,
      external: false,
    };
    await expect(assembleAiGovernedContext(base)).rejects.toThrow(
      "explicit per-request consent",
    );
    await expect(
      assembleAiGovernedContext({
        ...base,
        consent: {
          granted: true,
          requestId: "other",
          projectRevision: "revision-7",
          sourceIds: ["brief"],
        },
      }),
    ).rejects.toThrow("not bound");
    await expect(
      assembleAiGovernedContext({
        ...base,
        consent: {
          granted: true,
          requestId: "request-1",
          projectRevision: "revision-7",
          sourceIds: [],
        },
      }),
    ).rejects.toThrow("exactly match");
    await expect(
      assembleAiGovernedContext({
        ...base,
        sources: [{ ...retrieval, projectRevision: "old" }],
        consent: {
          granted: true,
          requestId: "request-1",
          projectRevision: "revision-7",
          sourceIds: ["brief"],
        },
      }),
    ).rejects.toThrow("stale");
    await expect(
      assembleAiGovernedContext({
        ...base,
        sources: [{ ...retrieval, content: `${retrieval.content}!` }],
        consent: {
          granted: true,
          requestId: "request-1",
          projectRevision: "revision-7",
          sourceIds: ["brief"],
        },
      }),
    ).rejects.toThrow("hash");
    await expect(
      assembleAiGovernedContext({
        ...base,
        sources: [{ ...retrieval, sensitivity: "confidential" }],
        consent: {
          granted: true,
          requestId: "request-1",
          projectRevision: "revision-7",
          sourceIds: ["brief"],
        },
      }),
    ).rejects.toThrow("sensitivity");
    await expect(
      assembleAiGovernedContext({ ...base, policy: DEFAULT_AI_POLICY }),
    ).rejects.toThrow("denies retrieval");
    await expect(
      assembleAiGovernedContext({
        requestId: "request-1",
        context: context(),
        images: [{ ...image(), projectRevision: "old" }],
        policy,
        external: false,
      }),
    ).rejects.toThrow("current project revision");
  });

  it("enforces external-provider policy independently of image consent", async () => {
    await expect(
      assembleAiGovernedContext({
        requestId: "request-1",
        context: context(),
        policy: DEFAULT_AI_POLICY,
        external: true,
      }),
    ).rejects.toThrow("denies external providers");
  });

  it("builds deterministic bounded audit records and dashboard summaries", async () => {
    const prepared = await createAiAuditRecord({
      requestId: "request-1",
      projectId: "project-1",
      projectRevision: "revision-7",
      event: "context_prepared",
      provider: "local",
      at: "2026-01-01T00:00:00.000Z",
      retrievalSourceCount: 1,
      imageCount: 1,
      external: false,
      policyDecision: "allowed",
      contextScope: "summary",
      provenanceSha256: "a".repeat(64),
      detail: "Consent and policy validated",
    });
    const repeated = await createAiAuditRecord({
      requestId: "request-1",
      projectId: "project-1",
      projectRevision: "revision-7",
      event: "context_prepared",
      provider: "local",
      at: "2026-01-01T00:00:00.000Z",
      retrievalSourceCount: 1,
      imageCount: 1,
      external: false,
      policyDecision: "allowed",
      contextScope: "summary",
      provenanceSha256: "a".repeat(64),
      detail: "Consent and policy validated",
    });
    expect(prepared).toEqual(repeated);
    const denied = await createAiAuditRecord({
      requestId: "request-2",
      projectId: "project-1",
      projectRevision: "revision-7",
      event: "policy_denied",
      provider: "external",
      at: "2026-01-02T00:00:00.000Z",
      retrievalSourceCount: 0,
      imageCount: 0,
      external: true,
      policyDecision: "denied",
      contextScope: "summary",
      provenanceSha256: "b".repeat(64),
      detail: "External provider disabled",
    });
    expect(createAiAuditDashboard([prepared, denied])).toMatchObject({
      total: 2,
      allowed: 1,
      denied: 1,
      external: 1,
      retrievalSources: 1,
      images: 1,
    });
  });
});
