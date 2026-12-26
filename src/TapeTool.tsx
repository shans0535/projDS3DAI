import { useRef } from "react";
import * as THREE from "three";
import type { Guide } from "./model";
import { MOVE_AXES, type MoveAxis } from "./move-tool";
import { setGuides } from "./organise";
import { guidePoints, SNAP_LABELS, type SceneSnap } from "./scene-snap";
import { useEditorStore } from "./store";
import {
  ARROW_AXES,
  DRAG_PIXELS,
  roundTo,
  signedLength,
  travelled,
  tuple,
  useEntry,
  useTool,
  vector,
  type Pointer,
  type ToolContext,
} from "./tool-kit";
import { TOOL_HINTS } from "./tool-hints";

type Session = {
  from: THREE.Vector3;
  /** The direction of the edge or guide that was clicked. */
  edge: THREE.Vector3 | null;
  to: THREE.Vector3;
  snap: SceneSnap | null;
  axis: MoveAxis | null;
  /** The axis chosen with an arrow key. */
  locked: MoveAxis | null;
  guides: boolean;
  downAt: Pointer;
};
const MAX_GUIDES = 200;

export function TapeTool({ context }: { context: ToolContext }) {
  const { setHint } = context;
  const finish = useRef<(size?: number) => void>(() => undefined);
  const { node, api } = useEntry({
    label: "Distance with optional unit",
    units: "m, cm, mm, ft or in",
    submit: (text) => {
      if (text === null) return finish.current();
      const size = signedLength(text);
      if (size) finish.current(size);
      else setHint("Enter a distance such as 1.5, 1500mm or 4ft");
    },
  });
  useTool(context, (scene) => {
    let session: Session | null = null;
    let pointer: Pointer = [0, 0];
    const end = (hint: string) => {
      session = null;
      scene.clear();
      api.hide();
      setHint(hint);
    };
    const draw = () => {
      if (!session) return;
      const { from, to, edge, snap, axis, guides } = session;
      scene.clear();
      scene.line([from, to], axis ? MOVE_AXES[axis].color : undefined);
      if (edge && guides) scene.line(guidePoints(to, edge), 0xb07cd8);
      scene.dot(from, undefined, 7);
      scene.cue(snap);
      const size = from.distanceTo(to);
      api.show(size.toFixed(3));
      setHint(
        `${size.toFixed(3)} m${axis ? ` · on ${MOVE_AXES[axis].label}` : ""}${snap && snap.kind !== "face" ? ` · ${SNAP_LABELS[snap.kind]}` : ""} · ${guides ? (edge ? "click to leave a parallel guide" : "click to measure") : "measuring only"} · Ctrl ${guides ? "leaves no" : "leaves a"} guide`,
      );
    };
    const track = (pointer: Pointer) => {
      if (!session) return;
      const { locked } = session;
      const found = scene.locate(pointer, session.from);
      if (locked) {
        const direction = vector(MOVE_AXES[locked].direction);
        const snap = found?.snap?.kind === "face" ? null : found?.snap;
        const reach = snap
          ? snap.point.clone().sub(session.from).dot(direction)
          : roundTo(
              scene.along(pointer, session.from, direction) ?? 0,
              Math.min(context.step, 0.05),
            );
        session.to = session.from.clone().addScaledVector(direction, reach);
        session.snap = snap ?? null;
        session.axis = locked;
        draw();
        return;
      }
      if (!found) return;
      const offset = found.point.clone().sub(session.from);
      // A guide moves away from its edge, never along it.
      if (session.edge)
        offset.addScaledVector(session.edge, -offset.dot(session.edge));
      session.to = session.from.clone().add(offset);
      session.snap = found.snap;
      session.axis = found.axis ?? null;
      draw();
    };
    const commit = (typed?: number) => {
      if (!session) return;
      const { from, to, edge, snap, guides, locked } = session;
      const offset = to.clone().sub(from);
      if (locked && typed !== undefined && offset.length() < 0.0005)
        offset.copy(vector(MOVE_AXES[locked].direction));
      if (offset.length() < 0.0005) {
        setHint("Move the pointer to set a direction");
        return;
      }
      if (typed !== undefined) offset.setLength(1).multiplyScalar(typed);
      const point = from.clone().add(offset);
      const text = `${offset.length().toFixed(3)} m`;
      const onCorner =
        typed === undefined &&
        (snap?.kind === "endpoint" || snap?.kind === "midpoint");
      // Between two corners there is nothing left to mark.
      if (!guides || (!edge && onCorner)) {
        end(`${text} · ${TOOL_HINTS.tape}`);
        return;
      }
      const guide: Guide = {
        id: crypto.randomUUID(),
        point: tuple(point),
        ...(edge ? { direction: tuple(edge) } : {}),
      };
      const placed = useEditorStore.getState().applyEdit((project) => {
        const known = project.authoring.guides ?? [];
        return known.length < MAX_GUIDES
          ? { project: setGuides(project, [...known, guide]) }
          : null;
      });
      end(
        placed
          ? `${text} · guide ${edge ? "line" : "point"} left behind`
          : `There are already ${MAX_GUIDES} guides; erase some first`,
      );
    };
    finish.current = commit;
    return {
      down: (at, event) => {
        pointer = at;
        if (session) {
          if (!api.typed()) track(pointer);
          commit();
          return true;
        }
        const found = scene.locate(pointer, null);
        if (!found) return false;
        const { snap } = found;
        const line = snap?.kind === "guide" ? scene.guide(pointer) : null;
        const edge = line?.direction
          ? new THREE.Vector3(...line.direction)
          : (snap?.kind === "edge" || snap?.kind === "midpoint") && snap.edge
            ? snap.edge[1].clone().sub(snap.edge[0]).normalize()
            : null;
        session = {
          from: found.point.clone(),
          to: found.point.clone(),
          edge,
          snap,
          axis: null,
          locked: null,
          guides: !(event.ctrlKey || event.metaKey),
          downAt: pointer,
        };
        draw();
        return true;
      },
      move: (at) => {
        pointer = at;
        if (session) {
          api.focus();
          track(pointer);
          return;
        }
        scene.clear();
        scene.cue(scene.snap(pointer));
      },
      up: (pointer) => {
        if (session && travelled(pointer, session.downAt) > DRAG_PIXELS)
          commit();
      },
      active: () => session !== null,
      key: (event) => {
        if (!session) return false;
        if (event.key === "Escape") {
          end(TOOL_HINTS.tape);
          return true;
        }
        const axis = ARROW_AXES[event.key];
        if (axis) {
          const along = vector(MOVE_AXES[axis].direction);
          if (session.edge && Math.abs(session.edge.dot(along)) > 0.001) {
            setHint("A guide moves square to its edge");
            return true;
          }
          session.locked = session.locked === axis ? null : axis;
          track(pointer);
          return true;
        }
        if (
          (event.key === "Control" || event.key === "Meta") &&
          !event.repeat
        ) {
          session.guides = !session.guides;
          draw();
        }
        return false;
      },
      stop: () => api.hide(),
    };
  });
  return node;
}
