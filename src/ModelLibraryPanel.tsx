import { useState } from "react";
import type { ComponentDefinition } from "./model";
import { MODEL_LIBRARY } from "./model-library";
import { deleteMyModel, loadMyModels, saveMyModel } from "./my-models";
import { useEditorStore } from "./store";

const sizeOf = (definition: ComponentDefinition) => {
  const points = definition.solids.flatMap((solid) =>
    solid.profile.flatMap((point) => [
      point,
      [point[0], point[1] + solid.height, point[2]],
    ]),
  );
  const span = (axis: number) =>
    Math.max(...points.map((point) => point[axis])) -
    Math.min(...points.map((point) => point[axis]));
  return `${span(0).toFixed(2)} × ${span(2).toFixed(2)} × ${span(1).toFixed(2)} m`;
};

export function ModelLibraryPanel() {
  const [query, setQuery] = useState("");
  const [mine, setMine] = useState(() => loadMyModels(window.localStorage));
  const [name, setName] = useState("");
  const [message, setMessage] = useState("");
  const startPlacing = useEditorStore((state) => state.startPlacing);
  const placing = useEditorStore((state) =>
    state.activeTool === "place" ? state.placing : null,
  );
  const project = useEditorStore((state) => state.project);
  const selectedId = useEditorStore((state) => state.selectedId);
  const instance = project.componentInstances.find(
    (item) => item.id === selectedId,
  );
  const selected = project.componentDefinitions.find(
    (item) => item.id === instance?.definitionId,
  );
  const needle = query.trim().toLowerCase();
  const matches = (text: string) => text.toLowerCase().includes(needle);
  const attempt = (change: () => ComponentDefinition[], done: string) => {
    try {
      setMine(change());
      setMessage(done);
    } catch (error) {
      setMessage((error as Error).message);
    }
  };
  const card = (definition: ComponentDefinition) => (
    <button
      type="button"
      className="model-card"
      key={definition.id}
      aria-pressed={placing?.id === definition.id}
      onClick={() => startPlacing(definition)}
    >
      <strong>{definition.name}</strong>
      <small>{sizeOf(definition)}</small>
    </button>
  );
  const groups = [...new Set(MODEL_LIBRARY.map(({ category }) => category))]
    .map((category) => ({
      category,
      items: MODEL_LIBRARY.filter(
        (item) =>
          item.category === category &&
          (matches(item.definition.name) || matches(category)),
      ),
    }))
    .filter(({ items }) => items.length);
  const myMatches = mine.filter((item) => matches(item.name));
  return (
    <div className="model-library">
      <input
        type="search"
        aria-label="Search models"
        placeholder="Search models"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      <h4>My models</h4>
      {selected ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            const title = name.trim() || selected.name;
            attempt(
              () => saveMyModel(window.localStorage, selected, title),
              `${title} saved to your library`,
            );
            setName("");
          }}
        >
          <input
            aria-label="Name for the saved model"
            placeholder={selected.name}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
          <button type="submit">Save selected</button>
        </form>
      ) : (
        <p>Select a component to save it here for every project.</p>
      )}
      {message && <p role="status">{message}</p>}
      {myMatches.map((definition) => (
        <div className="my-model" key={definition.id}>
          {card(definition)}
          <button
            type="button"
            aria-label={`Delete ${definition.name} from my models`}
            title="Delete from my models"
            onClick={() =>
              attempt(
                () => deleteMyModel(window.localStorage, definition.id),
                `${definition.name} deleted`,
              )
            }
          >
            ×
          </button>
        </div>
      ))}
      {groups.map(({ category, items }) => (
        <section key={category}>
          <h4>{category}</h4>
          {items.map(({ definition }) => card(definition))}
        </section>
      ))}
      {!groups.length && !myMatches.length && <p>No models match.</p>}
    </div>
  );
}
