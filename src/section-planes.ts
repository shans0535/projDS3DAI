import type { Project, Vec3 } from "./model";
import { dot } from "./solid-ops";

/** A cut hides everything on the side its normal points to. */
export type SectionPlane = Project["authoring"]["sectionPlanes"][number];

const NONE: SectionPlane[] = [];
export const activeCuts = (project: Project, viewMode: string) =>
  viewMode === "perspective"
    ? project.authoring.sectionPlanes.filter((plane) => plane.active)
    : NONE;
export const isCutAway = (planes: SectionPlane[], point: Vec3) =>
  planes.some((plane) => dot(plane.normal, point) > plane.offset + 1e-4);
