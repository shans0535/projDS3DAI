import { constrainOpenings } from "./geometry";
import type {
  HostedOpening,
  Material,
  Project,
  Roof,
  Slab,
  Vec3,
  Wall,
} from "./model";

export type ModelCommand =
  | {
      schemaVersion: 1;
      type: "create_wall";
      id?: string;
      start: Vec3;
      end: Vec3;
      height?: number;
      thickness?: number;
      material?: Material;
      levelId?: string;
    }
  | {
      schemaVersion: 1;
      type: "place_opening";
      id?: string;
      openingType: HostedOpening["type"];
      hostWallId: string;
      offset: number;
      width?: number;
      height?: number;
      sillHeight?: number;
    }
  | {
      schemaVersion: 1;
      type: "create_slab";
      id?: string;
      start: Vec3;
      end: Vec3;
      thickness?: number;
      material?: Material;
      levelId?: string;
    }
  | {
      schemaVersion: 1;
      type: "create_roof";
      id?: string;
      start: Vec3;
      end: Vec3;
      baseElevation?: number;
      thickness?: number;
      rise?: number;
      gableAxis?: Roof["gableAxis"];
      material?: Material;
      levelId?: string;
    }
  | {
      schemaVersion: 1;
      type: "set_material";
      entityId: string;
      material: Material;
    }
  | {
      schemaVersion: 1;
      type: "update_entity";
      entityId: string;
      patch: {
        name?: string;
        height?: number;
        width?: number;
        thickness?: number;
        sillHeight?: number;
        offset?: number;
        baseElevation?: number;
        rise?: number;
        gableAxis?: Roof["gableAxis"];
      };
    }
  | { schemaVersion: 1; type: "delete_entity"; entityId: string }
  | {
      schemaVersion: 1;
      type: "move_entity";
      entityId: string;
      delta: Vec3;
    };

export type ModelTransaction = {
  schemaVersion: 1;
  commands: ModelCommand[];
  expectedUpdatedAt?: string;
  label?: string;
  source?: "user" | "ai" | "system";
};

export type TransactionResult =
  | { ok: true; project: Project; affectedIds: string[] }
  | { ok: false; error: string; commandIndex?: number };

const MATERIALS = new Set<Material>(["plaster", "concrete", "timber"]);
const finite = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);
const positive = (value: unknown): value is number =>
  finite(value) && value > 0;
const vec3 = (value: unknown): value is Vec3 =>
  Array.isArray(value) && value.length === 3 && value.every(finite);
const distance = (start: Vec3, end: Vec3) =>
  Math.hypot(end[0] - start[0], end[2] - start[2]);
const rectangleIsValid = (start: Vec3, end: Vec3, minimum: number) =>
  Math.abs(end[0] - start[0]) >= minimum &&
  Math.abs(end[2] - start[2]) >= minimum;

const entityExists = (project: Project, id: string) =>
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
    ...project.sectionCallouts,
  ].some((entity) => entity.id === id);

const levelIdFor = (project: Project, requested?: string) => {
  const levelId = requested ?? project.activeLevelId;
  return project.levels.some((level) => level.id === levelId) ? levelId : null;
};

const removeEntity = (project: Project, id: string): Project => {
  const removesWall = project.walls.some((wall) => wall.id === id);
  return {
    ...project,
    walls: project.walls.filter((entity) => entity.id !== id),
    slabs: project.slabs.filter((entity) => entity.id !== id),
    roofs: project.roofs.filter((entity) => entity.id !== id),
    openings: project.openings.filter(
      (entity) =>
        entity.id !== id && (!removesWall || entity.hostWallId !== id),
    ),
    rooms: project.rooms.filter((entity) => entity.id !== id),
    stairs: project.stairs.filter((entity) => entity.id !== id),
    grids: project.grids.filter((entity) => entity.id !== id),
    columns: project.columns.filter((entity) => entity.id !== id),
    beams: project.beams.filter((entity) => entity.id !== id),
    directSolids: project.directSolids.filter((entity) => entity.id !== id),
    componentInstances: project.componentInstances.filter(
      (entity) => entity.id !== id,
    ),
    dimensions: project.dimensions.filter((entity) => entity.id !== id),
    annotations: project.annotations.filter((entity) => entity.id !== id),
    roomTags: project.roomTags.filter(
      (entity) => entity.id !== id && entity.roomId !== id,
    ),
    sectionCallouts: project.sectionCallouts.filter(
      (entity) => entity.id !== id,
    ),
  };
};

const mapEntity = <T extends { id: string }>(
  items: T[],
  id: string,
  transform: (item: T) => T,
) => items.map((item) => (item.id === id ? transform(item) : item));

const updateEntity = (
  project: Project,
  id: string,
  patch: ModelCommand & { type: "update_entity" },
): Project => {
  const apply = <T extends { id: string }>(item: T) => ({
    ...item,
    ...patch.patch,
  });
  return {
    ...project,
    walls: mapEntity(project.walls, id, apply),
    slabs: mapEntity(project.slabs, id, apply),
    roofs: mapEntity(project.roofs, id, apply),
    openings: mapEntity(project.openings, id, apply),
    stairs: mapEntity(project.stairs, id, apply),
    directSolids: mapEntity(project.directSolids, id, apply),
  } as Project;
};

const moveEntity = (project: Project, id: string, delta: Vec3): Project => {
  const move = (point: Vec3): Vec3 => [
    point[0] + delta[0],
    point[1] + delta[1],
    point[2] + delta[2],
  ];
  const moveLine = <T extends { id: string; start: Vec3; end: Vec3 }>(
    item: T,
  ) => ({
    ...item,
    start: move(item.start),
    end: move(item.end),
  });
  return {
    ...project,
    walls: mapEntity(project.walls, id, moveLine),
    slabs: mapEntity(project.slabs, id, moveLine),
    roofs: mapEntity(project.roofs, id, moveLine),
    stairs: mapEntity(project.stairs, id, moveLine),
    grids: mapEntity(project.grids, id, moveLine),
    beams: mapEntity(project.beams, id, moveLine),
    columns: mapEntity(project.columns, id, (item) => ({
      ...item,
      position: move(item.position),
    })),
    componentInstances: mapEntity(project.componentInstances, id, (item) => ({
      ...item,
      position: move(item.position),
    })),
    annotations: mapEntity(project.annotations, id, (item) => ({
      ...item,
      position: move(item.position),
    })),
    sectionCallouts: mapEntity(project.sectionCallouts, id, moveLine),
  };
};

function applyCommand(
  project: Project,
  command: ModelCommand,
  idFactory: () => string,
): TransactionResult {
  if (command.schemaVersion !== 1)
    return { ok: false, error: "Unsupported command schema" };
  if (command.type === "create_wall") {
    if (
      !vec3(command.start) ||
      !vec3(command.end) ||
      distance(command.start, command.end) < 0.25
    )
      return { ok: false, error: "Wall must be at least 0.25 m long" };
    if (command.height !== undefined && !positive(command.height))
      return { ok: false, error: "Wall height must be positive" };
    if (command.thickness !== undefined && !positive(command.thickness))
      return { ok: false, error: "Wall thickness must be positive" };
    const levelId = levelIdFor(project, command.levelId);
    if (!levelId) return { ok: false, error: "Wall level does not exist" };
    if (command.material && !MATERIALS.has(command.material))
      return { ok: false, error: "Unsupported wall material" };
    const id = command.id ?? idFactory();
    if (entityExists(project, id))
      return { ok: false, error: `Entity ${id} already exists` };
    const wall: Wall = {
      id,
      name: `Wall ${project.walls.length + 1}`,
      start: command.start,
      end: command.end,
      height: command.height ?? 3,
      thickness: command.thickness ?? 0.2,
      material: command.material ?? "plaster",
      levelId,
    };
    return {
      ok: true,
      project: { ...project, walls: [...project.walls, wall] },
      affectedIds: [id],
    };
  }
  if (command.type === "create_slab") {
    if (
      !vec3(command.start) ||
      !vec3(command.end) ||
      !rectangleIsValid(command.start, command.end, 0.25)
    )
      return {
        ok: false,
        error: "Slab footprint must be at least 0.25 m in both axes",
      };
    if (command.thickness !== undefined && !positive(command.thickness))
      return { ok: false, error: "Slab thickness must be positive" };
    const levelId = levelIdFor(project, command.levelId);
    if (!levelId) return { ok: false, error: "Slab level does not exist" };
    const id = command.id ?? idFactory();
    if (entityExists(project, id))
      return { ok: false, error: `Entity ${id} already exists` };
    const slab: Slab = {
      id,
      name: `Slab ${project.slabs.length + 1}`,
      start: command.start,
      end: command.end,
      thickness: command.thickness ?? 0.18,
      material: command.material ?? "concrete",
      levelId,
    };
    return {
      ok: true,
      project: { ...project, slabs: [...project.slabs, slab] },
      affectedIds: [id],
    };
  }
  if (command.type === "create_roof") {
    if (
      !vec3(command.start) ||
      !vec3(command.end) ||
      !rectangleIsValid(command.start, command.end, 0.5)
    )
      return {
        ok: false,
        error: "Roof footprint must be at least 0.5 m in both axes",
      };
    if (command.rise !== undefined && !positive(command.rise))
      return { ok: false, error: "Roof rise must be positive" };
    const levelId = levelIdFor(project, command.levelId);
    if (!levelId) return { ok: false, error: "Roof level does not exist" };
    const id = command.id ?? idFactory();
    if (entityExists(project, id))
      return { ok: false, error: `Entity ${id} already exists` };
    const roof: Roof = {
      id,
      name: `Roof ${project.roofs.length + 1}`,
      start: command.start,
      end: command.end,
      baseElevation: command.baseElevation ?? 3,
      thickness: command.thickness ?? 0.18,
      rise: command.rise ?? 1.5,
      gableAxis: command.gableAxis ?? "x",
      material: command.material ?? "timber",
      levelId,
    };
    return {
      ok: true,
      project: { ...project, roofs: [...project.roofs, roof] },
      affectedIds: [id],
    };
  }
  if (command.type === "place_opening") {
    const wall = project.walls.find((item) => item.id === command.hostWallId);
    if (!wall) return { ok: false, error: "Opening host wall does not exist" };
    if (!finite(command.offset) || command.offset < 0)
      return { ok: false, error: "Opening offset must be non-negative" };
    const id = command.id ?? idFactory();
    if (entityExists(project, id))
      return { ok: false, error: `Entity ${id} already exists` };
    const opening: HostedOpening = {
      id,
      name: `${command.openingType === "door" ? "Door" : "Window"} ${project.openings.filter((item) => item.type === command.openingType).length + 1}`,
      type: command.openingType,
      hostWallId: wall.id,
      offset: command.offset,
      width: command.width ?? (command.openingType === "door" ? 0.9 : 1.4),
      height: command.height ?? (command.openingType === "door" ? 2.1 : 1.2),
      sillHeight:
        command.sillHeight ?? (command.openingType === "door" ? 0 : 0.9),
      levelId: wall.levelId,
    };
    if (
      !positive(opening.width) ||
      !positive(opening.height) ||
      opening.sillHeight < 0
    )
      return { ok: false, error: "Opening dimensions are invalid" };
    const openings = constrainOpenings(project.walls, [
      ...project.openings,
      opening,
    ]);
    if (!openings.some((item) => item.id === id))
      return { ok: false, error: "Opening does not fit its host wall" };
    return { ok: true, project: { ...project, openings }, affectedIds: [id] };
  }
  if (!entityExists(project, command.entityId))
    return { ok: false, error: `Entity ${command.entityId} does not exist` };
  if (command.type === "delete_entity")
    return {
      ok: true,
      project: removeEntity(project, command.entityId),
      affectedIds: [command.entityId],
    };
  if (command.type === "move_entity") {
    if (!vec3(command.delta))
      return { ok: false, error: "Move delta must be a finite 3D vector" };
    return {
      ok: true,
      project: moveEntity(project, command.entityId, command.delta),
      affectedIds: [command.entityId],
    };
  }
  if (command.type === "set_material") {
    if (!MATERIALS.has(command.material))
      return { ok: false, error: "Unsupported material" };
    const projectWithMaterial = updateEntity(project, command.entityId, {
      schemaVersion: 1,
      type: "update_entity",
      entityId: command.entityId,
      patch: {},
    });
    const applyMaterial = <T extends { id: string; material: string }>(
      item: T,
    ) =>
      item.id === command.entityId
        ? { ...item, material: command.material }
        : item;
    return {
      ok: true,
      project: {
        ...projectWithMaterial,
        walls: project.walls.map(applyMaterial),
        slabs: project.slabs.map(applyMaterial),
        roofs: project.roofs.map(applyMaterial),
        stairs: project.stairs.map(applyMaterial),
        directSolids: project.directSolids.map(applyMaterial),
      } as Project,
      affectedIds: [command.entityId],
    };
  }
  const numeric = Object.entries(command.patch).filter(
    ([, value]) => typeof value === "number",
  );
  if (numeric.some(([, value]) => !finite(value)))
    return { ok: false, error: "Entity patch contains a non-finite number" };
  if (
    ["height", "width", "thickness", "rise"].some(
      (key) =>
        key in command.patch &&
        !positive(command.patch[key as keyof typeof command.patch]),
    )
  )
    return { ok: false, error: "Entity dimensions must be positive" };
  const updated = updateEntity(project, command.entityId, command);
  const constrained = {
    ...updated,
    openings: constrainOpenings(updated.walls, updated.openings),
  };
  if (
    project.openings.some((opening) => opening.id === command.entityId) &&
    !constrained.openings.some((opening) => opening.id === command.entityId)
  )
    return { ok: false, error: "Updated opening does not fit its host wall" };
  return { ok: true, project: constrained, affectedIds: [command.entityId] };
}

export function applyModelTransaction(
  project: Project,
  transaction: ModelTransaction,
  idFactory: () => string = () => crypto.randomUUID(),
): TransactionResult {
  if (transaction.schemaVersion !== 1)
    return { ok: false, error: "Unsupported transaction schema" };
  if (!transaction.commands.length)
    return { ok: false, error: "Transaction has no commands" };
  if (transaction.commands.length > 100)
    return { ok: false, error: "Transaction exceeds 100 commands" };
  if (
    transaction.expectedUpdatedAt &&
    transaction.expectedUpdatedAt !== project.updatedAt
  )
    return {
      ok: false,
      error: "Project changed after this transaction was prepared",
    };
  let next = structuredClone(project);
  const affectedIds: string[] = [];
  for (let index = 0; index < transaction.commands.length; index += 1) {
    const result = applyCommand(next, transaction.commands[index], idFactory);
    if (!result.ok) return { ...result, commandIndex: index };
    next = result.project;
    affectedIds.push(...result.affectedIds);
  }
  return { ok: true, project: next, affectedIds: [...new Set(affectedIds)] };
}
