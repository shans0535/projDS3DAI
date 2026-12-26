import { useEffect, useRef, useState, type RefObject } from "react";
import * as THREE from "three";
import { insideSession, reachable } from "./component-session";
import { evaluatedGeometryCache } from "./evaluated-geometry";
import type { Vec3 } from "./model";
import { MOVE_AXES, type MoveAxis } from "./move-tool";
import {
  closestOnLine,
  elementIdOf,
  SNAP_COLORS,
  snapToAxis,
  snapToGuides,
  snapToScene,
  type SceneSnap,
  type SnapView,
} from "./scene-snap";
import { isCutAway, type SectionPlane } from "./section-planes";
import { planarFace, triangle } from "./solid-faces";
import {
  cross,
  dot,
  planeAxes,
  ringNormal,
  sub,
  unit,
  type FaceLoop,
} from "./solid-ops";
import { parseTypedMeasurement } from "./snapping";
import { useEditorStore } from "./store";
import { clearAndDispose } from "./viewport-helpers";

export type ToolContext = {
  host: RefObject<HTMLElement | null>;
  camera: RefObject<THREE.Camera | null>;
  model: RefObject<THREE.Group>;
  overlay: RefObject<THREE.Group>;
  needsFrame: RefObject<boolean>;
  viewMode: "plan" | "perspective" | "section";
  step: number;
  setHint: (hint: string) => void;
  /** True while a shape is being drawn on the ground. */
  busy: () => boolean;
  /** The cuts that hide part of the model in this view. */
  cuts: () => SectionPlane[];
  /** Shows a cut that is not saved yet; null goes back to the saved ones. */
  previewCuts: (planes: SectionPlane[] | null) => void;
};
export type Pointer = [number, number];
export type PickedFace = {
  id: string;
  face: FaceLoop;
  point: THREE.Vector3;
};

export const DRAG_PIXELS = 5;
export const ARROW_AXES: Record<string, MoveAxis> = {
  ArrowUp: "y",
  ArrowRight: "x",
  ArrowLeft: "z",
};
export const ACCENT = 0xf0a24b;
export const vector = (point: Vec3) => new THREE.Vector3(...point);
export const tuple = (point: THREE.Vector3) => point.toArray() as Vec3;
export const roundTo = (value: number, step: number) =>
  step > 0 ? Number((Math.round(value / step) * step).toFixed(6)) : value;
export const travelled = (a: Pointer, b: Pointer) =>
  Math.hypot(a[0] - b[0], a[1] - b[1]);

/** Reads "0.3", "-20cm" or "4in"; the sign means out or in. */
export const signedLength = (text: string) => {
  const size = parseTypedMeasurement(text.replace(/^\s*[-+]/, ""), "length");
  return size && "meters" in size
    ? size.meters * (text.trim().startsWith("-") ? -1 : 1)
    : null;
};

/** What a canvas tool needs to look at the model and draw over it. */
export class ToolScene {
  private readonly raycaster = new THREE.Raycaster();
  private readonly shifted = new Map<THREE.Object3D, THREE.Matrix4>();
  private readonly ghosts = new THREE.Group();
  private readonly tints = new THREE.Group();
  constructor(readonly context: ToolContext) {}

  private rect() {
    return this.context.host.current!.getBoundingClientRect();
  }
  private view(pointer: Pointer): SnapView {
    const rect = this.rect();
    return {
      camera: this.context.camera.current!,
      width: rect.width,
      height: rect.height,
      pointer: [pointer[0] - rect.left, pointer[1] - rect.top],
      ray: this.ray(pointer),
    };
  }
  ray(pointer: Pointer) {
    const rect = this.rect();
    this.raycaster.setFromCamera(
      new THREE.Vector2(
        ((pointer[0] - rect.left) / rect.width) * 2 - 1,
        1 - ((pointer[1] - rect.top) / rect.height) * 2,
      ),
      this.context.camera.current!,
    );
    return this.raycaster.ray.clone();
  }
  /** Objects a tool may change: inside the open component or group, if any. */
  reach() {
    return reachable(useEditorStore.getState());
  }
  /** `around` adds what surrounds an open group, which can be snapped to. */
  meshes(accept: (id: string) => boolean = () => true, around = false) {
    const found: THREE.Mesh[] = [];
    const { component, project } = useEditorStore.getState();
    const allowed = around
      ? (id: string) => insideSession(component, project, id)
      : this.reach();
    for (const child of this.context.model.current.children)
      child.traverse((object) => {
        if (
          !(object instanceof THREE.Mesh) ||
          object.userData.selectionOverlay ||
          object.userData.geometryStatus ||
          object.userData.profileHandle
        )
          return;
        const id = elementIdOf(object);
        if (id && allowed(id) && accept(id)) found.push(object);
      });
    return found;
  }
  hits(pointer: Pointer, accept?: (id: string) => boolean, around = false) {
    this.ray(pointer);
    const planes = this.context.cuts();
    return this.raycaster
      .intersectObjects(this.meshes(accept, around), false)
      .filter((hit) => !isCutAway(planes, tuple(hit.point)))
      .map((hit) => ({ ...hit, id: elementIdOf(hit.object)! }));
  }
  /** Like hits, but also finds grid lines, dimensions and notes. */
  element(pointer: Pointer, accept: (id: string) => boolean) {
    const front = this.hits(pointer, accept)[0];
    const view = this.view(pointer);
    const at = new THREE.Vector2(...view.pointer);
    const reach = front ? front.distance * 1.01 + 0.1 : Infinity;
    const allowed = this.reach();
    for (const object of this.context.model.current.children) {
      const id = object.userData.elementId as string | undefined;
      if (
        !id ||
        object.userData.selectionOverlay ||
        !allowed(id) ||
        !accept(id)
      )
        continue;
      if (object instanceof THREE.Sprite) {
        if (this.raycaster.intersectObject(object, false).length) return id;
        continue;
      }
      if (!(object instanceof THREE.Line)) continue;
      const position = object.geometry.getAttribute("position");
      const points = Array.from({ length: position.count }, (_, index) =>
        new THREE.Vector3()
          .fromBufferAttribute(position, index)
          .applyMatrix4(object.matrixWorld),
      );
      const flat = points.map((point) => this.screen(point));
      for (let index = 1; index < points.length; index += 1) {
        const [a, b] = [flat[index - 1], flat[index]];
        if (!a || !b) continue;
        const span = b.clone().sub(a);
        const share = THREE.MathUtils.clamp(
          at.clone().sub(a).dot(span) / Math.max(span.lengthSq(), 1e-6),
          0,
          1,
        );
        const point = points[index - 1].clone().lerp(points[index], share);
        if (
          a.addScaledVector(span, share).distanceTo(at) < 6 &&
          view.ray.origin.distanceTo(point) <= reach
        )
          return id;
      }
    }
    return front?.id ?? null;
  }
  /** Where a point lands on the canvas, or null when it is behind. */
  screen(point: THREE.Vector3) {
    const camera = this.context.camera.current!;
    // Behind a perspective camera, projecting would mirror the point.
    const depth = point.clone().applyMatrix4(camera.matrixWorldInverse).z;
    if (depth >= 0) return null;
    const { width, height } = this.rect();
    const flat = point.clone().project(camera);
    return new THREE.Vector2(
      ((flat.x + 1) / 2) * width,
      ((1 - flat.y) / 2) * height,
    );
  }
  face(pointer: Pointer, accept?: (id: string) => boolean): PickedFace | null {
    const hit = this.hits(pointer, accept)[0];
    if (!hit || hit.faceIndex == null) return null;
    const mesh = hit.object as THREE.Mesh;
    if (this.curved(hit.id, hit.faceIndex)) return null;
    const position = mesh.geometry.getAttribute("position");
    const positions = new Float32Array(position.count * 3);
    const corner = new THREE.Vector3();
    for (let at = 0; at < position.count; at += 1)
      corner
        .fromBufferAttribute(position, at)
        .applyMatrix4(mesh.matrixWorld)
        .toArray(positions, at * 3);
    const face = planarFace(
      { positions, index: mesh.geometry.index?.array },
      hit.faceIndex,
      tuple(hit.point),
    );
    return face && { id: hit.id, face, point: hit.point };
  }
  /** Fillets and turned shapes are many small facets, not flat faces. */
  private curved(id: string, faceIndex: number) {
    const solid = useEditorStore
      .getState()
      .project.directSolids.find((item) => item.id === id);
    const state = solid && evaluatedGeometryCache.get(solid.geometry);
    if (state?.status !== "ready") return false;
    const { mesh } = state;
    const range = mesh.faceRanges.find(
      ({ indexStart, indexCount }) =>
        faceIndex * 3 >= indexStart && faceIndex * 3 < indexStart + indexCount,
    );
    if (!range) return false;
    const soup = { positions: mesh.positions, index: mesh.indices };
    const normalAt = (at: number) => {
      const [a, b, c] = triangle(soup, at);
      return unit(cross(sub(b, a), sub(c, a)));
    };
    const first = normalAt(range.indexStart / 3);
    for (let at = 1; at < range.indexCount / 3; at += 1)
      if (dot(first, normalAt(range.indexStart / 3 + at)) < 0.9999) return true;
    return false;
  }
  snap(
    pointer: Pointer,
    options: { accept?: (id: string) => boolean } = {},
  ): SceneSnap | null {
    const front = this.hits(pointer, options.accept, true)[0];
    const planes = this.context.cuts();
    const view = this.view(pointer);
    const shown = (point: THREE.Vector3) => !isCutAway(planes, tuple(point));
    const found = snapToScene(
      view,
      this.meshes(options.accept, true),
      front ?? null,
      shown,
    );
    const reach = front ? front.distance * 1.004 + 0.02 : Infinity;
    return snapToGuides(
      view,
      useEditorStore.getState().project.authoring.guides ?? [],
      found,
      (point) => shown(point) && view.ray.origin.distanceTo(point) <= reach,
    );
  }
  /** Any guide under the pointer, for tools that work on guides. */
  guide(pointer: Pointer) {
    const view = this.view(pointer);
    const guides = useEditorStore.getState().project.authoring.guides ?? [];
    return guides.find((guide) => snapToGuides(view, [guide], null));
  }
  /**
   * The point a free pointer means: a snap, a face, an axis through the
   * anchor, or the level plane through it.
   */
  locate(pointer: Pointer, anchor: THREE.Vector3 | null) {
    const snap = this.snap(pointer);
    if (snap && snap.kind !== "face") return { point: snap.point, snap };
    const { viewMode, step } = this.context;
    if (anchor) {
      const guide = this.axis(pointer, anchor, ["x", "y", "z"]);
      if (guide) {
        const size = guide.point.clone().sub(anchor);
        const reach = roundTo(size.length(), Math.min(step, 0.05));
        return {
          point: anchor.clone().add(size.setLength(reach)),
          snap: null,
          axis: guide.axis,
        };
      }
    }
    if (snap) return { point: snap.point, snap };
    const { level } = useEditorStore.getState().project;
    const point = this.onPlane(
      pointer,
      anchor ?? new THREE.Vector3(0, level.elevation, 0),
      viewMode === "section"
        ? new THREE.Vector3(1, 0, 0)
        : new THREE.Vector3(0, 1, 0),
    );
    return point && { point, snap: null };
  }
  axis(pointer: Pointer, anchor: THREE.Vector3, axes: MoveAxis[]) {
    return snapToAxis(this.view(pointer), anchor, axes);
  }
  along(pointer: Pointer, origin: THREE.Vector3, direction: THREE.Vector3) {
    return closestOnLine(this.ray(pointer), origin, direction);
  }
  onPlane(pointer: Pointer, origin: THREE.Vector3, normal: THREE.Vector3) {
    return this.ray(pointer).intersectPlane(
      new THREE.Plane().setFromNormalAndCoplanarPoint(normal, origin),
      new THREE.Vector3(),
    );
  }
  bounds(ids: ReadonlySet<string>, yaw = 0) {
    const bounds = new THREE.Box3();
    const turn = new THREE.Matrix4().makeRotationY(-yaw);
    const corner = new THREE.Vector3();
    for (const mesh of this.meshes((id) => ids.has(id))) {
      const position = mesh.geometry.getAttribute("position");
      const matrix = turn.clone().multiply(mesh.matrixWorld);
      for (let at = 0; at < position.count; at += 1)
        bounds.expandByPoint(
          corner.fromBufferAttribute(position, at).applyMatrix4(matrix),
        );
    }
    return bounds;
  }

  redraw() {
    this.context.needsFrame.current = true;
  }
  clear() {
    clearAndDispose(this.context.overlay.current);
    this.redraw();
  }
  private put(object: THREE.Object3D, order: number) {
    object.renderOrder = order;
    this.context.overlay.current.add(object);
    this.redraw();
    return object;
  }
  line(points: THREE.Vector3[], color = ACCENT, closed = false) {
    this.put(
      new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(
          closed && points.length ? [...points, points[0]] : points,
        ),
        new THREE.LineBasicMaterial({ color, depthTest: false }),
      ),
      21,
    );
  }
  axisLine(point: THREE.Vector3, axis: MoveAxis) {
    const reach = new THREE.Vector3(
      ...MOVE_AXES[axis].direction,
    ).multiplyScalar(40);
    this.line(
      [point.clone().sub(reach), point.clone().add(reach)],
      MOVE_AXES[axis].color,
    );
  }
  dot(point: THREE.Vector3, color = ACCENT, size = 11) {
    this.put(
      new THREE.Points(
        new THREE.BufferGeometry().setFromPoints([point]),
        new THREE.PointsMaterial({
          color,
          size,
          sizeAttenuation: false,
          depthTest: false,
        }),
      ),
      22,
    );
  }
  cue(snap: SceneSnap | null) {
    if (snap && snap.kind !== "face")
      this.dot(snap.point, SNAP_COLORS[snap.kind]);
  }
  fill(outer: Vec3[], holes: Vec3[][] = [], color = ACCENT, opacity = 0.35) {
    if (outer.length < 3) return;
    const normal = ringNormal(outer);
    if (Math.hypot(...normal) < 0.5) return;
    const { u, v } = planeAxes(normal);
    const flat = (ring: Vec3[]) =>
      ring.map((point) => new THREE.Vector2(dot(point, u), dot(point, v)));
    const triangles = THREE.ShapeUtils.triangulateShape(
      flat(outer),
      holes.map(flat),
    );
    const geometry = new THREE.BufferGeometry().setFromPoints(
      [outer, ...holes].flat().map(vector),
    );
    geometry.setIndex(triangles.flat());
    this.put(
      new THREE.Mesh(
        geometry,
        new THREE.MeshBasicMaterial({
          color,
          opacity,
          transparent: true,
          side: THREE.DoubleSide,
          depthTest: false,
          depthWrite: false,
        }),
      ),
      19,
    );
  }
  prism(outer: Vec3[], holes: Vec3[][], push: Vec3, color = ACCENT) {
    const shift = (ring: Vec3[]) =>
      ring.map((point) => point.map((value, at) => value + push[at]) as Vec3);
    this.fill(shift(outer), holes.map(shift), color);
    for (const ring of [outer, ...holes]) {
      const moved = shift(ring).map(vector);
      this.line(ring.map(vector), color, true);
      this.line(moved, color, true);
      const corners = ring.length > 16 ? [] : ring;
      corners.forEach((point, at) =>
        this.line([vector(point), moved[at]], color),
      );
    }
  }
  /** Shows objects moved by a matrix without touching the project. */
  preview(ids: ReadonlySet<string>, matrix: THREE.Matrix4) {
    for (const child of this.context.model.current.children) {
      if (!ids.has(child.userData.elementId as string)) continue;
      if (!this.shifted.has(child)) {
        child.updateMatrix();
        this.shifted.set(child, child.matrix.clone());
        child.matrixAutoUpdate = false;
      }
      child.matrix.multiplyMatrices(matrix, this.shifted.get(child)!);
      child.matrixWorldNeedsUpdate = true;
    }
    this.redraw();
  }
  /** Leaves see-through stand-ins behind while the originals stay put. */
  ghost(ids: ReadonlySet<string>, matrix: THREE.Matrix4) {
    this.ghosts.clear();
    const { model } = this.context;
    if (this.ghosts.parent !== model.current.parent)
      model.current.parent?.add(this.ghosts);
    for (const child of model.current.children)
      if (ids.has(child.userData.elementId as string)) {
        child.updateMatrix();
        const copy = child.clone();
        copy.matrixAutoUpdate = false;
        copy.matrix.multiplyMatrices(matrix, child.matrix);
        this.ghosts.add(copy);
      }
    this.redraw();
  }
  /** Colours objects without touching their own materials. */
  tint(ids: ReadonlySet<string>, color: number) {
    this.untint();
    const { model } = this.context;
    if (!ids.size) return;
    const material = new THREE.MeshBasicMaterial({
      color,
      opacity: 0.55,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    for (const mesh of this.meshes((id) => ids.has(id))) {
      const copy = new THREE.Mesh(mesh.geometry, material);
      copy.matrixAutoUpdate = false;
      copy.matrix.copy(mesh.matrixWorld);
      this.tints.add(copy);
    }
    model.current.parent?.add(this.tints);
    this.redraw();
  }
  private untint() {
    // The geometry belongs to the model; only the shared colour is ours.
    const first = this.tints.children[0] as THREE.Mesh | undefined;
    (first?.material as THREE.Material | undefined)?.dispose();
    this.tints.clear();
    this.tints.removeFromParent();
    this.redraw();
  }
  restore() {
    this.untint();
    // Ghosts share geometry and materials with the model, so only detach.
    this.ghosts.clear();
    this.ghosts.removeFromParent();
    for (const [child, base] of this.shifted) {
      child.matrix.copy(base);
      child.matrixAutoUpdate = true;
      child.matrixWorldNeedsUpdate = true;
    }
    this.shifted.clear();
    this.redraw();
  }
}

export type ToolHandlers = {
  /** Return true to keep the press away from the camera and other tools. */
  down?: (pointer: Pointer, event: PointerEvent) => boolean | void;
  move?: (pointer: Pointer, event: PointerEvent) => void;
  up?: (pointer: Pointer, event: PointerEvent) => void;
  /** Return true when the key was used. */
  key?: (event: KeyboardEvent) => boolean | void;
  /** True while Escape would cancel something that is under way. */
  active?: () => boolean;
  stop?: () => void;
};

/** Connects a tool to the canvas for as long as it is mounted. */
export function useTool(
  context: ToolContext,
  setup: (scene: ToolScene) => ToolHandlers,
) {
  const { host, viewMode, step } = context;
  useEffect(() => {
    // The canvas is replaced when the view changes; its host is not.
    const element = host.current;
    if (!element) return;
    const scene = new ToolScene(context);
    const handlers = setup(scene);
    let frame = 0;
    let latest: PointerEvent | null = null;
    let orbiting = false;
    let pressed = false;
    const at = (event: PointerEvent): Pointer => [event.clientX, event.clientY];
    const flush = () => {
      cancelAnimationFrame(frame);
      frame = 0;
      const event = latest;
      latest = null;
      if (event && context.camera.current) handlers.move?.(at(event), event);
    };
    const onDown = (event: PointerEvent) => {
      if (event.button !== 0 || !(event.target instanceof HTMLCanvasElement)) {
        orbiting = event.target instanceof HTMLCanvasElement;
        return;
      }
      flush();
      pressed = true;
      orbiting = !handlers.down?.(at(event), event);
      if (!orbiting) event.stopPropagation();
    };
    // The browser would otherwise take focus from the size box on a press.
    const onMouseDown = (event: MouseEvent) => {
      if (!orbiting && event.target instanceof HTMLCanvasElement)
        event.preventDefault();
    };
    const onMove = (event: PointerEvent) => {
      if (orbiting && event.buttons) return;
      latest = event;
      if (!frame) frame = requestAnimationFrame(flush);
    };
    const onUp = (event: PointerEvent) => {
      // A click in the size box or a panel is not a click on the model.
      if (event.button !== 0 || !pressed) return;
      pressed = false;
      flush();
      orbiting = false;
      handlers.up?.(at(event), event);
    };
    const onKey = (event: KeyboardEvent) => {
      // Keys typed into a panel or dialog belong to it, not to the tool.
      const field = (event.target as HTMLElement | null)?.closest?.(
        "input, select, textarea, [contenteditable], [role=dialog]",
      );
      if (field && !field.closest(".measurement-entry")) return;
      const consume = () => {
        event.preventDefault();
        event.stopImmediatePropagation();
      };
      if (handlers.key?.(event)) return consume();
      if (!handlers.active?.()) return;
      const command = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();
      // Typed text keeps its own editing keys, undo included.
      if ((field as HTMLElement | null)?.dataset.typed === "true") {
        if (command) event.stopImmediatePropagation();
        return;
      }
      // Moving the objects now would leave the tool working on old positions.
      if (key.startsWith("arrow")) return consume();
      const undo = command && key === "z" && !event.shiftKey;
      const edits = command
        ? ["z", "y", "d", "a", "g"].includes(key)
        : key === "delete" ||
          (!field &&
            (key === "backspace" ||
              (event.shiftKey && ["h", "i", "u"].includes(key))));
      if (!undo && !edits) return;
      consume();
      handlers.key?.(new KeyboardEvent("keydown", { key: "Escape" }));
      // Undo only cancels what is under way; other commands then run.
      if (!undo)
        window.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: event.key,
            ctrlKey: event.ctrlKey,
            metaKey: event.metaKey,
            shiftKey: event.shiftKey,
            cancelable: true,
          }),
        );
    };
    // Capture runs before OrbitControls sees the same press.
    element.addEventListener("pointerdown", onDown, true);
    element.addEventListener("mousedown", onMouseDown, true);
    element.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("keydown", onKey, true);
    return () => {
      cancelAnimationFrame(frame);
      element.removeEventListener("pointerdown", onDown, true);
      element.removeEventListener("mousedown", onMouseDown, true);
      element.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("keydown", onKey, true);
      handlers.stop?.();
      scene.restore();
      scene.clear();
    };
    // Setup reads live state from the store, so it runs once per mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [host, viewMode, step]);
}

export type EntryApi = {
  show: (value: string) => void;
  hide: () => void;
  focus: () => void;
  typed: () => boolean;
  /** Opens the box with text that counts as typed. */
  type: (text: string) => void;
};

/** The box that shows a live size and takes an exact one. */
export function useEntry(options: {
  label: string;
  units: string;
  /** Receives null when Enter is pressed without typing. */
  submit: (text: string | null) => void;
}) {
  const [value, setValue] = useState<string | null>(null);
  const [typed, setTyped] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const submit = useRef(options.submit);
  submit.current = options.submit;
  const api = useRef<EntryApi>({
    show: setValue,
    hide: () => {
      setValue(null);
      setTyped(null);
    },
    focus: () => {
      if (document.activeElement !== input.current) input.current?.focus();
    },
    typed: () => input.current?.dataset.typed === "true",
    type: (text) => {
      setValue("");
      setTyped(text);
    },
  });
  const node =
    value === null ? null : (
      <form
        className="measurement-entry"
        onSubmit={(event) => {
          event.preventDefault();
          submit.current(typed);
        }}
      >
        <input
          ref={input}
          autoFocus
          data-typed={typed !== null}
          value={typed ?? value}
          // Clicking in the box means editing it, so its value stops following.
          onPointerDown={() => setTyped(typed ?? value)}
          onFocus={(event) => {
            if (typed === null) event.target.select();
          }}
          onChange={(event) => setTyped(event.target.value)}
          onKeyDown={(event) => {
            // The first key replaces the live value instead of adding to it.
            if (typed !== null || event.ctrlKey || event.metaKey) return;
            if (!/^[\d.-]$/.test(event.key)) return;
            event.preventDefault();
            setTyped(event.key);
          }}
          aria-label={options.label}
        />
        <span>{options.units}</span>
      </form>
    );
  return { node, api: api.current };
}
