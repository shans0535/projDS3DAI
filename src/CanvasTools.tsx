import type { EditorTool } from "./model";
import { BoxSelectTool } from "./BoxSelectTool";
import { EraserTool } from "./EraserTool";
import { FollowMeTool } from "./FollowMeTool";
import { MoveTool } from "./MoveTool";
import { OffsetTool } from "./OffsetTool";
import { PaintTool } from "./PaintTool";
import { PlaceTool } from "./PlaceTool";
import { PushPullTool } from "./PushPullTool";
import { RotateTool } from "./RotateTool";
import { ScaleTool } from "./ScaleTool";
import { SectionPlaneTool } from "./SectionPlaneTool";
import { ShapeTool } from "./ShapeTool";
import { TapeTool } from "./TapeTool";
import { isFaceShape } from "./tool-hints";
import type { ToolContext } from "./tool-kit";

/** The canvas tool that matches the toolbar, if it runs on the tool kit. */
export function CanvasTools({
  tool,
  context,
}: {
  tool: EditorTool;
  context: ToolContext;
}) {
  if (isFaceShape(tool))
    return <ShapeTool key={tool} shape={tool} context={context} />;
  if (tool === "move") return <MoveTool context={context} />;
  if (tool === "rotate") return <RotateTool context={context} />;
  if (tool === "scale") return <ScaleTool context={context} />;
  if (tool === "pushPull") return <PushPullTool context={context} />;
  if (tool === "followMe") return <FollowMeTool context={context} />;
  if (tool === "sectionPlane") return <SectionPlaneTool context={context} />;
  if (tool === "place") return <PlaceTool context={context} />;
  if (tool === "eraser") return <EraserTool context={context} />;
  if (tool === "tape") return <TapeTool context={context} />;
  if (tool === "offset") return <OffsetTool context={context} />;
  if (tool === "paint") return <PaintTool context={context} />;
  if (tool === "select" || tool === "boxSelect")
    return (
      <BoxSelectTool
        key={tool}
        context={context}
        shiftOnly={tool === "select"}
      />
    );
  return null;
}
