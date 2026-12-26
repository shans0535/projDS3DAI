import { Eye, EyeOff, Focus, Group, Ungroup } from "lucide-react";
import { useEffect } from "react";
import { GROUPABLE, selectedGroups, setGuides, unitOf } from "./organise";
import { useEditorStore } from "./store";

/** Group, hide and guide buttons of the command bar, with their shortcuts. */
export function SelectionActions() {
  const {
    project,
    selectedIds,
    openGroup,
    component,
    activeTool,
    applyEdit,
    groupSelection,
    ungroupSelection,
    hideSelection,
    isolateSelection,
    showAll,
  } = useEditorStore();
  const hidden = project.authoring.hiddenIds ?? [];
  const guides = project.authoring.guides?.length ?? 0;
  const groups = selectedGroups(project, selectedIds, openGroup);
  const selected = new Set(selectedIds);
  const units = new Set(
    GROUPABLE.flatMap((key) =>
      (project[key] as { id: string }[])
        .filter((item) => selected.has(item.id))
        .map((item) => unitOf(project, item.id, openGroup).groupId ?? item.id),
    ),
  );
  const allHidden =
    selectedIds.length > 0 && selectedIds.every((id) => hidden.includes(id));

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        event.altKey ||
        target?.closest?.(
          "input, select, textarea, [contenteditable], [role=dialog]",
        )
      )
        return;
      const command = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();
      const action = command
        ? key === "g"
          ? event.shiftKey
            ? ungroupSelection
            : groupSelection
          : null
        : event.shiftKey
          ? { h: hideSelection, i: isolateSelection, u: showAll }[key]
          : null;
      if (!action) return;
      event.preventDefault();
      action();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    groupSelection,
    hideSelection,
    isolateSelection,
    showAll,
    ungroupSelection,
  ]);

  return (
    <>
      {units.size > 1 && !component && (
        <button onClick={groupSelection} title="Group (Ctrl+G)">
          <Group size={13} /> Group
        </button>
      )}
      {groups.length > 0 && (
        <button onClick={ungroupSelection} title="Ungroup (Ctrl+Shift+G)">
          <Ungroup size={13} /> Ungroup
        </button>
      )}
      {selectedIds.length > 0 && (
        <button
          onClick={hideSelection}
          title={`${allHidden ? "Show" : "Hide"} (Shift+H)`}
          aria-label={allHidden ? "Show" : "Hide"}
        >
          {allHidden ? <Eye size={13} /> : <EyeOff size={13} />}
        </button>
      )}
      {selectedIds.length > 0 && !allHidden && (
        <button
          onClick={isolateSelection}
          title="Hide everything else (Shift+I)"
          aria-label="Hide everything else"
        >
          <Focus size={13} />
        </button>
      )}
      {hidden.length > 0 && (
        <button onClick={showAll} title="Show all hidden objects (Shift+U)">
          <Eye size={13} /> Show all
        </button>
      )}
      {guides > 0 && (activeTool === "tape" || activeTool === "eraser") && (
        <button
          onClick={() =>
            applyEdit((current) => ({ project: setGuides(current, []) }))
          }
          title="Remove every guide"
        >
          Delete {guides} {guides === 1 ? "guide" : "guides"}
        </button>
      )}
    </>
  );
}
