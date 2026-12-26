import type { EditorTool } from "./model";

/** Tools that run on the shared canvas tool kit, with their opening hint. */
export const TOOL_HINTS = {
  move: "Move · click or drag an object · arrow keys lock an axis · Ctrl copies",
  rotate:
    "Rotate · click the point to turn around · arrow keys choose the axis · Ctrl copies",
  scale:
    "Scale · click an object, then drag a grip · corners keep proportions · Ctrl scales about the center",
  pushPull: "Push / Pull · point at a flat face, then drag it or click twice",
  followMe: "Follow Me · click the flat face to use as the profile",
  sectionPlane:
    "Section plane · click a face to cut parallel to it · arrow keys cut along an axis",
  boxSelect:
    "Box select · drag right for objects fully inside, left for anything it touches · Shift adds",
  eraser:
    "Eraser · click or brush over objects · hold Shift to hide them instead",
  tape: "Tape measure · click a point or an edge to measure from · edges and free points leave a guide",
  offset: "Offset · click a flat face, then move in or out",
  paint: "Paint · click objects to apply the material · Alt picks one up",
  arc: "Arc · click both ends, then pull out the curve · on the ground, Tab draws a curved wall",
  polygon:
    "Polygon · click the center, then a corner · up and down arrows change the sides",
  place: "Click where the model should stand · left and right arrows turn it",
} satisfies Partial<Record<EditorTool, string>>;

export type CanvasToolId = keyof typeof TOOL_HINTS;
export const isCanvasTool = (tool: EditorTool): tool is CanvasToolId =>
  tool in TOOL_HINTS;

/** Tools whose outlines can also be drawn on the face of an object. */
export const FACE_SHAPES = [
  "line",
  "rectangle",
  "circle",
  "arc",
  "freehand",
  "polygon",
] as const;
export type FaceShape = (typeof FACE_SHAPES)[number];
export const isFaceShape = (tool: EditorTool): tool is FaceShape =>
  (FACE_SHAPES as readonly EditorTool[]).includes(tool);
