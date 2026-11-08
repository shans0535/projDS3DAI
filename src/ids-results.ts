import type { IdsValidationRun, Project } from "./model";

export const IDS_RESULT_LIMITS = {
  inputBytes: 4 * 1024 * 1024,
  specifications: 10_000,
  entityIdsPerSpecification: 10_000,
  totalEntityIds: 100_000,
  textLength: 16_384,
} as const;
const STATUSES = new Set(["passed", "failed", "not-evaluated"]);

const requiredString = (value: unknown, name: string) => {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.length > IDS_RESULT_LIMITS.textLength
  )
    throw new Error(
      `${name} is required and must not exceed ${IDS_RESULT_LIMITS.textLength} characters`,
    );
  return value.trim();
};

const stableRunId = (value: string) => {
  let first = 0x811c9dc5;
  let second = 0x9e3779b9;
  for (let index = 0; index < value.length; index += 1) {
    first = Math.imul(first ^ value.charCodeAt(index), 0x01000193);
    second = Math.imul(second ^ value.charCodeAt(index), 0x85ebca6b);
  }
  return `ids-${(first >>> 0).toString(16).padStart(8, "0")}${(second >>> 0)
    .toString(16)
    .padStart(8, "0")}`;
};

export function exportIdsValidationResults(run: IdsValidationRun): string {
  return JSON.stringify({
    schemaVersion: 1,
    format: "ids-validation-results",
    projectId: run.projectId,
    modelRevision: run.modelRevision,
    idsTitle: run.idsTitle,
    validator: run.validator,
    specifications: [...run.specifications]
      .sort((left, right) => left.id.localeCompare(right.id))
      .map((specification) => ({
        id: specification.id,
        name: specification.name,
        status: specification.status,
        message: specification.message,
        entityIds: [...new Set(specification.entityIds)].sort(),
      })),
  });
}

export function parseIdsValidationResults(
  input: string,
  project: Project,
  sourceName: string,
  idFactory?: () => string,
  now: () => string = () => new Date().toISOString(),
): IdsValidationRun {
  if (new TextEncoder().encode(input).byteLength > IDS_RESULT_LIMITS.inputBytes)
    throw new Error(
      `IDS results exceed the ${IDS_RESULT_LIMITS.inputBytes} byte limit`,
    );
  let value: unknown;
  try {
    value = JSON.parse(input);
  } catch {
    throw new Error("IDS results must be valid JSON");
  }
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("IDS results must be an object");
  const data = value as Record<string, unknown>;
  if (data.schemaVersion !== 1 || data.format !== "ids-validation-results")
    throw new Error("Unsupported IDS validation-result format");
  const projectId = requiredString(data.projectId, "Project id");
  if (projectId !== project.id)
    throw new Error("IDS results belong to a different project");
  const modelRevision = requiredString(data.modelRevision, "Model revision");
  if (modelRevision !== project.updatedAt)
    throw new Error("IDS results target a different model revision");
  if (!Array.isArray(data.specifications) || !data.specifications.length)
    throw new Error("IDS results must contain specifications");
  if (data.specifications.length > IDS_RESULT_LIMITS.specifications)
    throw new Error("IDS results exceed the specification limit");
  const ids = new Set<string>();
  let totalEntityIds = 0;
  const specifications = data.specifications.map((item, index) => {
    if (!item || typeof item !== "object" || Array.isArray(item))
      throw new Error(`Specification ${index + 1} is malformed`);
    const specification = item as Record<string, unknown>;
    const id = requiredString(
      specification.id,
      `Specification ${index + 1} id`,
    );
    if (ids.has(id)) throw new Error(`Duplicate specification id ${id}`);
    ids.add(id);
    if (
      typeof specification.status !== "string" ||
      !STATUSES.has(specification.status)
    )
      throw new Error(`Specification ${id} has an unsupported status`);
    if (
      !Array.isArray(specification.entityIds) ||
      specification.entityIds.length >
        IDS_RESULT_LIMITS.entityIdsPerSpecification
    )
      throw new Error(`Specification ${id} has malformed entity ids`);
    totalEntityIds += specification.entityIds.length;
    if (totalEntityIds > IDS_RESULT_LIMITS.totalEntityIds)
      throw new Error("IDS results exceed the total entity-id limit");
    const entityIds = specification.entityIds.map((entityId) =>
      requiredString(entityId, `Specification ${id} entity id`),
    );
    const message =
      typeof specification.message === "string"
        ? specification.message.trim()
        : "";
    if (message.length > IDS_RESULT_LIMITS.textLength)
      throw new Error(`Specification ${id} message exceeds the text limit`);
    return {
      id,
      name: requiredString(specification.name, `Specification ${id} name`),
      status: specification.status as "passed" | "failed" | "not-evaluated",
      message,
      entityIds: [...new Set(entityIds)].sort(),
    };
  });
  specifications.sort((left, right) => left.id.localeCompare(right.id));
  const count = (status: (typeof specifications)[number]["status"]) =>
    specifications.filter((specification) => specification.status === status)
      .length;
  const canonicalIdentity = JSON.stringify({
    projectId,
    modelRevision,
    idsTitle: data.idsTitle,
    validator: data.validator,
    specifications,
  });
  return {
    id: idFactory?.() ?? stableRunId(canonicalIdentity),
    schemaVersion: 1,
    format: "ids-validation-results",
    projectId,
    modelRevision,
    idsTitle: requiredString(data.idsTitle, "IDS title"),
    validator: requiredString(data.validator, "Validator"),
    sourceName,
    importedAt: now(),
    passed: count("passed"),
    failed: count("failed"),
    notEvaluated: count("not-evaluated"),
    specifications,
  };
}
