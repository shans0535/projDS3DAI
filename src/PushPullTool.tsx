import { useRef } from "react";
import { runEdit } from "./commit-edit";
import { pushFace } from "./face-edits";
import { SNAP_LABELS, type SceneSnap } from "./scene-snap";
import { times } from "./solid-ops";
import { useEditorStore } from "./store";
import {
  DRAG_PIXELS,
  roundTo,
  signedLength,
  travelled,
  useEntry,
  useTool,
  vector,
  type PickedFace,
  type Pointer,
  type ToolContext,
} from "./tool-kit";
import { TOOL_HINTS } from "./tool-hints";

type Session = {
  picked: PickedFace;
  downAt: Pointer;
  distance: number;
  snap: SceneSnap | null;
};

export function PushPullTool({ context }: { context: ToolContext }) {
  const { setHint, step } = context;
  const finish = useRef<(text: string | null) => void>(() => undefined);
  const { node, api } = useEntry({
    label: "Push or pull distance with optional unit",
    units: "minus pushes in",
    submit: (text) => finish.current(text),
  });

  useTool(context, (scene) => {
    let session: Session | null = null;
    const end = (hint: string) => {
      scene.clear();
      session = null;
      api.hide();
      setHint(hint);
    };
    const draw = () => {
      if (!session) return;
      const { picked, distance, snap } = session;
      const { outer, holes, normal } = picked.face;
      scene.clear();
      scene.prism(
        outer,
        holes,
        times(normal, distance),
        distance < 0 ? 0xe0564b : undefined,
      );
      scene.cue(snap);
      api.show(distance.toFixed(3));
      setHint(
        `Push / Pull · ${distance.toFixed(2)} m${distance < 0 ? " in" : " out"}${snap ? ` · level with ${SNAP_LABELS[snap.kind].toLowerCase()}` : ""} · type a distance and press Enter`,
      );
    };
    const track = (pointer: Pointer) => {
      if (!session) return;
      const { face, point } = session.picked;
      const normal = vector(face.normal);
      const found = scene.snap(pointer);
      const level =
        found && (found.kind === "endpoint" || found.kind === "midpoint")
          ? found.point.clone().sub(point).dot(normal)
          : 0;
      if (Math.abs(level) > 0.005) {
        session.snap = found;
        session.distance = level;
      } else {
        const along = scene.along(pointer, point, normal);
        if (along === null) return;
        session.snap = null;
        session.distance = roundTo(along, Math.min(step, 0.05));
      }
      draw();
    };
    const commit = (typed?: number) => {
      if (!session) return;
      const distance = typed ?? session.distance;
      const { id, face } = session.picked;
      end(TOOL_HINTS.pushPull);
      if (Math.abs(distance) < 0.0005) return;
      void runEdit(
        (project) => ({
          project: pushFace(project, id, face, distance),
          selectedIds: [id],
        }),
        setHint,
        distance < 0 ? "Pushed in" : "Pulled out",
      );
    };
    finish.current = (text) => {
      if (text === null) return commit();
      const distance = signedLength(text);
      if (distance === null)
        setHint("Enter a distance such as 0.3, -20cm or 4in");
      // Typing while pushing in keeps pushing in.
      else
        commit(
          !text.trim().startsWith("-") && (session?.distance ?? 0) < 0
            ? -distance
            : distance,
        );
    };

    return {
      down: (pointer) => {
        if (session) {
          if (!api.typed()) track(pointer);
          commit();
          return true;
        }
        const picked = scene.face(pointer);
        if (!picked) {
          if (scene.hits(pointer).length)
            setHint("Push / Pull works on flat faces");
          return false;
        }
        try {
          // Ask for a hair's breadth to learn whether this face can move.
          pushFace(
            useEditorStore.getState().project,
            picked.id,
            picked.face,
            0.001,
          );
        } catch (error) {
          setHint((error as Error).message);
          return true;
        }
        useEditorStore.getState().select(picked.id);
        session = { picked, downAt: pointer, distance: 0, snap: null };
        draw();
        return true;
      },
      move: (pointer) => {
        if (session) {
          api.focus();
          track(pointer);
          return;
        }
        scene.clear();
        const picked = scene.face(pointer);
        if (picked) scene.fill(picked.face.outer, picked.face.holes);
      },
      up: (pointer) => {
        if (session && travelled(pointer, session.downAt) > DRAG_PIXELS)
          commit();
      },
      active: () => session !== null,
      key: (event) => {
        if (!session) return false;
        if (event.key === "Escape") {
          end(TOOL_HINTS.pushPull);
          return true;
        }
        return false;
      },
      stop: () => api.hide(),
    };
  });
  return node;
}
