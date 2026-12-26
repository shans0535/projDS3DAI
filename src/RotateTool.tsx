import { useRef } from "react";
import * as THREE from "three";
import { runEdit } from "./commit-edit";
import { copyRepeater } from "./copy-repeat";
import { isMovable, MOVE_AXES, movingIds, type MoveAxis } from "./move-tool";
import { parseTypedMeasurement } from "./snapping";
import { copyIds, useEditorStore } from "./store";
import {
  ARROW_AXES,
  DRAG_PIXELS,
  travelled,
  tuple,
  useEntry,
  useTool,
  type Pointer,
  type ToolContext,
} from "./tool-kit";
import { TOOL_HINTS } from "./tool-hints";
import { canTilt, rotateIds, turnsInQuarters } from "./transform-ids";

type Session = {
  center: THREE.Vector3;
  arm: THREE.Vector3 | null;
  downAt: Pointer;
  copy: boolean;
  angle: number;
  moving: Set<string>;
};
const DEGREE = Math.PI / 180;

export function RotateTool({ context }: { context: ToolContext }) {
  const { setHint, viewMode } = context;
  const finish = useRef<(angle?: number) => void>(() => undefined);
  const repeat = useRef<ReturnType<typeof copyRepeater> | null>(null);
  const { node, api } = useEntry({
    label: "Rotation angle in degrees",
    units: "degrees",
    submit: (text) => {
      if (repeat.current?.open()) return repeat.current.submit(text);
      if (text === null) return finish.current();
      const angle = parseTypedMeasurement(text, "angle");
      if (angle && "radians" in angle) finish.current(angle.radians);
      else setHint("Enter an angle such as 45 or -12.5");
    },
  });

  useTool(context, (scene) => {
    let session: Session | null = null;
    const repeater = (repeat.current = copyRepeater(api, setHint));
    let axis: MoveAxis = viewMode === "section" ? "x" : "y";
    let last: Pointer | null = null;
    const normal = () => new THREE.Vector3(...MOVE_AXES[axis].direction);
    const quarters = () =>
      turnsInQuarters(
        useEditorStore.getState().project,
        session?.moving ?? new Set(),
      );
    const end = (hint: string) => {
      scene.restore();
      scene.clear();
      session = null;
      api.hide();
      setHint(hint);
    };
    const protractor = (center: THREE.Vector3) => {
      const camera = context.camera.current!;
      const radius =
        camera instanceof THREE.PerspectiveCamera
          ? camera.position.distanceTo(center) * 0.09
          : (camera as THREE.OrthographicCamera).top /
            (camera as THREE.OrthographicCamera).zoom /
            5;
      const { color } = MOVE_AXES[axis];
      const across = new THREE.Vector3(
        ...MOVE_AXES[axis === "x" ? "y" : "x"].direction,
      );
      const at = (angle: number, size: number) =>
        center
          .clone()
          .add(
            across.clone().applyAxisAngle(normal(), angle).multiplyScalar(size),
          );
      scene.line(
        Array.from({ length: 49 }, (_, index) =>
          at((index * Math.PI) / 24, radius),
        ),
        color,
      );
      for (let tick = 0; tick < 24; tick += 1)
        scene.line(
          [
            at(tick * 15 * DEGREE, radius * (tick % 6 ? 0.9 : 0.75)),
            at(tick * 15 * DEGREE, radius),
          ],
          color,
        );
      return radius;
    };
    const matrix = (angle: number) => {
      const { center } = session!;
      return new THREE.Matrix4()
        .makeTranslation(center)
        .multiply(new THREE.Matrix4().makeRotationAxis(normal(), angle))
        .multiply(new THREE.Matrix4().makeTranslation(center.clone().negate()));
    };
    const draw = (to?: THREE.Vector3) => {
      if (!session) return;
      const { center, arm, angle, copy, moving } = session;
      scene.restore();
      if (arm) {
        if (copy) scene.ghost(moving, matrix(angle));
        else scene.preview(moving, matrix(angle));
      }
      scene.clear();
      const radius = protractor(center);
      if (arm) scene.line([center, center.clone().add(arm)]);
      if (to) scene.line([center, to]);
      api.show((angle / DEGREE).toFixed(1));
      setHint(
        arm
          ? `${copy ? "Rotate a copy" : "Rotate"} · ${(angle / DEGREE).toFixed(1)}° around the ${axis === "y" ? "vertical" : MOVE_AXES[axis].label}${quarters() ? " · slabs, roofs and columns turn in 90° steps" : ""}`
          : "Click a direction to turn from, or type an angle and press Enter",
      );
      return radius;
    };
    const onPlane = (pointer: Pointer) => {
      if (!session) return null;
      const { center, moving } = session;
      const snap = scene.snap(pointer, { accept: (id) => !moving.has(id) });
      const point =
        snap && snap.kind !== "face"
          ? snap.point.clone()
          : scene.onPlane(pointer, center, normal());
      if (!point) return null;
      const offset = point.sub(center);
      offset.addScaledVector(normal(), -offset.dot(normal()));
      return offset.length() < 0.001 ? null : offset;
    };
    const track = (pointer: Pointer) => {
      if (!session) return;
      const to = onPlane(pointer);
      if (!to) return;
      if (session.arm) {
        const raw = Math.atan2(
          new THREE.Vector3().crossVectors(session.arm, to).dot(normal()),
          session.arm.dot(to),
        );
        // Close to the protractor the angle clicks into 15° ticks.
        const camera = context.camera.current!;
        const near =
          !(camera instanceof THREE.PerspectiveCamera) ||
          to.length() < camera.position.distanceTo(session.center) * 0.14;
        const step = (quarters() ? 90 : near ? 15 : 1) * DEGREE;
        session.angle = Math.round(raw / step) * step;
      }
      draw(session.center.clone().add(to));
    };
    const commit = (typed?: number) => {
      if (!session) return;
      if (typed === undefined && !session.arm) {
        setHint("Click a direction to turn from, or type an angle");
        return;
      }
      const angle = typed ?? session.angle;
      const { copy, center } = session;
      const about = axis;
      end(TOOL_HINTS.rotate);
      if (Math.abs(angle) < 1e-6) return;
      const ids = useEditorStore.getState().selectedIds;
      void runEdit(
        (project) => {
          const placed = copy
            ? copyIds(project, new Set(ids), [0, 0, 0])
            : { project, created: ids };
          return {
            project: rotateIds(
              placed.project,
              new Set(placed.created),
              tuple(center),
              about,
              angle,
            ),
            selectedIds: placed.created,
          };
        },
        setHint,
        copy ? "Turned copy placed" : "Rotated",
      ).then((applied) => {
        if (applied && copy)
          repeater.remember((project, share) => {
            const placed = copyIds(project, new Set(ids), [0, 0, 0]);
            return {
              created: placed.created,
              project: rotateIds(
                placed.project,
                new Set(placed.created),
                tuple(center),
                about,
                angle * share,
              ),
            };
          }, ids.length);
      });
    };
    finish.current = commit;

    return {
      down: (pointer, event) => {
        last = pointer;
        if (session) {
          if (session.arm) {
            if (!api.typed()) track(pointer);
            commit();
          } else {
            session.arm = onPlane(pointer);
            session.downAt = pointer;
            draw();
          }
          return true;
        }
        repeater.forget();
        const { project, selectedIds, select } = useEditorStore.getState();
        const reach = scene.reach();
        const accept = (id: string) => isMovable(project, id) && reach(id);
        // Something already selected can turn around any point.
        const hit =
          scene.hits(pointer, accept)[0] ?? scene.snap(pointer, { accept });
        if (hit?.id && !selectedIds.length) select(hit.id);
        const ids = useEditorStore.getState().selectedIds;
        if (!ids.length) {
          setHint("Click an object to rotate it");
          return false;
        }
        const snap = scene.snap(pointer);
        const point =
          snap?.point ??
          scene.onPlane(
            pointer,
            new THREE.Vector3(0, project.level.elevation, 0),
            new THREE.Vector3(0, 1, 0),
          );
        if (!point) return false;
        if (axis !== "y" && !canTilt(project, new Set(ids))) {
          axis = "y";
          setHint("Only free-form solids can be tilted");
        }
        session = {
          center: point.clone(),
          arm: null,
          downAt: pointer,
          copy: event.ctrlKey || event.metaKey,
          angle: 0,
          moving: movingIds(project, ids),
        };
        draw();
        return true;
      },
      move: (pointer) => {
        last = pointer;
        if (session) {
          api.focus();
          track(pointer);
          return;
        }
        scene.clear();
        const snap = scene.snap(pointer);
        if (snap) {
          protractor(snap.point);
          scene.cue(snap);
        }
      },
      up: (pointer) => {
        if (!session || travelled(pointer, session.downAt) <= DRAG_PIXELS)
          return;
        if (!session.arm) {
          session.arm = onPlane(pointer);
          session.downAt = pointer;
          draw();
        } else commit();
      },
      active: () => session !== null,
      key: (event) => {
        if (!session && repeater.key(event)) return true;
        const chosen = ARROW_AXES[event.key];
        if (chosen || event.key === "ArrowDown") {
          const { project, selectedIds } = useEditorStore.getState();
          const next = chosen ?? "y";
          const ids = new Set(session?.moving ?? selectedIds);
          if (next !== "y" && ids.size && !canTilt(project, ids)) {
            setHint("Only free-form solids can be tilted");
            return true;
          }
          axis = next;
          if (session) {
            session.arm = null;
            session.angle = 0;
            draw();
          } else if (last) {
            scene.clear();
            const snap = scene.snap(last);
            if (snap) protractor(snap.point);
          }
          return true;
        }
        if (!session) return false;
        if (event.key === "Escape") {
          end(TOOL_HINTS.rotate);
          return true;
        }
        if (
          (event.key === "Control" || event.key === "Meta") &&
          !event.repeat
        ) {
          session.copy = !session.copy;
          if (last) track(last);
        }
        return false;
      },
      stop: () => api.hide(),
    };
  });
  return node;
}
