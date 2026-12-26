import * as THREE from "three";
import { runEdit } from "./commit-edit";
import type { Vec3 } from "./model";
import { placeModel } from "./model-library";
import { useEditorStore } from "./store";
import { roundTo, useTool, type Pointer, type ToolContext } from "./tool-kit";
import { TOOL_HINTS } from "./tool-hints";

export function PlaceTool({ context }: { context: ToolContext }) {
  const { setHint, step } = context;
  useTool(context, (scene) => {
    let rotation = 0;
    let last: Pointer | null = null;
    const up = new THREE.Vector3(0, 1, 0);
    const locate = (pointer: Pointer) => {
      const { project } = useEditorStore.getState();
      const floor = new THREE.Vector3(0, project.level.elevation, 0);
      const picked = scene.face(pointer);
      // Stand on table tops and slabs, but not on walls or tilted faces.
      if (picked && picked.face.normal[1] > 0.99) return picked.point.clone();
      const point = scene.onPlane(pointer, floor, up);
      if (point) {
        point.x = roundTo(point.x, step);
        point.z = roundTo(point.z, step);
      }
      return point;
    };
    const draw = () => {
      scene.clear();
      const { placing } = useEditorStore.getState();
      const at = last && locate(last);
      if (!placing || !at) return;
      const stand = (point: Vec3, lift: number): Vec3 =>
        new THREE.Vector3(point[0], point[1] + lift, point[2])
          .applyAxisAngle(up, rotation)
          .add(at)
          .toArray() as Vec3;
      for (const solid of placing.solids)
        scene.prism(
          solid.profile.map((point) => stand(point, 0)),
          [],
          [0, solid.height, 0],
        );
    };
    return {
      down: (pointer) => {
        const { placing, project } = useEditorStore.getState();
        const at = locate(pointer);
        if (!placing) {
          setHint("Choose a model from the Assets panel first");
          return false;
        }
        if (!at) return false;
        const turned = rotation;
        void runEdit(
          (current) =>
            placeModel(
              current,
              placing,
              [at.x, at.y - project.level.elevation, at.z].map((value) =>
                roundTo(value, 0.001),
              ) as Vec3,
              turned,
            ),
          setHint,
          "Placed · click again for another copy, or press Escape to stop",
        );
        return true;
      },
      move: (pointer) => {
        last = pointer;
        draw();
      },
      key: (event) => {
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight")
          return false;
        rotation +=
          ((event.key === "ArrowLeft" ? 1 : -1) * Math.PI) /
          (event.shiftKey ? 36 : 4);
        draw();
        setHint(
          `${TOOL_HINTS.place} · turned ${Math.round((rotation * 180) / Math.PI)}°`,
        );
        return true;
      },
    };
  });
  return null;
}
