import type { AiContextScope } from "./ai-context";
import type { Project, Vec3 } from "./model";
import { createQuantitySchedule } from "./quantities";
import { AI_TOOL_CONTRACT } from "./ai-tool-contract";

export type AiViewSummary = {
  mode?: string;
  sectionX?: number;
  sheetOpen?: boolean;
};

export type AiReadOnlyToolResult = {
  name: string;
  result: unknown;
  truncated?: boolean;
};

const MAX_PROPERTY_ENTITIES = 100;
const MAX_QUANTITY_ROWS = 100;
const MAX_DIMENSIONS = 100;

const entityGroups = (project: Project) =>
  [
    ["wall", project.walls],
    ["slab", project.slabs],
    ["roof", project.roofs],
    ["opening", project.openings],
    ["room", project.rooms],
    ["stair", project.stairs],
    ["grid", project.grids],
    ["column", project.columns],
    ["beam", project.beams],
    ["direct_solid", project.directSolids],
    ["component_instance", project.componentInstances],
  ] as const;

const disclosedIds = (
  project: Project,
  scope: AiContextScope,
  selectedIds: string[],
) => {
  if (scope === "summary") return new Set<string>();
  if (scope === "selected") return new Set(selectedIds);
  return new Set([
    ...entityGroups(project).flatMap(([, entities]) =>
      entities
        .filter(
          (entity) =>
            scope === "whole_project" ||
            entity.levelId === project.activeLevelId,
        )
        .map((entity) => entity.id),
    ),
    ...project.dimensions
      .filter(
        (entity) =>
          scope === "whole_project" || entity.levelId === project.activeLevelId,
      )
      .map((entity) => entity.id),
  ]);
};

const scopedProject = (project: Project, ids: Set<string>): Project => {
  const include = <T extends { id: string }>(items: T[]) =>
    items.filter((item) => ids.has(item.id));
  const openings = include(project.openings);
  const hostIds = new Set(openings.map((item) => item.hostWallId));
  return {
    ...project,
    walls: project.walls.filter(
      (item) => ids.has(item.id) || hostIds.has(item.id),
    ),
    slabs: include(project.slabs),
    roofs: include(project.roofs),
    openings,
    rooms: include(project.rooms),
    stairs: include(project.stairs),
    grids: include(project.grids),
    columns: include(project.columns),
    beams: include(project.beams),
    directSolids: include(project.directSolids),
    componentInstances: include(project.componentInstances),
    dimensions: include(project.dimensions),
    annotations: [],
    roomTags: [],
    sectionCallouts: [],
  };
};

const round = (value: number) => Math.round(value * 1000) / 1000;
const distance = (start: Vec3, end: Vec3) =>
  round(Math.hypot(end[0] - start[0], end[1] - start[1], end[2] - start[2]));

export function executeAiReadOnlyTools(
  project: Project,
  scope: AiContextScope,
  selectedIds: string[] = [],
  view: AiViewSummary = {},
): AiReadOnlyToolResult[] {
  const ids = disclosedIds(project, scope, selectedIds);
  const scoped = scopedProject(project, ids);
  const entities = entityGroups(scoped).flatMap(([kind, items]) =>
    items.map((entity) => ({ kind, entity })),
  );
  const available = new Set(
    AI_TOOL_CONTRACT.readOnlyTools.map((tool) => tool.name),
  );
  const results: AiReadOnlyToolResult[] = [];
  const add = (name: string, result: unknown, truncated = false) => {
    if (available.has(name))
      results.push({ name, result, ...(truncated ? { truncated } : {}) });
  };

  add("project_summary", {
    projectId: project.id,
    revision: project.updatedAt,
    units: project.units,
    activeLevelId: project.activeLevelId,
    levels: project.levels.map(({ id, name, elevation }) => ({
      id,
      name,
      elevation,
    })),
    counts: Object.fromEntries(
      entityGroups(project).map(([kind, items]) => [kind, items.length]),
    ),
  });

  const resolvedSelection = entityGroups(project).flatMap(([kind, items]) =>
    items
      .filter((entity) => selectedIds.includes(entity.id))
      .map((entity) => ({ id: entity.id, name: entity.name, kind })),
  );
  const resolvedIds = new Set(resolvedSelection.map((entity) => entity.id));
  add("selection_summary", {
    selected: resolvedSelection,
    missingIds: selectedIds.filter((id) => !resolvedIds.has(id)),
  });

  if (scope !== "summary") {
    const properties = entities
      .slice(0, MAX_PROPERTY_ENTITIES)
      .map(({ kind, entity }) => {
        const assignment = entity as typeof entity & {
          typeId?: string;
          propertySetIds?: string[];
        };
        return {
          id: entity.id,
          name: entity.name,
          kind,
          levelId: entity.levelId,
          type: project.bimTypes.find((item) => item.id === assignment.typeId),
          propertySets: project.propertySets.filter((item) =>
            assignment.propertySetIds?.includes(item.id),
          ),
        };
      });
    add(
      "entity_properties",
      properties,
      entities.length > MAX_PROPERTY_ENTITIES,
    );

    const quantities = createQuantitySchedule(scoped);
    add(
      "quantity_schedule",
      quantities.slice(0, MAX_QUANTITY_ROWS),
      quantities.length > MAX_QUANTITY_ROWS,
    );

    const points = entities.flatMap(({ entity }) => {
      if ("start" in entity && "end" in entity)
        return [entity.start as Vec3, entity.end as Vec3];
      if ("position" in entity) return [entity.position as Vec3];
      if ("boundary" in entity) return entity.boundary as Vec3[];
      if ("profile" in entity) return entity.profile as Vec3[];
      return [];
    });
    const bounds = points.length
      ? {
          min: [0, 1, 2].map((axis) =>
            Math.min(...points.map((point) => point[axis])),
          ) as Vec3,
          max: [0, 1, 2].map((axis) =>
            Math.max(...points.map((point) => point[axis])),
          ) as Vec3,
        }
      : null;
    const dimensions = scoped.dimensions
      .slice(0, MAX_DIMENSIONS)
      .map((item) => ({
        id: item.id,
        name: item.name,
        levelId: item.levelId,
        lengthM: distance(item.start, item.end),
      }));
    add(
      "measurements",
      { boundsM: bounds, dimensions },
      scoped.dimensions.length > MAX_DIMENSIONS,
    );
  }

  add("view_summary", {
    activeLevelId: project.activeLevelId,
    activeLevel: project.levels.find(
      (level) => level.id === project.activeLevelId,
    ),
    mode: view.mode ?? "perspective",
    sectionX: view.sectionX ?? 0,
    sheetOpen: view.sheetOpen ?? false,
    drawingViews: project.sheets
      .flatMap((sheet) =>
        sheet.views.map((item) => ({
          sheetNumber: sheet.number,
          id: item.id,
          name: item.name,
          kind: item.kind,
          levelId: item.levelId,
          scale: item.scale,
        })),
      )
      .slice(0, 100),
  });
  return results;
}
