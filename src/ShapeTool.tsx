import { useRef } from "react";
import { runEdit } from "./commit-edit";
import { depthAt, depthHint, typedDepth } from "./depth-step";
import { curvedWall, extrudeOnFace } from "./face-edits";
import type { Vec3 } from "./model";
import { SNAP_LABELS, type SceneSnap } from "./scene-snap";
import { arcPoints, polygonPoints } from "./shape-outlines";
import { parseTypedMeasurement } from "./snapping";
import {
  add,
  cross,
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
  /** How far the curve of an arc bulges, once both ends are placed. */
  bulge: number;
  /** The ground is not an object, so shapes there become new solids. */
  ground: boolean;
};

/** The outline a shape tool makes from two points on a plane. */
export function shapeOutline(
  shape: FaceShape,
  start: Vec3,
  end: Vec3,
  u: Vec3,
  v: Vec3,
  sides = 6,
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
  if (shape === "polygon") return polygonPoints(start, end, sides, cross(u, v));
  if (shape === "circle")
    return Array.from({ length: 32 }, (_, index) => {
      const angle = (index * Math.PI) / 16;
      return at(Math.cos(angle) * size, Math.sin(angle) * size);
    });
  return [];
}

/**
 * Draws on the faces of objects. Arcs and polygons also draw on the ground;
 * for the other shapes a press there falls through to the ground tools.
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
    let sides = 6;
    let walls = false;
    const many = shape === "line" || shape === "freehand";
    const onGround = shape === "arc" || shape === "polygon";
    const outlineOf = ({ picked, points, current, bulge, u, v }: Session) =>
      shape === "arc"
        ? points.length > 1
          ? arcPoints(points[0], points[1], bulge, picked.face.normal)
          : []
        : shapeOutline(shape, points[0], current, u, v, sides);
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
    const groundPick = (pointer: Pointer): PickedFace | null => {
      const { project } = useEditorStore.getState();
      const origin: Vec3 = [0, project.level.elevation, 0];
      const point = scene.onPlane(pointer, vector(origin), vector([0, 1, 0]));
      return (
        point && {
          id: "",
          point,
          face: { origin, normal: [0, 1, 0], outer: [tuple(point)], holes: [] },
        }
      );
    };
    const locate = (pointer: Pointer) => {
      const { picked, u, v, points } = session!;
      const { normal, outer } = picked.face;
      const plane = vector(normal);
      const origin = vector(picked.face.origin);
      const found = scene.snap(pointer);
      if (
        found &&
        found.kind !== "face" &&
        // A corner high above the ground is not where the shape goes.
        (!session!.ground ||
          context.viewMode === "plan" ||
          Math.abs(found.point.clone().sub(origin).dot(plane)) < 0.03)
      ) {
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
        setHint(depthHint(depth));
        return;
      }
      if (shape === "arc") {
        const [start, end] = points;
        const curve = end ? outlineOf(session) : [start, current];
        if (end && !(walls && session.ground)) scene.fill(curve);
        scene.line(curve.map(vector), undefined, false);
        points.forEach((point) => scene.dot(vector(point), undefined, 7));
        scene.cue(snap);
        const size = end
          ? Math.abs(session.bulge)
          : length(sub(current, start));
        api.show(size.toFixed(3));
        setHint(
          end
            ? `Curve · ${size.toFixed(2)} m deep${isHalf(session) ? " · Semicircle" : ""} · click to finish, or type a depth or an angle such as 90deg${session.ground ? ` · Tab makes a ${walls ? "flat shape" : "curved wall"}` : ""}`
            : `Click the other end · ${size.toFixed(2)} m${snap ? ` · ${SNAP_LABELS[snap.kind]}` : ""}`,
        );
        return;
      }
      if (many) scene.line([...points, current].map(vector));
      else {
        const ring = outlineOf(session);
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
        `${many ? "Click points on the face, then the first point or Enter to close" : shape === "polygon" ? `${sides} sides · type 8s or use the up and down arrows to change` : "Click to finish the outline"} · ${size} m${snap ? ` · ${SNAP_LABELS[snap.kind]}` : ""}`,
      );
    };
    const halfOf = ({ points }: Session) =>
      length(sub(points[1], points[0])) / 2;
    const isHalf = (open: Session) =>
      Math.abs(Math.abs(open.bulge) - halfOf(open)) < 1e-6;
    /** Reads the bulge of the arc from where the pointer is. */
    const bend = () => {
      if (!session) return;
      const { points, current, picked } = session;
      const [start, end] = points;
      const side = cross(picked.face.normal, unit(sub(end, start)));
      const middle = times(add(start, end), 0.5);
      const bulge = dot(sub(current, middle), side);
      const half = halfOf(session);
      session.bulge =
        Math.abs(Math.abs(bulge) - half) < half * 0.06
          ? Math.sign(bulge) * half
          : bulge;
    };
    const finishArc = () => {
      if (!session) return;
      if (Math.abs(session.bulge) < 0.005) {
        setHint("Move away from the line to bend the arc");
        return;
      }
      if (!session.ground || !walls) {
        close(outlineOf(session));
        return;
      }
      const { points, bulge } = session;
      end("Working…");
      void runEdit(
        (project) => curvedWall(project, points[0], points[1], bulge),
        setHint,
        "Curved wall placed · double-click it to change one piece",
      );
    };
    const track = (pointer: Pointer) => {
      if (!session) return;
      if (session.outline) {
        const found = depthAt(
          scene,
          pointer,
          session.outline,
          session.picked.face.normal,
          step,
        );
        if (found) {
          session.depth = found.depth;
          session.snap = found.snap;
        }
      } else {
        const next = locate(pointer);
        if (!next) return;
        session.current = next.point;
        session.snap = next.snap;
        if (shape === "arc" && session.points.length > 1) bend();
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
      if (session.ground) {
        const known = useEditorStore.getState().project;
        end("Shape placed · use Push / Pull to raise it");
        useEditorStore
          .getState()
          .createProfile(outline.map(([x, , z]) => [x, 0, z]));
        if (useEditorStore.getState().project === known)
          setHint("That shape is too small or crosses itself");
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
      const { points, current } = session;
      if (shape === "arc") {
        if (points.length > 1) finishArc();
        else if (length(sub(current, points[0])) > 0.02) {
          points.push(current);
          session.snap = null;
          api.hide();
          draw();
        }
        return;
      }
      if (!many) {
        const ring = outlineOf(session);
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
    const setSides = (count: number) => {
      sides = Math.max(3, Math.min(48, count));
      api.hide();
      draw();
    };
    finish.current = (text) => {
      if (!session) return;
      const { points, current, u, v, outline, depth } = session;
      if (outline) {
        const typed = typedDepth(text, depth);
        if (typed === null) setHint("Enter a depth such as 0.2 or -50mm");
        else commit(typed);
        return;
      }
      if (text !== null && shape === "polygon") {
        const count = /^\s*(\d{1,2})\s*s(ides)?\s*$/i.exec(text);
        if (count) {
          setSides(Number(count[1]));
          return;
        }
      }
      if (text !== null && shape === "arc" && points.length > 1) {
        const angle = /^\s*(\d+(?:\.\d+)?)\s*(?:°|deg)\s*$/i.exec(text);
        const size = angle
          ? halfOf(session) * Math.tan((Number(angle[1]) * Math.PI) / 720)
          : signedLength(text);
        if (!size || (angle && Number(angle[1]) > 350)) {
          setHint("Enter a depth such as 0.5, or an angle such as 90deg");
          return;
        }
        session.bulge = Math.abs(size) * (session.bulge < 0 ? -1 : 1);
        finishArc();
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
        const onFace = facePick(pointer);
        const picked = onFace ?? (onGround ? groundPick(pointer) : null);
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
          bulge: 0,
          ground: !onFace,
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
      active: () => session !== null,
      key: (event) => {
        if (!session) return false;
        if (event.key === "Escape") {
          end("Click a face or the ground to draw");
          return true;
        }
        if (session.outline) return false;
        if (event.key === "Tab" && shape === "arc" && session.ground) {
          walls = !walls;
          draw();
          return true;
        }
        const turn = { ArrowUp: 1, ArrowDown: -1 }[event.key];
        if (!turn || shape !== "polygon") return false;
        setSides(sides + turn);
        return true;
      },
      stop: () => api.hide(),
    };
  });
  return node;
}
