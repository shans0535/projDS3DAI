import { constrainOpenings, normalizeCompoundProfile } from "./geometry";
import { hashGeometryRecipe, synchronizeExtrusionGeometry } from "./model";
import type {
  GeometryRecipe,
  HostedOpening,
  AlignedDimension,
  Beam,
  Column,
  Material,
  Project,
  Roof,
  RoomTag,
  Slab,
  TextAnnotation,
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
      type: "create_column";
      id?: string;
      position: Vec3;
      width?: number;
      depth?: number;
      height?: number;
      material?: Column["material"];
      levelId?: string;
    }
  | {
      schemaVersion: 1;
      type: "create_beam";
      id?: string;
      start: Vec3;
      end: Vec3;
      width?: number;
      depth?: number;
      elevation?: number;
      material?: Beam["material"];
      levelId?: string;
    }
  | {
      schemaVersion: 1;
      type: "create_dimension";
      id?: string;
      start: Vec3;
      end: Vec3;
      offset?: number;
      levelId?: string;
    }
  | {
      schemaVersion: 1;
      type: "create_annotation";
      id?: string;
      position: Vec3;
      text: string;
      fontSize?: number;
      levelId?: string;
    }
  | {
      schemaVersion: 1;
      type: "create_room_tag";
      id?: string;
      roomId: string;
      position: Vec3;
    }
  | {
      schemaVersion: 1;
      type: "create_direct_solid";
      id?: string;
      profile: Vec3[];
      holes?: Vec3[][];
      height?: number;
      material?: Material;
      levelId?: string;
    }
  | {
      schemaVersion: 1;
      type: "edit_direct_solid";
      entityId: string;
      profile?: Vec3[];
      holes?: Vec3[][];
      height?: number;
    }
  | {
      schemaVersion: 1;
      type: "edit_component_solid";
      definitionId: string;
      solidId: string;
      profile?: Vec3[];
      holes?: Vec3[][];
      height?: number;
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
  aiImageProvenance?: Array<{
    id: string;
    purpose: "screenshot" | "render" | "reference";
    mediaType: "image/png";
    width: number;
    height: number;
    bytes: number;
    sha256: string;
    projectRevision: string;
  }>;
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

type EntityKind =
  | "wall"
  | "slab"
  | "roof"
  | "opening"
  | "room"
  | "stair"
  | "grid"
  | "column"
  | "beam"
  | "direct solid"
  | "component instance"
  | "dimension"
  | "annotation"
  | "section callout";

const entityKind = (project: Project, id: string): EntityKind | null => {
  if (project.walls.some((item) => item.id === id)) return "wall";
  if (project.slabs.some((item) => item.id === id)) return "slab";
  if (project.roofs.some((item) => item.id === id)) return "roof";
  if (project.openings.some((item) => item.id === id)) return "opening";
  if (project.rooms.some((item) => item.id === id)) return "room";
  if (project.stairs.some((item) => item.id === id)) return "stair";
  if (project.grids.some((item) => item.id === id)) return "grid";
  if (project.columns.some((item) => item.id === id)) return "column";
  if (project.beams.some((item) => item.id === id)) return "beam";
  if (project.directSolids.some((item) => item.id === id))
    return "direct solid";
  if (project.componentInstances.some((item) => item.id === id))
    return "component instance";
  if (project.dimensions.some((item) => item.id === id)) return "dimension";
  if (project.annotations.some((item) => item.id === id)) return "annotation";
  if (project.sectionCallouts.some((item) => item.id === id))
    return "section callout";
  return null;
};

const UPDATE_FIELDS: Record<EntityKind, ReadonlySet<string>> = {
  wall: new Set(["name", "height", "thickness"]),
  slab: new Set(["name", "thickness"]),
  roof: new Set(["name", "thickness", "baseElevation", "rise", "gableAxis"]),
  opening: new Set(["name", "width", "height", "sillHeight", "offset"]),
  room: new Set(["name"]),
  stair: new Set(["name", "width", "height"]),
  grid: new Set(["name"]),
  column: new Set(["name", "width", "height"]),
  beam: new Set(["name", "width"]),
  "direct solid": new Set(["name", "height"]),
  "component instance": new Set(["name"]),
  dimension: new Set(["name", "offset"]),
  annotation: new Set(["name"]),
  "section callout": new Set(["name"]),
};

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
    rooms: mapEntity(project.rooms, id, apply),
    stairs: mapEntity(project.stairs, id, apply),
    grids: mapEntity(project.grids, id, apply),
    columns: mapEntity(project.columns, id, apply),
    beams: mapEntity(project.beams, id, apply),
    directSolids: project.directSolids.map((item) => {
      if (item.id !== id) return item;
      const updated = apply(item);
      return "height" in patch.patch
        ? synchronizeExtrusionGeometry(updated)
        : updated;
    }),
    componentInstances: mapEntity(project.componentInstances, id, apply),
    dimensions: mapEntity(project.dimensions, id, apply),
    annotations: mapEntity(project.annotations, id, apply),
    sectionCallouts: mapEntity(project.sectionCallouts, id, apply),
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
  const moveSolid = (item: Project["directSolids"][number]) => {
    if (item.id !== id) return item;
    const recipe: GeometryRecipe = {
      kind: "transform",
      source: structuredClone(item.geometry.recipe),
      translation: delta,
      rotationY: 0,
      scale: [1, 1, 1],
    };
    return {
      ...item,
      profile: item.profile.map(move),
      holes: item.holes.map((hole) => hole.map(move)),
      geometry: {
        ...item.geometry,
        revision: item.geometry.revision + 1,
        recipeHash: hashGeometryRecipe(recipe),
        recipe,
      },
    };
  };
  return {
    ...project,
    walls: mapEntity(project.walls, id, moveLine),
    slabs: mapEntity(project.slabs, id, moveLine),
    roofs: mapEntity(project.roofs, id, moveLine),
    stairs: mapEntity(project.stairs, id, moveLine),
    grids: mapEntity(project.grids, id, moveLine),
    beams: mapEntity(project.beams, id, moveLine),
    directSolids: project.directSolids.map(moveSolid),
    columns: mapEntity(project.columns, id, (item) => ({
      ...item,
      position: move(item.position),
    })),
    componentInstances: mapEntity(project.componentInstances, id, (item) => ({
      ...item,
      position: move(item.position),
    })),
    dimensions: mapEntity(project.dimensions, id, moveLine),
    annotations: mapEntity(project.annotations, id, (item) => ({
      ...item,
      position: move(item.position),
    })),
    sectionCallouts: mapEntity(project.sectionCallouts, id, moveLine),
  };
};

/** Edits are drawn flat; keeps a lifted solid at the height it was moved to. */
const atBaseOf = (
  source: Vec3[],
  compound: { profile: Vec3[]; holes: Vec3[][] },
) => {
  const base = source[0]?.[1] ?? 0;
  const lift = (point: Vec3): Vec3 => [point[0], base, point[2]];
  return {
    profile: compound.profile.map(lift),
    holes: compound.holes.map((hole) => hole.map(lift)),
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
  if (command.type === "create_direct_solid") {
    const compound = normalizeCompoundProfile(
      command.profile,
      command.holes ?? [],
    );
    if (!compound)
      return { ok: false, error: "Direct-solid profile or holes are invalid" };
    if (command.height !== undefined && !positive(command.height))
      return { ok: false, error: "Direct-solid height must be positive" };
    const levelId = levelIdFor(project, command.levelId);
    if (!levelId)
      return { ok: false, error: "Direct-solid level does not exist" };
    if (command.material && !MATERIALS.has(command.material))
      return { ok: false, error: "Unsupported direct-solid material" };
    const id = command.id ?? idFactory();
    if (entityExists(project, id))
      return { ok: false, error: `Entity ${id} already exists` };
    const solid = synchronizeExtrusionGeometry({
      id,
      name: `Direct solid ${project.directSolids.length + 1}`,
      ...compound,
      height: command.height ?? 0.2,
      material: command.material ?? "concrete",
      levelId,
    });
    return {
      ok: true,
      project: { ...project, directSolids: [...project.directSolids, solid] },
      affectedIds: [id],
    };
  }
  if (command.type === "edit_direct_solid") {
    const source = project.directSolids.find(
      (item) => item.id === command.entityId,
    );
    if (!source)
      return { ok: false, error: `Entity ${command.entityId} does not exist` };
    if (source.geometry.recipe.kind !== "extrusion")
      return {
        ok: false,
        error: "Derived direct solids cannot be profile-edited",
      };
    if (
      command.profile === undefined &&
      command.holes === undefined &&
      command.height === undefined
    )
      return { ok: false, error: "Direct-solid edit has no fields" };
    if (command.height !== undefined && !positive(command.height))
      return { ok: false, error: "Direct-solid height must be positive" };
    const compound = normalizeCompoundProfile(
      command.profile ?? source.profile,
      command.holes ?? source.holes,
    );
    if (!compound)
      return { ok: false, error: "Direct-solid profile or holes are invalid" };
    const updated = synchronizeExtrusionGeometry({
      ...source,
      ...atBaseOf(source.profile, compound),
      height: command.height ?? source.height,
    });
    return {
      ok: true,
      project: {
        ...project,
        directSolids: project.directSolids.map((item) =>
          item.id === source.id ? updated : item,
        ),
      },
      affectedIds: [source.id],
    };
  }
  if (command.type === "edit_component_solid") {
    const definition = project.componentDefinitions.find(
      (item) => item.id === command.definitionId,
    );
    const source = definition?.solids.find(
      (item) => item.id === command.solidId,
    );
    if (!definition || !source)
      return { ok: false, error: "Component solid does not exist" };
    if (source.geometry.recipe.kind !== "extrusion")
      return {
        ok: false,
        error: "Derived component solids cannot be profile-edited",
      };
    if (
      command.profile === undefined &&
      command.holes === undefined &&
      command.height === undefined
    )
      return { ok: false, error: "Component-solid edit has no fields" };
    if (command.height !== undefined && !positive(command.height))
      return { ok: false, error: "Component-solid height must be positive" };
    const compound = normalizeCompoundProfile(
      command.profile ?? source.profile,
      command.holes ?? source.holes,
    );
    if (!compound)
      return {
        ok: false,
        error: "Component-solid profile or holes are invalid",
      };
    const updated = synchronizeExtrusionGeometry({
      ...source,
      ...atBaseOf(source.profile, compound),
      height: command.height ?? source.height,
    });
    const affectedIds = project.componentInstances
      .filter((instance) => instance.definitionId === definition.id)
      .map((instance) => instance.id);
    return {
      ok: true,
      project: {
        ...project,
        componentDefinitions: project.componentDefinitions.map((item) =>
          item.id === definition.id
            ? {
                ...item,
                solids: item.solids.map((solid) =>
                  solid.id === source.id ? updated : solid,
                ),
              }
            : item,
        ),
      },
      affectedIds,
    };
  }
  if (command.type === "create_column") {
    if (!vec3(command.position))
      return { ok: false, error: "Column position must be a finite 3D vector" };
    if (
      [command.width, command.depth, command.height].some(
        (value) => value !== undefined && !positive(value),
      )
    )
      return { ok: false, error: "Column dimensions must be positive" };
    const levelId = levelIdFor(project, command.levelId);
    if (!levelId) return { ok: false, error: "Column level does not exist" };
    const material = command.material ?? "concrete";
    if (!["concrete", "steel", "timber"].includes(material))
      return { ok: false, error: "Unsupported column material" };
    const id = command.id ?? idFactory();
    if (entityExists(project, id))
      return { ok: false, error: `Entity ${id} already exists` };
    const column: Column = {
      id,
      name: `Column ${project.columns.length + 1}`,
      position: command.position,
      width: command.width ?? 0.4,
      depth: command.depth ?? 0.4,
      height: command.height ?? 3,
      material,
      levelId,
    };
    return {
      ok: true,
      project: { ...project, columns: [...project.columns, column] },
      affectedIds: [id],
    };
  }
  if (command.type === "create_beam") {
    if (
      !vec3(command.start) ||
      !vec3(command.end) ||
      distance(command.start, command.end) < 0.25
    )
      return { ok: false, error: "Beam must be at least 0.25 m long" };
    if (
      [command.width, command.depth].some(
        (value) => value !== undefined && !positive(value),
      ) ||
      (command.elevation !== undefined && !finite(command.elevation))
    )
      return { ok: false, error: "Beam dimensions or elevation are invalid" };
    const levelId = levelIdFor(project, command.levelId);
    if (!levelId) return { ok: false, error: "Beam level does not exist" };
    const material = command.material ?? "steel";
    if (!["concrete", "steel", "timber"].includes(material))
      return { ok: false, error: "Unsupported beam material" };
    const id = command.id ?? idFactory();
    if (entityExists(project, id))
      return { ok: false, error: `Entity ${id} already exists` };
    const beam: Beam = {
      id,
      name: `Beam ${project.beams.length + 1}`,
      start: command.start,
      end: command.end,
      width: command.width ?? 0.3,
      depth: command.depth ?? 0.5,
      elevation: command.elevation ?? 3,
      material,
      levelId,
    };
    return {
      ok: true,
      project: { ...project, beams: [...project.beams, beam] },
      affectedIds: [id],
    };
  }
  if (command.type === "create_dimension") {
    if (
      !vec3(command.start) ||
      !vec3(command.end) ||
      Math.hypot(
        ...(command.end.map(
          (value, index) => value - command.start[index],
        ) as Vec3),
      ) < 0.01
    )
      return {
        ok: false,
        error: "Dimension points must be at least 0.01 m apart",
      };
    if (command.offset !== undefined && !finite(command.offset))
      return { ok: false, error: "Dimension offset must be finite" };
    const levelId = levelIdFor(project, command.levelId);
    if (!levelId) return { ok: false, error: "Dimension level does not exist" };
    const id = command.id ?? idFactory();
    if (entityExists(project, id))
      return { ok: false, error: `Entity ${id} already exists` };
    const dimension: AlignedDimension = {
      id,
      name: `Dimension ${project.dimensions.length + 1}`,
      start: command.start,
      end: command.end,
      offset: command.offset ?? 0.5,
      levelId,
    };
    return {
      ok: true,
      project: { ...project, dimensions: [...project.dimensions, dimension] },
      affectedIds: [id],
    };
  }
  if (command.type === "create_annotation") {
    if (
      !vec3(command.position) ||
      !command.text.trim() ||
      command.text.length > 500
    )
      return { ok: false, error: "Annotation position and text are invalid" };
    if (command.fontSize !== undefined && !positive(command.fontSize))
      return { ok: false, error: "Annotation font size must be positive" };
    const levelId = levelIdFor(project, command.levelId);
    if (!levelId)
      return { ok: false, error: "Annotation level does not exist" };
    const id = command.id ?? idFactory();
    if (entityExists(project, id))
      return { ok: false, error: `Entity ${id} already exists` };
    const annotation: TextAnnotation = {
      id,
      name: `Note ${project.annotations.length + 1}`,
      text: command.text.trim(),
      position: command.position,
      fontSize: command.fontSize ?? 12,
      levelId,
    };
    return {
      ok: true,
      project: {
        ...project,
        annotations: [...project.annotations, annotation],
      },
      affectedIds: [id],
    };
  }
  if (command.type === "create_room_tag") {
    const room = project.rooms.find((item) => item.id === command.roomId);
    if (!room) return { ok: false, error: "Room tag target does not exist" };
    if (!vec3(command.position))
      return {
        ok: false,
        error: "Room tag position must be a finite 3D vector",
      };
    const id = command.id ?? idFactory();
    if (
      entityExists(project, id) ||
      project.roomTags.some((tag) => tag.id === id)
    )
      return { ok: false, error: `Entity ${id} already exists` };
    const tag: RoomTag = {
      id,
      name: `Room Tag ${project.roomTags.length + 1}`,
      roomId: room.id,
      position: command.position,
      levelId: room.levelId,
    };
    return {
      ok: true,
      project: { ...project, roomTags: [...project.roomTags, tag] },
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
  const kind = entityKind(project, command.entityId)!;
  if (command.type === "delete_entity")
    return {
      ok: true,
      project: removeEntity(project, command.entityId),
      affectedIds: [command.entityId],
    };
  if (command.type === "move_entity") {
    if (!vec3(command.delta))
      return { ok: false, error: "Move delta must be a finite 3D vector" };
    if (kind === "opening" || kind === "room")
      return { ok: false, error: `Moving a ${kind} is not supported` };
    return {
      ok: true,
      project: moveEntity(project, command.entityId, command.delta),
      affectedIds: [command.entityId],
    };
  }
  if (command.type === "set_material") {
    if (!MATERIALS.has(command.material))
      return { ok: false, error: "Unsupported material" };
    const materialKinds: EntityKind[] = [
      "wall",
      "slab",
      "roof",
      "stair",
      "column",
      "beam",
      "direct solid",
    ];
    if (!materialKinds.includes(kind))
      return { ok: false, error: `A ${kind} does not support materials` };
    if (
      (kind === "column" || kind === "beam") &&
      command.material === "plaster"
    )
      return {
        ok: false,
        error: `Material plaster is not supported by a ${kind}`,
      };
    const applyMaterial = <T extends { id: string; material: string }>(
      item: T,
    ) =>
      item.id === command.entityId
        ? { ...item, material: command.material }
        : item;
    return {
      ok: true,
      project: {
        ...project,
        walls: project.walls.map(applyMaterial),
        slabs: project.slabs.map(applyMaterial),
        roofs: project.roofs.map(applyMaterial),
        stairs: project.stairs.map(applyMaterial),
        columns: project.columns.map(applyMaterial),
        beams: project.beams.map(applyMaterial),
        directSolids: project.directSolids.map(applyMaterial),
      } as Project,
      affectedIds: [command.entityId],
    };
  }
  const patchFields = Object.keys(command.patch);
  if (!patchFields.length)
    return { ok: false, error: "Entity patch has no fields" };
  if (
    kind === "direct solid" &&
    "height" in command.patch &&
    project.directSolids.find((item) => item.id === command.entityId)?.geometry
      .recipe.kind !== "extrusion"
  )
    return {
      ok: false,
      error: "Height cannot be updated on a derived direct solid",
    };
  const unsupportedField = patchFields.find(
    (field) => !UPDATE_FIELDS[kind].has(field),
  );
  if (unsupportedField)
    return {
      ok: false,
      error: `Field ${unsupportedField} cannot be updated on a ${kind}`,
    };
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
