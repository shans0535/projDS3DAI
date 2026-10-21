import { create } from "zustand";
import {
  constrainOpenings,
  detectRooms,
  normalizeCompoundProfile,
  normalizeProfile,
} from "./geometry";
import type {
  AlignedDimension,
  Beam,
  Column,
  ComponentDefinition,
  ComponentInstance,
  DirectSolid,
  DrawingSheet,
  EditorTool,
  GeometryRecipe,
  GridAxis,
  HostedOpening,
  Level,
  Material,
  Project,
  Roof,
  Room,
  RoomTag,
  SectionCallout,
  Slab,
  Stair,
  StructuralMaterial,
  TextAnnotation,
  Vec3,
  Wall,
} from "./model";
import {
  hashGeometryRecipe,
  normalizeProject,
  synchronizeExtrusionGeometry,
} from "./model";
import {
  applyModelTransaction,
  type ModelTransaction,
  type TransactionResult,
} from "./model-command";

const now = () => new Date().toISOString();
const translated = (point: Vec3, delta: Vec3): Vec3 => [
  point[0] + delta[0],
  point[1] + delta[1],
  point[2] + delta[2],
];
const translatedSolid = (solid: DirectSolid, delta: Vec3): DirectSolid => {
  const moved = {
    ...solid,
    profile: solid.profile.map((point) => translated(point, delta)),
    holes: solid.holes.map((hole) =>
      hole.map((point) => translated(point, delta)),
    ),
  };
  if (solid.geometry.recipe.kind === "extrusion") return moved;
  const recipe: GeometryRecipe = {
    kind: "transform",
    source: structuredClone(solid.geometry.recipe),
    translation: delta,
    rotationY: 0,
    scale: [1, 1, 1],
  };
  return {
    ...moved,
    geometry: {
      ...solid.geometry,
      revision: solid.geometry.revision + 1,
      recipeHash: hashGeometryRecipe(recipe),
      recipe,
    },
  };
};
const starterWalls: Wall[] = [
  {
    id: "wall-north",
    name: "North wall",
    start: [-4, 0, -3],
    end: [4, 0, -3],
    height: 3,
    thickness: 0.22,
    material: "plaster",
    levelId: "level-ground",
  },
  {
    id: "wall-east",
    name: "East wall",
    start: [4, 0, -3],
    end: [4, 0, 3],
    height: 3,
    thickness: 0.22,
    material: "plaster",
    levelId: "level-ground",
  },
  {
    id: "wall-west",
    name: "West wall",
    start: [-4, 0, 3],
    end: [-4, 0, -3],
    height: 3,
    thickness: 0.22,
    material: "concrete",
    levelId: "level-ground",
  },
];
const initialProject: Project = {
  schemaVersion: 2,
  id: crypto.randomUUID(),
  name: "Courtyard House 01",
  units: "metric",
  level: { id: "level-ground", name: "Ground floor", elevation: 0 },
  levels: [{ id: "level-ground", name: "Ground floor", elevation: 0 }],
  activeLevelId: "level-ground",
  walls: starterWalls,
  slabs: [
    {
      id: "slab-ground",
      name: "Ground slab",
      start: [-4, 0, -3],
      end: [4, 0, 3],
      thickness: 0.18,
      material: "concrete",
      levelId: "level-ground",
    },
  ],
  roofs: [],
  openings: [],
  rooms: [],
  stairs: [],
  grids: [],
  columns: [],
  beams: [],
  directSolids: [],
  componentDefinitions: [],
  componentInstances: [],
  dimensions: [],
  annotations: [],
  roomTags: [],
  sectionCallouts: [],
  sheets: [
    {
      id: "sheet-a101",
      number: "A-101",
      name: "Plans and sections",
      paper: "A3",
      revision: "00",
      views: [
        {
          id: "view-ground-plan",
          name: "Ground floor plan",
          kind: "plan",
          levelId: "level-ground",
          scale: 100,
          position: [20, 20],
          size: [270, 220],
        },
      ],
    },
  ],
  updatedAt: now(),
};

type EntityPatch = {
  name?: string;
  height?: number;
  width?: number;
  thickness?: number;
  sillHeight?: number;
  offset?: number;
  material?: Material | StructuralMaterial;
  finish?: Material;
  baseElevation?: number;
  rise?: number;
  gableAxis?: Roof["gableAxis"];
  riserCount?: number;
  treadDepth?: number;
  targetLevelId?: string;
  text?: string;
  fontSize?: number;
  depth?: number;
  elevation?: number;
  position?: Vec3;
  rotation?: number;
  scale?: Vec3;
};
type EditorState = {
  project: Project;
  selectedId: string | null;
  selectedIds: string[];
  activeTool: EditorTool;
  history: Project[];
  future: Project[];
  setTool: (tool: EditorTool) => void;
  select: (id: string | null, additive?: boolean) => void;
  selectAll: () => void;
  replaceProject: (project: Project) => void;
  setActiveLevel: (id: string) => void;
  createLevel: () => void;
  duplicateLevel: (id: string) => void;
  updateLevel: (
    id: string,
    patch: Partial<Pick<Level, "name" | "elevation">>,
  ) => void;
  deleteLevel: (id: string) => void;
  createWall: (start: Vec3, end: Vec3) => void;
  createSlab: (start: Vec3, end: Vec3) => void;
  createRoof: (start: Vec3, end: Vec3) => void;
  createStair: (start: Vec3, end: Vec3) => void;
  createGrid: (start: Vec3, end: Vec3) => void;
  createColumn: (position: Vec3) => void;
  createBeam: (start: Vec3, end: Vec3) => void;
  createProfile: (profile: Vec3[]) => void;
  createRectangle: (start: Vec3, end: Vec3) => void;
  createRectangularHole: (id: string, start: Vec3, end: Vec3) => void;
  createPolygonHole: (id: string, points: Vec3[]) => void;
  updateDirectSolidHole: (
    id: string,
    holeIndex: number,
    points: Vec3[],
  ) => void;
  deleteDirectSolidHole: (id: string, holeIndex: number) => void;
  updateComponentSolidHole: (
    definitionId: string,
    solidId: string,
    holeIndex: number,
    points: Vec3[],
  ) => void;
  deleteComponentSolidHole: (
    definitionId: string,
    solidId: string,
    holeIndex: number,
  ) => void;
  createDimension: (start: Vec3, end: Vec3) => void;
  createAnnotation: (position: Vec3) => void;
  createSectionCallout: (start: Vec3, end: Vec3) => void;
  updateSheet: (
    id: string,
    patch: Partial<Pick<DrawingSheet, "name" | "number" | "revision">>,
  ) => void;
  addSheetView: (sheetId: string, kind: "plan" | "section") => void;
  createOpening: (
    type: HostedOpening["type"],
    wallId: string,
    offset: number,
  ) => void;
  updateEntity: (id: string, patch: EntityPatch) => void;
  deleteEntity: (id: string) => void;
  duplicateEntity: (id: string) => void;
  moveEntity: (id: string, delta: Vec3) => void;
  deleteSelection: () => void;
  duplicateSelection: () => void;
  moveSelection: (delta: Vec3) => void;
  createComponentFromSelection: () => void;
  duplicateComponentInstance: (id: string) => void;
  explodeComponentInstance: (id: string) => void;
  transformComponentInstances: (
    ids: string[],
    patch: Partial<Pick<ComponentInstance, "position" | "rotation" | "scale">>,
  ) => void;
  updateDirectSolidProfile: (id: string, profile: Vec3[]) => void;
  updateComponentSolidProfile: (
    definitionId: string,
    solidId: string,
    profile: Vec3[],
  ) => void;
  commitBooleanResult: (
    operandHashes: [string, string],
    result: DirectSolid,
  ) => boolean;
  applyTransaction: (transaction: ModelTransaction) => TransactionResult;
  undo: () => void;
  redo: () => void;
};
function normalized(project: Project, previousRooms = project.rooms): Project {
  project = normalizeProject(project);
  const openings = constrainOpenings(project.walls, project.openings);
  const rooms = project.levels.flatMap((level) =>
    detectRooms(
      project.walls.filter((wall) => wall.levelId === level.id),
      previousRooms.filter((room) => room.levelId === level.id),
    ).map((room) => ({
      ...room,
      id:
        previousRooms.find(
          (item) =>
            item.levelId === level.id && item.signature === room.signature,
        )?.id ?? `room-${level.id}-${room.signature}`,
      levelId: level.id,
    })),
  );
  const roomTags = rooms.map((room) => {
    const existing = project.roomTags.find((item) => item.roomId === room.id);
    return (existing ?? {
      id: `tag-${room.id}`,
      name: `${room.name} tag`,
      roomId: room.id,
      position: [
        room.boundary.reduce((sum, point) => sum + point[0], 0) /
          room.boundary.length,
        0,
        room.boundary.reduce((sum, point) => sum + point[2], 0) /
          room.boundary.length,
      ],
      levelId: room.levelId,
    }) as RoomTag;
  });
  return {
    ...project,
    level:
      project.levels.find((item) => item.id === project.activeLevelId) ??
      project.levels[0],
    openings,
    rooms,
    roomTags,
    updatedAt: now(),
  };
}
const commit = (state: EditorState, project: Project) => ({
  project: normalized(project, state.project.rooms),
  history: [...state.history, state.project].slice(-50),
  future: [],
});
const allIds = (project: Project) =>
  [
    ...project.walls,
    ...project.slabs,
    ...project.roofs,
    ...project.openings,
    ...project.rooms,
    ...project.stairs,
    ...project.grids,
    ...project.columns,
    ...project.beams,
    ...project.directSolids,
    ...project.componentInstances,
    ...project.dimensions,
    ...project.annotations,
    ...project.roomTags,
    ...project.sectionCallouts,
  ].map((item) => item.id);
function pruneDefinitions(project: Project): Project {
  const used = new Set(
    project.componentInstances.map((item) => item.definitionId),
  );
  return {
    ...project,
    componentDefinitions: project.componentDefinitions.filter((item) =>
      used.has(item.id),
    ),
  };
}
function removeIds(project: Project, ids: Set<string>) {
  const removedWalls = new Set(
    project.walls.filter((item) => ids.has(item.id)).map((item) => item.id),
  );
  return pruneDefinitions({
    ...project,
    walls: project.walls.filter((item) => !ids.has(item.id)),
    slabs: project.slabs.filter((item) => !ids.has(item.id)),
    roofs: project.roofs.filter((item) => !ids.has(item.id)),
    openings: project.openings.filter(
      (item) => !ids.has(item.id) && !removedWalls.has(item.hostWallId),
    ),
    rooms: project.rooms.filter((item) => !ids.has(item.id)),
    stairs: project.stairs.filter((item) => !ids.has(item.id)),
    grids: project.grids.filter((item) => !ids.has(item.id)),
    columns: project.columns.filter((item) => !ids.has(item.id)),
    beams: project.beams.filter((item) => !ids.has(item.id)),
    directSolids: project.directSolids.filter((item) => !ids.has(item.id)),
    componentInstances: project.componentInstances.filter(
      (item) => !ids.has(item.id),
    ),
    dimensions: project.dimensions.filter((item) => !ids.has(item.id)),
    annotations: project.annotations.filter((item) => !ids.has(item.id)),
    roomTags: project.roomTags.filter((item) => !ids.has(item.id)),
    sectionCallouts: project.sectionCallouts.filter(
      (item) => !ids.has(item.id),
    ),
  });
}
function moveIds(project: Project, ids: Set<string>, delta: Vec3) {
  return {
    ...project,
    walls: project.walls.map((item) =>
      ids.has(item.id)
        ? {
            ...item,
            start: translated(item.start, delta),
            end: translated(item.end, delta),
          }
        : item,
    ),
    slabs: project.slabs.map((item) =>
      ids.has(item.id)
        ? {
            ...item,
            start: translated(item.start, delta),
            end: translated(item.end, delta),
          }
        : item,
    ),
    roofs: project.roofs.map((item) =>
      ids.has(item.id)
        ? {
            ...item,
            start: translated(item.start, delta),
            end: translated(item.end, delta),
          }
        : item,
    ),
    stairs: project.stairs.map((item) =>
      ids.has(item.id)
        ? {
            ...item,
            start: translated(item.start, delta),
            end: translated(item.end, delta),
          }
        : item,
    ),
    openings: project.openings.map((item) =>
      ids.has(item.id) ? { ...item, offset: item.offset + delta[0] } : item,
    ),
    grids: project.grids.map((item) =>
      ids.has(item.id)
        ? {
            ...item,
            start: translated(item.start, delta),
            end: translated(item.end, delta),
          }
        : item,
    ),
    columns: project.columns.map((item) =>
      ids.has(item.id)
        ? { ...item, position: translated(item.position, delta) }
        : item,
    ),
    beams: project.beams.map((item) =>
      ids.has(item.id)
        ? {
            ...item,
            start: translated(item.start, delta),
            end: translated(item.end, delta),
          }
        : item,
    ),
    directSolids: project.directSolids.map((item) =>
      ids.has(item.id) ? translatedSolid(item, delta) : item,
    ),
    componentInstances: project.componentInstances.map((item) =>
      ids.has(item.id)
        ? { ...item, position: translated(item.position, delta) }
        : item,
    ),
    dimensions: project.dimensions.map((item) =>
      ids.has(item.id)
        ? {
            ...item,
            start: translated(item.start, delta),
            end: translated(item.end, delta),
          }
        : item,
    ),
    annotations: project.annotations.map((item) =>
      ids.has(item.id)
        ? { ...item, position: translated(item.position, delta) }
        : item,
    ),
    roomTags: project.roomTags.map((item) =>
      ids.has(item.id)
        ? { ...item, position: translated(item.position, delta) }
        : item,
    ),
    sectionCallouts: project.sectionCallouts.map((item) =>
      ids.has(item.id)
        ? {
            ...item,
            start: translated(item.start, delta),
            end: translated(item.end, delta),
          }
        : item,
    ),
  };
}
function duplicateIds(project: Project, ids: Set<string>) {
  const delta: Vec3 = [0.5, 0, 0.5];
  const created: string[] = [];
  const walls = [...project.walls],
    slabs = [...project.slabs],
    roofs = [...project.roofs],
    stairs = [...project.stairs],
    grids = [...project.grids],
    columns = [...project.columns],
    beams = [...project.beams],
    directSolids = [...project.directSolids],
    componentInstances = [...project.componentInstances],
    dimensions = [...project.dimensions],
    annotations = [...project.annotations],
    sectionCallouts = [...project.sectionCallouts],
    openingCandidates = [...project.openings];
  for (const wall of project.walls)
    if (ids.has(wall.id)) {
      const copy = {
        ...wall,
        id: crypto.randomUUID(),
        name: `${wall.name} copy`,
        start: translated(wall.start, delta),
        end: translated(wall.end, delta),
      };
      walls.push(copy);
      created.push(copy.id);
    }
  for (const slab of project.slabs)
    if (ids.has(slab.id)) {
      const copy = {
        ...slab,
        id: crypto.randomUUID(),
        name: `${slab.name} copy`,
        start: translated(slab.start, delta),
        end: translated(slab.end, delta),
      };
      slabs.push(copy);
      created.push(copy.id);
    }
  for (const roof of project.roofs)
    if (ids.has(roof.id)) {
      const copy = {
        ...roof,
        id: crypto.randomUUID(),
        name: `${roof.name} copy`,
        start: translated(roof.start, delta),
        end: translated(roof.end, delta),
      };
      roofs.push(copy);
      created.push(copy.id);
    }
  for (const stair of project.stairs)
    if (ids.has(stair.id)) {
      const copy = {
        ...stair,
        id: crypto.randomUUID(),
        name: `${stair.name} copy`,
        start: translated(stair.start, delta),
        end: translated(stair.end, delta),
      };
      stairs.push(copy);
      created.push(copy.id);
    }
  for (const grid of project.grids)
    if (ids.has(grid.id)) {
      const copy = {
        ...grid,
        id: crypto.randomUUID(),
        name: `${grid.name} copy`,
        start: translated(grid.start, delta),
        end: translated(grid.end, delta),
      };
      grids.push(copy);
      created.push(copy.id);
    }
  for (const column of project.columns)
    if (ids.has(column.id)) {
      const copy = {
        ...column,
        id: crypto.randomUUID(),
        name: `${column.name} copy`,
        position: translated(column.position, delta),
      };
      columns.push(copy);
      created.push(copy.id);
    }
  for (const beam of project.beams)
    if (ids.has(beam.id)) {
      const copy = {
        ...beam,
        id: crypto.randomUUID(),
        name: `${beam.name} copy`,
        start: translated(beam.start, delta),
        end: translated(beam.end, delta),
      };
      beams.push(copy);
      created.push(copy.id);
    }
  for (const solid of project.directSolids)
    if (ids.has(solid.id)) {
      const id = crypto.randomUUID();
      const moved = translatedSolid(solid, delta);
      const copy = {
        ...moved,
        id,
        name: `${solid.name} copy`,
        geometry: {
          ...moved.geometry,
          bodyId: id,
          revision: 1,
        },
      };
      directSolids.push(copy);
      created.push(copy.id);
    }
  for (const instance of project.componentInstances)
    if (ids.has(instance.id)) {
      const copy = {
        ...instance,
        id: crypto.randomUUID(),
        name: `${instance.name} copy`,
        position: translated(instance.position, delta),
      };
      componentInstances.push(copy);
      created.push(copy.id);
    }
  for (const dimension of project.dimensions)
    if (ids.has(dimension.id)) {
      const copy = {
        ...dimension,
        id: crypto.randomUUID(),
        name: `${dimension.name} copy`,
        start: translated(dimension.start, delta),
        end: translated(dimension.end, delta),
      };
      dimensions.push(copy);
      created.push(copy.id);
    }
  for (const annotation of project.annotations)
    if (ids.has(annotation.id)) {
      const copy = {
        ...annotation,
        id: crypto.randomUUID(),
        name: `${annotation.name} copy`,
        position: translated(annotation.position, delta),
      };
      annotations.push(copy);
      created.push(copy.id);
    }
  for (const callout of project.sectionCallouts)
    if (ids.has(callout.id)) {
      const copy = {
        ...callout,
        id: crypto.randomUUID(),
        name: `${callout.name} copy`,
        start: translated(callout.start, delta),
        end: translated(callout.end, delta),
      };
      sectionCallouts.push(copy);
      created.push(copy.id);
    }
  for (const opening of project.openings)
    if (ids.has(opening.id)) {
      const copy = {
        ...opening,
        id: crypto.randomUUID(),
        name: `${opening.name} copy`,
        offset: opening.offset + opening.width + 0.2,
      };
      openingCandidates.push(copy);
      created.push(copy.id);
    }
  const openings = constrainOpenings(walls, openingCandidates);
  const valid = new Set(openings.map((item) => item.id));
  return {
    project: {
      ...project,
      walls,
      slabs,
      roofs,
      stairs,
      grids,
      columns,
      beams,
      directSolids,
      componentInstances,
      dimensions,
      annotations,
      sectionCallouts,
      openings,
    },
    created: created.filter(
      (id) =>
        valid.has(id) ||
        walls.some((item) => item.id === id) ||
        slabs.some((item) => item.id === id) ||
        roofs.some((item) => item.id === id) ||
        stairs.some((item) => item.id === id) ||
        grids.some((item) => item.id === id) ||
        columns.some((item) => item.id === id) ||
        beams.some((item) => item.id === id) ||
        directSolids.some((item) => item.id === id) ||
        componentInstances.some((item) => item.id === id) ||
        dimensions.some((item) => item.id === id) ||
        annotations.some((item) => item.id === id) ||
        sectionCallouts.some((item) => item.id === id),
    ),
  };
}

export const useEditorStore = create<EditorState>((set) => ({
  project: initialProject,
  selectedId: null,
  selectedIds: [],
  activeTool: "select",
  history: [],
  future: [],
  setTool: (activeTool) => set({ activeTool }),
  select: (id, additive = false) =>
    set((state) => {
      if (!id) return { selectedId: null, selectedIds: [] };
      if (!additive) return { selectedId: id, selectedIds: [id] };
      const exists = state.selectedIds.includes(id);
      const selectedIds = exists
        ? state.selectedIds.filter((item) => item !== id)
        : [...state.selectedIds, id];
      return {
        selectedIds,
        selectedId: selectedIds[selectedIds.length - 1] ?? null,
      };
    }),
  selectAll: () =>
    set((state) => {
      const selectedIds = allIds(state.project);
      return {
        selectedIds,
        selectedId: selectedIds[selectedIds.length - 1] ?? null,
      };
    }),
  replaceProject: (project) => {
    const restored = normalizeProject(project);
    set({
      project: normalized(restored, restored.rooms),
      selectedId: null,
      selectedIds: [],
      history: [],
      future: [],
    });
  },
  setActiveLevel: (id) =>
    set((state) =>
      state.project.levels.some((item) => item.id === id)
        ? {
            project: {
              ...state.project,
              activeLevelId: id,
              level: state.project.levels.find((item) => item.id === id)!,
            },
            selectedId: null,
            selectedIds: [],
          }
        : state,
    ),
  createLevel: () =>
    set((state) => {
      const highest = [...state.project.levels].sort(
        (a, b) => b.elevation - a.elevation,
      )[0];
      const level: Level = {
        id: crypto.randomUUID(),
        name: `Level ${state.project.levels.length + 1}`,
        elevation: highest.elevation + 3,
      };
      return {
        ...commit(state, {
          ...state.project,
          levels: [...state.project.levels, level],
          activeLevelId: level.id,
          level,
        }),
        selectedId: null,
        selectedIds: [],
      };
    }),
  duplicateLevel: (id) =>
    set((state) => {
      const source = state.project.levels.find((item) => item.id === id);
      if (!source) return state;
      const level: Level = {
        id: crypto.randomUUID(),
        name: `${source.name} copy`,
        elevation:
          Math.max(...state.project.levels.map((item) => item.elevation)) + 3,
      };
      const wallMap = new Map<string, string>();
      const walls = state.project.walls
        .filter((item) => item.levelId === id)
        .map((item) => {
          const nextId = crypto.randomUUID();
          wallMap.set(item.id, nextId);
          return {
            ...item,
            id: nextId,
            name: `${item.name} copy`,
            levelId: level.id,
          };
        });
      const copy = <T extends { id: string; name: string; levelId: string }>(
        items: T[],
      ) =>
        items
          .filter((item) => item.levelId === id)
          .map((item) => ({
            ...item,
            id: crypto.randomUUID(),
            name: `${item.name} copy`,
            levelId: level.id,
          }));
      const openings = state.project.openings
        .filter((item) => item.levelId === id && wallMap.has(item.hostWallId))
        .map((item) => ({
          ...item,
          id: crypto.randomUUID(),
          name: `${item.name} copy`,
          hostWallId: wallMap.get(item.hostWallId)!,
          levelId: level.id,
        }));
      return {
        ...commit(state, {
          ...state.project,
          levels: [...state.project.levels, level],
          activeLevelId: level.id,
          level,
          walls: [...state.project.walls, ...walls],
          slabs: [...state.project.slabs, ...copy(state.project.slabs)],
          roofs: [...state.project.roofs, ...copy(state.project.roofs)],
          openings: [...state.project.openings, ...openings],
          grids: [...state.project.grids, ...copy(state.project.grids)],
          columns: [...state.project.columns, ...copy(state.project.columns)],
          beams: [...state.project.beams, ...copy(state.project.beams)],
          directSolids: [
            ...state.project.directSolids,
            ...copy(state.project.directSolids),
          ],
          componentInstances: [
            ...state.project.componentInstances,
            ...copy(state.project.componentInstances),
          ],
          dimensions: [
            ...state.project.dimensions,
            ...copy(state.project.dimensions),
          ],
          annotations: [
            ...state.project.annotations,
            ...copy(state.project.annotations),
          ],
          sectionCallouts: [
            ...state.project.sectionCallouts,
            ...copy(state.project.sectionCallouts),
          ],
        }),
        selectedId: null,
        selectedIds: [],
      };
    }),
  updateLevel: (id, patch) =>
    set((state) => {
      const levels = state.project.levels.map((item) =>
        item.id === id ? { ...item, ...patch } : item,
      );
      return commit(state, { ...state.project, levels });
    }),
  deleteLevel: (id) =>
    set((state) => {
      if (state.project.levels.length <= 1) return state;
      const levels = state.project.levels.filter((item) => item.id !== id);
      const activeLevelId =
        state.project.activeLevelId === id
          ? levels[0].id
          : state.project.activeLevelId;
      const removedWalls = new Set(
        state.project.walls
          .filter((item) => item.levelId === id)
          .map((item) => item.id),
      );
      return {
        ...commit(state, {
          ...state.project,
          levels,
          activeLevelId,
          level: levels.find((item) => item.id === activeLevelId)!,
          walls: state.project.walls.filter((item) => item.levelId !== id),
          slabs: state.project.slabs.filter((item) => item.levelId !== id),
          roofs: state.project.roofs.filter((item) => item.levelId !== id),
          rooms: state.project.rooms.filter((item) => item.levelId !== id),
          stairs: state.project.stairs.filter(
            (item) => item.levelId !== id && item.targetLevelId !== id,
          ),
          openings: state.project.openings.filter(
            (item) => item.levelId !== id && !removedWalls.has(item.hostWallId),
          ),
          grids: state.project.grids.filter((item) => item.levelId !== id),
          columns: state.project.columns.filter((item) => item.levelId !== id),
          beams: state.project.beams.filter((item) => item.levelId !== id),
          directSolids: state.project.directSolids.filter(
            (item) => item.levelId !== id,
          ),
          componentInstances: state.project.componentInstances.filter(
            (item) => item.levelId !== id,
          ),
          componentDefinitions: state.project.componentDefinitions.filter(
            (definition) =>
              state.project.componentInstances.some(
                (instance) =>
                  instance.levelId !== id &&
                  instance.definitionId === definition.id,
              ),
          ),
          dimensions: state.project.dimensions.filter(
            (item) => item.levelId !== id,
          ),
          annotations: state.project.annotations.filter(
            (item) => item.levelId !== id,
          ),
          roomTags: state.project.roomTags.filter(
            (item) => item.levelId !== id,
          ),
          sectionCallouts: state.project.sectionCallouts.filter(
            (item) => item.levelId !== id,
          ),
          sheets: state.project.sheets.map((sheet) => ({
            ...sheet,
            views: sheet.views.filter((view) => view.levelId !== id),
          })),
        }),
        selectedId: null,
        selectedIds: [],
      };
    }),
  createWall: (start, end) =>
    set((state) => {
      if (Math.hypot(end[0] - start[0], end[2] - start[2]) < 0.25) return state;
      const wall: Wall = {
        id: crypto.randomUUID(),
        name: `Wall ${state.project.walls.length + 1}`,
        start,
        end,
        height: 3,
        thickness: 0.2,
        material: "plaster",
        levelId: state.project.activeLevelId,
      };
      return {
        ...commit(state, {
          ...state.project,
          walls: [...state.project.walls, wall],
        }),
        selectedId: wall.id,
        selectedIds: [wall.id],
      };
    }),
  createSlab: (start, end) =>
    set((state) => {
      if (
        Math.abs(end[0] - start[0]) < 0.25 ||
        Math.abs(end[2] - start[2]) < 0.25
      )
        return state;
      const slab: Slab = {
        id: crypto.randomUUID(),
        name: `Slab ${state.project.slabs.length + 1}`,
        start,
        end,
        thickness: 0.18,
        material: "concrete",
        levelId: state.project.activeLevelId,
      };
      return {
        ...commit(state, {
          ...state.project,
          slabs: [...state.project.slabs, slab],
        }),
        selectedId: slab.id,
        selectedIds: [slab.id],
      };
    }),
  createRoof: (start, end) =>
    set((state) => {
      if (
        Math.abs(end[0] - start[0]) < 0.5 ||
        Math.abs(end[2] - start[2]) < 0.5
      )
        return state;
      const roof: Roof = {
        id: crypto.randomUUID(),
        name: `Roof ${state.project.roofs.length + 1}`,
        start,
        end,
        baseElevation: 3,
        thickness: 0.18,
        rise: 1.5,
        gableAxis: "x",
        material: "timber",
        levelId: state.project.activeLevelId,
      };
      return {
        ...commit(state, {
          ...state.project,
          roofs: [...state.project.roofs, roof],
        }),
        selectedId: roof.id,
        selectedIds: [roof.id],
      };
    }),
  createStair: (start, end) =>
    set((state) => {
      const length = Math.hypot(end[0] - start[0], end[2] - start[2]);
      const levels = [...state.project.levels].sort(
        (a, b) => a.elevation - b.elevation,
      );
      const currentIndex = levels.findIndex(
        (item) => item.id === state.project.activeLevelId,
      );
      const target = levels[currentIndex + 1];
      if (length < 1 || !target) return state;
      const current = levels[currentIndex];
      const height = target.elevation - current.elevation;
      const riserCount = Math.max(3, Math.round(height / 0.175));
      const stair: Stair = {
        id: crypto.randomUUID(),
        name: `Stair ${state.project.stairs.length + 1}`,
        start,
        end,
        width: 1,
        height,
        riserCount,
        treadDepth: length / riserCount,
        material: "timber",
        levelId: current.id,
        targetLevelId: target.id,
      };
      return {
        ...commit(state, {
          ...state.project,
          stairs: [...state.project.stairs, stair],
        }),
        selectedId: stair.id,
        selectedIds: [stair.id],
      };
    }),
  createGrid: (start, end) =>
    set((state) => {
      if (Math.hypot(end[0] - start[0], end[2] - start[2]) < 1) return state;
      const grid: GridAxis = {
        id: crypto.randomUUID(),
        name: `${state.project.grids.length + 1}`,
        start,
        end,
        levelId: state.project.activeLevelId,
      };
      return {
        ...commit(state, {
          ...state.project,
          grids: [...state.project.grids, grid],
        }),
        selectedId: grid.id,
        selectedIds: [grid.id],
      };
    }),
  createColumn: (position) =>
    set((state) => {
      const column: Column = {
        id: crypto.randomUUID(),
        name: `Column ${state.project.columns.length + 1}`,
        position,
        width: 0.4,
        depth: 0.4,
        height: 3,
        material: "concrete",
        levelId: state.project.activeLevelId,
      };
      return {
        ...commit(state, {
          ...state.project,
          columns: [...state.project.columns, column],
        }),
        selectedId: column.id,
        selectedIds: [column.id],
      };
    }),
  createBeam: (start, end) =>
    set((state) => {
      if (Math.hypot(end[0] - start[0], end[2] - start[2]) < 0.5) return state;
      const beam: Beam = {
        id: crypto.randomUUID(),
        name: `Beam ${state.project.beams.length + 1}`,
        start,
        end,
        width: 0.3,
        depth: 0.5,
        elevation: 3,
        material: "concrete",
        levelId: state.project.activeLevelId,
      };
      return {
        ...commit(state, {
          ...state.project,
          beams: [...state.project.beams, beam],
        }),
        selectedId: beam.id,
        selectedIds: [beam.id],
      };
    }),
  createProfile: (points) =>
    set((state) => {
      const profile = normalizeProfile(points);
      if (!profile) return state;
      const solid = synchronizeExtrusionGeometry({
        id: crypto.randomUUID(),
        name: `Direct solid ${state.project.directSolids.length + 1}`,
        profile,
        holes: [],
        height: 0.2,
        material: "concrete" as const,
        levelId: state.project.activeLevelId,
      });
      return {
        ...commit(state, {
          ...state.project,
          directSolids: [...state.project.directSolids, solid],
        }),
        selectedId: solid.id,
        selectedIds: [solid.id],
      };
    }),
  createRectangle: (start, end) => {
    const x0 = Math.min(start[0], end[0]);
    const x1 = Math.max(start[0], end[0]);
    const z0 = Math.min(start[2], end[2]);
    const z1 = Math.max(start[2], end[2]);
    useEditorStore.getState().createProfile([
      [x0, 0, z0],
      [x1, 0, z0],
      [x1, 0, z1],
      [x0, 0, z1],
    ]);
  },
  createRectangularHole: (id, start, end) => {
    const x0 = Math.min(start[0], end[0]);
    const x1 = Math.max(start[0], end[0]);
    const z0 = Math.min(start[2], end[2]);
    const z1 = Math.max(start[2], end[2]);
    if (x1 - x0 < 0.1 || z1 - z0 < 0.1) return;
    useEditorStore.getState().createPolygonHole(id, [
      [x0, 0, z0],
      [x1, 0, z0],
      [x1, 0, z1],
      [x0, 0, z1],
    ]);
  },
  createPolygonHole: (id, points) =>
    set((state) => {
      const source = state.project.directSolids.find((item) => item.id === id);
      if (!source) return state;
      const compound = normalizeCompoundProfile(source.profile, [
        ...source.holes,
        points,
      ]);
      if (!compound) return state;
      return {
        ...commit(state, {
          ...state.project,
          directSolids: state.project.directSolids.map((item) =>
            item.id === id ? { ...item, ...compound } : item,
          ),
        }),
        selectedId: id,
        selectedIds: [id],
      };
    }),
  updateDirectSolidHole: (id, holeIndex, points) =>
    set((state) => {
      const source = state.project.directSolids.find((item) => item.id === id);
      if (!source || !source.holes[holeIndex]) return state;
      const holes = source.holes.map((hole, index) =>
        index === holeIndex ? points : hole,
      );
      const compound = normalizeCompoundProfile(source.profile, holes);
      if (
        !compound ||
        JSON.stringify(compound.holes) === JSON.stringify(source.holes)
      )
        return state;
      return {
        ...commit(state, {
          ...state.project,
          directSolids: state.project.directSolids.map((item) =>
            item.id === id ? { ...item, ...compound } : item,
          ),
        }),
        selectedId: id,
        selectedIds: [id],
      };
    }),
  deleteDirectSolidHole: (id, holeIndex) =>
    set((state) => {
      const source = state.project.directSolids.find((item) => item.id === id);
      if (!source || !source.holes[holeIndex]) return state;
      return {
        ...commit(state, {
          ...state.project,
          directSolids: state.project.directSolids.map((item) =>
            item.id === id
              ? {
                  ...item,
                  holes: item.holes.filter((_, index) => index !== holeIndex),
                }
              : item,
          ),
        }),
        selectedId: id,
        selectedIds: [id],
      };
    }),
  updateComponentSolidHole: (definitionId, solidId, holeIndex, points) =>
    set((state) => {
      const definition = state.project.componentDefinitions.find(
        (item) => item.id === definitionId,
      );
      const source = definition?.solids.find((item) => item.id === solidId);
      if (!source || !source.holes[holeIndex]) return state;
      const holes = source.holes.map((hole, index) =>
        index === holeIndex ? points : hole,
      );
      const compound = normalizeCompoundProfile(source.profile, holes);
      if (
        !compound ||
        JSON.stringify(compound.holes) === JSON.stringify(source.holes)
      )
        return state;
      return {
        ...commit(state, {
          ...state.project,
          componentDefinitions: state.project.componentDefinitions.map(
            (item) =>
              item.id === definitionId
                ? {
                    ...item,
                    solids: item.solids.map((solid) =>
                      solid.id === solidId ? { ...solid, ...compound } : solid,
                    ),
                  }
                : item,
          ),
        }),
        selectedId: state.selectedId,
        selectedIds: state.selectedIds,
      };
    }),
  deleteComponentSolidHole: (definitionId, solidId, holeIndex) =>
    set((state) => {
      const definition = state.project.componentDefinitions.find(
        (item) => item.id === definitionId,
      );
      const source = definition?.solids.find((item) => item.id === solidId);
      if (!source || !source.holes[holeIndex]) return state;
      return {
        ...commit(state, {
          ...state.project,
          componentDefinitions: state.project.componentDefinitions.map(
            (item) =>
              item.id === definitionId
                ? {
                    ...item,
                    solids: item.solids.map((solid) =>
                      solid.id === solidId
                        ? {
                            ...solid,
                            holes: solid.holes.filter(
                              (_, index) => index !== holeIndex,
                            ),
                          }
                        : solid,
                    ),
                  }
                : item,
          ),
        }),
        selectedId: state.selectedId,
        selectedIds: state.selectedIds,
      };
    }),
  createDimension: (start, end) =>
    set((state) => {
      if (Math.hypot(end[0] - start[0], end[2] - start[2]) < 0.01) return state;
      const dimension: AlignedDimension = {
        id: crypto.randomUUID(),
        name: `Dimension ${state.project.dimensions.length + 1}`,
        start,
        end,
        offset: 0.6,
        levelId: state.project.activeLevelId,
      };
      return {
        ...commit(state, {
          ...state.project,
          dimensions: [...state.project.dimensions, dimension],
        }),
        selectedId: dimension.id,
        selectedIds: [dimension.id],
      };
    }),
  createAnnotation: (position) =>
    set((state) => {
      const annotation: TextAnnotation = {
        id: crypto.randomUUID(),
        name: `Note ${state.project.annotations.length + 1}`,
        text: "New annotation",
        position,
        fontSize: 3,
        levelId: state.project.activeLevelId,
      };
      return {
        ...commit(state, {
          ...state.project,
          annotations: [...state.project.annotations, annotation],
        }),
        selectedId: annotation.id,
        selectedIds: [annotation.id],
      };
    }),
  createSectionCallout: (start, end) =>
    set((state) => {
      if (Math.hypot(end[0] - start[0], end[2] - start[2]) < 0.25) return state;
      const callout: SectionCallout = {
        id: crypto.randomUUID(),
        name: `Section ${String.fromCharCode(65 + state.project.sectionCallouts.length)}`,
        start,
        end,
        levelId: state.project.activeLevelId,
      };
      return {
        ...commit(state, {
          ...state.project,
          sectionCallouts: [...state.project.sectionCallouts, callout],
        }),
        selectedId: callout.id,
        selectedIds: [callout.id],
      };
    }),
  updateSheet: (id, patch) =>
    set((state) =>
      commit(state, {
        ...state.project,
        sheets: state.project.sheets.map((sheet) =>
          sheet.id === id ? { ...sheet, ...patch } : sheet,
        ),
      }),
    ),
  addSheetView: (sheetId, kind) =>
    set((state) =>
      commit(state, {
        ...state.project,
        sheets: state.project.sheets.map((sheet) =>
          sheet.id === sheetId
            ? {
                ...sheet,
                views: [
                  ...sheet.views,
                  {
                    id: crypto.randomUUID(),
                    name: `${state.project.level.name} ${kind}`,
                    kind,
                    levelId: state.project.activeLevelId,
                    scale: 100,
                    position: [kind === "plan" ? 20 : 220, 20],
                    size: [kind === "plan" ? 180 : 160, 180],
                    ...(kind === "section" ? { sectionX: 0 } : {}),
                  },
                ],
              }
            : sheet,
        ),
      }),
    ),
  createOpening: (type, hostWallId, offset) =>
    set((state) => {
      if (!state.project.walls.some((item) => item.id === hostWallId))
        return state;
      const opening: HostedOpening = {
        id: crypto.randomUUID(),
        name: `${type === "door" ? "Door" : "Window"} ${state.project.openings.filter((item) => item.type === type).length + 1}`,
        type,
        hostWallId,
        offset,
        width: type === "door" ? 0.9 : 1.4,
        height: type === "door" ? 2.1 : 1.2,
        sillHeight: type === "door" ? 0 : 0.9,
        levelId: state.project.activeLevelId,
      };
      const openings = constrainOpenings(state.project.walls, [
        ...state.project.openings,
        opening,
      ]);
      if (!openings.some((item) => item.id === opening.id)) return state;
      return {
        ...commit(state, { ...state.project, openings }),
        selectedId: opening.id,
        selectedIds: [opening.id],
      };
    }),
  updateEntity: (id, patch) =>
    set((state) => {
      const project = {
        ...state.project,
        walls: state.project.walls.map((item) =>
          item.id === id ? ({ ...item, ...patch } as Wall) : item,
        ),
        slabs: state.project.slabs.map((item) =>
          item.id === id ? ({ ...item, ...patch } as Slab) : item,
        ),
        roofs: state.project.roofs.map((item) =>
          item.id === id ? ({ ...item, ...patch } as Roof) : item,
        ),
        openings: state.project.openings.map((item) =>
          item.id === id ? ({ ...item, ...patch } as HostedOpening) : item,
        ),
        rooms: state.project.rooms.map((item) =>
          item.id === id ? ({ ...item, ...patch } as Room) : item,
        ),
        stairs: state.project.stairs.map((item) =>
          item.id === id ? ({ ...item, ...patch } as Stair) : item,
        ),
        grids: state.project.grids.map((item) =>
          item.id === id ? ({ ...item, ...patch } as GridAxis) : item,
        ),
        columns: state.project.columns.map((item) =>
          item.id === id ? ({ ...item, ...patch } as Column) : item,
        ),
        beams: state.project.beams.map((item) =>
          item.id === id ? ({ ...item, ...patch } as Beam) : item,
        ),
        directSolids: state.project.directSolids.map((item) =>
          item.id === id ? ({ ...item, ...patch } as DirectSolid) : item,
        ),
        componentInstances: state.project.componentInstances.map((item) =>
          item.id === id ? ({ ...item, ...patch } as ComponentInstance) : item,
        ),
        dimensions: state.project.dimensions.map((item) =>
          item.id === id ? ({ ...item, ...patch } as AlignedDimension) : item,
        ),
        annotations: state.project.annotations.map((item) =>
          item.id === id ? ({ ...item, ...patch } as TextAnnotation) : item,
        ),
        sectionCallouts: state.project.sectionCallouts.map((item) =>
          item.id === id ? ({ ...item, ...patch } as SectionCallout) : item,
        ),
      };
      return {
        ...commit(state, project),
        selectedId: id,
        selectedIds: state.selectedIds.includes(id) ? state.selectedIds : [id],
      };
    }),
  deleteEntity: (id) =>
    set((state) => ({
      ...commit(state, removeIds(state.project, new Set([id]))),
      selectedId: null,
      selectedIds: [],
    })),
  duplicateEntity: (id) =>
    set((state) => {
      const result = duplicateIds(state.project, new Set([id]));
      if (!result.created.length) return state;
      return {
        ...commit(state, result.project),
        selectedIds: result.created,
        selectedId: result.created[result.created.length - 1],
      };
    }),
  moveEntity: (id, delta) =>
    set((state) => ({
      ...commit(state, moveIds(state.project, new Set([id]), delta)),
      selectedId: id,
      selectedIds: [id],
    })),
  deleteSelection: () =>
    set((state) =>
      state.selectedIds.length
        ? {
            ...commit(
              state,
              removeIds(state.project, new Set(state.selectedIds)),
            ),
            selectedId: null,
            selectedIds: [],
          }
        : state,
    ),
  duplicateSelection: () =>
    set((state) => {
      const result = duplicateIds(state.project, new Set(state.selectedIds));
      return result.created.length
        ? {
            ...commit(state, result.project),
            selectedIds: result.created,
            selectedId: result.created[result.created.length - 1],
          }
        : state;
    }),
  moveSelection: (delta) =>
    set((state) =>
      state.selectedIds.length
        ? {
            ...commit(
              state,
              moveIds(state.project, new Set(state.selectedIds), delta),
            ),
            selectedIds: state.selectedIds,
            selectedId: state.selectedId,
          }
        : state,
    ),
  createComponentFromSelection: () =>
    set((state) => {
      const solids = state.project.directSolids.filter((item) =>
        state.selectedIds.includes(item.id),
      );
      if (
        !solids.length ||
        solids.length !== state.selectedIds.length ||
        new Set(solids.map((item) => item.levelId)).size !== 1
      )
        return state;
      const points = solids.flatMap((item) => item.profile);
      const origin: Vec3 = [
        (Math.min(...points.map((point) => point[0])) +
          Math.max(...points.map((point) => point[0]))) /
          2,
        0,
        (Math.min(...points.map((point) => point[2])) +
          Math.max(...points.map((point) => point[2]))) /
          2,
      ];
      const definition: ComponentDefinition = {
        id: crypto.randomUUID(),
        name: `Component ${state.project.componentDefinitions.length + 1}`,
        solids: solids.map(({ id, name, profile, holes, height, material }) =>
          synchronizeExtrusionGeometry({
            id,
            name,
            profile: profile.map((point) => [
              point[0] - origin[0],
              point[1],
              point[2] - origin[2],
            ]),
            holes: holes.map((hole) =>
              hole.map((point) => [
                point[0] - origin[0],
                point[1],
                point[2] - origin[2],
              ]),
            ),
            height,
            material,
          }),
        ),
      };
      const instance: ComponentInstance = {
        id: crypto.randomUUID(),
        name: `${definition.name} instance`,
        definitionId: definition.id,
        position: origin,
        rotation: 0,
        scale: [1, 1, 1],
        levelId: solids[0].levelId,
      };
      const removed = new Set(solids.map((item) => item.id));
      return {
        ...commit(state, {
          ...state.project,
          directSolids: state.project.directSolids.filter(
            (item) => !removed.has(item.id),
          ),
          componentDefinitions: [
            ...state.project.componentDefinitions,
            definition,
          ],
          componentInstances: [...state.project.componentInstances, instance],
        }),
        selectedId: instance.id,
        selectedIds: [instance.id],
      };
    }),
  duplicateComponentInstance: (id) =>
    set((state) => {
      const source = state.project.componentInstances.find(
        (item) => item.id === id,
      );
      if (!source) return state;
      const instance: ComponentInstance = {
        ...source,
        id: crypto.randomUUID(),
        name: `${source.name} copy`,
        position: translated(source.position, [0.5, 0, 0.5]),
      };
      return {
        ...commit(state, {
          ...state.project,
          componentInstances: [...state.project.componentInstances, instance],
        }),
        selectedId: instance.id,
        selectedIds: [instance.id],
      };
    }),
  explodeComponentInstance: (id) =>
    set((state) => {
      const instance = state.project.componentInstances.find(
        (item) => item.id === id,
      );
      const definition = state.project.componentDefinitions.find(
        (item) => item.id === instance?.definitionId,
      );
      if (!instance || !definition) return state;
      const cosine = Math.cos(instance.rotation);
      const sine = Math.sin(instance.rotation);
      const solids: DirectSolid[] = definition.solids.map((solid) => ({
        ...solid,
        id: crypto.randomUUID(),
        name: `${solid.name} exploded`,
        profile: solid.profile.map((point) => {
          const x = point[0] * instance.scale[0];
          const z = point[2] * instance.scale[2];
          return [
            instance.position[0] + x * cosine + z * sine,
            0,
            instance.position[2] - x * sine + z * cosine,
          ];
        }),
        holes: solid.holes.map((hole) =>
          hole.map((point) => {
            const x = point[0] * instance.scale[0];
            const z = point[2] * instance.scale[2];
            return [
              instance.position[0] + x * cosine + z * sine,
              0,
              instance.position[2] - x * sine + z * cosine,
            ];
          }),
        ),
        height: solid.height * instance.scale[1],
        levelId: instance.levelId,
      }));
      const project = pruneDefinitions({
        ...state.project,
        directSolids: [...state.project.directSolids, ...solids],
        componentInstances: state.project.componentInstances.filter(
          (item) => item.id !== id,
        ),
      });
      return {
        ...commit(state, project),
        selectedId: solids[solids.length - 1]?.id ?? null,
        selectedIds: solids.map((item) => item.id),
      };
    }),
  transformComponentInstances: (ids, patch) =>
    set((state) => {
      const targets = new Set(ids);
      if (
        !state.project.componentInstances.some((item) => targets.has(item.id))
      )
        return state;
      return {
        ...commit(state, {
          ...state.project,
          componentInstances: state.project.componentInstances.map((item) =>
            targets.has(item.id) ? { ...item, ...patch } : item,
          ),
        }),
        selectedId: state.selectedId,
        selectedIds: state.selectedIds,
      };
    }),
  updateDirectSolidProfile: (id, points) =>
    set((state) => {
      const source = state.project.directSolids.find((item) => item.id === id);
      if (!source) return state;
      const compound = normalizeCompoundProfile(points, source.holes);
      if (
        !compound ||
        JSON.stringify(compound.profile) === JSON.stringify(source.profile)
      )
        return state;
      return {
        ...commit(state, {
          ...state.project,
          directSolids: state.project.directSolids.map((item) =>
            item.id === id ? { ...item, ...compound } : item,
          ),
        }),
        selectedId: id,
        selectedIds: [id],
      };
    }),
  updateComponentSolidProfile: (definitionId, solidId, points) =>
    set((state) => {
      const definition = state.project.componentDefinitions.find(
        (item) => item.id === definitionId,
      );
      const source = definition?.solids.find((item) => item.id === solidId);
      if (!source) return state;
      const compound = normalizeCompoundProfile(points, source.holes);
      if (
        !compound ||
        JSON.stringify(compound.profile) === JSON.stringify(source.profile)
      )
        return state;
      return {
        ...commit(state, {
          ...state.project,
          componentDefinitions: state.project.componentDefinitions.map(
            (item) =>
              item.id === definitionId
                ? {
                    ...item,
                    solids: item.solids.map((solid) =>
                      solid.id === solidId ? { ...solid, ...compound } : solid,
                    ),
                  }
                : item,
          ),
        }),
        selectedId: state.selectedId,
        selectedIds: state.selectedIds,
      };
    }),
  commitBooleanResult: (operandHashes, result) => {
    let committed = false;
    set((state) => {
      if (state.selectedIds.length !== 2) return state;
      const operands = state.selectedIds.map((id) =>
        state.project.directSolids.find((solid) => solid.id === id),
      );
      if (
        !operands[0] ||
        !operands[1] ||
        operands[0].levelId !== operands[1].levelId ||
        operands[0].geometry.recipeHash !== operandHashes[0] ||
        operands[1].geometry.recipeHash !== operandHashes[1]
      )
        return state;
      const removed = new Set([operands[0].id, operands[1].id]);
      committed = true;
      return {
        ...commit(state, {
          ...state.project,
          directSolids: [
            ...state.project.directSolids.filter(
              (solid) => !removed.has(solid.id),
            ),
            result,
          ],
        }),
        selectedId: result.id,
        selectedIds: [result.id],
      };
    });
    return committed;
  },
  applyTransaction: (transaction) => {
    let outcome: TransactionResult = {
      ok: false,
      error: "Transaction was not evaluated",
    };
    set((state) => {
      outcome = applyModelTransaction(state.project, transaction);
      if (!outcome.ok) return state;
      return {
        ...commit(state, outcome.project),
        selectedId: outcome.affectedIds[outcome.affectedIds.length - 1] ?? null,
        selectedIds: outcome.affectedIds.filter((id) =>
          allIds(outcome.ok ? outcome.project : state.project).includes(id),
        ),
      };
    });
    return outcome;
  },
  undo: () =>
    set((state) => {
      const previous = state.history[state.history.length - 1];
      return previous
        ? {
            project: previous,
            history: state.history.slice(0, -1),
            future: [state.project, ...state.future],
            selectedId: null,
            selectedIds: [],
          }
        : state;
    }),
  redo: () =>
    set((state) => {
      const next = state.future[0];
      return next
        ? {
            project: next,
            history: [...state.history, state.project],
            future: state.future.slice(1),
            selectedId: null,
            selectedIds: [],
          }
        : state;
    }),
}));
