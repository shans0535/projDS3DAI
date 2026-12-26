import type { EditorTool } from "./model";
import { FollowMeTool } from "./FollowMeTool";
import { MoveTool } from "./MoveTool";
import { PlaceTool } from "./PlaceTool";
import { PushPullTool } from "./PushPullTool";
import { RotateTool } from "./RotateTool";
import { ScaleTool } from "./ScaleTool";
import { SectionPlaneTool } from "./SectionPlaneTool";
import { ShapeTool } from "./ShapeTool";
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
  return null;
}
