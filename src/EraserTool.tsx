import { GROUPABLE, setGuides, setHidden, withUnits } from "./organise";
import { guidePoints } from "./scene-snap";
import { removeIds, useEditorStore } from "./store";
import {
  travelled,
  useTool,
  vector,
  type Pointer,
  type ToolContext,
} from "./tool-kit";
import { TOOL_HINTS } from "./tool-hints";

const ERASE = 0xe0564b;
const HIDE = 0x4f8fe6;
const BRUSH_PIXELS = 6;

/** Brushes over objects and guides, then removes or hides them in one step. */
export function EraserTool({ context }: { context: ToolContext }) {
  const { setHint } = context;
  useTool(context, (scene) => {
    let last: Pointer | null = null;
    let hiding = false;
    let objects = new Set<string>();
    const guides = new Set<string>();
    const erasable = () => {
      const { project } = useEditorStore.getState();
      return new Set(
        [...GROUPABLE, "openings" as const].flatMap((key) =>
          (project[key] as { id: string }[]).map((item) => item.id),
        ),
      );
    };
    const find = (pointer: Pointer, known: ReadonlySet<string>) => {
      // Guides cannot be hidden, so a hiding stroke leaves them alone.
      const guide = hiding ? undefined : scene.guide(pointer);
      if (guide) return { guide: guide.id };
      const id = scene.element(pointer, (item) => known.has(item));
      if (!id) return {};
      const { project, openGroup } = useEditorStore.getState();
      return { ids: withUnits(project, [id], openGroup) };
    };
    const draw = (ids: ReadonlySet<string>, lines: ReadonlySet<string>) => {
      scene.clear();
      scene.tint(ids, hiding ? HIDE : ERASE);
      const { project } = useEditorStore.getState();
      for (const guide of project.authoring.guides ?? []) {
        if (!lines.has(guide.id)) continue;
        const point = vector(guide.point);
        if (!guide.direction) scene.dot(point, ERASE);
        else scene.line(guidePoints(point, vector(guide.direction)), ERASE);
      }
    };
    const brush = (to: Pointer) => {
      const from = last ?? to;
      const known = erasable();
      const steps = Math.min(
        40,
        Math.max(1, Math.ceil(travelled(from, to) / BRUSH_PIXELS)),
      );
      const before = objects.size + guides.size;
      for (let at = 1; at <= steps; at += 1) {
        const share = at / steps;
        const found = find(
          [
            from[0] + (to[0] - from[0]) * share,
            from[1] + (to[1] - from[1]) * share,
          ],
          known,
        );
        if (found.guide) guides.add(found.guide);
        found.ids?.forEach((id) => objects.add(id));
      }
      last = to;
      if (objects.size + guides.size === before) return;
      draw(objects, guides);
      const count = objects.size + guides.size;
      setHint(
        `${hiding ? "Hide" : "Erase"} ${count} ${count === 1 ? "object" : "objects"} · release to finish, Escape to cancel`,
      );
    };
    const reset = (hint: string) => {
      last = null;
      objects = new Set();
      guides.clear();
      scene.restore();
      scene.clear();
      setHint(hint);
    };
    return {
      down: (pointer, event) => {
        hiding = event.shiftKey;
        brush(pointer);
        // A press on nothing turns the view as usual.
        if (!objects.size && !guides.size) last = null;
        return last !== null;
      },
      move: (pointer, event) => {
        if (last) {
          brush(pointer);
          return;
        }
        hiding = event.shiftKey;
        const found = find(pointer, erasable());
        draw(new Set(found.ids), new Set(found.guide ? [found.guide] : []));
      },
      up: () => {
        if (!last) return;
        const [ids, lines] = [objects, new Set(guides)];
        const hide = hiding;
        const count = ids.size + lines.size;
        reset(TOOL_HINTS.eraser);
        useEditorStore.getState().applyEdit((project) => {
          const changed = hide
            ? setHidden(project, [
                ...(project.authoring.hiddenIds ?? []),
                ...ids,
              ])
            : removeIds(project, ids);
          return {
            project: setGuides(
              changed,
              (project.authoring.guides ?? []).filter(
                (guide) => !lines.has(guide.id),
              ),
            ),
            selectedIds: [],
          };
        });
        setHint(
          `${hide ? "Hid" : "Erased"} ${count} ${count === 1 ? "object" : "objects"} · Ctrl+Z brings ${count === 1 ? "it" : "them"} back`,
        );
      },
      active: () => last !== null,
      key: (event) => {
        if (!last || event.key !== "Escape") return false;
        reset(TOOL_HINTS.eraser);
        return true;
      },
    };
  });
  return null;
}
