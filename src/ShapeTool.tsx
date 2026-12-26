import { useRef } from "react";
import { runEdit } from "./commit-edit";
import { extrudeOnFace } from "./face-edits";
import type { Vec3 } from "./model";
import { SNAP_LABELS, type SceneSnap } from "./scene-snap";
import { parseTypedMeasurement } from "./snapping";
import {
  add,
  dot,
  length,
  planeAxes,
  simplifyRing,
  sub,
  times,
  unit,
} from "./solid-ops";
import { useEditorStore } from "./store";
import {
  DRAG_PIXELS,
  roundTo,
  signedLength,
  travelled,
  tuple,
  useEntry,
  useTool,
  vector,
  type PickedFace,
  type Pointer,
  type ToolContext,
} from "./tool-kit";
import type { FaceShape } from "./tool-hints";

type Session = {
  picked: PickedFace;
  u: Vec3;
  v: Vec3;
  points: Vec3[];
  current: Vec3;
  snap: SceneSnap | null;
  downAt: Pointer;
  pressed: boolean;
  outline: Vec3[] | null;
  depth: number;
};

/** The outline a shape tool makes from two points on a plane. */
export function shapeOutline(
  shape: FaceShape,
  start: Vec3,
  end: Vec3,
  u: Vec3,
  v: Vec3,
): Vec3[] {
  const offset = sub(end, start);
  const [x, y] = [dot(offset, u), dot(offset, v)];
  const at = (a: number, b: number) => add(add(start, u, a), v, b);
  const size = length(offset);
  if (size < 0.005) return [];
  if (shape === "rectangle")
    return Math.abs(x) < 0.005 || Math.abs(y) < 0.005
      ? []
      : [at(0, 0), at(x, 0), at(x, y), at(0, y)];
  if (shape === "circle")
    return Array.from({ length: 32 }, (_, index) => {
      const angle = (index * Math.PI) / 16;
      return at(Math.cos(angle) * size, Math.sin(angle) * size);
    });
  // A semicircle that bulges to the left of the drawn line.
  const base = Math.atan2(y, x);
  return Array.from({ length: 25 }, (_, index) => {
    const angle = base + Math.PI - (index * Math.PI) / 24;
    return at(
      x / 2 + (Math.cos(angle) * size) / 2,
      y / 2 + (Math.sin(angle) * size) / 2,
    );
  });
}

/**
 * Draws on the faces of objects. Presses on the ground fall through to the
 * ground drawing tools, which this leaves unchanged.
 */
export function ShapeTool({
  context,
  shape,
}: {
  context: ToolContext;
  shape: FaceShape;
}) {
  const { setHint, step } = context;
  const finish = useRef<(text: string | null) => void>(() => undefined);
  const { node, api } = useEntry({
    label: "Exact size",
    units: "m, cm, mm, ft or in",
    submit: (text) => finish.current(text),
  });

  useTool(context, (scene) => {
    let session: Session | null = null;
    const many = shape === "line" || shape === "freehand";
    const end = (hint: string) => {
      scene.clear();
      session = null;
      api.hide();
      setHint(hint);
    };
    const facePick = (pointer: Pointer) => {
      if (context.busy()) return null;
      const picked = scene.face(pointer);
      if (!picked) return null;
      const { project } = useEditorStore.getState();
      const solid = project.directSolids.some(({ id }) => id === picked.id);
      const { normal, origin } = picked.face;
      const floor =
        normal[1] > 0.99 &&
        Math.abs(origin[1] - project.level.elevation) < 0.03;
      return floor && !solid ? null : picked;
    };
    const locate = (pointer: Pointer) => {
      const { picked, u, v, points } = session!;
      const { normal, outer } = picked.face;
      const plane = vector(normal);
      const origin = vector(picked.face.origin);
      const found = scene.snap(pointer);
      if (found && found.kind !== "face") {
        const point = found.point.clone();
        point.addScaledVector(plane, -point.clone().sub(origin).dot(plane));
        return { point: tuple(point), snap: found };
      }
      const hit = scene.onPlane(pointer, origin, plane);
      if (!hit) return null;
      const from = points[0] ?? outer[0];
      const offset = sub(tuple(hit), from);
      const grid = Math.min(step, 0.05);
      return {
        point: add(
          add(from, u, roundTo(dot(offset, u), grid)),
          v,
          roundTo(dot(offset, v), grid),
        ),
        snap: null,
      };
    };
    const draw = () => {
      if (!session) return;
      const { picked, points, current, outline, depth, snap, u, v } = session;
      scene.clear();
      if (outline) {
        scene.prism(
          outline,
          [],
          times(picked.face.normal, depth),
          depth < 0 ? 0xe0564b : undefined,
        );
        scene.cue(snap);
        api.show(depth.toFixed(3));
        setHint(
          `Depth · ${depth.toFixed(2)} m${depth < 0 ? " cut in" : " raised"} · click to finish, or type a depth`,
        );
        return;
      }
      if (many) scene.line([...points, current].map(vector));
      else {
        const ring = shapeOutline(shape, points[0], current, u, v);
        scene.fill(ring);
        scene.line(ring.map(vector), undefined, true);
      }
      points.forEach((point) => scene.dot(vector(point), undefined, 7));
      scene.cue(snap);
      const offset = sub(current, points[points.length - 1]);
      const size =
        shape === "rectangle"
          ? `${Math.abs(dot(offset, u)).toFixed(3)} x ${Math.abs(dot(offset, v)).toFixed(3)}`
          : length(offset).toFixed(3);
      api.show(size);
      setHint(
        `${many ? "Click points on the face, then the first point or Enter to close" : "Click to finish the outline"} · ${size} m${snap ? ` · ${SNAP_LABELS[snap.kind]}` : ""}`,
      );
    };
    const track = (pointer: Pointer) => {
      if (!session) return;
      if (session.outline) {
        const { normal } = session.picked.face;
        const middle = times(
          session.outline.reduce((sum, point) => add(sum, point), [
            0, 0, 0,
          ] as Vec3),
          1 / session.outline.length,
        );
        const found = scene.snap(pointer);
        const level =
          found && (found.kind === "endpoint" || found.kind === "midpoint")
            ? dot(sub(tuple(found.point), middle), normal)
            : 0;
        const along = scene.along(pointer, vector(middle), vector(normal));
        if (Math.abs(level) > 0.005) {
          session.snap = found;
          session.depth = level;
        } else if (along !== null) {
          session.snap = null;
          session.depth = roundTo(along, Math.min(step, 0.05));
        }
      } else {
        const next = locate(pointer);
        if (!next) return;
        session.current = next.point;
        session.snap = next.snap;
        const last = session.points[session.points.length - 1];
        if (
          shape === "freehand" &&
          session.pressed &&
          length(sub(next.point, last)) > 0.06
        )
          session.points.push(next.point);
      }
      draw();
    };
    const close = (ring: Vec3[]) => {
      if (!session) return;
      const outline = simplifyRing(ring);
      if (outline.length < 3) {
        setHint("The outline needs some area");
        return;
      }
      session.outline = outline;
      session.depth = 0;
      session.snap = null;
      api.hide();
      draw();
    };
    const commit = (depth: number) => {
      if (!session?.outline) return;
      if (Math.abs(depth) < 0.0005) {
        setHint("Move the pointer away from the face, or type a depth");
        return;
      }
      const { picked, outline } = session;
      end("Working…");
      void runEdit(
        (project) =>
          extrudeOnFace(project, picked.id, outline, picked.face.normal, depth),
        setHint,
        depth < 0 ? "Cut into the face" : "Raised from the face",
      );
    };
    const place = () => {
      if (!session) return;
      const { points, current, u, v } = session;
      if (!many) {
        const ring = shapeOutline(shape, points[0], current, u, v);
        if (ring.length) close(ring);
        return;
      }
      const reach = Math.max(
        0.02,
        context.camera.current!.position.distanceTo(vector(points[0])) * 0.012,
      );
      if (points.length > 2 && length(sub(current, points[0])) < reach)
        close(points);
      else if (length(sub(current, points[points.length - 1])) > 0.005) {
        points.push(current);
        draw();
      }
    };
    finish.current = (text) => {
      if (!session) return;
      const { points, current, u, v, outline, depth } = session;
      if (outline) {
        const typed = text === null ? depth : signedLength(text);
        if (typed === null) setHint("Enter a depth such as 0.2 or -50mm");
        else
          commit(
            text !== null && !text.trim().startsWith("-") && depth < 0
              ? -typed
              : typed,
          );
        return;
      }
      if (text === null) {
        if (many) close(points);
        else place();
        return;
      }
      const sizes = text
        .split(/\s*[x×,;]\s*/)
        .map((part) => parseTypedMeasurement(part, "length"))
        .map((size) => (size && "meters" in size ? size.meters : null));
      if (sizes.includes(null)) {
        setHint(
          shape === "rectangle"
            ? "Enter two sizes such as 1.2 x 0.8"
            : "Enter a length such as 1.2 or 300mm",
        );
        return;
      }
      const from = points[points.length - 1];
      const offset = sub(current, from);
      if (shape === "rectangle") {
        const [w, h = w] = sizes as number[];
        session.current = add(
          add(from, u, w * (dot(offset, u) < 0 ? -1 : 1)),
          v,
          h * (dot(offset, v) < 0 ? -1 : 1),
        );
      } else {
        if (length(offset) < 0.0001) {
          setHint("Move the pointer to set a direction first");
          return;
        }
        session.current = add(from, unit(offset), sizes[0]!);
      }
      api.hide();
      place();
    };

    return {
      down: (pointer) => {
        if (session) {
          session.pressed = true;
          session.downAt = pointer;
          if (!api.typed()) track(pointer);
          if (session.outline) commit(session.depth);
          else place();
          return true;
        }
        const picked = facePick(pointer);
        if (!picked) return false;
        const axes = planeAxes(picked.face.normal);
        session = {
          picked,
          ...axes,
          points: [],
          current: tuple(picked.point),
          snap: null,
          downAt: pointer,
          pressed: true,
          outline: null,
          depth: 0,
        };
        const first = locate(pointer);
        if (first) session.current = first.point;
        session.points.push(session.current);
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
        const picked = facePick(pointer);
        if (picked)
          scene.fill(picked.face.outer, picked.face.holes, 0x4f8fe6, 0.16);
        if (!context.busy()) scene.cue(scene.snap(pointer));
      },
      up: (pointer) => {
        if (!session) return;
        session.pressed = false;
        if (
          session.outline ||
          travelled(pointer, session.downAt) <= DRAG_PIXELS
        )
          return;
        if (shape === "freehand" && session.points.length > 3)
          close(session.points);
        else if (session.points.length === 1) place();
      },
      key: (event) => {
        if (!session || event.key !== "Escape") return false;
        end("Click a face or the ground to draw");
        return true;
      },
      stop: () => api.hide(),
    };
  });
  return node;
}
