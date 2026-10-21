import type { Project } from "./model";

export type AiContextScope =
  "selected" | "active_level" | "summary" | "whole_project";

export type AiContextDisclosure = {
  scope: AiContextScope;
  label: string;
  categories: string[];
  entityCount: number;
  serializedBytes: number;
};

export type AiProjectContext = {
  schemaVersion: 1;
  scope: AiContextScope;
  project: {
    id: string;
    revision: string;
    units: "metric";
    activeLevelId: string;
    summary?: Record<string, number>;
    levels?: Array<{ id: string; name: string; elevation: number }>;
    walls?: Array<Record<string, unknown>>;
    openings?: Array<Record<string, unknown>>;
    rooms?: Array<Record<string, unknown>>;
    slabs?: Array<Record<string, unknown>>;
    roofs?: Array<Record<string, unknown>>;
  };
};

const wall = ({
  id,
  name,
  start,
  end,
  height,
  thickness,
  material,
  levelId,
}: Project["walls"][number]) => ({
  id,
  name,
  start,
  end,
  height,
  thickness,
  material,
  levelId,
});

const opening = ({
  id,
  name,
  type,
  hostWallId,
  offset,
  width,
  height,
  sillHeight,
  levelId,
}: Project["openings"][number]) => ({
  id,
  name,
  type,
  hostWallId,
  offset,
  width,
  height,
  sillHeight,
  levelId,
});

const room = ({ id, name, area, levelId }: Project["rooms"][number]) => ({
  id,
  name,
  area,
  levelId,
});

const slab = ({
  id,
  name,
  start,
  end,
  thickness,
  material,
  levelId,
}: Project["slabs"][number]) => ({
  id,
  name,
  start,
  end,
  thickness,
  material,
  levelId,
});

const roof = ({
  id,
  name,
  start,
  end,
  baseElevation,
  thickness,
  rise,
  gableAxis,
  material,
  levelId,
}: Project["roofs"][number]) => ({
  id,
  name,
  start,
  end,
  baseElevation,
  thickness,
  rise,
  gableAxis,
  material,
  levelId,
});

const base = (project: Project, scope: AiContextScope) => ({
  schemaVersion: 1 as const,
  scope,
  project: {
    id: project.id,
    revision: project.updatedAt,
    units: project.units,
    activeLevelId: project.activeLevelId,
  },
});

const populated = (
  project: Project,
  scope: AiContextScope,
  predicate: (id: string, levelId?: string) => boolean,
): AiProjectContext => {
  const openings = project.openings.filter((item) =>
    predicate(item.id, item.levelId),
  );
  const hostIds = new Set(openings.map((item) => item.hostWallId));
  const walls = project.walls.filter(
    (item) => predicate(item.id, item.levelId) || hostIds.has(item.id),
  );
  const levelIds = new Set([
    ...walls.map((item) => item.levelId),
    ...openings.map((item) => item.levelId),
    ...project.rooms
      .filter((item) => predicate(item.id, item.levelId))
      .map((item) => item.levelId),
    ...project.slabs
      .filter((item) => predicate(item.id, item.levelId))
      .map((item) => item.levelId),
    ...project.roofs
      .filter((item) => predicate(item.id, item.levelId))
      .map((item) => item.levelId),
  ]);
  levelIds.add(project.activeLevelId);
  return {
    ...base(project, scope),
    project: {
      ...base(project, scope).project,
      levels: project.levels
        .filter((item) => levelIds.has(item.id))
        .map(({ id, name, elevation }) => ({ id, name, elevation })),
      walls: walls.map(wall),
      openings: openings.map(opening),
      rooms: project.rooms
        .filter((item) => predicate(item.id, item.levelId))
        .map(room),
      slabs: project.slabs
        .filter((item) => predicate(item.id, item.levelId))
        .map(slab),
      roofs: project.roofs
        .filter((item) => predicate(item.id, item.levelId))
        .map(roof),
    },
  };
};

export function createAiProjectContext(
  project: Project,
  scope: AiContextScope = "active_level",
  selectedIds: string[] = [],
): AiProjectContext {
  if (scope === "summary") {
    return {
      ...base(project, scope),
      project: {
        ...base(project, scope).project,
        summary: {
          levels: project.levels.length,
          walls: project.walls.length,
          openings: project.openings.length,
          rooms: project.rooms.length,
          slabs: project.slabs.length,
          roofs: project.roofs.length,
        },
        levels: project.levels.map(({ id, name, elevation }) => ({
          id,
          name,
          elevation,
        })),
      },
    };
  }
  if (scope === "selected") {
    const selected = new Set(selectedIds);
    return populated(project, scope, (id) => selected.has(id));
  }
  if (scope === "active_level") {
    return populated(
      project,
      scope,
      (_id, levelId) => levelId === project.activeLevelId,
    );
  }
  return populated(project, scope, () => true);
}

const countEntities = (context: AiProjectContext) =>
  ["walls", "openings", "rooms", "slabs", "roofs"].reduce(
    (total, key) =>
      total +
      ((context.project[key as keyof typeof context.project] as unknown[])
        ?.length ?? 0),
    0,
  );

export function describeAiContext(
  context: AiProjectContext,
): AiContextDisclosure {
  const labels: Record<AiContextScope, string> = {
    selected: "Selected objects",
    active_level: "Current level",
    summary: "Sanitized summary",
    whole_project: "Entire project",
  };
  const categories = [
    "levels",
    "summary",
    "walls",
    "openings",
    "rooms",
    "slabs",
    "roofs",
  ].filter((key) => key in context.project);
  return {
    scope: context.scope,
    label: labels[context.scope],
    categories,
    entityCount: countEntities(context),
    serializedBytes: new TextEncoder().encode(JSON.stringify(context)).length,
  };
}
