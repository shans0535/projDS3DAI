import {
  resolveComponentBehavior,
  validateComponentBehavior,
} from "./component-behaviors";
import {
  COMPONENT_FORMULA_LIMITS,
  componentFormulaIdentifiers,
  parseComponentFormula,
  resolveComponentInstance,
  rewriteComponentFormulaIdentifier,
  type ResolvedComponentInstance,
} from "./component-formulas";
import type {
  ComponentBehaviorDefinition,
  ComponentBehaviorValue,
  ComponentDefinition,
  ComponentInstance,
  ComponentNumberParameterDefinition,
  Project,
} from "./model";

export type ComponentAuthoringOperation =
  | {
      type: "addParameter";
      definitionId: string;
      name: string;
      definition: ComponentNumberParameterDefinition;
    }
  | {
      type: "updateParameter";
      definitionId: string;
      name: string;
      definition: ComponentNumberParameterDefinition;
    }
  | {
      type: "renameParameter";
      definitionId: string;
      name: string;
      newName: string;
    }
  | {
      type: "removeParameter";
      definitionId: string;
      name: string;
      cleanupReferences?: boolean;
    }
  | {
      type: "setParameterFormula";
      definitionId: string;
      name: string;
      formula?: string;
    }
  | {
      type: "setSolidHeightFormula";
      definitionId: string;
      solidId: string;
      formula?: string;
    }
  | {
      type: "setTransformFormula";
      instanceId: string;
      target: "rotation" | "scale.x" | "scale.y" | "scale.z";
      formula?: string;
    }
  | { type: "setOverride"; instanceId: string; name: string; value?: number }
  | {
      type: "setBehavior";
      definitionId: string;
      expectedRevision: number;
      behavior?: ComponentBehaviorDefinition;
    }
  | {
      type: "setBehaviorOverride";
      instanceId: string;
      propertyId: string;
      expectedRevision: number;
      value?: ComponentBehaviorValue;
    };

export type ComponentAuthoringPreview = {
  project: Project;
  resolvedInstances: Record<string, ResolvedComponentInstance>;
  affectedInstanceIds: string[];
};

const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const formulaSources = (
  definition: ComponentDefinition,
  instances: ComponentInstance[],
) => [
  ...Object.entries(definition.parameters ?? {}).flatMap(([name, parameter]) =>
    parameter.formula
      ? [{ owner: `parameter ${name}`, source: parameter.formula }]
      : [],
  ),
  ...definition.solids.flatMap((solid) =>
    solid.heightFormula
      ? [{ owner: `solid ${solid.name} height`, source: solid.heightFormula }]
      : [],
  ),
  ...instances.flatMap((instance) => [
    ...(instance.formulas?.rotation
      ? [
          {
            owner: `${instance.name} rotation`,
            source: instance.formulas.rotation,
          },
        ]
      : []),
    ...(["x", "y", "z"] as const).flatMap((axis) =>
      instance.formulas?.scale?.[axis]
        ? [
            {
              owner: `${instance.name} scale ${axis}`,
              source: instance.formulas.scale[axis]!,
            },
          ]
        : [],
    ),
  ]),
];

const validateName = (name: string) => {
  if (!NAME.test(name) || ["min", "max", "clamp"].includes(name))
    throw new Error(
      "Parameter names must start with a letter or underscore, contain only letters, digits, and underscores, and not shadow formula functions",
    );
};

const validateDefinition = (definition: ComponentNumberParameterDefinition) => {
  if (
    !Number.isFinite(definition.default) ||
    (definition.min !== undefined && !Number.isFinite(definition.min)) ||
    (definition.max !== undefined && !Number.isFinite(definition.max))
  )
    throw new Error("Parameter default and bounds must be finite");
  if (
    definition.min !== undefined &&
    definition.max !== undefined &&
    definition.min > definition.max
  )
    throw new Error("Parameter minimum must not exceed maximum");
  if (
    (definition.min !== undefined && definition.default < definition.min) ||
    (definition.max !== undefined && definition.default > definition.max)
  )
    throw new Error("Parameter default must be within its range");
  if (definition.formula) parseComponentFormula(definition.formula);
};

const setFormula = (formula: string | undefined): string | undefined => {
  const normalized = formula?.trim();
  if (!normalized) return undefined;
  parseComponentFormula(normalized);
  return normalized;
};

export const previewComponentAuthoring = (
  source: Project,
  operation: ComponentAuthoringOperation,
): ComponentAuthoringPreview => {
  const project = structuredClone(source);
  const instance =
    "instanceId" in operation
      ? project.componentInstances.find(
          (item) => item.id === operation.instanceId,
        )
      : undefined;
  const definitionId =
    "definitionId" in operation
      ? operation.definitionId
      : instance?.definitionId;
  const definition = project.componentDefinitions.find(
    (item) => item.id === definitionId,
  );
  if (!definition) throw new Error("Component definition not found");
  const linked = project.componentInstances.filter(
    (item) => item.definitionId === definition.id,
  );
  definition.parameters ??= {};

  if (operation.type === "addParameter") {
    validateName(operation.name);
    validateDefinition(operation.definition);
    if (
      Object.keys(definition.parameters).length >=
      COMPONENT_FORMULA_LIMITS.parameters
    )
      throw new Error(
        `Component is limited to ${COMPONENT_FORMULA_LIMITS.parameters} parameters`,
      );
    if (definition.parameters[operation.name])
      throw new Error("Parameter already exists");
    definition.parameters[operation.name] = structuredClone(
      operation.definition,
    );
  } else if (operation.type === "updateParameter") {
    if (!definition.parameters[operation.name])
      throw new Error("Parameter not found");
    validateDefinition(operation.definition);
    definition.parameters[operation.name] = structuredClone(
      operation.definition,
    );
  } else if (operation.type === "setParameterFormula") {
    const parameter = definition.parameters[operation.name];
    if (!parameter) throw new Error("Parameter not found");
    const formula = setFormula(operation.formula);
    formula === undefined
      ? delete parameter.formula
      : (parameter.formula = formula);
  } else if (operation.type === "renameParameter") {
    validateName(operation.newName);
    if (!definition.parameters[operation.name])
      throw new Error("Parameter not found");
    if (definition.parameters[operation.newName])
      throw new Error("Parameter already exists");
    const renamed: typeof definition.parameters = {};
    for (const [name, parameter] of Object.entries(definition.parameters))
      renamed[name === operation.name ? operation.newName : name] = {
        ...parameter,
        ...(parameter.formula
          ? {
              formula: rewriteComponentFormulaIdentifier(
                parameter.formula,
                operation.name,
                operation.newName,
              ),
            }
          : {}),
      };
    definition.parameters = renamed;
    for (const solid of definition.solids)
      if (solid.heightFormula)
        solid.heightFormula = rewriteComponentFormulaIdentifier(
          solid.heightFormula,
          operation.name,
          operation.newName,
        );
    for (const linkedInstance of linked) {
      if (
        linkedInstance.parameterOverrides &&
        Object.prototype.hasOwnProperty.call(
          linkedInstance.parameterOverrides,
          operation.name,
        )
      ) {
        linkedInstance.parameterOverrides[operation.newName] =
          linkedInstance.parameterOverrides[operation.name];
        delete linkedInstance.parameterOverrides[operation.name];
      }
      if (linkedInstance.formulas?.rotation)
        linkedInstance.formulas.rotation = rewriteComponentFormulaIdentifier(
          linkedInstance.formulas.rotation,
          operation.name,
          operation.newName,
        );
      for (const axis of ["x", "y", "z"] as const)
        if (linkedInstance.formulas?.scale?.[axis])
          linkedInstance.formulas.scale[axis] =
            rewriteComponentFormulaIdentifier(
              linkedInstance.formulas.scale[axis]!,
              operation.name,
              operation.newName,
            );
    }
  } else if (operation.type === "removeParameter") {
    if (!definition.parameters[operation.name])
      throw new Error("Parameter not found");
    const references = formulaSources(definition, linked).filter(
      ({ owner, source }) =>
        owner !== `parameter ${operation.name}` &&
        componentFormulaIdentifiers(source).has(operation.name),
    );
    if (references.length && !operation.cleanupReferences)
      throw new Error(
        `Parameter is referenced by ${references.map((item) => item.owner).join(", ")}`,
      );
    if (references.length) {
      for (const parameter of Object.values(definition.parameters))
        if (
          parameter.formula &&
          componentFormulaIdentifiers(parameter.formula).has(operation.name)
        )
          delete parameter.formula;
      for (const solid of definition.solids)
        if (
          solid.heightFormula &&
          componentFormulaIdentifiers(solid.heightFormula).has(operation.name)
        )
          delete solid.heightFormula;
      for (const linkedInstance of linked) {
        if (
          linkedInstance.formulas?.rotation &&
          componentFormulaIdentifiers(linkedInstance.formulas.rotation).has(
            operation.name,
          )
        )
          delete linkedInstance.formulas.rotation;
        for (const axis of ["x", "y", "z"] as const)
          if (
            linkedInstance.formulas?.scale?.[axis] &&
            componentFormulaIdentifiers(
              linkedInstance.formulas.scale[axis]!,
            ).has(operation.name)
          )
            delete linkedInstance.formulas.scale[axis];
      }
    }
    delete definition.parameters[operation.name];
    linked.forEach(
      (item) =>
        item.parameterOverrides &&
        delete item.parameterOverrides[operation.name],
    );
  } else if (operation.type === "setSolidHeightFormula") {
    const solid = definition.solids.find(
      (item) => item.id === operation.solidId,
    );
    if (!solid) throw new Error("Component solid not found");
    const formula = setFormula(operation.formula);
    formula === undefined
      ? delete solid.heightFormula
      : (solid.heightFormula = formula);
  } else if (operation.type === "setTransformFormula") {
    if (!instance) throw new Error("Component instance not found");
    const formula = setFormula(operation.formula);
    instance.formulas ??= {};
    if (operation.target === "rotation")
      formula === undefined
        ? delete instance.formulas.rotation
        : (instance.formulas.rotation = formula);
    else {
      const axis = operation.target.slice(-1) as "x" | "y" | "z";
      instance.formulas.scale ??= {};
      formula === undefined
        ? delete instance.formulas.scale[axis]
        : (instance.formulas.scale[axis] = formula);
    }
  } else if (operation.type === "setOverride") {
    if (!instance) throw new Error("Component instance not found");
    const parameter = definition.parameters[operation.name];
    if (!parameter) throw new Error("Parameter not found");
    instance.parameterOverrides ??= {};
    if (operation.value === undefined)
      delete instance.parameterOverrides[operation.name];
    else {
      if (!Number.isFinite(operation.value))
        throw new Error("Override must be finite");
      if (
        (parameter.min !== undefined && operation.value < parameter.min) ||
        (parameter.max !== undefined && operation.value > parameter.max)
      )
        throw new Error("Override must be within the parameter range");
      instance.parameterOverrides[operation.name] = operation.value;
    }
  } else if (operation.type === "setBehavior") {
    const currentRevision = definition.behavior?.revision ?? 0;
    if (operation.expectedRevision !== currentRevision)
      throw new Error("Component behavior revision is stale");
    if (operation.behavior === undefined) delete definition.behavior;
    else {
      const behavior = structuredClone(operation.behavior);
      behavior.revision = currentRevision + 1;
      validateComponentBehavior(behavior);
      definition.behavior = behavior;
    }
    for (const linkedInstance of linked) {
      delete linkedInstance.behaviorOverrides;
      delete linkedInstance.behaviorRevision;
    }
  } else if (operation.type === "setBehaviorOverride") {
    if (!instance) throw new Error("Component instance not found");
    const revision = definition.behavior?.revision ?? 0;
    if (operation.expectedRevision !== revision)
      throw new Error("Component behavior revision is stale");
    instance.behaviorOverrides ??= {};
    if (operation.value === undefined)
      delete instance.behaviorOverrides[operation.propertyId];
    else instance.behaviorOverrides[operation.propertyId] = operation.value;
    instance.behaviorRevision = revision;
  }

  const resolvedInstances: Record<string, ResolvedComponentInstance> = {};
  for (const linkedInstance of linked) {
    resolvedInstances[linkedInstance.id] = resolveComponentInstance(
      definition,
      linkedInstance,
    );
    resolveComponentBehavior(
      definition,
      linkedInstance,
      resolvedInstances[linkedInstance.id].parameters,
    );
  }
  return {
    project,
    resolvedInstances,
    affectedInstanceIds: linked.map((item) => item.id),
  };
};
