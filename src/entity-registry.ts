import type { Project } from "./model";

export type EditorEntityKind =
  | "wall"
  | "slab"
  | "roof"
  | "opening"
  | "room"
  | "stair"
  | "grid"
  | "column"
  | "beam"
  | "directSolid"
  | "componentInstance"
  | "dimension"
  | "annotation"
  | "roomTag"
  | "sectionCallout";

type EntityByKind = {
  wall: Project["walls"][number];
  slab: Project["slabs"][number];
  roof: Project["roofs"][number];
  opening: Project["openings"][number];
  room: Project["rooms"][number];
  stair: Project["stairs"][number];
  grid: Project["grids"][number];
  column: Project["columns"][number];
  beam: Project["beams"][number];
  directSolid: Project["directSolids"][number];
  componentInstance: Project["componentInstances"][number];
  dimension: Project["dimensions"][number];
  annotation: Project["annotations"][number];
  roomTag: Project["roomTags"][number];
  sectionCallout: Project["sectionCallouts"][number];
};

export type EditorEntity = EntityByKind[EditorEntityKind];
export type EditorEntityEntry<K extends EditorEntityKind = EditorEntityKind> = {
  kind: K;
  entity: EntityByKind[K];
};

const entityGroups = (project: Project): EditorEntityEntry[] => [
  ...project.walls.map((entity) => ({ kind: "wall" as const, entity })),
  ...project.slabs.map((entity) => ({ kind: "slab" as const, entity })),
  ...project.roofs.map((entity) => ({ kind: "roof" as const, entity })),
  ...project.openings.map((entity) => ({ kind: "opening" as const, entity })),
  ...project.rooms.map((entity) => ({ kind: "room" as const, entity })),
  ...project.stairs.map((entity) => ({ kind: "stair" as const, entity })),
  ...project.grids.map((entity) => ({ kind: "grid" as const, entity })),
  ...project.columns.map((entity) => ({ kind: "column" as const, entity })),
  ...project.beams.map((entity) => ({ kind: "beam" as const, entity })),
  ...project.directSolids.map((entity) => ({
    kind: "directSolid" as const,
    entity,
  })),
  ...project.componentInstances.map((entity) => ({
    kind: "componentInstance" as const,
    entity,
  })),
  ...project.dimensions.map((entity) => ({
    kind: "dimension" as const,
    entity,
  })),
  ...project.annotations.map((entity) => ({
    kind: "annotation" as const,
    entity,
  })),
  ...project.roomTags.map((entity) => ({ kind: "roomTag" as const, entity })),
  ...project.sectionCallouts.map((entity) => ({
    kind: "sectionCallout" as const,
    entity,
  })),
];

export class EditorEntityRegistry {
  readonly entries: readonly EditorEntityEntry[];
  readonly ids: readonly string[];
  readonly idSet: ReadonlySet<string>;
  readonly size: number;
  readonly #byId: ReadonlyMap<string, EditorEntityEntry>;

  constructor(project: Project) {
    const entries = entityGroups(project);
    const byId = new Map<string, EditorEntityEntry>();
    for (const entry of entries) {
      if (byId.has(entry.entity.id))
        throw new Error(`Duplicate selectable entity id ${entry.entity.id}`);
      byId.set(entry.entity.id, entry);
    }
    this.entries = entries;
    this.ids = entries.map(({ entity }) => entity.id);
    this.idSet = new Set(this.ids);
    this.size = entries.length;
    this.#byId = byId;
  }

  has(id: string): boolean {
    return this.#byId.has(id);
  }

  get(id: string): EditorEntityEntry | undefined {
    return this.#byId.get(id);
  }

  getAs<K extends EditorEntityKind>(
    kind: K,
    id: string,
  ): EntityByKind[K] | undefined {
    const entry = this.#byId.get(id);
    return entry?.kind === kind ? (entry.entity as EntityByKind[K]) : undefined;
  }
}

export const createEditorEntityRegistry = (project: Project) =>
  new EditorEntityRegistry(project);

const registryCache = new WeakMap<Project, EditorEntityRegistry>();

export function editorEntityRegistry(project: Project): EditorEntityRegistry {
  const existing = registryCache.get(project);
  if (existing) return existing;
  const registry = createEditorEntityRegistry(project);
  registryCache.set(project, registry);
  return registry;
}
