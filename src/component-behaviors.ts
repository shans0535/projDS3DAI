import {
  evaluateComponentFormula,
  parseComponentFormula,
} from "./component-formulas";
import type {
  ComponentBehaviorDefinition,
  ComponentBehaviorProperty,
  ComponentBehaviorValue,
  ComponentDefinition,
  ComponentInstance,
  Material,
} from "./model";

export const COMPONENT_BEHAVIOR_LIMITS = {
  properties: 32,
  choices: 16,
  idLength: 64,
  keyLength: 64,
  repeatMaximum: 10_000,
} as const;

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;
const MATERIALS: Material[] = ["plaster", "concrete", "timber"];

export type ResolvedComponentBehavior = Readonly<{
  definitionId: string;
  revision: number;
  values: Readonly<Record<string, ComponentBehaviorValue>>;
}>;

const ownKeys = (value: object) => Object.keys(value).sort();
const exactKeys = (value: object, allowed: string[], label: string) => {
  const unexpected = ownKeys(value).filter((key) => !allowed.includes(key));
  if (unexpected.length)
    throw new Error(`${label} contains unknown field ${unexpected[0]}`);
};

export const validateComponentBehavior = (
  behavior: ComponentBehaviorDefinition | undefined,
): void => {
  if (behavior === undefined) return;
  if (!behavior || typeof behavior !== "object" || Array.isArray(behavior))
    throw new Error("Component behavior must be an object");
  exactKeys(
    behavior,
    ["schemaVersion", "revision", "properties"],
    "Component behavior",
  );
  if (behavior.schemaVersion !== 1)
    throw new Error("Unsupported component behavior schema version");
  if (!Number.isSafeInteger(behavior.revision) || behavior.revision < 1)
    throw new Error(
      "Component behavior revision must be a positive safe integer",
    );
  if (!Array.isArray(behavior.properties))
    throw new Error("Component behavior properties must be an array");
  if (behavior.properties.length > COMPONENT_BEHAVIOR_LIMITS.properties)
    throw new Error(
      `Component behavior is limited to ${COMPONENT_BEHAVIOR_LIMITS.properties} properties`,
    );
  const ids = new Set<string>();
  const keys = new Set<string>();
  for (const property of behavior.properties) {
    if (!property || typeof property !== "object" || Array.isArray(property))
      throw new Error("Component behavior property must be an object");
    const common = ["id", "key", "kind", "default", "formula"];
    exactKeys(
      property,
      property.kind === "materialChoice"
        ? [...common, "choices"]
        : property.kind === "repeat"
          ? [...common, "min", "max"]
          : common,
      `Behavior property ${String(property.id)}`,
    );
    if (
      typeof property.id !== "string" ||
      !IDENTIFIER.test(property.id) ||
      property.id.length > COMPONENT_BEHAVIOR_LIMITS.idLength
    )
      throw new Error("Behavior property id must be a bounded identifier");
    if (
      typeof property.key !== "string" ||
      !IDENTIFIER.test(property.key) ||
      property.key.length > COMPONENT_BEHAVIOR_LIMITS.keyLength
    )
      throw new Error("Behavior property key must be a bounded identifier");
    if (ids.has(property.id) || keys.has(property.key))
      throw new Error("Behavior property ids and keys must be unique");
    ids.add(property.id);
    keys.add(property.key);
    if (property.formula !== undefined) parseComponentFormula(property.formula);
    const propertyKey = property.key;
    if (property.kind === "visibility") {
      if (typeof property.default !== "boolean")
        throw new Error(`Visibility ${propertyKey} default must be boolean`);
    } else if (property.kind === "materialChoice") {
      if (
        !Array.isArray(property.choices) ||
        !property.choices.length ||
        property.choices.length > COMPONENT_BEHAVIOR_LIMITS.choices ||
        new Set(property.choices).size !== property.choices.length ||
        property.choices.some((value) => !MATERIALS.includes(value))
      )
        throw new Error(`Material choices for ${propertyKey} are invalid`);
      if (!property.choices.includes(property.default))
        throw new Error(
          `Material default for ${propertyKey} must be an allowed choice`,
        );
    } else if (property.kind === "repeat") {
      if (
        ![property.default, property.min, property.max].every(
          Number.isSafeInteger,
        ) ||
        property.min < 1 ||
        property.max > COMPONENT_BEHAVIOR_LIMITS.repeatMaximum ||
        property.min > property.max ||
        property.default < property.min ||
        property.default > property.max
      )
        throw new Error(`Repeat bounds for ${propertyKey} are invalid`);
    } else throw new Error("Unsupported component behavior property kind");
  }
};

const formulaValue = (
  property: ComponentBehaviorProperty,
  parameters: Readonly<Record<string, number>>,
): number | undefined =>
  property.formula === undefined
    ? undefined
    : evaluateComponentFormula(property.formula, parameters);

export const resolveComponentBehavior = (
  definition: ComponentDefinition,
  instance: ComponentInstance,
  parameters: Readonly<Record<string, number>>,
): ResolvedComponentBehavior => {
  validateComponentBehavior(definition.behavior);
  const behavior = definition.behavior;
  if (!behavior)
    return { definitionId: definition.id, revision: 0, values: {} };
  if (
    instance.behaviorRevision !== undefined &&
    instance.behaviorRevision !== behavior.revision
  )
    throw new Error("Component behavior override revision is stale");
  const properties = new Map(
    behavior.properties.map((property) => [property.id, property]),
  );
  const overrides = instance.behaviorOverrides ?? {};
  for (const id of ownKeys(overrides))
    if (!properties.has(id)) throw new Error(`Unknown behavior override ${id}`);
  const values: Record<string, ComponentBehaviorValue> = {};
  for (const property of [...behavior.properties].sort((a, b) =>
    a.id.localeCompare(b.id),
  )) {
    const override = overrides[property.id];
    const calculated = formulaValue(property, parameters);
    let value: ComponentBehaviorValue;
    if (override !== undefined) value = override;
    else if (property.kind === "visibility")
      value = calculated === undefined ? property.default : calculated !== 0;
    else if (property.kind === "materialChoice") {
      const index = calculated === undefined ? undefined : calculated;
      if (
        index !== undefined &&
        (!Number.isSafeInteger(index) ||
          index < 0 ||
          index >= property.choices.length)
      )
        throw new Error(
          `Material formula for ${property.key} must resolve to a valid choice index`,
        );
      value = index === undefined ? property.default : property.choices[index];
    } else {
      value = calculated === undefined ? property.default : calculated;
    }
    if (property.kind === "visibility" && typeof value !== "boolean")
      throw new Error(
        `Visibility override for ${property.key} must be boolean`,
      );
    if (
      property.kind === "materialChoice" &&
      (typeof value !== "string" ||
        !property.choices.includes(value as Material))
    )
      throw new Error(
        `Material override for ${property.key} must be an allowed choice`,
      );
    if (
      property.kind === "repeat" &&
      (!Number.isSafeInteger(value) ||
        (value as number) < property.min ||
        (value as number) > property.max)
    )
      throw new Error(
        `Repeat value for ${property.key} must be an integer within bounds`,
      );
    values[property.id] = value;
  }
  return { definitionId: definition.id, revision: behavior.revision, values };
};
