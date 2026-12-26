import { useRef } from "react";
import * as THREE from "three";
import { runEdit } from "./commit-edit";
import { depthAt, depthHint, typedDepth } from "./depth-step";
import { extrudeOnFace } from "./face-edits";
import type { Vec3 } from "./model";
import { SNAP_LABELS, type SceneSnap } from "./scene-snap";
import { offsetRing, ringContains, ringsCross } from "./shape-outlines";
import { times } from "./solid-ops";
import {
  roundTo,
  signedLength,
  useEntry,
  useTool,
  vector,
  type PickedFace,
  type Pointer,
  type ToolContext,
} from "./tool-kit";
import { TOOL_HINTS } from "./tool-hints";

type Region = { outer: Vec3[]; holes: Vec3[][] };
type Session = {
  picked: PickedFace;
  distance: number;
  ring: Vec3[] | null;
  snap: SceneSnap | null;
  /** Set once the offset is fixed and the depth is being chosen. */
  regions: Region[] | null;
  region: number;
  depth: number;
};

/** Splits a face by an offset outline: the middle, then the border. */
export function offsetRegions(
  face: PickedFace["face"],
  ring: Vec3[],
  inward: boolean,
): Region[] {
  const { normal, outer, holes } = face;
  if (holes.some((hole) => ringsCross(hole, ring, normal)))
    throw new Error("That outline runs into a hole in the face");
  if (holes.some((hole) => ringContains(hole, ring[0], normal)))
    throw new Error("That outline falls inside a hole in the face");
  const inside = (hole: Vec3[]) => ringContains(ring, hole[0], normal);
  const middle = { outer: ring, holes: holes.filter(inside) };
  if (!inward) return [middle];
  return [
    middle,
    { outer, holes: [ring, ...holes.filter((hole) => !inside(hole))] },
  ];
}

export function OffsetTool({ context }: { context: ToolContext }) {
  const { setHint, step } = context;
  const finish = useRef<(text: string | null) => void>(() => undefined);
  const { node, api } = useEntry({
    label: "Offset distance with optional unit",
    units: "m, cm, mm, ft or in",
    submit: (text) => finish.current(text),
  });
  useTool(context, (scene) => {
    let session: Session | null = null;
    const end = (hint: string) => {
      session = null;
      scene.clear();
      api.hide();
      setHint(hint);
    };
    const draw = () => {
      if (!session) return;
      const { picked, distance, ring, regions, region, depth, snap } = session;
      const { outer, normal } = picked.face;
      scene.clear();
      if (regions) {
        const { outer: rim, holes } = regions[region];
        scene.prism(
          rim,
          holes,
          times(normal, depth),
          depth < 0 ? 0xe0564b : undefined,
        );
        scene.cue(snap);
        api.show(depth.toFixed(3));
        setHint(
          `${depthHint(depth)}${regions.length > 1 ? ` · Tab picks the ${region ? "middle" : "border"}` : ""}`,
        );
        return;
      }
      scene.line(outer.map(vector), 0x4f8fe6, true);
      if (ring) scene.line(ring.map(vector), undefined, true);
      scene.cue(snap);
      api.show(Math.abs(distance).toFixed(3));
      setHint(
        ring
          ? `Offset · ${Math.abs(distance).toFixed(2)} m ${distance < 0 ? "in" : "out"}${snap ? ` · ${SNAP_LABELS[snap.kind]}` : ""} · click to set it, or type a distance`
          : "Nothing would be left that far in",
      );
    };
    const setDistance = (distance: number) => {
      if (!session) return;
      const { outer, normal } = session.picked.face;
      session.distance = distance;
      session.ring =
        Math.abs(distance) < 0.0005
          ? null
          : offsetRing(outer, normal, distance);
    };
    const track = (pointer: Pointer) => {
      if (!session) return;
      const { face } = session.picked;
      if (session.regions) {
        const { outer } = session.regions[session.region];
        const found = depthAt(scene, pointer, outer, face.normal, step);
        if (!found) return;
        session.depth = found.depth;
        session.snap = found.snap;
        draw();
        return;
      }
      const plane = vector(face.normal);
      const origin = vector(face.origin);
      const snap = scene.snap(pointer);
      const onFace =
        snap &&
        snap.kind !== "face" &&
        Math.abs(snap.point.clone().sub(origin).dot(plane)) < 0.002;
      const point = onFace ? snap.point : scene.onPlane(pointer, origin, plane);
      if (!point) return;
      const near = new THREE.Vector3();
      const away = Math.min(
        ...face.outer.map((from, at) =>
          new THREE.Line3(
            vector(from),
            vector(face.outer[(at + 1) % face.outer.length]),
          )
            .closestPointToPoint(point, true, near)
            .distanceTo(point),
        ),
      );
      const inside = ringContains(
        face.outer,
        point.toArray() as Vec3,
        face.normal,
      );
      const useSnap = onFace && away > 0.002;
      session.snap = useSnap ? snap : null;
      const size = useSnap ? away : roundTo(away, Math.min(step, 0.05));
      setDistance(inside ? -size : size);
      draw();
    };
    const fix = () => {
      if (!session) return;
      const { ring, distance, picked } = session;
      if (!ring) {
        setHint(
          Math.abs(distance) < 0.0005
            ? "Move away from the edge, or type a distance"
            : "Nothing would be left that far in",
        );
        return;
      }
      try {
        session.regions = offsetRegions(picked.face, ring, distance < 0);
      } catch (error) {
        setHint((error as Error).message);
        return;
      }
      session.snap = null;
      session.depth = 0;
      api.hide();
      draw();
    };
    const commit = (depth: number) => {
      if (!session?.regions) return;
      if (Math.abs(depth) < 0.0005) {
        setHint("Move away from the face, or type a depth");
        return;
      }
      const { picked, regions, region } = session;
      const { outer, holes } = regions[region];
      end("Working…");
      void runEdit(
        (project) =>
          extrudeOnFace(
            project,
            picked.id,
            outer,
            picked.face.normal,
            depth,
            holes,
          ),
        setHint,
        depth < 0 ? "Cut into the face" : "Raised from the face",
      );
    };
    finish.current = (text) => {
      if (!session) return;
      if (session.regions) {
        const depth = typedDepth(text, session.depth);
        if (depth === null) setHint("Enter a depth such as 0.2 or -50mm");
        else commit(depth);
        return;
      }
      if (text !== null) {
        const size = signedLength(text);
        if (!size) {
          setHint("Enter a distance such as 0.1 or 100mm");
          return;
        }
        // Typed sizes go the way the pointer shows; inward to begin with.
        setDistance(size > 0 && session.distance <= 0 ? -size : size);
        session.snap = null;
      }
      fix();
    };
    return {
      down: (pointer) => {
        if (session) {
          if (!api.typed()) track(pointer);
          if (session.regions) commit(session.depth);
          else fix();
          return true;
        }
        const picked = scene.face(pointer);
        if (!picked) return false;
        session = {
          picked,
          distance: 0,
          ring: null,
          snap: null,
          regions: null,
          region: 0,
          depth: 0,
        };
        track(pointer);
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
        if (picked)
          scene.fill(picked.face.outer, picked.face.holes, 0x4f8fe6, 0.2);
      },
      active: () => session !== null,
      key: (event) => {
        if (!session) return false;
        if (event.key === "Escape") {
          end(TOOL_HINTS.offset);
          return true;
        }
        if (event.key === "Tab" && session.regions) {
          session.region = (session.region + 1) % session.regions.length;
          draw();
          return true;
        }
        return false;
      },
      stop: () => api.hide(),
    };
  });
  return node;
}
