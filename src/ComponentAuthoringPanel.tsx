import { useMemo, useState } from "react";
import { resolveComponentInstance } from "./component-formulas";
import { resolveComponentBehavior } from "./component-behaviors";
import type {
  ComponentBehaviorProperty,
  ComponentDefinition,
  ComponentInstance,
} from "./model";
import { useEditorStore } from "./store";

export function ComponentAuthoringPanel({
  instance,
  definition,
}: {
  instance: ComponentInstance;
  definition: ComponentDefinition;
}) {
  const author = useEditorStore((state) => state.authorComponent);
  const [error, setError] = useState("");
  const [newName, setNewName] = useState("");
  const [newBehaviorKey, setNewBehaviorKey] = useState("");
  const [newBehaviorKind, setNewBehaviorKind] =
    useState<ComponentBehaviorProperty["kind"]>("visibility");
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const resolved = useMemo(() => {
    try {
      return resolveComponentInstance(definition, instance);
    } catch {
      return undefined;
    }
  }, [definition, instance]);
  const behavior = useMemo(() => {
    if (!resolved) return undefined;
    try {
      return resolveComponentBehavior(
        definition,
        instance,
        resolved.parameters,
      );
    } catch {
      return undefined;
    }
  }, [definition, instance, resolved]);
  const run = (operation: Parameters<typeof author>[0]) => {
    const result = author(operation);
    setError(result.ok ? "" : result.error);
    return result.ok;
  };
  const formulaField = (
    key: string,
    value: string | undefined,
    commit: (value?: string) => void,
  ) => (
    <div className="component-formula-row">
      <input
        aria-label={`${key} formula`}
        placeholder="No formula"
        value={drafts[key] ?? value ?? ""}
        onChange={(event) =>
          setDrafts((current) => ({ ...current, [key]: event.target.value }))
        }
        onBlur={() => {
          if (drafts[key] === undefined) return;
          commit(drafts[key]);
          setDrafts((current) => {
            const next = { ...current };
            delete next[key];
            return next;
          });
        }}
      />
      {!!value && (
        <button type="button" onClick={() => commit()}>
          Clear
        </button>
      )}
    </div>
  );

  return (
    <>
      <section className="property-section component-authoring">
        <h3>Parameters</h3>
        {error && (
          <div className="component-authoring-error" role="alert">
            {error}
          </div>
        )}
        {Object.entries(definition.parameters ?? {}).map(
          ([name, parameter]) => {
            const override = instance.parameterOverrides?.[name];
            const effective = resolved?.parameters[name];
            return (
              <div className="component-parameter" key={name}>
                <div className="component-parameter-heading">
                  <strong>{name}</strong>
                  <span>
                    {effective ?? "—"}
                    {parameter.unit ? ` ${parameter.unit}` : ""}
                  </span>
                </div>
                <small>
                  Default {parameter.default}
                  {parameter.min !== undefined || parameter.max !== undefined
                    ? ` · ${parameter.min ?? "−∞"}–${parameter.max ?? "+∞"}`
                    : ""}
                  {parameter.unit ? ` ${parameter.unit}` : ""}
                </small>
                {formulaField(
                  `parameter:${name}`,
                  parameter.formula,
                  (formula) =>
                    run({
                      type: "setParameterFormula",
                      definitionId: definition.id,
                      name,
                      formula,
                    }),
                )}
                <div className="component-override-row">
                  <input
                    type="number"
                    aria-label={`${name} override`}
                    placeholder="Use default/formula"
                    min={parameter.min}
                    max={parameter.max}
                    value={override ?? ""}
                    onChange={(event) => {
                      if (!event.target.value)
                        run({
                          type: "setOverride",
                          instanceId: instance.id,
                          name,
                        });
                      else
                        run({
                          type: "setOverride",
                          instanceId: instance.id,
                          name,
                          value: Number(event.target.value),
                        });
                    }}
                  />
                  {override !== undefined && (
                    <button
                      type="button"
                      onClick={() =>
                        run({
                          type: "setOverride",
                          instanceId: instance.id,
                          name,
                        })
                      }
                    >
                      Reset
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      const renamed = window
                        .prompt("Rename parameter", name)
                        ?.trim();
                      if (renamed)
                        run({
                          type: "renameParameter",
                          definitionId: definition.id,
                          name,
                          newName: renamed,
                        });
                    }}
                  >
                    Rename
                  </button>
                  <button
                    type="button"
                    className="danger"
                    onClick={() =>
                      run({
                        type: "removeParameter",
                        definitionId: definition.id,
                        name,
                      })
                    }
                  >
                    Delete
                  </button>
                </div>
              </div>
            );
          },
        )}
        <div className="component-add-row">
          <input
            placeholder="parameter_name"
            value={newName}
            onChange={(event) => setNewName(event.target.value)}
          />
          <button
            type="button"
            onClick={() => {
              if (
                run({
                  type: "addParameter",
                  definitionId: definition.id,
                  name: newName.trim(),
                  definition: { default: 1 },
                })
              )
                setNewName("");
            }}
          >
            Add
          </button>
        </div>
      </section>
      <section className="property-section component-authoring">
        <h3>Behavior properties</h3>
        {(definition.behavior?.properties ?? []).map((property) => {
          const value = behavior?.values[property.id];
          const override = instance.behaviorOverrides?.[property.id];
          const commitOverride = (
            next?: boolean | number | "plaster" | "concrete" | "timber",
          ) =>
            run({
              type: "setBehaviorOverride",
              instanceId: instance.id,
              propertyId: property.id,
              expectedRevision: definition.behavior?.revision ?? 0,
              value: next,
            });
          return (
            <div className="component-parameter" key={property.id}>
              <div className="component-parameter-heading">
                <strong>{property.key}</strong>
                <span>{String(value)}</span>
              </div>
              <small>
                {property.kind} · revision {definition.behavior?.revision}
              </small>
              {property.kind === "visibility" ? (
                <label>
                  <input
                    type="checkbox"
                    checked={Boolean(value)}
                    onChange={(event) => commitOverride(event.target.checked)}
                  />{" "}
                  Visible
                </label>
              ) : property.kind === "materialChoice" ? (
                <select
                  value={String(value)}
                  onChange={(event) =>
                    commitOverride(
                      event.target.value as "plaster" | "concrete" | "timber",
                    )
                  }
                >
                  {property.choices.map((choice) => (
                    <option key={choice}>{choice}</option>
                  ))}
                </select>
              ) : (
                <input
                  type="number"
                  min={property.min}
                  max={property.max}
                  step="1"
                  value={Number(value)}
                  onChange={(event) =>
                    commitOverride(Number(event.target.value))
                  }
                />
              )}
              {override !== undefined && (
                <button type="button" onClick={() => commitOverride()}>
                  Use definition
                </button>
              )}
            </div>
          );
        })}
        <div className="component-add-row">
          <input
            aria-label="Behavior property key"
            placeholder="property_key"
            value={newBehaviorKey}
            onChange={(event) => setNewBehaviorKey(event.target.value)}
          />
          <select
            aria-label="Behavior property kind"
            value={newBehaviorKind}
            onChange={(event) =>
              setNewBehaviorKind(
                event.target.value as ComponentBehaviorProperty["kind"],
              )
            }
          >
            <option value="visibility">Visibility</option>
            <option value="materialChoice">Material</option>
            <option value="repeat">Repeat</option>
          </select>
          <button
            type="button"
            onClick={() => {
              const key = newBehaviorKey.trim();
              if (!key) return;
              const property: ComponentBehaviorProperty =
                newBehaviorKind === "visibility"
                  ? { id: key, key, kind: "visibility", default: true }
                  : newBehaviorKind === "materialChoice"
                    ? {
                        id: key,
                        key,
                        kind: "materialChoice",
                        default: "plaster",
                        choices: ["plaster", "concrete", "timber"],
                      }
                    : {
                        id: key,
                        key,
                        kind: "repeat",
                        default: 1,
                        min: 1,
                        max: 20,
                      };
              if (
                run({
                  type: "setBehavior",
                  definitionId: definition.id,
                  expectedRevision: definition.behavior?.revision ?? 0,
                  behavior: {
                    schemaVersion: 1,
                    revision: definition.behavior?.revision ?? 0,
                    properties: [
                      ...(definition.behavior?.properties ?? []),
                      property,
                    ],
                  },
                })
              )
                setNewBehaviorKey("");
            }}
          >
            Add
          </button>
        </div>
        <small>
          Behavior definition edits are revision-checked and clear stale linked
          overrides.
        </small>
      </section>
      <section className="property-section component-authoring">
        <h3>Formula-driven geometry</h3>
        <label>
          <span>Rotation formula</span>
          {formulaField("rotation", instance.formulas?.rotation, (formula) =>
            run({
              type: "setTransformFormula",
              instanceId: instance.id,
              target: "rotation",
              formula,
            }),
          )}
        </label>
        {(["x", "y", "z"] as const).map((axis) => (
          <label key={axis}>
            <span>Scale {axis.toUpperCase()} formula</span>
            {formulaField(
              `scale:${axis}`,
              instance.formulas?.scale?.[axis],
              (formula) =>
                run({
                  type: "setTransformFormula",
                  instanceId: instance.id,
                  target: `scale.${axis}`,
                  formula,
                }),
            )}
          </label>
        ))}
        {definition.solids.map((solid) => (
          <label key={solid.id}>
            <span>{solid.name} height formula</span>
            {formulaField(
              `height:${solid.id}`,
              solid.heightFormula,
              (formula) =>
                run({
                  type: "setSolidHeightFormula",
                  definitionId: definition.id,
                  solidId: solid.id,
                  formula,
                }),
            )}
          </label>
        ))}
        {resolved && (
          <div className="component-preview">
            Preview · rotation {resolved.rotation.toFixed(3)} · scale{" "}
            {resolved.scale.map((value) => value.toFixed(3)).join(" × ")}
          </div>
        )}
      </section>
    </>
  );
}
