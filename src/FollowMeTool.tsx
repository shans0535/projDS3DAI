import { runEdit } from "./commit-edit";
import { newSolid } from "./face-edits";
import { evaluateGeometry } from "./geometry-client";
import type { GeometryRecipe, Material, Vec3 } from "./model";
import {
  add,
  dot,
  followMeRecipe,
  followMeVolume,
  length,
  sub,
  times,
  type FaceLoop,
} from "./solid-ops";
import { useEditorStore } from "./store";
import {
  tuple,
  useTool,
  vector,
  type PickedFace,
  type Pointer,
  type ToolContext,
} from "./tool-kit";
import { TOOL_HINTS } from "./tool-hints";

const near = (a: Vec3, b: Vec3) => length(sub(a, b)) < 0.002;
const middle = (ring: Vec3[]) =>
  times(
    ring.reduce((sum, point) => add(sum, point), [0, 0, 0] as Vec3),
    1 / ring.length,
  );

/** Adds an edge to either end of a path, or returns null if it is apart. */
export function extendPath(path: Vec3[], a: Vec3, b: Vec3): Vec3[] | null {
  if (!path.length) return [a, b];
  const first = path[0];
  const last = path[path.length - 1];
  if (path.length > 2 && near(first, last)) return null;
  for (const [from, to] of [
    [a, b],
    [b, a],
  ]) {
    if (near(from, last)) return [...path, to];
    if (near(from, first)) return [to, ...path];
  }
  return null;
}

/** Starts the path where the profile stands, so it keeps its place. */
export function orientPath(path: Vec3[], face: FaceLoop): Vec3[] {
  const center = middle(face.outer);
  const closed = path.length > 3 && near(path[0], path[path.length - 1]);
  if (!closed)
    return length(sub(path[0], center)) <=
      length(sub(path[path.length - 1], center))
      ? path
      : [...path].reverse();
  const ring = path.slice(0, -1);
  let best = { gap: Infinity, at: 0, point: ring[0] };
  ring.forEach((from, at) => {
    const along = sub(ring[(at + 1) % ring.length], from);
    const share = Math.max(
      0,
      Math.min(1, dot(sub(center, from), along) / dot(along, along)),
    );
    const point = add(from, along, share);
    const gap = length(sub(point, center));
    if (gap < best.gap - 1e-9) best = { gap, at, point };
  });
  const rest = [...ring.slice(best.at + 1), ...ring.slice(0, best.at + 1)];
  const start = best.point;
  return [start, ...rest.filter((point) => !near(point, start)), start];
}

export function FollowMeTool({ context }: { context: ToolContext }) {
  const { setHint } = context;
  useTool(context, (scene) => {
    let profile: PickedFace | null = null;
    let path: Vec3[] = [];
    let busy = false;
    const reset = (hint: string = TOOL_HINTS.followMe) => {
      profile = null;
      path = [];
      busy = false;
      scene.clear();
      setHint(hint);
    };
    const draw = () => {
      scene.clear();
      if (!profile) return;
      scene.fill(profile.face.outer, profile.face.holes);
      if (path.length) scene.line(path.map(vector), 0x58b368);
      path.forEach((point) => scene.dot(vector(point), 0x58b368, 7));
    };
    const target = (pointer: Pointer) => {
      const snap = scene.snap(pointer);
      if (snap?.edge) return { edge: snap.edge.map(tuple) as [Vec3, Vec3] };
      const picked = scene.face(pointer);
      return picked && picked.id !== profile?.id
        ? { ring: [...picked.face.outer, picked.face.outer[0]] }
        : null;
    };
    const build = async () => {
      if (!profile || path.length < 2 || busy) return;
      busy = true;
      setHint("Working…");
      const { id, face } = profile;
      const { project } = useEditorStore.getState();
      const host = [
        project.directSolids,
        project.walls,
        project.slabs,
        project.columns,
        project.beams,
        project.componentInstances,
      ]
        .flat()
        .find((item) => item.id === id);
      const levelId = host?.levelId ?? project.activeLevelId;
      const drop: Vec3 = [
        0,
        -(project.levels.find((level) => level.id === levelId)?.elevation ?? 0),
        0,
      ];
      const lower = (points: Vec3[]) => points.map((point) => add(point, drop));
      const shape = { outer: lower(face.outer), holes: face.holes.map(lower) };
      const route = lower(orientPath(path, face));
      const material =
        host && "material" in host && host.material !== "steel"
          ? (host.material as Material)
          : "timber";
      let recipe: GeometryRecipe;
      try {
        recipe = followMeRecipe(shape, route, false);
        const wanted = followMeVolume(recipe);
        const made = await evaluateGeometry(
          "follow-me-trial",
          `trial-${crypto.randomUUID()}`,
          recipe,
        ).then(
          (mesh) => mesh.massProperties.volume,
          () => 0,
        );
        if (Math.abs(made - wanted) > wanted * 0.001)
          recipe = followMeRecipe(shape, route);
      } catch (error) {
        busy = false;
        path = [];
        draw();
        setHint(`${(error as Error).message} · choose another path`);
        return;
      }
      const solid = newSolid(
        `Follow Me ${project.directSolids.length + 1}`,
        recipe,
        levelId,
        material,
      );
      reset("Working…");
      await runEdit(
        (current) => ({
          project: {
            ...current,
            directSolids: [...current.directSolids, solid],
          },
          selectedIds: [solid.id],
        }),
        setHint,
        "Shape carried along the path",
      );
    };

    return {
      down: (pointer) => {
        if (busy) return true;
        if (!profile) {
          profile = scene.face(pointer);
          if (!profile) return false;
          draw();
          setHint("Click a face to go around it, or click edges one by one");
          return true;
        }
        const found = target(pointer);
        if (!found) return false;
        if (found.ring && !path.length) {
          path = found.ring;
          draw();
          void build();
          return true;
        }
        const next = found.edge && extendPath(path, ...found.edge);
        if (!next) {
          setHint("Choose an edge that touches the path, or press Enter");
          return true;
        }
        path = next;
        draw();
        if (path.length > 3 && near(path[0], path[path.length - 1]))
          void build();
        else setHint("Click the next edge, or press Enter to finish");
        return true;
      },
      move: (pointer) => {
        if (busy) return;
        if (!profile) {
          scene.clear();
          const picked = scene.face(pointer);
          if (picked) scene.fill(picked.face.outer, picked.face.holes);
          return;
        }
        draw();
        const found = target(pointer);
        if (found?.edge) scene.line(found.edge.map(vector), 0xffffff);
        else if (found?.ring && !path.length)
          scene.line(found.ring.map(vector), 0xffffff);
      },
      active: () => profile !== null && !busy,
      key: (event) => {
        if (!profile || busy) return false;
        if (event.key === "Enter") {
          if (path.length < 2) setHint("Choose at least one edge first");
          else void build();
          return true;
        }
        if (event.key === "Escape") {
          reset();
          return true;
        }
        return false;
      },
    };
  });
  return null;
}
