import contractJson from "./ai-tool-contract.json";
import type { ModelCommand, ModelTransaction } from "./model-command";

type JsonSchema = {
  $ref?: string;
  type?: "object" | "array" | "string" | "number";
  const?: unknown;
  enum?: unknown[];
  required?: string[];
  properties?: Record<string, JsonSchema>;
  additionalProperties?: boolean;
  items?: JsonSchema;
  oneOf?: JsonSchema[];
  prefixItems?: JsonSchema[];
  minItems?: number;
  maxItems?: number;
  minProperties?: number;
  minimum?: number;
  maximum?: number;
  exclusiveMinimum?: number;
  minLength?: number;
  maxLength?: number;
  $defs?: Record<string, JsonSchema>;
};

type AiContract = {
  schemaVersion: 1;
  transactionSchema: JsonSchema;
  readOnlyTools: Array<{ name: string; description: string }>;
};

export type AiCommandType = Extract<
  ModelCommand,
  {
    type:
      | "create_wall"
      | "place_opening"
      | "create_slab"
      | "create_roof"
      | "create_column"
      | "create_beam"
      | "create_dimension"
      | "create_annotation"
      | "create_room_tag"
      | "set_material"
      | "update_entity"
      | "delete_entity"
      | "move_entity";
  }
>["type"];

export type AiModelTransaction = ModelTransaction & {
  commands: Array<Extract<ModelCommand, { type: AiCommandType }>>;
  expectedUpdatedAt: string;
};

export const AI_TOOL_CONTRACT = contractJson as unknown as AiContract;

const resolve = (schema: JsonSchema): JsonSchema => {
  if (!schema.$ref) return schema;
  const name = schema.$ref.replace("#/$defs/", "");
  const resolved = AI_TOOL_CONTRACT.transactionSchema.$defs?.[name];
  if (!resolved)
    throw new Error(`Unknown AI contract reference ${schema.$ref}`);
  return resolved;
};

const matchesSchema = (value: unknown, unresolved: JsonSchema): boolean => {
  const schema = resolve(unresolved);
  if (schema.const !== undefined && value !== schema.const) return false;
  if (schema.enum && !schema.enum.includes(value)) return false;
  if (schema.oneOf) {
    return (
      schema.oneOf.filter((candidate) => matchesSchema(value, candidate))
        .length === 1
    );
  }
  if (schema.type === "number") {
    return (
      typeof value === "number" &&
      Number.isFinite(value) &&
      (schema.minimum === undefined || value >= schema.minimum) &&
      (schema.maximum === undefined || value <= schema.maximum) &&
      (schema.exclusiveMinimum === undefined || value > schema.exclusiveMinimum)
    );
  }
  if (schema.type === "string") {
    return (
      typeof value === "string" &&
      (schema.minLength === undefined || value.length >= schema.minLength) &&
      (schema.maxLength === undefined || value.length <= schema.maxLength)
    );
  }
  if (schema.type === "array") {
    if (!Array.isArray(value)) return false;
    if (schema.minItems !== undefined && value.length < schema.minItems)
      return false;
    if (schema.maxItems !== undefined && value.length > schema.maxItems)
      return false;
    if (schema.prefixItems) {
      if (value.length !== schema.prefixItems.length) return false;
      if (
        !value.every((item, index) =>
          matchesSchema(item, schema.prefixItems![index]),
        )
      )
        return false;
    }
    return (
      !schema.items || value.every((item) => matchesSchema(item, schema.items!))
    );
  }
  if (schema.type === "object") {
    if (!value || typeof value !== "object" || Array.isArray(value))
      return false;
    const record = value as Record<string, unknown>;
    if (schema.required?.some((key) => !(key in record))) return false;
    if (
      schema.minProperties !== undefined &&
      Object.keys(record).length < schema.minProperties
    )
      return false;
    if (
      schema.additionalProperties === false &&
      Object.keys(record).some((key) => !(key in (schema.properties ?? {})))
    )
      return false;
    return Object.entries(schema.properties ?? {}).every(
      ([key, child]) => !(key in record) || matchesSchema(record[key], child),
    );
  }
  return true;
};

export const AI_MUTATING_COMMAND_TYPES =
  AI_TOOL_CONTRACT.transactionSchema.properties?.commands?.items?.oneOf
    ?.map((schema) => schema.properties?.type?.const)
    .filter((value): value is AiCommandType => typeof value === "string") ?? [];

export function parseAiModelTransaction(
  value: unknown,
  revision: string,
): AiModelTransaction {
  if (!matchesSchema(value, AI_TOOL_CONTRACT.transactionSchema))
    throw new Error("AI proposal does not match the constrained tool contract");
  const transaction = value as AiModelTransaction;
  if (transaction.expectedUpdatedAt !== revision)
    throw new Error("AI proposal does not target the current project revision");
  return transaction;
}
