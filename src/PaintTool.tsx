import * as THREE from "three";
import { runEdit } from "./commit-edit";
import { materialDefinition } from "./materials";
import type { Vec3 } from "./model";
import { canPaint, materialAt, paintObject, type PaintSpot } from "./paint";
import { useEditorStore } from "./store";
import { useTool, type Pointer, type ToolContext } from "./tool-kit";
import { TOOL_HINTS } from "./tool-hints";

export function PaintTool({ context }: { context: ToolContext }) {
  const { setHint } = context;
  useTool(context, (scene) => {
    const pick = (pointer: Pointer) => {
      const hit = scene
        .hits(pointer)
        .find((item) => !item.object.userData.roomFill);
      if (!hit) return null;
      const spot: PaintSpot = {
        normal: hit.face
          ? (hit.face.normal
              .clone()
              .transformDirection((hit.object as THREE.Mesh).matrixWorld)
              .toArray() as Vec3)
          : undefined,
        solidId: hit.object.userData.componentSolidId as string | undefined,
      };
      return { id: hit.id, spot };
    };
    let busy = false;
    let hovered = "";
    return {
      down: (pointer, event) => {
        const picked = pick(pointer);
        if (!picked) return false;
        const { project, paint, setPaint, selectedIds } =
          useEditorStore.getState();
        if (event.altKey) {
          const found = materialAt(project, picked.id, picked.spot);
          if (found) setPaint(found);
          setHint(
            found
              ? `Picked up ${materialDefinition(found).label}`
              : "Nothing to pick up here",
          );
          return true;
        }
        if (busy) return true;
        busy = true;
        // A click on one of several selected objects paints them all.
        const others =
          selectedIds.length > 1 && selectedIds.includes(picked.id)
            ? selectedIds.filter(
                (id) => id !== picked.id && canPaint(project, id, paint),
              )
            : [];
        const { label } = materialDefinition(paint);
        const copies = project.componentInstances.some(
          (item) => item.id === picked.id || others.includes(item.id),
        );
        void runEdit(
          (current) => ({
            project: others.reduce(
              (next, id) => paintObject(next, id, paint),
              paintObject(current, picked.id, paint, picked.spot),
            ),
          }),
          setHint,
          `Painted with ${label}${copies ? " · every copy changes with it" : ""}`,
        ).finally(() => {
          busy = false;
        });
        return true;
      },
      move: (pointer) => {
        const picked = pick(pointer);
        const { project, paint } = useEditorStore.getState();
        const key = `${picked?.id}/${picked?.spot.solidId}/${picked?.spot.normal}/${paint}`;
        if (key === hovered) return;
        hovered = key;
        const found = picked && materialAt(project, picked.id, picked.spot);
        setHint(
          found
            ? `${materialDefinition(found).label} · click to paint with ${materialDefinition(paint).label} · Alt picks it up`
            : TOOL_HINTS.paint,
        );
      },
    };
  });
  return null;
}
