export type Vec3 = [number, number, number];
export type Material = "plaster" | "concrete" | "timber";
export type Level = { id: string; name: string; elevation: number };

export type Wall = {
  id: string;
  name: string;
  start: Vec3;
  end: Vec3;
  height: number;
  thickness: number;
  material: Material;
  levelId: string;
};

export type Slab = {
  id: string;
  name: string;
  start: Vec3;
  end: Vec3;
  thickness: number;
  material: Material;
  levelId: string;
};

export type Roof = {
  id: string;
  name: string;
  start: Vec3;
  end: Vec3;
  baseElevation: number;
  thickness: number;
  rise: number;
  gableAxis: "x" | "z";
  material: Material;
  levelId: string;
};

export type HostedOpening = {
  id: string;
  name: string;
  type: "door" | "window";
  hostWallId: string;
  offset: number;
  width: number;
  height: number;
  sillHeight: number;
  levelId: string;
};

export type Room = {
  id: string;
  signature: string;
  name: string;
  boundary: Vec3[];
  area: number;
  perimeter: number;
  finish: Material;
  levelId: string;
};

export type Stair = {
  id: string;
  name: string;
  start: Vec3;
  end: Vec3;
  width: number;
  height: number;
  riserCount: number;
  treadDepth: number;
  material: Material;
  levelId: string;
  targetLevelId: string;
};

export type StructuralMaterial = "concrete" | "steel" | "timber";

export type GridAxis = {
  id: string;
  name: string;
  start: Vec3;
  end: Vec3;
  levelId: string;
};

export type Column = {
  id: string;
  name: string;
  position: Vec3;
  width: number;
  depth: number;
  height: number;
  material: StructuralMaterial;
  levelId: string;
};

export type Beam = {
  id: string;
  name: string;
  start: Vec3;
  end: Vec3;
  width: number;
  depth: number;
  elevation: number;
  material: StructuralMaterial;
  levelId: string;
};

export type ExtrusionRecipe = {
  kind: "extrusion";
  profile: Vec3[];
  holes: Vec3[][];
  height: number;
};

export type TransformRecipe = {
  kind: "transform";
  source: GeometryRecipe;
  translation: Vec3;
  rotationY: number;
  scale: Vec3;
};

export type BooleanRecipe = {
  kind: "boolean";
  operation: "union" | "subtract" | "intersect";
  left: GeometryRecipe;
  right: GeometryRecipe;
};

export type GeometryRecipe = ExtrusionRecipe | TransformRecipe | BooleanRecipe;

export type GeometryIdentity = {
  bodyId: string;
  revision: number;
  recipeHash: string;
  recipe: GeometryRecipe;
};

export type DirectSolid = {
  id: string;
  name: string;
  profile: Vec3[];
  holes: Vec3[][];
  height: number;
  material: Material;
  levelId: string;
  geometry: GeometryIdentity;
};

export type ComponentSolid = Pick<
  DirectSolid,
  "id" | "name" | "profile" | "holes" | "height" | "material" | "geometry"
>;

export type ComponentDefinition = {
  id: string;
  name: string;
  solids: ComponentSolid[];
};

export type ComponentInstance = {
  id: string;
  name: string;
  definitionId: string;
  position: Vec3;
  rotation: number;
  scale: Vec3;
  levelId: string;
};

export type AlignedDimension = {
  id: string;
  name: string;
  start: Vec3;
  end: Vec3;
  offset: number;
  levelId: string;
};

export type TextAnnotation = {
  id: string;
  name: string;
  text: string;
  position: Vec3;
  fontSize: number;
  levelId: string;
};

export type RoomTag = {
  id: string;
  name: string;
  roomId: string;
  position: Vec3;
  levelId: string;
};

export type SectionCallout = {
  id: string;
  name: string;
  start: Vec3;
  end: Vec3;
  levelId: string;
};

export type SheetView = {
  id: string;
  name: string;
  kind: "plan" | "section";
  levelId: string;
  scale: 50 | 100 | 200;
  position: [number, number];
  size: [number, number];
  sectionX?: number;
};

export type DrawingSheet = {
  id: string;
  number: string;
  name: string;
  paper: "A3";
  revision: string;
  views: SheetView[];
};

export type Project = {
  schemaVersion: 2;
  id: string;
  name: string;
  units: "metric";
  level: Level;
  levels: Level[];
  activeLevelId: string;
  walls: Wall[];
  slabs: Slab[];
  roofs: Roof[];
  openings: HostedOpening[];
  rooms: Room[];
  stairs: Stair[];
  grids: GridAxis[];
  columns: Column[];
  beams: Beam[];
  directSolids: DirectSolid[];
  componentDefinitions: ComponentDefinition[];
  componentInstances: ComponentInstance[];
  dimensions: AlignedDimension[];
  annotations: TextAnnotation[];
  roomTags: RoomTag[];
  sectionCallouts: SectionCallout[];
  sheets: DrawingSheet[];
  updatedAt: string;
};

export const createEmptyProject = (name = "Untitled project"): Project => {
  const level: Level = {
    id: crypto.randomUUID(),
    name: "Ground floor",
    elevation: 0,
  };
  const projectId = crypto.randomUUID();
  return {
    schemaVersion: 2,
    id: projectId,
    name,
    units: "metric",
    level,
    levels: [level],
    activeLevelId: level.id,
    walls: [],
    slabs: [],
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
        id: crypto.randomUUID(),
        number: "A-101",
        name: "Plans and sections",
        paper: "A3",
        revision: "00",
        views: [
          {
            id: crypto.randomUUID(),
            name: "Ground floor plan",
            kind: "plan",
            levelId: level.id,
            scale: 100,
            position: [20, 20],
            size: [270, 220],
          },
        ],
      },
    ],
    updatedAt: new Date().toISOString(),
  };
};

export type EditorTool =
  | "select"
  | "wall"
  | "slab"
  | "roof"
  | "stair"
  | "door"
  | "window"
  | "grid"
  | "column"
  | "beam"
  | "line"
  | "rectangle"
  | "pushPull"
  | "profileEdit"
  | "cutOpening"
  | "polygonOpening"
  | "rotate"
  | "scale"
  | "dimension"
  | "text"
  | "section";

const canonicalJson = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object")
    return `{${Object.entries(value)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, child]) => `${JSON.stringify(key)}:${canonicalJson(child)}`)
      .join(",")}}`;
  return JSON.stringify(value);
};

export const hashGeometryRecipe = (recipe: GeometryRecipe): string => {
  const input = canonicalJson(recipe);
  let hash = 0xcbf29ce484222325n;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= BigInt(input.charCodeAt(index));
    hash = BigInt.asUintN(64, hash * 0x100000001b3n);
  }
  return `fnv1a64-${hash.toString(16).padStart(16, "0")}`;
};

export const extrusionRecipe = (
  profile: Vec3[],
  holes: Vec3[][],
  height: number,
): ExtrusionRecipe => ({ kind: "extrusion", profile, holes, height });

export const createBooleanSolid = (
  operation: BooleanRecipe["operation"],
  left: DirectSolid,
  right: DirectSolid,
): DirectSolid => {
  const id = crypto.randomUUID();
  const recipe: BooleanRecipe = {
    kind: "boolean",
    operation,
    left: structuredClone(left.geometry.recipe),
    right: structuredClone(right.geometry.recipe),
  };
  return {
    id,
    name: `${operation[0].toUpperCase()}${operation.slice(1)} result`,
    profile: structuredClone(left.profile),
    holes: structuredClone(left.holes),
    height: left.height,
    material: left.material,
    levelId: left.levelId,
    geometry: {
      bodyId: id,
      revision: 1,
      recipeHash: hashGeometryRecipe(recipe),
      recipe,
    },
  };
};

type LegacySolid = {
  id: string;
  profile: Vec3[];
  holes: Vec3[][];
  height: number;
  geometry?: GeometryIdentity;
};
type LegacyDirectSolid = Omit<DirectSolid, "geometry"> & {
  geometry?: GeometryIdentity;
};
type LegacyProject = Omit<
  Partial<Project>,
  "schemaVersion" | "directSolids" | "componentDefinitions"
> & {
  schemaVersion?: 1 | 2;
  directSolids?: LegacyDirectSolid[];
  componentDefinitions?: Array<
    Omit<ComponentDefinition, "solids"> & {
      solids: Array<
        Omit<ComponentSolid, "geometry"> & { geometry?: GeometryIdentity }
      >;
    }
  >;
};

export const synchronizeExtrusionGeometry = <T extends LegacySolid>(
  solid: T,
  bodyId = solid.id,
): T & { geometry: GeometryIdentity } => {
  const recipe = extrusionRecipe(
    solid.profile,
    solid.holes ?? [],
    solid.height,
  );
  const recipeHash = hashGeometryRecipe(recipe);
  const revision =
    solid.geometry?.recipeHash === recipeHash
      ? Math.max(1, solid.geometry.revision)
      : Math.max(1, (solid.geometry?.revision ?? 0) + 1);
  return {
    ...solid,
    geometry: { bodyId, revision, recipeHash, recipe },
  };
};

const normalizeSolidGeometry = <T extends LegacySolid>(
  solid: T,
): T & { geometry: GeometryIdentity } => {
  if (solid.geometry && solid.geometry.recipe.kind !== "extrusion")
    return solid as T & { geometry: GeometryIdentity };
  return synchronizeExtrusionGeometry(solid);
};

export const normalizeProject = (input: Project | LegacyProject): Project => {
  const project = input as LegacyProject;
  const legacyLevel = project.level ?? {
    id: "level-ground",
    name: "Ground floor",
    elevation: 0,
  };
  const levels = project.levels?.length ? project.levels : [legacyLevel];
  const activeLevelId = levels.some((item) => item.id === project.activeLevelId)
    ? project.activeLevelId!
    : levels[0].id;
  const withLevel = <T extends { levelId?: string }>(items: T[] | undefined) =>
    (items ?? []).map((item) => ({
      ...item,
      levelId: levels.some((level) => level.id === item.levelId)
        ? item.levelId!
        : legacyLevel.id,
    }));
  const rooms = withLevel(project.rooms);
  const roomTags = project.roomTags?.length
    ? withLevel(project.roomTags)
    : rooms.map((room) => ({
        id: `tag-${room.id}`,
        name: `${room.name} tag`,
        roomId: room.id,
        position: [
          room.boundary.reduce((sum, point) => sum + point[0], 0) /
            room.boundary.length,
          0,
          room.boundary.reduce((sum, point) => sum + point[2], 0) /
            room.boundary.length,
        ] as Vec3,
        levelId: room.levelId,
      }));
  return {
    ...project,
    schemaVersion: 2,
    level: levels.find((item) => item.id === activeLevelId) ?? levels[0],
    levels,
    activeLevelId,
    walls: withLevel(project.walls),
    slabs: withLevel(project.slabs),
    roofs: withLevel(project.roofs),
    openings: withLevel(project.openings),
    rooms,
    stairs: withLevel(project.stairs),
    grids: withLevel(project.grids),
    columns: withLevel(project.columns),
    beams: withLevel(project.beams),
    directSolids: withLevel(project.directSolids).map((solid) =>
      normalizeSolidGeometry({ ...solid, holes: solid.holes ?? [] }),
    ),
    componentDefinitions: (project.componentDefinitions ?? []).map(
      (definition) => ({
        ...definition,
        solids: definition.solids.map((solid) =>
          normalizeSolidGeometry({ ...solid, holes: solid.holes ?? [] }),
        ),
      }),
    ),
    componentInstances: withLevel(project.componentInstances).filter(
      (instance) =>
        (project.componentDefinitions ?? []).some(
          (definition) => definition.id === instance.definitionId,
        ),
    ),
    dimensions: withLevel(project.dimensions),
    annotations: withLevel(project.annotations),
    roomTags,
    sectionCallouts: withLevel(project.sectionCallouts),
    sheets: project.sheets?.length
      ? project.sheets
      : [
          {
            id: `sheet-${project.id}`,
            number: "A-101",
            name: "Plans and sections",
            paper: "A3",
            revision: "00",
            views: [
              {
                id: `view-${project.id}`,
                name: `${levels[0].name} plan`,
                kind: "plan",
                levelId: levels[0].id,
                scale: 100,
                position: [20, 20],
                size: [270, 220],
              },
            ],
          },
        ],
  } as Project;
};
