import { useEffect, useRef, useState, type RefObject } from "react";
import * as THREE from "three";
import type { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { Vec3 } from "./model";
import {
  canMoveVertically,
  isMovable,
  MOVE_AXES,
  moveDeltaFromRay,
  moveDeltaWithLength,
  movingIds,
  objectMoveDelta,
  type MoveAxis,
} from "./move-tool";
import { parseTypedMeasurement } from "./snapping";
import { useEditorStore } from "./store";
import { clearAndDispose } from "./viewport-helpers";

export const MOVE_START_HINT =
  "Move · click or drag an object · arrow keys lock an axis · Ctrl copies";
const DRAG_PIXELS = 5;
const ARROW_AXES: Record<string, MoveAxis> = {
  ArrowUp: "y",
  ArrowRight: "x",
  ArrowLeft: "z",
};

type Session = {
  anchor: THREE.Vector3;
  downAt: [number, number];
  pointer: [number, number];
  pressed: boolean;
  axis: MoveAxis | null;
  copy: boolean;
  delta: Vec3;
  moving: Set<string>;
};
type Props = {
  host: RefObject<HTMLElement | null>;
  camera: RefObject<THREE.Camera | null>;
  controls: RefObject<OrbitControls | null>;
  controlsEnabled: RefObject<boolean>;
  model: RefObject<THREE.Group>;
  overlay: RefObject<THREE.Group>;
  needsFrame: RefObject<boolean>;
  plane: "ground" | "section";
  step: number;
  setHint: (hint: string) => void;
};

export function MoveTool({
  host,
  camera,
  controls,
  controlsEnabled,
  model,
  overlay,
  needsFrame,
  plane,
  step,
  setHint,
}: Props) {
  const [active, setActive] = useState(false);
  const [typed, setTyped] = useState<string | null>(null);
  const [distance, setDistance] = useState("0.000");
  const input = useRef<HTMLInputElement>(null);
  const finish = useRef<(length?: number) => void>(() => undefined);

  useEffect(() => {
    // The canvas is replaced when the view changes; its host is not.
    const element = host.current;
    if (!element) return;
    const group = model.current;
    const guide = overlay.current;
    const raycaster = new THREE.Raycaster();
    const ghosts = new THREE.Group();
    let session: Session | null = null;

    const cast = (at: [number, number]) => {
      const rect = element.getBoundingClientRect();
      raycaster.setFromCamera(
        new THREE.Vector2(
          ((at[0] - rect.left) / rect.width) * 2 - 1,
          1 - ((at[1] - rect.top) / rect.height) * 2,
        ),
        camera.current!,
      );
    };
    const restore = () => {
      for (const child of group.children) {
        const base = child.userData.moveBase as THREE.Vector3 | undefined;
        if (base) child.position.copy(base);
        delete child.userData.moveBase;
      }
      // Ghosts share geometry and materials with the model, so only detach.
      ghosts.clear();
      clearAndDispose(guide);
      needsFrame.current = true;
    };
    const end = (hint: string) => {
      restore();
      if (controls.current && !session?.pressed)
        controls.current.enabled = controlsEnabled.current;
      session = null;
      setActive(false);
      setTyped(null);
      setHint(hint);
    };
    const draw = () => {
      if (!session) return;
      const { project } = useEditorStore.getState();
      const { delta, copy, moving, axis, anchor } = session;
      ghosts.clear();
      if (ghosts.parent !== group.parent) group.parent?.add(ghosts);
      for (const child of [...group.children]) {
        const id = child.userData.elementId as string | undefined;
        if (!id || !moving.has(id)) continue;
        child.userData.moveBase ??= child.position.clone();
        const base = child.userData.moveBase as THREE.Vector3;
        const offset = new THREE.Vector3(
          ...objectMoveDelta(project, moving, id, delta),
        );
        child.position.copy(base);
        if (copy) {
          const ghost = child.clone();
          ghost.position.add(offset);
          ghosts.add(ghost);
        } else child.position.add(offset);
      }
      clearAndDispose(guide);
      const length = Math.hypot(...delta);
      if (length > 0.0001) {
        const line = new THREE.Line(
          new THREE.BufferGeometry().setFromPoints([
            anchor,
            anchor.clone().add(new THREE.Vector3(...delta)),
          ]),
          new THREE.LineBasicMaterial({
            color: axis ? MOVE_AXES[axis].color : 0xe5a96a,
            depthTest: false,
          }),
        );
        line.renderOrder = 20;
        guide.add(line);
      }
      setDistance(length.toFixed(3));
      setHint(
        `${copy ? "Copy" : "Move"} · ${length.toFixed(2)} m${axis ? ` · locked to ${MOVE_AXES[axis].label}` : ""} · type a distance and press Enter`,
      );
      needsFrame.current = true;
    };
    const track = () => {
      if (!session || !camera.current) return;
      cast(session.pointer);
      const { origin, direction } = raycaster.ray;
      const delta = moveDeltaFromRay({
        origin: origin.toArray(),
        direction: direction.toArray(),
        anchor: session.anchor.toArray(),
        axis: session.axis,
        plane,
        step,
      });
      if (delta) session.delta = delta;
      draw();
    };
    const commit = (length?: number) => {
      if (!session) return;
      const delta =
        length === undefined
          ? session.delta
          : moveDeltaWithLength(session.delta, session.axis, length);
      if (!delta) {
        setHint("Move the pointer or press an arrow key to set a direction");
        return;
      }
      const { copy } = session;
      const store = useEditorStore.getState();
      const moves = Math.hypot(...delta) >= 0.0005;
      end(moves ? (copy ? "Copy placed" : "Moved") : MOVE_START_HINT);
      if (!moves) return;
      if (copy) store.copySelection(delta);
      else store.moveSelection(delta);
    };
    finish.current = commit;

    const onPointerDown = (event: PointerEvent) => {
      if (event.button !== 0 || !(event.target instanceof HTMLCanvasElement))
        return;
      if (session) {
        session.pressed = true;
        session.pointer = [event.clientX, event.clientY];
        if (typedDistance() === null) track();
        commit();
        return;
      }
      cast([event.clientX, event.clientY]);
      const { project, selectedIds, select } = useEditorStore.getState();
      const hit = raycaster
        .intersectObjects(group.children, true)
        .map((item) => {
          let object: THREE.Object3D | null = item.object;
          while (object && !object.userData.elementId) object = object.parent;
          return { ...item, id: object?.userData.elementId as string };
        })
        .find((item) => item.id && isMovable(project, item.id));
      if (!hit) return;
      if (!selectedIds.includes(hit.id)) select(hit.id);
      const ids = useEditorStore.getState().selectedIds;
      session = {
        anchor: hit.point.clone(),
        downAt: [event.clientX, event.clientY],
        pointer: [event.clientX, event.clientY],
        pressed: true,
        axis: null,
        copy: event.ctrlKey || event.metaKey,
        delta: [0, 0, 0],
        moving: movingIds(project, ids),
      };
      if (controls.current) controls.current.enabled = false;
      setActive(true);
      draw();
    };
    const typedDistance = () =>
      input.current?.dataset.typed === "true" ? input.current.value : null;
    const onPointerMove = (event: PointerEvent) => {
      if (!session) return;
      session.pointer = [event.clientX, event.clientY];
      if (document.activeElement !== input.current) input.current?.focus();
      track();
    };
    const onPointerUp = (event: PointerEvent) => {
      if (event.button !== 0) return;
      if (session) {
        session.pressed = false;
        const travelled = Math.hypot(
          event.clientX - session.downAt[0],
          event.clientY - session.downAt[1],
        );
        // A drag places on release; a click waits for a second click.
        if (travelled > DRAG_PIXELS) commit();
      } else if (controls.current)
        controls.current.enabled = controlsEnabled.current;
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (!session) return;
      const stop = () => {
        event.preventDefault();
        event.stopImmediatePropagation();
      };
      if (event.key === "Escape") {
        stop();
        end(MOVE_START_HINT);
      } else if (event.key === "Control" || event.key === "Meta") {
        if (event.repeat) return;
        session.copy = !session.copy;
        draw();
      } else if (event.key === "ArrowDown") {
        stop();
        session.axis = null;
        track();
      } else if (ARROW_AXES[event.key]) {
        stop();
        const axis = ARROW_AXES[event.key];
        const { project } = useEditorStore.getState();
        if (axis === "y" && !canMoveVertically(project, session.moving)) {
          setHint("Walls, slabs, stairs and notes stay on their level");
          return;
        }
        session.axis = session.axis === axis ? null : axis;
        session.delta = [0, 0, 0];
        track();
      } else if (
        event.key === "Delete" ||
        ((event.ctrlKey || event.metaKey) &&
          ["z", "y", "d", "a"].includes(event.key.toLowerCase()))
      )
        stop();
    };
    // Capture runs before OrbitControls sees the same press.
    element.addEventListener("pointerdown", onPointerDown, true);
    element.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("keydown", onKeyDown, true);
    setHint(MOVE_START_HINT);
    return () => {
      element.removeEventListener("pointerdown", onPointerDown, true);
      element.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("keydown", onKeyDown, true);
      restore();
      ghosts.removeFromParent();
      if (controls.current) controls.current.enabled = controlsEnabled.current;
      setActive(false);
    };
  }, [
    camera,
    controls,
    controlsEnabled,
    host,
    model,
    needsFrame,
    overlay,
    plane,
    setHint,
    step,
  ]);

  if (!active) return null;
  return (
    <form
      className="measurement-entry"
      onSubmit={(event) => {
        event.preventDefault();
        if (typed === null) {
          finish.current();
          return;
        }
        const length = parseTypedMeasurement(typed, "length");
        if (length && "meters" in length) finish.current(length.meters);
        else setHint("Enter a distance such as 1.5, 1500mm or 4ft");
      }}
    >
      <input
        ref={input}
        autoFocus
        data-typed={typed !== null}
        value={typed ?? distance}
        onFocus={(event) => event.target.select()}
        onChange={(event) => setTyped(event.target.value)}
        onKeyDown={(event) => {
          // The first key replaces the live distance instead of adding to it.
          if (typed !== null || event.ctrlKey || event.metaKey) return;
          if (!/^[\d.]$/.test(event.key)) return;
          event.preventDefault();
          setTyped(event.key);
        }}
        aria-label="Move distance with optional unit"
        aria-describedby="move-distance-units"
      />
      <span id="move-distance-units">m, cm, mm, ft or in</span>
    </form>
  );
}
