import {
  closeSession,
  hasStandIns,
  insideSession,
  reachable,
  instanceSolids,
  openSession,
  syncSession,
  withoutStandIns,
  type ComponentSession,
} from "./component-session";
import {
  joinOpenGroup,
  copyGroups,
  GROUPABLE,
  groupIds,
  hiddenIds,
  selectedGroups,
  setHidden,
  tidyOrganisation,
  ungroup,
  unitOf,
  withUnits,
} from "./organise";
import { bake, translation, withRecipe } from "./solid-ops";
import { edgeIdentity, type EdgePreview } from "./solid-edit";
import { evaluatedGeometryCache } from "./evaluated-geometry";
import { planWallEdit, type WallEdit } from "./wall-edit";
import { create } from "zustand";
import { editorEntityRegistry } from "./entity-registry";
import {
  previewComponentAuthoring,
  type ComponentAuthoringOperation,
} from "./component-authoring";
import {
  constrainOpenings,
  detectRooms,
  roomsMatchDetection,
} from "./geometry";
import {
  applyPointCloudIcpPreview,
  type PointCloudIcpPreview,
} from "./point-cloud";
import {
  pointCloudSourceSha256,
  type PointCloudCrsPreview,
} from "./point-cloud-crs";
import { sha256Canonical } from "./crs-sidecar";
import type {
  AlignedDimension,
  Beam,
  Column,
  ComponentDefinition,
  ComponentInstance,
  DirectSolid,
  DrawingSheet,
  EditorTool,
  SheetView,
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
  TerrainPoint,
  RoadCorridor,
  Vec3,
  VisualizationCamera,
  VisualizationEnvironment,
  VisualizationRenderProfile,
  Wall,
} from "./model";
import {
  hashGeometryRecipe,
  normalizeProject,
  synchronizeExtrusionGeometry,
} from "./model";
import {
  finalizeProjectChange,
  nextProjectRevision,
  prepareProjectDocument,
} from "./project-document";
import {
  applyModelTransaction,
  type ModelCommand,
  type ModelTransaction,
  type TransactionResult,
} from "./model-command";
import { createInitialProject } from "./initial-project";
import { transitionIssue, type CollaborationRole } from "./collaboration";
import {
  addTerrainPoint,
  flattenTerrainRegion,
  gradeTerrainCorridor,
  removeTerrainPoint,
  updateTerrainPoint,
  type TerrainEditResult,
  type TerrainFalloff,
} from "./terrain";
import {
  applyRoadGradingPreview,
  previewRoadGrading,
  validateRoadCorridor,
  type RoadGradingPreview,
} from "./road-corridor";
import { openingSlide } from "./move-tool";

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
  if (solid.geometry.recipe.kind === "extrusion")
    return synchronizeExtrusionGeometry(moved);
  // Translation is applied last, so repeated moves merge instead of nesting
  // toward the geometry kernel's recipe depth limit.
  const source = solid.geometry.recipe;
  const recipe: GeometryRecipe =
    source.kind === "transform"
      ? {
          ...structuredClone(source),
          translation: translated(source.translation, delta),
        }
      : {
          kind: "transform",
          source: structuredClone(source),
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
  selectMany: (ids: string[], additive?: boolean) => void;
  /** The group opened for editing; clicks inside it pick single objects. */
  openGroup: string | null;
  setOpenGroup: (id: string | null) => void;
  groupSelection: () => void;
  ungroupSelection: () => void;
  /** Hides the selection, or shows it again if all of it is hidden. */
  hideSelection: () => void;
  /** Hides everything that is not selected. */
  isolateSelection: () => void;
  showAll: () => void;
  /** The material the Paint tool applies. */
  paint: string;
  setPaint: (material: string) => void;
  /** Runs one undoable edit; returning null leaves the project alone. */
  applyEdit: (change: (project: Project) => ProjectEdit | null) => boolean;
  /** The component opened for editing, or null. */
  component: ComponentSession | null;
  openComponent: (instanceId: string) => boolean;
  closeComponent: () => void;
  /** The ready-made model waiting to be placed. */
  placing: ComponentDefinition | null;
  startPlacing: (definition: ComponentDefinition) => void;
  /** Changes whenever another project is opened, even the same one again. */
  documentId: number;
  replaceProject: (project: Project) => void;
  replaceProjectUndoable: (project: Project) => void;
  setActiveLevel: (id: string) => void;
  updateVisualizationCamera: (
    id: string,
    patch: Partial<
      Pick<VisualizationCamera, "position" | "target" | "fieldOfView">
    >,
  ) => void;
  updateVisualizationEnvironment: (
    patch: Partial<VisualizationEnvironment>,
  ) => void;
  updateRenderProfile: (
    id: VisualizationRenderProfile["id"],
    patch: Partial<Omit<VisualizationRenderProfile, "id">>,
  ) => void;
  createLevel: () => void;
  duplicateLevel: (id: string) => void;
  updateLevel: (
    id: string,
    patch: Partial<Pick<Level, "name" | "elevation">>,
  ) => void;
  deleteLevel: (id: string) => void;
  editSolid: (expected: Project, preview: EdgePreview) => void;
  editWall: (expected: Project, edit: WallEdit) => void;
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
  updateSite: (
    patch: Partial<NonNullable<Project["site"]>["location"]>,
  ) => void;
  updateGeoreference: (
    georeference: NonNullable<Project["site"]>["georeference"],
  ) => void;
  updateSiteAnalysisInstant: (analysisInstant: string) => void;
  updateClimateSummary: (
    climateSummary: NonNullable<Project["site"]>["climateSummary"] | undefined,
  ) => void;
  replaceTerrainPoints: (
    points: NonNullable<Project["site"]>["terrainPoints"],
  ) => void;
  addTerrainPoint: (point: TerrainPoint) => TerrainEditResult;
  updateTerrainPoint: (id: string, position: Vec3) => TerrainEditResult;
  removeTerrainPoint: (id: string) => TerrainEditResult;
  flattenTerrainRegion: (
    center: [number, number],
    radius: number,
    targetElevation: number,
    falloff?: TerrainFalloff,
    minimumAffected?: number,
  ) => TerrainEditResult;
  gradeTerrainCorridor: (
    start: [number, number],
    end: [number, number],
    startElevation: number,
    endElevation: number,
    width: number,
    minimumAffected?: number,
  ) => TerrainEditResult;
  createRoad: (road: RoadCorridor) => void;
  updateRoad: (id: string, road: RoadCorridor) => void;
  removeRoad: (id: string) => void;
  previewRoadGrading: (id: string) => RoadGradingPreview;
  applyRoadGrading: (preview: RoadGradingPreview) => void;
  applyCoordinationIssueImport: (issues: Project["coordinationIssues"]) => void;
  addIdsValidationRun: (run: Project["idsValidationRuns"][number]) => void;
  addPointCloudDataset: (
    dataset: Project["pointCloudDatasets"][number],
  ) => void;
  updatePointCloudDataset: (
    id: string,
    patch: Partial<
      Pick<
        Project["pointCloudDatasets"][number],
        "visible" | "translation" | "registration"
      >
    >,
  ) => void;
  applyPointCloudIcp: (preview: PointCloudIcpPreview) => void;
  applyPointCloudCrsPreview: (preview: PointCloudCrsPreview) => Promise<void>;
  removePointCloudDataset: (id: string) => void;
  addFederatedModel: (reference: Project["federatedModels"][number]) => void;
  updateFederatedModel: (
    id: string,
    patch: Partial<
      Pick<
        Project["federatedModels"][number],
        | "translation"
        | "rotationY"
        | "visible"
        | "content"
        | "sourceChecksum"
        | "reloadedAt"
      >
    >,
  ) => void;
  removeFederatedModel: (id: string) => void;
  createCoordinationIssue: (
    issue: Project["coordinationIssues"][number],
  ) => void;
  updateCoordinationIssue: (
    id: string,
    patch: Partial<
      Pick<
        Project["coordinationIssues"][number],
        "status" | "priority" | "assignedTo"
      >
    >,
  ) => void;
  transitionCoordinationIssue: (
    id: string,
    status: Project["coordinationIssues"][number]["status"],
    role: CollaborationRole,
    actor: string,
  ) => boolean;
  addCoordinationComment: (id: string, author: string, text: string) => void;
  updatePublishing: (publishing: Project["publishing"]) => void;
  updateSheet: (
    id: string,
    patch: Partial<
      Pick<DrawingSheet, "name" | "number" | "revision" | "revisions">
    >,
  ) => void;
  updateSheetView: (
    sheetId: string,
    viewId: string,
    patch: Partial<
      Pick<
        SheetView,
        "scale" | "position" | "size" | "cropCenter" | "locked" | "displayStyle"
      >
    >,
  ) => void;
  addSheetView: (
    sheetId: string,
    kind: "plan" | "section" | "schedule",
  ) => void;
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
  copySelection: (delta: Vec3) => void;
  createComponentFromSelection: () => void;
  duplicateComponentInstance: (id: string) => void;
  explodeComponentInstance: (id: string) => void;
  transformComponentInstances: (
    ids: string[],
    patch: Partial<Pick<ComponentInstance, "position" | "rotation" | "scale">>,
  ) => void;
  authorComponent: (
    operation: ComponentAuthoringOperation,
  ) =>
    { ok: true; affectedInstanceIds: string[] } | { ok: false; error: string };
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
export type ProjectEdit = { project: Project; selectedIds?: string[] };
function normalized(
  project: Project,
  previousRooms = project.rooms,
  previousWalls = project.walls,
): Project {
  project = normalizeProject(project);
  const openings = constrainOpenings(project.walls, project.openings);
  const rooms = project.levels.flatMap((level) => {
    const walls = project.walls.filter((wall) => wall.levelId === level.id);
    const previousLevelRooms = previousRooms.filter(
      (room) => room.levelId === level.id,
    );
    const detected = detectRooms(walls, previousLevelRooms);
    const previousDetected = detectRooms(
      previousWalls.filter((wall) => wall.levelId === level.id),
    );
    const keepAuthored =
      previousLevelRooms.length > 0 &&
      !roomsMatchDetection(previousLevelRooms, previousDetected) &&
      !roomsMatchDetection(previousLevelRooms, detected);
    return (keepAuthored ? previousLevelRooms : detected).map((room) => ({
      ...room,
      id:
        previousRooms.find(
          (item) => item.levelId === level.id && item.id === room.id,
        )?.id ?? `room-${level.id}-${room.signature}`,
      levelId: level.id,
    }));
  });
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
  return tidyOrganisation({
    ...project,
    level:
      project.levels.find((item) => item.id === project.activeLevelId) ??
      project.levels[0],
    openings,
    rooms,
    roomTags,
    updatedAt: now(),
  });
}
const applyEditorCommand = (project: Project, command: ModelCommand) =>
  applyModelTransaction(project, {
    schemaVersion: 1,
    source: "user",
    commands: [command],
  });
const commit = (
  state: EditorState,
  project: Project,
  clock: () => number = Date.now,
) => ({
  project: finalizeProjectChange(
    state.project,
    normalized(
      state.component
        ? syncSession(project, state.component)
        : joinOpenGroup(project, state.project, state.openGroup),
      state.project.rooms,
      state.project.walls,
    ),
    clock,
  ),
  history: [...state.history, state.project].slice(-50),
  future: [],
});
/** A past state, which may lie before or after a component was open. */
const restored = (state: EditorState, target: Project) => {
  const open = state.component && hasStandIns(target);
  return {
    project: finalizeProjectChange(
      state.project,
      open ? target : withoutStandIns(target),
    ),
    component: open ? state.component : null,
  };
};
const withTerrainPoints = (
  project: Project,
  terrainPoints: TerrainPoint[],
): Project => ({
  ...project,
  site: {
    ...(project.site ?? {
      location: {
        latitude: 0,
        longitude: 0,
        elevation: 0,
        trueNorth: 0,
        timeZone: "UTC",
      },
      terrainPoints: [],
    }),
    terrainPoints,
  },
});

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
export const newWall = (project: Project, start: Vec3, end: Vec3): Wall => ({
  id: crypto.randomUUID(),
  name: `Wall ${project.walls.length + 1}`,
  start,
  end,
  height: 3,
  thickness: 0.2,
  material: "plaster",
  levelId: project.activeLevelId,
});
export function removeIds(project: Project, ids: Set<string>) {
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
export function moveIds(project: Project, ids: Set<string>, delta: Vec3) {
  // Walls, slabs, stairs, grids and notes belong to a level and never leave it.
  const flat: Vec3 = [delta[0], 0, delta[2]];
  return {
    ...project,
    walls: project.walls.map((item) =>
      ids.has(item.id)
        ? {
            ...item,
            start: translated(item.start, flat),
            end: translated(item.end, flat),
          }
        : item,
    ),
    slabs: project.slabs.map((item) =>
      ids.has(item.id)
        ? {
            ...item,
            start: translated(item.start, flat),
            end: translated(item.end, flat),
          }
        : item,
    ),
    roofs: project.roofs.map((item) =>
      ids.has(item.id)
        ? {
            ...item,
            start: translated(item.start, flat),
            end: translated(item.end, flat),
            baseElevation: item.baseElevation + delta[1],
          }
        : item,
    ),
    stairs: project.stairs.map((item) =>
      ids.has(item.id)
        ? {
            ...item,
            start: translated(item.start, flat),
            end: translated(item.end, flat),
          }
        : item,
    ),
    openings: project.openings.map((item) =>
      ids.has(item.id) && !ids.has(item.hostWallId)
        ? {
            ...item,
            offset:
              item.offset + openingSlide(project, item.id, delta).distance,
          }
        : item,
    ),
    grids: project.grids.map((item) =>
      ids.has(item.id)
        ? {
            ...item,
            start: translated(item.start, flat),
            end: translated(item.end, flat),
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
            start: translated(item.start, flat),
            end: translated(item.end, flat),
            elevation: item.elevation + delta[1],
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
            start: translated(item.start, flat),
            end: translated(item.end, flat),
          }
        : item,
    ),
    annotations: project.annotations.map((item) =>
      ids.has(item.id)
        ? { ...item, position: translated(item.position, flat) }
        : item,
    ),
    roomTags: project.roomTags.map((item) =>
      ids.has(item.id)
        ? { ...item, position: translated(item.position, flat) }
        : item,
    ),
    sectionCallouts: project.sectionCallouts.map((item) =>
      ids.has(item.id)
        ? {
            ...item,
            start: translated(item.start, flat),
            end: translated(item.end, flat),
          }
        : item,
    ),
  };
}
function duplicateIds(
  project: Project,
  ids: Set<string>,
  delta: Vec3 = [0.5, 0, 0.5],
) {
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
  const collections = {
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
  };
  // Copies were appended in the order of their originals.
  const copies = new Map(
    GROUPABLE.flatMap((key) => {
      const originals = (project[key] as { id: string }[]).filter((item) =>
        ids.has(item.id),
      );
      const added = (collections[key] as { id: string }[]).slice(
        project[key].length,
      );
      return originals.map((item, at): [string, string] => [
        item.id,
        added[at].id,
      ]);
    }),
  );
  return {
    project: {
      ...copyGroups(project, copies),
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

/** Copies objects by a distance, with the doors and windows of copied walls. */
export function copyIds(project: Project, ids: Set<string>, delta: Vec3) {
  const openings = project.openings.filter(
    (item) => ids.has(item.id) && !ids.has(item.hostWallId),
  );
  const openingIds = new Set(project.openings.map((item) => item.id));
  const placed = duplicateIds(
    project,
    new Set([...ids].filter((id) => !openingIds.has(id))),
    [0, 0, 0],
  );
  const moved = moveIds(placed.project, new Set(placed.created), delta);
  const newWalls = moved.walls.slice(project.walls.length);
  const hosted = project.walls
    .filter((wall) => ids.has(wall.id))
    .flatMap((wall, index) =>
      project.openings
        .filter((item) => item.hostWallId === wall.id)
        .map((item) => ({
          ...item,
          id: crypto.randomUUID(),
          name: `${item.name} copy`,
          hostWallId: newWalls[index].id,
        })),
    );
  const slid = openings.map((item) => ({
    ...item,
    id: crypto.randomUUID(),
    name: `${item.name} copy`,
    offset: item.offset + openingSlide(project, item.id, delta).distance,
  }));
  const next = constrainOpenings(moved.walls, [
    ...project.openings,
    ...hosted,
    ...slid,
  ]);
  const kept = new Set(next.map((item) => item.id));
  return {
    project: { ...moved, openings: next },
    created: [
      ...placed.created,
      ...slid.filter((item) => kept.has(item.id)).map((item) => item.id),
    ],
  };
}

export const useEditorStore = create<EditorState>((set, get) => ({
  project: createInitialProject(),
  selectedId: null,
  selectedIds: [],
  activeTool: "select",
  history: [],
  future: [],
  component: null,
  placing: null,
  openGroup: null,
  paint: "brick",
  setPaint: (paint) => set({ paint }),
  setTool: (activeTool) => set({ activeTool }),
  startPlacing: (placing) => set({ placing, activeTool: "place" }),
  openComponent: (instanceId) => {
    const state = get();
    const opened = openSession(
      state.component
        ? closeSession(state.project, state.component)
        : state.project,
      instanceId,
    );
    if (!opened) return false;
    set({
      project: opened.project,
      component: opened.session,
      openGroup: null,
      activeTool: "select",
      selectedId: null,
      selectedIds: [],
    });
    return true;
  },
  closeComponent: () =>
    set((state) => {
      if (!state.component) return state;
      const { instanceId } = state.component;
      const project = closeSession(state.project, state.component);
      const kept = project.componentInstances.some(
        (item) => item.id === instanceId,
      );
      return {
        project,
        component: null,
        selectedId: kept ? instanceId : null,
        selectedIds: kept ? [instanceId] : [],
      };
    }),
  applyEdit: (change) => {
    let applied = false;
    set((state) => {
      const edit = change(state.project);
      if (!edit) return state;
      applied = true;
      const selectedIds = edit.selectedIds ?? state.selectedIds;
      return {
        ...commit(state, edit.project),
        selectedIds,
        selectedId: selectedIds[selectedIds.length - 1] ?? null,
      };
    });
    return applied;
  },
  select: (id, additive = false) =>
    set((state) => {
      if (!id) return { selectedId: null, selectedIds: [] };
      if (!insideSession(state.component, state.project, id)) return state;
      // Choosing something outside an open group closes the group.
      const openGroup = reachable(state)(id) ? state.openGroup : null;
      const { ids } = unitOf(state.project, id, openGroup);
      if (!additive) return { selectedId: id, selectedIds: ids, openGroup };
      const exists = ids.every((item) => state.selectedIds.includes(item));
      const others = state.selectedIds.filter((item) => !ids.includes(item));
      const selectedIds = exists ? others : [...others, ...ids];
      return {
        openGroup,
        selectedIds,
        selectedId: selectedIds[selectedIds.length - 1] ?? null,
      };
    }),
  selectMany: (ids, additive = false) =>
    set((state) => {
      const openGroup = ids.every(reachable(state)) ? state.openGroup : null;
      const found = withUnits(state.project, ids, openGroup).filter((id) =>
        insideSession(state.component, state.project, id),
      );
      const selectedIds = [
        ...new Set(additive ? [...state.selectedIds, ...found] : found),
      ];
      return {
        openGroup,
        selectedIds,
        selectedId: selectedIds[selectedIds.length - 1] ?? null,
      };
    }),
  setOpenGroup: (openGroup) =>
    set({ openGroup, selectedId: null, selectedIds: [] }),
  groupSelection: () =>
    set((state) => {
      if (state.component) return state;
      const project = groupIds(
        state.project,
        state.selectedIds,
        state.openGroup,
      );
      return project ? commit(state, project) : state;
    }),
  ungroupSelection: () =>
    set((state) => {
      const groups = selectedGroups(
        state.project,
        state.selectedIds,
        state.openGroup,
      );
      return groups.length
        ? commit(
            state,
            ungroup(state.project, new Set(groups.map(({ id }) => id))),
          )
        : state;
    }),
  hideSelection: () =>
    set((state) => {
      const { selectedIds } = state;
      if (!selectedIds.length) return state;
      const hidden = state.project.authoring.hiddenIds ?? [];
      if (selectedIds.every((id) => hidden.includes(id)))
        return commit(
          state,
          setHidden(
            state.project,
            hidden.filter((id) => !selectedIds.includes(id)),
          ),
        );
      return {
        ...commit(state, setHidden(state.project, [...hidden, ...selectedIds])),
        selectedId: null,
        selectedIds: [],
      };
    }),
  isolateSelection: () =>
    set((state) => {
      if (!state.selectedIds.length) return state;
      const shown = new Set(state.selectedIds);
      // Doors and windows stay with their wall, and the wall with them.
      for (const opening of state.project.openings) {
        if (shown.has(opening.id)) shown.add(opening.hostWallId);
        else if (state.selectedIds.includes(opening.hostWallId))
          shown.add(opening.id);
      }
      return commit(
        state,
        setHidden(
          state.project,
          editorEntityRegistry(state.project).ids.filter(
            (id) => !shown.has(id),
          ),
        ),
      );
    }),
  showAll: () =>
    set((state) =>
      state.project.authoring.hiddenIds?.length
        ? commit(state, setHidden(state.project, []))
        : state,
    ),
  selectAll: () =>
    set((state) => {
      const hidden = hiddenIds(state.project);
      const reach = reachable(state);
      const selectedIds = editorEntityRegistry(state.project).ids.filter(
        (id) => !hidden.has(id) && reach(id),
      );
      return {
        selectedIds,
        selectedId: selectedIds[selectedIds.length - 1] ?? null,
      };
    }),
  documentId: 0,
  replaceProject: (project) => {
    const restored = prepareProjectDocument(project);
    set({
      documentId: get().documentId + 1,
      component: null,
      openGroup: null,
      project: normalized(restored, restored.rooms, restored.walls),
      selectedId: null,
      selectedIds: [],
      history: [],
      future: [],
    });
  },
  replaceProjectUndoable: (project) =>
    set((state) => {
      const restored = prepareProjectDocument(project);
      return {
        ...commit(state, normalized(restored, restored.rooms, restored.walls)),
        selectedId: null,
        selectedIds: [],
      };
    }),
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
  updateVisualizationCamera: (id, patch) =>
    set((state) => {
      const camera = state.project.visualization.cameras.find(
        (item) => item.id === id,
      );
      if (!camera) return state;
      const updated = { ...camera, ...patch };
      if (JSON.stringify(updated) === JSON.stringify(camera)) return state;
      return commit(state, {
        ...state.project,
        visualization: {
          ...state.project.visualization,
          cameras: state.project.visualization.cameras.map((item) =>
            item.id === id ? updated : item,
          ),
        },
      });
    }),
  updateVisualizationEnvironment: (patch) =>
    set((state) =>
      commit(state, {
        ...state.project,
        visualization: {
          ...state.project.visualization,
          environment: {
            ...state.project.visualization.environment,
            ...patch,
          },
        },
      }),
    ),
  updateRenderProfile: (id, patch) =>
    set((state) =>
      commit(state, {
        ...state.project,
        visualization: {
          ...state.project.visualization,
          renderProfiles: state.project.visualization.renderProfiles.map(
            (profile) =>
              profile.id === id ? { ...profile, ...patch } : profile,
          ),
        },
      }),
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
      const directSolids = state.project.directSolids
        .filter((item) => item.levelId === id)
        .map((item) => {
          const nextId = crypto.randomUUID();
          if (item.geometry.recipe.kind === "extrusion")
            return synchronizeExtrusionGeometry(
              {
                ...item,
                geometry: undefined,
                id: nextId,
                name: `${item.name} copy`,
                levelId: level.id,
              },
              nextId,
            );
          return {
            ...item,
            id: nextId,
            name: `${item.name} copy`,
            levelId: level.id,
            geometry: { ...item.geometry, bodyId: nextId, revision: 1 },
          };
        });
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
          directSolids: [...state.project.directSolids, ...directSolids],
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
  editSolid: (expected, { solid, edit, mesh }) =>
    set((state) => {
      if (
        state.project !== expected ||
        !expected.directSolids.includes(solid) ||
        state.selectedIds.length !== 1 ||
        state.selectedIds[0] !== solid.id
      )
        throw Error("Selection or project changed. Preview the solid again.");
      const geometry = edgeIdentity(solid, edit);
      if (
        mesh.bodyId !== geometry.bodyId ||
        mesh.recipeHash !== geometry.recipeHash
      )
        throw Error("Preview is stale.");
      const next = commit(state, {
        ...expected,
        directSolids: expected.directSolids.map((item) =>
          item === solid ? { ...solid, geometry } : item,
        ),
      });
      evaluatedGeometryCache.adopt(mesh);
      return next;
    }),
  editWall: (expected, edit) =>
    set((state) => {
      if (state.project !== expected)
        throw Error("Project changed. Review the wall again.");
      const { walls, openings, preview } = planWallEdit(expected, edit);
      const next = commit(state, { ...expected, walls, openings });
      // Normalization must never silently remove or resize a hosted element.
      if (
        next.project.openings.length !== openings.length ||
        next.project.openings.some((item, index) => {
          const before = openings[index];
          return (
            item.id !== before.id ||
            item.hostWallId !== before.hostWallId ||
            Math.abs(item.offset - before.offset) > 1e-7 ||
            item.width !== before.width ||
            item.height !== before.height ||
            item.sillHeight !== before.sillHeight
          );
        })
      )
        throw Error("This edit would change or remove an opening.");
      return {
        ...next,
        selectedId: preview[0].id,
        selectedIds: [preview[0].id],
      };
    }),
  createWall: (start, end) =>
    set((state) => {
      if (Math.hypot(end[0] - start[0], end[2] - start[2]) < 0.25) return state;
      const wall = newWall(state.project, start, end);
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
      const id = crypto.randomUUID();
      const result = applyEditorCommand(state.project, {
        schemaVersion: 1,
        type: "create_direct_solid",
        id,
        profile: points,
        height: 0.2,
        material: "concrete",
        levelId: state.project.activeLevelId,
      });
      if (!result.ok) return state;
      return {
        ...commit(state, result.project),
        selectedId: id,
        selectedIds: [id],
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
      const source = editorEntityRegistry(state.project).getAs(
        "directSolid",
        id,
      );
      if (!source) return state;
      const result = applyEditorCommand(state.project, {
        schemaVersion: 1,
        type: "edit_direct_solid",
        entityId: id,
        holes: [...source.holes, points],
      });
      if (!result.ok) return state;
      return {
        ...commit(state, result.project),
        selectedId: id,
        selectedIds: [id],
      };
    }),
  updateDirectSolidHole: (id, holeIndex, points) =>
    set((state) => {
      const source = editorEntityRegistry(state.project).getAs(
        "directSolid",
        id,
      );
      if (!source || !source.holes[holeIndex]) return state;
      const holes = source.holes.map((hole, index) =>
        index === holeIndex ? points : hole,
      );
      if (JSON.stringify(holes) === JSON.stringify(source.holes)) return state;
      const result = applyEditorCommand(state.project, {
        schemaVersion: 1,
        type: "edit_direct_solid",
        entityId: id,
        holes,
      });
      if (!result.ok) return state;
      return {
        ...commit(state, result.project),
        selectedId: id,
        selectedIds: [id],
      };
    }),
  deleteDirectSolidHole: (id, holeIndex) =>
    set((state) => {
      const source = editorEntityRegistry(state.project).getAs(
        "directSolid",
        id,
      );
      if (!source || !source.holes[holeIndex]) return state;
      const result = applyEditorCommand(state.project, {
        schemaVersion: 1,
        type: "edit_direct_solid",
        entityId: id,
        holes: source.holes.filter((_, index) => index !== holeIndex),
      });
      if (!result.ok) return state;
      return {
        ...commit(state, result.project),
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
      if (JSON.stringify(holes) === JSON.stringify(source.holes)) return state;
      const result = applyEditorCommand(state.project, {
        schemaVersion: 1,
        type: "edit_component_solid",
        definitionId,
        solidId,
        holes,
      });
      if (!result.ok) return state;
      return {
        ...commit(state, result.project),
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
      const result = applyEditorCommand(state.project, {
        schemaVersion: 1,
        type: "edit_component_solid",
        definitionId,
        solidId,
        holes: source.holes.filter((_, index) => index !== holeIndex),
      });
      if (!result.ok) return state;
      return {
        ...commit(state, result.project),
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
  updateSite: (patch) =>
    set((state) =>
      commit(state, {
        ...state.project,
        site: {
          ...(state.project.site ?? {
            location: {
              latitude: 0,
              longitude: 0,
              elevation: 0,
              trueNorth: 0,
              timeZone: "UTC",
            },
            terrainPoints: [],
          }),
          location: {
            ...(state.project.site?.location ?? {
              latitude: 0,
              longitude: 0,
              elevation: 0,
              trueNorth: 0,
              timeZone: "UTC",
            }),
            ...patch,
          },
        },
      }),
    ),
  updateGeoreference: (georeference) =>
    set((state) =>
      commit(state, {
        ...state.project,
        site: {
          ...(state.project.site ?? {
            location: {
              latitude: 0,
              longitude: 0,
              elevation: 0,
              trueNorth: 0,
              timeZone: "UTC",
            },
            terrainPoints: [],
          }),
          georeference,
        },
      }),
    ),
  updateSiteAnalysisInstant: (analysisInstant) =>
    set((state) =>
      commit(state, {
        ...state.project,
        site: {
          ...(state.project.site ?? {
            location: {
              latitude: 0,
              longitude: 0,
              elevation: 0,
              trueNorth: 0,
              timeZone: "UTC",
            },
            terrainPoints: [],
          }),
          analysisInstant,
        },
      }),
    ),
  applyCoordinationIssueImport: (issues) =>
    set((state) =>
      commit(state, {
        ...state.project,
        coordinationIssues: structuredClone(issues),
      }),
    ),
  addIdsValidationRun: (run) =>
    set((state) =>
      state.project.idsValidationRuns.some(({ id }) => id === run.id)
        ? state
        : commit(state, {
            ...state.project,
            idsValidationRuns: [...state.project.idsValidationRuns, run],
          }),
    ),
  replaceTerrainPoints: (points) =>
    set((state) =>
      commit(state, withTerrainPoints(state.project, structuredClone(points))),
    ),
  addTerrainPoint: (point) => {
    const current = get();
    const result = addTerrainPoint(
      current.project.site?.terrainPoints ?? [],
      point,
    );
    set((state) =>
      commit(state, withTerrainPoints(state.project, result.points)),
    );
    return result;
  },
  updateTerrainPoint: (id, position) => {
    const current = get();
    const result = updateTerrainPoint(
      current.project.site?.terrainPoints ?? [],
      id,
      position,
    );
    set((state) =>
      commit(state, withTerrainPoints(state.project, result.points)),
    );
    return result;
  },
  removeTerrainPoint: (id) => {
    const current = get();
    const result = removeTerrainPoint(
      current.project.site?.terrainPoints ?? [],
      id,
    );
    set((state) =>
      commit(state, withTerrainPoints(state.project, result.points)),
    );
    return result;
  },
  flattenTerrainRegion: (
    center,
    radius,
    elevation,
    falloff,
    minimumAffected,
  ) => {
    const current = get();
    const result = flattenTerrainRegion(
      current.project.site?.terrainPoints ?? [],
      center,
      radius,
      elevation,
      falloff,
      minimumAffected,
    );
    set((state) =>
      commit(state, withTerrainPoints(state.project, result.points)),
    );
    return result;
  },
  gradeTerrainCorridor: (
    start,
    end,
    startElevation,
    endElevation,
    width,
    minimumAffected,
  ) => {
    const current = get();
    const result = gradeTerrainCorridor(
      current.project.site?.terrainPoints ?? [],
      start,
      end,
      startElevation,
      endElevation,
      width,
      minimumAffected,
    );
    set((state) =>
      commit(state, withTerrainPoints(state.project, result.points)),
    );
    return result;
  },
  createRoad: (road) => {
    if (validateRoadCorridor(road).length)
      throw new Error(validateRoadCorridor(road).join("; "));
    const copy = structuredClone(road);
    set((state) => {
      if (state.project.roads.some(({ id }) => id === copy.id))
        throw new Error(`Road ID already exists: ${copy.id}`);
      return commit(state, {
        ...state.project,
        roads: [...state.project.roads, copy],
      });
    });
  },
  updateRoad: (id, road) => {
    if (id !== road.id) throw new Error("Road ID is immutable");
    if (validateRoadCorridor(road).length)
      throw new Error(validateRoadCorridor(road).join("; "));
    const copy = structuredClone(road);
    set((state) => {
      if (!state.project.roads.some((item) => item.id === id))
        throw new Error(`Road not found: ${id}`);
      return commit(state, {
        ...state.project,
        roads: state.project.roads.map((item) =>
          item.id === id ? copy : item,
        ),
      });
    });
  },
  removeRoad: (id) =>
    set((state) => {
      if (!state.project.roads.some((road) => road.id === id))
        throw new Error(`Road not found: ${id}`);
      return commit(state, {
        ...state.project,
        roads: state.project.roads.filter((road) => road.id !== id),
      });
    }),
  previewRoadGrading: (id) => {
    const state = get(),
      road = state.project.roads.find((item) => item.id === id);
    if (!road) throw new Error(`Road not found: ${id}`);
    return previewRoadGrading(
      road,
      state.project.site?.terrainPoints ?? [],
      state.project.updatedAt,
    );
  },
  applyRoadGrading: (preview) =>
    set((state) => {
      const road = state.project.roads.find(
        (item) => item.id === preview.roadId,
      );
      if (!road) throw new Error(`Road not found: ${preview.roadId}`);
      const terrain = state.project.site?.terrainPoints ?? [];
      return commit(
        state,
        withTerrainPoints(
          state.project,
          applyRoadGradingPreview(
            state.project.updatedAt,
            road,
            terrain,
            preview,
          ),
        ),
      );
    }),
  addPointCloudDataset: (dataset) =>
    set((state) =>
      state.project.pointCloudDatasets.some(({ id }) => id === dataset.id)
        ? state
        : commit(state, {
            ...state.project,
            pointCloudDatasets: [...state.project.pointCloudDatasets, dataset],
          }),
    ),
  updatePointCloudDataset: (id, patch) =>
    set((state) =>
      commit(state, {
        ...state.project,
        pointCloudDatasets: state.project.pointCloudDatasets.map((dataset) =>
          dataset.id === id ? { ...dataset, ...patch } : dataset,
        ),
      }),
    ),
  applyPointCloudIcp: (preview) =>
    set((state) => {
      const source = state.project.pointCloudDatasets.find(
        ({ id }) => id === preview.sourceDatasetId,
      );
      const target = state.project.pointCloudDatasets.find(
        ({ id }) => id === preview.targetDatasetId,
      );
      if (!source || !target)
        throw new Error("ICP preview datasets are no longer available");
      const applied = applyPointCloudIcpPreview(source, target, preview);
      return commit(state, {
        ...state.project,
        pointCloudDatasets: state.project.pointCloudDatasets.map((dataset) =>
          dataset.id === source.id ? applied : dataset,
        ),
      });
    }),
  applyPointCloudCrsPreview: async (preview) => {
    const before = get();
    const dataset = before.project.pointCloudDatasets.find(
      ({ id }) => id === preview.datasetId,
    );
    if (!dataset) throw new Error("CRS preview dataset is no longer available");
    if (
      preview.schemaVersion !== 1 ||
      preview.sourceSha256 !== (await pointCloudSourceSha256(dataset))
    )
      throw new Error("CRS preview is stale; the source dataset changed");
    if (
      preview.pointCount !== dataset.pointCount ||
      preview.positions.length !== dataset.pointCount * 3 ||
      preview.outputSha256 !== (await sha256Canonical(preview.positions))
    )
      throw new Error("CRS preview output binding is invalid");
    const minimum = preview.positions.slice(0, 3) as [number, number, number];
    const maximum = [...minimum] as [number, number, number];
    if (!minimum.every(Number.isFinite))
      throw new Error("CRS preview contains non-finite coordinates");
    for (let index = 3; index < preview.positions.length; index += 3)
      for (let axis = 0; axis < 3; axis += 1) {
        const value = preview.positions[index + axis];
        if (!Number.isFinite(value))
          throw new Error("CRS preview contains non-finite coordinates");
        minimum[axis] = Math.min(minimum[axis], value);
        maximum[axis] = Math.max(maximum[axis], value);
      }
    set((state) => {
      const current = state.project.pointCloudDatasets.find(
        ({ id }) => id === preview.datasetId,
      );
      if (!current || current !== dataset)
        throw new Error("CRS preview is stale; the source dataset changed");
      return commit(state, {
        ...state.project,
        pointCloudDatasets: state.project.pointCloudDatasets.map((item) =>
          item.id === preview.datasetId
            ? {
                ...item,
                positions: preview.positions,
                bounds: { minimum, maximum },
                coordinateReferenceSystem: preview.targetCrs,
                crsAdapterProvenance: preview.provenance,
              }
            : item,
        ),
      });
    });
  },
  removePointCloudDataset: (id) =>
    set((state) =>
      commit(state, {
        ...state.project,
        pointCloudDatasets: state.project.pointCloudDatasets.filter(
          (dataset) => dataset.id !== id,
        ),
      }),
    ),
  updateClimateSummary: (climateSummary) =>
    set((state) =>
      commit(state, {
        ...state.project,
        site: {
          ...(state.project.site ?? {
            location: {
              latitude: 0,
              longitude: 0,
              elevation: 0,
              trueNorth: 0,
              timeZone: "UTC",
            },
            terrainPoints: [],
          }),
          climateSummary,
        },
      }),
    ),
  addFederatedModel: (reference) =>
    set((state) =>
      commit(state, {
        ...state.project,
        federatedModels: [...state.project.federatedModels, reference],
      }),
    ),
  updateFederatedModel: (id, patch) =>
    set((state) =>
      commit(state, {
        ...state.project,
        federatedModels: state.project.federatedModels.map((reference) =>
          reference.id === id ? { ...reference, ...patch } : reference,
        ),
      }),
    ),
  removeFederatedModel: (id) =>
    set((state) =>
      commit(state, {
        ...state.project,
        federatedModels: state.project.federatedModels.filter(
          (reference) => reference.id !== id,
        ),
      }),
    ),
  createCoordinationIssue: (issue) =>
    set((state) =>
      state.project.coordinationIssues.some(({ id }) => id === issue.id)
        ? state
        : commit(state, {
            ...state.project,
            coordinationIssues: [
              ...state.project.coordinationIssues,
              {
                ...issue,
                revision: issue.revision ?? 0,
                events: issue.events ?? [],
              },
            ],
          }),
    ),
  updateCoordinationIssue: (id, patch) =>
    set((state) => {
      const { status: _status, ...metadata } = patch;
      if (
        !state.project.coordinationIssues.some((issue) => issue.id === id) ||
        !Object.keys(metadata).length
      )
        return state;
      return commit(state, {
        ...state.project,
        coordinationIssues: state.project.coordinationIssues.map((issue) =>
          issue.id === id
            ? { ...issue, ...metadata, updatedAt: new Date().toISOString() }
            : issue,
        ),
      });
    }),
  transitionCoordinationIssue: (id, status, role, actor) => {
    let accepted = false;
    set((state) => {
      const current = state.project.coordinationIssues.find(
        (issue) => issue.id === id,
      );
      if (!current) return state;
      const result = transitionIssue(current, status, role, actor);
      if (!result.ok) return state;
      accepted = true;
      return commit(state, {
        ...state.project,
        coordinationIssues: state.project.coordinationIssues.map((issue) =>
          issue.id === id ? result.issue : issue,
        ),
      });
    });
    return accepted;
  },
  addCoordinationComment: (id, author, text) =>
    set((state) =>
      commit(state, {
        ...state.project,
        coordinationIssues: state.project.coordinationIssues.map((issue) =>
          issue.id === id
            ? {
                ...issue,
                updatedAt: new Date().toISOString(),
                comments: [
                  ...issue.comments,
                  {
                    id: crypto.randomUUID(),
                    author,
                    text,
                    createdAt: new Date().toISOString(),
                  },
                ],
              }
            : issue,
        ),
      }),
    ),
  updatePublishing: (publishing) =>
    set((state) => commit(state, { ...state.project, publishing })),
  updateSheet: (id, patch) =>
    set((state) =>
      commit(state, {
        ...state.project,
        sheets: state.project.sheets.map((sheet) =>
          sheet.id === id ? { ...sheet, ...patch } : sheet,
        ),
      }),
    ),
  updateSheetView: (sheetId, viewId, patch) =>
    set((state) =>
      commit(state, {
        ...state.project,
        sheets: state.project.sheets.map((sheet) =>
          sheet.id === sheetId
            ? {
                ...sheet,
                views: sheet.views.map((view) =>
                  view.id === viewId ? { ...view, ...patch } : view,
                ),
              }
            : sheet,
        ),
      }),
    ),
  addSheetView: (sheetId, kind) =>
    set((state) => {
      const sheet = state.project.sheets.find((item) => item.id === sheetId);
      if (!sheet) return state;
      const placements: Array<[[number, number], [number, number]]> =
        kind === "schedule"
          ? [
              [
                [18, 20],
                [365, 210],
              ],
              [
                [18, 20],
                [180, 210],
              ],
              [
                [205, 20],
                [178, 210],
              ],
            ]
          : [
              [
                [15, 18],
                [185, 170],
              ],
              [
                [210, 18],
                [185, 170],
              ],
              [
                [15, 195],
                [220, 45],
              ],
              [
                [300, 20],
                [100, 210],
              ],
            ];
      const overlaps = (position: [number, number], size: [number, number]) =>
        sheet.views.some(
          (view) =>
            position[0] < view.position[0] + view.size[0] &&
            position[0] + size[0] > view.position[0] &&
            position[1] < view.position[1] + view.size[1] &&
            position[1] + size[1] > view.position[1],
        );
      const placement = placements.find(
        ([position, size]) => !overlaps(position, size),
      );
      if (!placement) return state;
      const [position, size] = placement;
      const callout = state.project.sectionCallouts.find(
        (item) => item.levelId === state.project.activeLevelId,
      );
      return commit(state, {
        ...state.project,
        sheets: state.project.sheets.map((item) =>
          item.id === sheetId
            ? {
                ...item,
                views: [
                  ...item.views,
                  {
                    id: crypto.randomUUID(),
                    name:
                      kind === "schedule"
                        ? "Project quantity takeoff"
                        : `${state.project.level.name} ${kind}`,
                    kind,
                    levelId: state.project.activeLevelId,
                    scale: 100,
                    position,
                    size,
                    ...(kind === "section"
                      ? {
                          ...(callout ? { sectionCalloutId: callout.id } : {}),
                          sectionX: 0,
                        }
                      : {}),
                    ...(kind === "schedule"
                      ? { scheduleScope: "project" as const }
                      : {}),
                  },
                ],
              }
            : item,
        ),
      });
    }),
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
      const directSolid = editorEntityRegistry(state.project).getAs(
        "directSolid",
        id,
      );
      if (
        directSolid &&
        "height" in patch &&
        directSolid.geometry.recipe.kind !== "extrusion"
      )
        return state;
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
        directSolids: state.project.directSolids.map((item) => {
          if (item.id !== id) return item;
          const updated = { ...item, ...patch } as DirectSolid;
          return "height" in patch && item.geometry.recipe.kind === "extrusion"
            ? synchronizeExtrusionGeometry(updated)
            : updated;
        }),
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
  copySelection: (delta) =>
    set((state) => {
      const result = copyIds(state.project, new Set(state.selectedIds), delta);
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
      const toOrigin = translation([-origin[0], -origin[1], -origin[2]]);
      const definition: ComponentDefinition = {
        id: crypto.randomUUID(),
        name: `Component ${state.project.componentDefinitions.length + 1}`,
        solids: solids.map(({ levelId: _level, ...solid }) =>
          withRecipe(solid, bake(solid.geometry.recipe, toOrigin)),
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
      const source = editorEntityRegistry(state.project).getAs(
        "componentInstance",
        id,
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
      const instance = editorEntityRegistry(state.project).getAs(
        "componentInstance",
        id,
      );
      const definition = state.project.componentDefinitions.find(
        (item) => item.id === instance?.definitionId,
      );
      if (!instance || !definition) return state;
      const solids = instanceSolids(state.project, instance).map((solid) => ({
        ...solid,
        name: `${solid.name} exploded`,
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
  authorComponent: (operation) => {
    let result:
      | { ok: true; affectedInstanceIds: string[] }
      | { ok: false; error: string } = { ok: false, error: "Authoring failed" };
    set((state) => {
      try {
        const preview = previewComponentAuthoring(state.project, operation);
        result = { ok: true, affectedInstanceIds: preview.affectedInstanceIds };
        return {
          ...commit(state, preview.project),
          selectedId: state.selectedId,
          selectedIds: state.selectedIds,
        };
      } catch (error) {
        result = {
          ok: false,
          error: error instanceof Error ? error.message : "Authoring failed",
        };
        return state;
      }
    });
    return result;
  },
  updateDirectSolidProfile: (id, points) =>
    set((state) => {
      const source = editorEntityRegistry(state.project).getAs(
        "directSolid",
        id,
      );
      if (!source) return state;
      if (JSON.stringify(points) === JSON.stringify(source.profile))
        return state;
      const result = applyEditorCommand(state.project, {
        schemaVersion: 1,
        type: "edit_direct_solid",
        entityId: id,
        profile: points,
      });
      if (!result.ok) return state;
      return {
        ...commit(state, result.project),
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
      if (JSON.stringify(points) === JSON.stringify(source.profile))
        return state;
      const result = applyEditorCommand(state.project, {
        schemaVersion: 1,
        type: "edit_component_solid",
        definitionId,
        solidId,
        profile: points,
      });
      if (!result.ok) return state;
      return {
        ...commit(state, result.project),
        selectedId: state.selectedId,
        selectedIds: state.selectedIds,
      };
    }),
  commitBooleanResult: (operandHashes, result) => {
    let committed = false;
    set((state) => {
      if (state.selectedIds.length !== 2) return state;
      const registry = editorEntityRegistry(state.project);
      const operands = state.selectedIds.map((id) =>
        registry.getAs("directSolid", id),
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
      let nextProject = outcome.project;
      if (transaction.source === "ai") {
        const appliedAt = nextProjectRevision(state.project.updatedAt);
        nextProject = {
          ...nextProject,
          aiAuditRecords: [
            ...nextProject.aiAuditRecords,
            {
              id: crypto.randomUUID(),
              label: transaction.label?.trim() || "AI model transaction",
              source: "ai",
              appliedAt,
              baseRevision: state.project.updatedAt,
              resultingRevision: appliedAt,
              commandTypes: transaction.commands.map((command) => command.type),
              affectedIds: outcome.affectedIds,
              ...(transaction.aiImageProvenance?.length
                ? { imageProvenance: transaction.aiImageProvenance }
                : {}),
            },
          ],
        };
      }
      return {
        ...commit(
          state,
          nextProject,
          transaction.source === "ai"
            ? () =>
                Date.parse(
                  nextProject.aiAuditRecords[
                    nextProject.aiAuditRecords.length - 1
                  ].resultingRevision,
                )
            : Date.now,
        ),
        selectedId: outcome.affectedIds[outcome.affectedIds.length - 1] ?? null,
        selectedIds: outcome.affectedIds.filter((id) =>
          editorEntityRegistry(
            outcome.ok ? outcome.project : state.project,
          ).has(id),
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
            ...restored(state, previous),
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
            ...restored(state, next),
            history: [...state.history, state.project],
            future: state.future.slice(1),
            selectedId: null,
            selectedIds: [],
          }
        : state;
    }),
}));
