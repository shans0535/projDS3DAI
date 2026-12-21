import type { Project, SheetView, Vec3 } from "./model";

export type SheetFrame = {
  position: [number, number];
  size: [number, number];
};

export type SheetViewportWindow = {
  minX: number;
  minY: number;
  width: number;
  height: number;
  scale: SheetView["scale"];
  contentFits: boolean;
};

export const sheetFramesOverlap = (a: SheetFrame, b: SheetFrame) =>
  a.position[0] < b.position[0] + b.size[0] &&
  a.position[0] + a.size[0] > b.position[0] &&
  a.position[1] < b.position[1] + b.size[1] &&
  a.position[1] + a.size[1] > b.position[1];

export const isValidSheetFrame = (
  frame: SheetFrame,
  otherFrames: SheetFrame[],
) => {
  const printable =
    frame.position[0] >= 10 &&
    frame.position[1] >= 10 &&
    frame.size[0] > 0 &&
    frame.size[1] > 0 &&
    frame.position[0] + frame.size[0] <= 410 &&
    frame.position[1] + frame.size[1] <= 287;
  const titleBlock = { position: [260, 252], size: [150, 35] } as SheetFrame;
  return (
    printable &&
    !sheetFramesOverlap(frame, titleBlock) &&
    otherFrames.every((other) => !sheetFramesOverlap(frame, other))
  );
};

const extent = (values: number[]) => ({
  minimum: values.length ? Math.min(...values) : -5,
  maximum: values.length ? Math.max(...values) : 5,
});

export const sheetPanMoved = (deltaPixels: [number, number], threshold = 3) =>
  Math.hypot(deltaPixels[0], deltaPixels[1]) >= threshold;

export const panPlanViewportCenter = (
  viewport: SheetViewportWindow,
  deltaPixels: [number, number],
  displaySize: [number, number],
): [number, number] => {
  const centerX = viewport.minX + viewport.width / 2;
  const centerY = viewport.minY + viewport.height / 2;
  if (displaySize[0] <= 0 || displaySize[1] <= 0) return [centerX, centerY];
  return [
    centerX - (deltaPixels[0] / displaySize[0]) * viewport.width,
    centerY - (deltaPixels[1] / displaySize[1]) * viewport.height,
  ];
};

export const planViewportWindow = (
  project: Project,
  view: SheetView,
): SheetViewportWindow => {
  const points: Vec3[] = [
    ...project.walls
      .filter(({ levelId }) => levelId === view.levelId)
      .flatMap(({ start, end }) => [start, end]),
    ...project.grids
      .filter(({ levelId }) => levelId === view.levelId)
      .flatMap(({ start, end }) => [start, end]),
    ...project.columns
      .filter(({ levelId }) => levelId === view.levelId)
      .map(({ position }) => position),
  ];
  const x = extent(points.map((point) => point[0]));
  const y = extent(points.map((point) => point[2]));
  const width = (view.size[0] * view.scale) / 1000;
  const height = (view.size[1] * view.scale) / 1000;
  const centerX = view.cropCenter?.[0] ?? (x.minimum + x.maximum) / 2;
  const centerY = view.cropCenter?.[1] ?? (y.minimum + y.maximum) / 2;
  return {
    minX: centerX - width / 2,
    minY: centerY - height / 2,
    width,
    height,
    scale: view.scale,
    contentFits:
      x.minimum >= centerX - width / 2 &&
      x.maximum <= centerX + width / 2 &&
      y.minimum >= centerY - height / 2 &&
      y.maximum <= centerY + height / 2,
  };
};
