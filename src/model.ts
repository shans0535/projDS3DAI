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

export type DirectSolid = {
  id: string;
  name: string;
  profile: Vec3[];
  holes: Vec3[][];
  height: number;
  material: Material;
  levelId: string;
};

export type ComponentSolid = Pick<
  DirectSolid,
  "id" | "name" | "profile" | "holes" | "height" | "material"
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
  schemaVersion: 1;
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

export const normalizeProject = (project: Project): Project => {
  const legacyLevel = project.level ?? {
    id: "level-ground",
    name: "Ground floor",
    elevation: 0,
  };
  const levels = project.levels?.length ? project.levels : [legacyLevel];
  const activeLevelId = levels.some((item) => item.id === project.activeLevelId)
    ? project.activeLevelId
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
    directSolids: withLevel(project.directSolids).map((solid) => ({
      ...solid,
      holes: solid.holes ?? [],
    })),
    componentDefinitions: (project.componentDefinitions ?? []).map(
      (definition) => ({
        ...definition,
        solids: definition.solids.map((solid) => ({
          ...solid,
          holes: solid.holes ?? [],
        })),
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
  };
};
