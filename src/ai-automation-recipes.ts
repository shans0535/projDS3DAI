import { sha256CanonicalSync } from "./deterministic-hash";
import type { ConversationStorage } from "./ai-conversation-store";

export const AUTOMATION_LIMITS = {
  recipes: 64,
  steps: 32,
  audit: 256,
  bytes: 512_000,
} as const;
export type AutomationTrigger = { kind: "manual" | "event"; event?: string };
export type AutomationStep = {
  action: string;
  input: Record<string, string | number | boolean>;
};
export type AutomationRecipe = {
  schemaVersion: 1;
  id: string;
  projectId: string;
  revision: string;
  name: string;
  trigger: AutomationTrigger;
  steps: AutomationStep[];
  maxActions: number;
  maxCost: number;
  digest: string;
};
export type AutomationAudit = {
  sequence: number;
  recipeId: string;
  runId: string;
  outcome: "dry_run" | "applied" | "cancelled" | "failed";
  detail: string;
  previousHash: string;
  hash: string;
};
type Data = {
  schemaVersion: 1;
  projectId: string;
  recipes: AutomationRecipe[];
  audit: AutomationAudit[];
  digest: string;
};
const ZERO = "0".repeat(64);
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" &&
  value !== null &&
  !Array.isArray(value) &&
  Object.getPrototypeOf(value) === Object.prototype;
const exactKeys = (value: Record<string, unknown>, keys: readonly string[]) => {
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  return (
    actual.length === expected.length &&
    actual.every((key, index) => key === expected[index])
  );
};
const without = <T extends { digest: string }>(value: T) => {
  const { digest: _digest, ...rest } = value;
  return rest;
};
const auditWithoutHash = (value: AutomationAudit) => {
  const { hash: _hash, ...rest } = value;
  return rest;
};
const validText = (value: string, max = 200) =>
  !!value.trim() && value.length <= max && !/[\u0000-\u001f\u007f]/.test(value);
const verifyRecipe = (recipe: AutomationRecipe, projectId: string) => {
  if (
    !isRecord(recipe) ||
    !exactKeys(recipe, [
      "schemaVersion",
      "id",
      "projectId",
      "revision",
      "name",
      "trigger",
      "steps",
      "maxActions",
      "maxCost",
      "digest",
    ]) ||
    !isRecord(recipe.trigger) ||
    !exactKeys(
      recipe.trigger,
      recipe.trigger.kind === "event" ? ["kind", "event"] : ["kind"],
    ) ||
    !Array.isArray(recipe.steps) ||
    recipe.steps.some(
      (step) =>
        !isRecord(step) ||
        !exactKeys(step, ["action", "input"]) ||
        !isRecord(step.input),
    ) ||
    recipe.schemaVersion !== 1 ||
    recipe.projectId !== projectId ||
    !validText(recipe.id, 100) ||
    !validText(recipe.revision, 100) ||
    !validText(recipe.name) ||
    !recipe.steps.length ||
    recipe.steps.length > AUTOMATION_LIMITS.steps ||
    !Number.isInteger(recipe.maxActions) ||
    recipe.maxActions < recipe.steps.length ||
    recipe.maxActions > AUTOMATION_LIMITS.steps ||
    !Number.isFinite(recipe.maxCost) ||
    recipe.maxCost < 0 ||
    (recipe.trigger.kind === "event" &&
      !validText(recipe.trigger.event ?? "", 100)) ||
    recipe.steps.some((step) => !validText(step.action, 100)) ||
    recipe.digest !== sha256CanonicalSync(without(recipe))
  )
    throw new Error("Automation recipe integrity or binding failure");
};
const verifyAudit = (audit: AutomationAudit[]) => {
  let previous = ZERO;
  audit.forEach((entry, index) => {
    if (
      entry.sequence !== index + 1 ||
      entry.previousHash !== previous ||
      entry.hash !== sha256CanonicalSync(auditWithoutHash(entry))
    )
      throw new Error("Automation audit hash-chain failure");
    previous = entry.hash;
  });
};

export class AutomationRecipeStore {
  private data: Data;
  private readonly key: string;
  constructor(
    private storage: ConversationStorage,
    private projectId: string,
    key?: string,
  ) {
    this.key =
      key ?? `formai.ai.automation.v1:${encodeURIComponent(projectId)}`;
    const raw = storage.getItem(this.key);
    if (!raw) {
      const base = {
        schemaVersion: 1 as const,
        projectId,
        recipes: [],
        audit: [],
      };
      this.data = { ...base, digest: sha256CanonicalSync(base) };
      return;
    }
    if (new TextEncoder().encode(raw).byteLength > AUTOMATION_LIMITS.bytes)
      throw new Error("Automation store byte limit exceeded");
    const data: unknown = JSON.parse(raw);
    if (
      !isRecord(data) ||
      !exactKeys(data, [
        "schemaVersion",
        "projectId",
        "recipes",
        "audit",
        "digest",
      ]) ||
      !Array.isArray(data.recipes) ||
      !Array.isArray(data.audit) ||
      data.schemaVersion !== 1 ||
      data.projectId !== projectId ||
      data.recipes.length > AUTOMATION_LIMITS.recipes ||
      data.audit.length > AUTOMATION_LIMITS.audit ||
      data.digest !== sha256CanonicalSync(without(data as Data))
    )
      throw new Error("Automation store integrity or binding failure");
    const verified = data as Data;
    verified.recipes.forEach((recipe) => verifyRecipe(recipe, projectId));
    verifyAudit(verified.audit);
    this.data = verified;
  }
  list() {
    return structuredClone(this.data.recipes);
  }
  save(
    input: Omit<AutomationRecipe, "schemaVersion" | "projectId" | "digest">,
  ) {
    const base = {
      ...structuredClone(input),
      schemaVersion: 1 as const,
      projectId: this.projectId,
    };
    const recipe = { ...base, digest: sha256CanonicalSync(base) };
    verifyRecipe(recipe, this.projectId);
    const index = this.data.recipes.findIndex((item) => item.id === recipe.id);
    if (index < 0 && this.data.recipes.length >= AUTOMATION_LIMITS.recipes)
      throw new Error("Automation recipe limit exceeded");
    index < 0
      ? this.data.recipes.push(recipe)
      : this.data.recipes.splice(index, 1, recipe);
    this.persist();
    return structuredClone(recipe);
  }
  matching(trigger: AutomationTrigger) {
    return this.list()
      .filter(
        (recipe) =>
          recipe.trigger.kind === trigger.kind &&
          (trigger.kind === "manual" || recipe.trigger.event === trigger.event),
      )
      .sort((a, b) => a.id.localeCompare(b.id));
  }
  record(
    recipeId: string,
    runId: string,
    outcome: AutomationAudit["outcome"],
    detail: string,
  ) {
    const previousHash =
      this.data.audit[this.data.audit.length - 1]?.hash ?? ZERO;
    const base = {
      sequence: this.data.audit.length + 1,
      recipeId,
      runId,
      outcome,
      detail,
      previousHash,
    };
    this.data.audit.push({ ...base, hash: sha256CanonicalSync(base) });
    this.persist();
  }
  history() {
    verifyAudit(this.data.audit);
    return structuredClone(this.data.audit);
  }
  private persist() {
    const base = without(this.data);
    this.data = { ...base, digest: sha256CanonicalSync(base) };
    const raw = JSON.stringify(this.data);
    if (new TextEncoder().encode(raw).byteLength > AUTOMATION_LIMITS.bytes)
      throw new Error("Automation store byte limit exceeded");
    this.storage.setItem(this.key, raw);
  }
}

export type AtomicAutomationAdapter = {
  estimate(step: AutomationStep): number;
  apply(step: AutomationStep, signal: AbortSignal): Promise<unknown>;
  undo(receipt: unknown): Promise<void>;
};
export async function runAutomation(
  input: {
    recipe: AutomationRecipe;
    runId: string;
    projectId: string;
    revision: string;
    approved: boolean;
    dryRun: boolean;
    signal?: AbortSignal;
  },
  adapter: AtomicAutomationAdapter,
  store?: AutomationRecipeStore,
) {
  verifyRecipe(input.recipe, input.projectId);
  if (input.recipe.revision !== input.revision)
    throw new Error("Automation recipe revision mismatch");
  if (!input.dryRun && !input.approved)
    throw new Error("Explicit automation approval is required");
  const cost = input.recipe.steps.reduce(
    (sum, step) => sum + adapter.estimate(step),
    0,
  );
  if (
    !Number.isFinite(cost) ||
    cost < 0 ||
    cost > input.recipe.maxCost ||
    input.recipe.steps.length > input.recipe.maxActions
  )
    throw new Error("Automation budget exceeded");
  if (input.dryRun) {
    store?.record(
      input.recipe.id,
      input.runId,
      "dry_run",
      `Validated ${input.recipe.steps.length} actions at cost ${cost}`,
    );
    return {
      outcome: "dry_run" as const,
      cost,
      actions: input.recipe.steps.length,
    };
  }
  const receipts: unknown[] = [];
  try {
    for (const step of input.recipe.steps) {
      if (input.signal?.aborted)
        throw new DOMException("Cancelled", "AbortError");
      receipts.push(
        await adapter.apply(step, input.signal ?? new AbortController().signal),
      );
    }
    store?.record(
      input.recipe.id,
      input.runId,
      "applied",
      `Applied ${receipts.length} actions`,
    );
    return { outcome: "applied" as const, cost, actions: receipts.length };
  } catch (error) {
    for (const receipt of receipts.reverse()) await adapter.undo(receipt);
    const cancelled =
      input.signal?.aborted ||
      (error instanceof DOMException && error.name === "AbortError");
    store?.record(
      input.recipe.id,
      input.runId,
      cancelled ? "cancelled" : "failed",
      `Rolled back ${receipts.length} actions`,
    );
    throw error;
  }
}
