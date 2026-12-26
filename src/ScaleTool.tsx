import { useRef } from "react";
import * as THREE from "three";
import { runEdit } from "./commit-edit";
import type { Vec3 } from "./model";
import { isMovable, movingIds } from "./move-tool";
import { evaluatedGeometryCache } from "./evaluated-geometry";
import { parseTypedMeasurement } from "./snapping";
import { useEditorStore } from "./store";
import {
  ACCENT,
  DRAG_PIXELS,
  roundTo,
  travelled,
  tuple,
  useEntry,
  useTool,
  type Pointer,
  type ToolContext,
} from "./tool-kit";
import { TOOL_HINTS } from "./tool-hints";
import { scaleIds } from "./transform-ids";

type Grip = { side: Vec3; at: THREE.Vector3 };
type Session = {
  grip: Grip;
  downAt: Pointer;
  pointer: Pointer;
  centered: boolean;
  factor: number;
};
const SIDES: Vec3[] = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
  ...[-1, 1].flatMap((x) =>
    [-1, 1].flatMap((y) => [-1, 1].map((z): Vec3 => [x, y, z])),
  ),
];

export function ScaleTool({ context }: { context: ToolContext }) {
  const { setHint } = context;
  const finish = useRef<(text: string | null) => void>(() => undefined);
  const { node, api } = useEntry({
    label: "Scale factor, or a size with a unit",
    units: "× or a size such as 1.2m",
    submit: (text) => finish.current(text),
  });

  useTool(context, (scene) => {
    let session: Session | null = null;
    let box = new THREE.Box3();
    let yaw = 0;
    let grips: Grip[] = [];
    let ids: string[] = [];
    let moving = new Set<string>();
    const turned = (point: THREE.Vector3) =>
      point.applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
    const place = (side: Vec3) => {
      const center = box.getCenter(new THREE.Vector3());
      const half = box.getSize(new THREE.Vector3()).multiplyScalar(0.5);
      return turned(center.add(half.multiply(new THREE.Vector3(...side))));
    };
    const measure = () => {
      const { project, selectedIds } = useEditorStore.getState();
      ids = selectedIds.filter((id) => isMovable(project, id));
      moving = movingIds(project, ids);
      const only =
        ids.length === 1
          ? project.componentInstances.find((item) => item.id === ids[0])
          : undefined;
      yaw = only?.rotation ?? 0;
      box = scene.bounds(new Set(ids), yaw);
      const size = box.getSize(new THREE.Vector3());
      grips = box.isEmpty()
        ? []
        : SIDES.filter((side) => {
            const single = side.filter((value) => value !== 0).length === 1;
            return (
              !single ||
              size.getComponent(side.findIndex((value) => value !== 0)) > 0.001
            );
          }).map((side) => ({ side, at: place(side) }));
    };
    const nearest = (pointer: Pointer) => {
      const rect = context.host.current!.getBoundingClientRect();
      let best: { grip: Grip; pixels: number } | null = null;
      for (const grip of grips) {
        const screen = grip.at.clone().project(context.camera.current!);
        const pixels = Math.hypot(
          rect.left + ((screen.x + 1) / 2) * rect.width - pointer[0],
          rect.top + ((1 - screen.y) / 2) * rect.height - pointer[1],
        );
        if (pixels < 13 && (!best || pixels < best.pixels))
          best = { grip, pixels };
      }
      return best?.grip ?? null;
    };
    const anchor = () => {
      const { grip, centered } = session!;
      return centered
        ? place([0, 0, 0])
        : place(grip.side.map((value) => -value) as Vec3);
    };
    const factors = (): Vec3 => {
      const { grip, factor } = session!;
      const uniform = grip.side.every((value) => value !== 0);
      return grip.side.map((value) =>
        uniform || value !== 0 ? factor : 1,
      ) as Vec3;
    };
    const frame = (matrix = new THREE.Matrix4(), hot: Grip | null = null) => {
      const corner = (x: number, y: number, z: number) =>
        place([x, y, z]).applyMatrix4(matrix);
      for (const y of [-1, 1])
        scene.line(
          [
            corner(-1, y, -1),
            corner(1, y, -1),
            corner(1, y, 1),
            corner(-1, y, 1),
          ],
          0x7eafc9,
          true,
        );
      for (const x of [-1, 1])
        for (const z of [-1, 1])
          scene.line([corner(x, -1, z), corner(x, 1, z)], 0x7eafc9);
      for (const grip of grips)
        scene.dot(
          grip.at.clone().applyMatrix4(matrix),
          grip === hot ? 0xffffff : ACCENT,
          grip === hot ? 14 : 10,
        );
    };
    const idle = (pointer?: Pointer) => {
      scene.clear();
      if (!grips.length) return;
      frame(undefined, pointer ? nearest(pointer) : null);
    };
    let stopped = false;
    let waiting = false;
    /** Measures again once the changed model has been drawn. */
    const refresh = () => {
      if (waiting) return;
      waiting = true;
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          waiting = false;
          if (stopped || session) return;
          measure();
          idle();
        }),
      );
    };
    const end = (hint: string) => {
      scene.restore();
      session = null;
      api.hide();
      measure();
      idle();
      setHint(hint);
    };
    const draw = () => {
      if (!session) return;
      const center = anchor();
      const matrix = new THREE.Matrix4()
        .makeTranslation(center)
        .multiply(new THREE.Matrix4().makeRotationY(yaw))
        .multiply(new THREE.Matrix4().makeScale(...factors()))
        .multiply(new THREE.Matrix4().makeRotationY(-yaw))
        .multiply(new THREE.Matrix4().makeTranslation(center.clone().negate()));
      scene.restore();
      scene.preview(moving, matrix);
      scene.clear();
      frame(matrix, session.grip);
      const size = box
        .getSize(new THREE.Vector3())
        .multiply(new THREE.Vector3(...factors()));
      api.show(session.factor.toFixed(2));
      setHint(
        `Scale · ${session.factor.toFixed(2)}× · ${size.x.toFixed(2)} × ${size.z.toFixed(2)} × ${size.y.toFixed(2)} m high`,
      );
    };
    const track = () => {
      if (!session) return;
      const from = anchor();
      const reach = session.grip.at.clone().sub(from);
      const size = reach.length();
      if (size < 0.0001) return;
      const along = scene.along(session.pointer, from, reach.normalize());
      if (along === null) return;
      session.factor = Math.max(0.05, roundTo(along / size, 0.05));
      draw();
    };
    const commit = () => {
      if (!session) return;
      const center = tuple(anchor());
      const by = factors();
      const turn = yaw;
      const targets = new Set(ids);
      const changed = Math.abs(session.factor - 1) > 1e-6;
      session = null;
      scene.restore();
      api.hide();
      if (!changed) return end(TOOL_HINTS.scale);
      void runEdit(
        (project) => ({
          project: scaleIds(project, targets, center, by, turn),
        }),
        setHint,
        "Scaled",
      ).then(refresh);
    };
    finish.current = (text) => {
      if (!session) return;
      if (text !== null) {
        const plain = Number(text.replace(/[x×]$/i, ""));
        const size = parseTypedMeasurement(text, "length");
        const axis = session.grip.side.findIndex((value) => value !== 0);
        const single =
          session.grip.side.filter((value) => value !== 0).length === 1;
        if (Number.isFinite(plain) && plain > 0) session.factor = plain;
        else if (single && size && "meters" in size)
          session.factor =
            size.meters / box.getSize(new THREE.Vector3()).getComponent(axis);
        else {
          setHint(
            single
              ? "Enter a factor such as 2, or a size such as 1.2m"
              : "Corner grips take a factor such as 2 or 0.5",
          );
          return;
        }
      }
      commit();
    };
    requestAnimationFrame(() => {
      measure();
      idle();
    });
    // Arrow keys, undo and the inspector change objects behind the grips.
    const unwatch = [
      useEditorStore.subscribe((state, before) => {
        if (
          state.project !== before.project ||
          state.selectedIds !== before.selectedIds
        )
          refresh();
      }),
      evaluatedGeometryCache.subscribe(() => refresh()),
    ];

    return {
      down: (pointer, event) => {
        if (session) {
          session.pointer = pointer;
          if (!api.typed()) track();
          commit();
          return true;
        }
        const grip = nearest(pointer);
        if (grip) {
          session = {
            grip,
            downAt: pointer,
            pointer,
            centered: event.ctrlKey || event.metaKey,
            factor: 1,
          };
          draw();
          return true;
        }
        const { project, select } = useEditorStore.getState();
        const hit = scene.hits(pointer, (id) => isMovable(project, id))[0];
        if (!hit) return false;
        select(hit.id, event.shiftKey);
        measure();
        idle();
        return true;
      },
      move: (pointer) => {
        if (!session) return idle(pointer);
        session.pointer = pointer;
        api.focus();
        track();
      },
      up: (pointer) => {
        if (session && travelled(pointer, session.downAt) > DRAG_PIXELS)
          commit();
      },
      active: () => session !== null,
      key: (event) => {
        if (!session) return false;
        if (event.key === "Escape") {
          end(TOOL_HINTS.scale);
          return true;
        }
        if (
          (event.key === "Control" || event.key === "Meta") &&
          !event.repeat
        ) {
          session.centered = !session.centered;
          track();
        }
        return false;
      },
      stop: () => {
        stopped = true;
        unwatch.forEach((stop) => stop());
        api.hide();
      },
    };
  });
  return node;
}
