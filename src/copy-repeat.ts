import { runEdit } from "./commit-edit";
import type { Project } from "./model";
import { parseRepeat } from "./shape-outlines";
import { useEditorStore } from "./store";
import type { EntryApi } from "./tool-kit";

export const REPEAT_HINT = "type x5 for a row, or /5 to fill the gap";
const MAX_COPIES = 200;
const MAX_OBJECTS = 1000;

/** Adds copies at each share of the first copy's distance or turn. */
export function repeatCopies(
  project: Project,
  objects: number,
  text: string,
  place: (
    project: Project,
    share: number,
  ) => { project: Project; created: string[] },
): { project: Project; selectedIds: string[] } {
  const repeat = parseRepeat(text);
  if (!repeat) throw new Error("Type x5 for five in a row, or /5 to divide");
  const { count, divide } = repeat;
  if (count > MAX_COPIES || count * objects > MAX_OBJECTS)
    throw new Error(
      `That is too many copies; stay below ${Math.min(MAX_COPIES, Math.floor(MAX_OBJECTS / objects))}`,
    );
  const selectedIds: string[] = [];
  for (let at = 1; at <= count; at += 1) {
    const placed = place(project, divide ? at / count : at);
    project = placed.project;
    selectedIds.push(...placed.created);
  }
  return { project, selectedIds };
}

/**
 * Lets a tool take "x5" or "/5" after it placed a copy. The row replaces the
 * single copy, so it stays one undo step and can be typed again.
 */
export function copyRepeater(api: EntryApi, setHint: (hint: string) => void) {
  type Place = Parameters<typeof repeatCopies>[3];
  let last: { place: Place; objects: number; after: Project } | null = null;
  let open = false;
  const close = () => {
    if (open) api.hide();
    open = false;
  };
  const live = () =>
    last && useEditorStore.getState().project === last.after ? last : null;
  return {
    remember(place: Place, objects: number) {
      const { project } = useEditorStore.getState();
      last = { place, objects, after: project };
      setHint(`Copy placed · ${REPEAT_HINT}`);
    },
    forget() {
      close();
      last = null;
    },
    /** True while the box is open for a repeat. */
    open: () => open,
    key(event: KeyboardEvent) {
      if (!live()) return false;
      if (open) {
        if (event.key !== "Escape") return false;
        close();
        return true;
      }
      if (event.ctrlKey || event.metaKey || event.altKey) return false;
      if (!/^[\dx*/]$/i.test(event.key)) return false;
      open = true;
      api.type(event.key);
      return true;
    },
    submit(text: string | null) {
      const from = live();
      if (!from) return close();
      if (!text || !parseRepeat(text)) {
        setHint("Type x5 for five in a row, or /5 to divide");
        return;
      }
      close();
      const { objects, place, after } = from;
      const { history } = useEditorStore.getState();
      const before = history[history.length - 1];
      try {
        // Checked first, so a refused number leaves the copy in place.
        repeatCopies(before, objects, text, place);
      } catch (error) {
        setHint(error instanceof Error ? error.message : String(error));
        return;
      }
      useEditorStore.getState().undo();
      void runEdit(
        (project) => repeatCopies(project, objects, text, place),
        setHint,
        `${parseRepeat(text)!.count} copies · ${REPEAT_HINT}`,
      ).then((applied) => {
        if (!applied) {
          if (useEditorStore.getState().future[0] === after)
            useEditorStore.getState().redo();
          return;
        }
        last = { ...from, after: useEditorStore.getState().project };
      });
    },
  };
}
