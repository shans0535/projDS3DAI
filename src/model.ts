export type Vec3 = [number, number, number];
export type Material = "plaster" | "concrete" | "timber";
export type Level = { id: string; name: string; elevation: number };

export type VisualizationCamera = {
  id: string;
  name: string;
  position: Vec3;
  target: Vec3;
  fieldOfView: number;
  projection?: "perspective" | "orthogonal";
  viewToWorldScale?: number;
  upVector?: Vec3;
};

export type BcfComponentState = {
  selection: string[];
  visibility?: {
    defaultVisibility: boolean;
    exceptions: string[];
  };
  coloring: Array<{
    color: string;
    components: string[];
  }>;
};

export type BcfSnapshot = {
  mimeType: "image/png" | "image/jpeg";
  data: string;
};

export type VisualizationEnvironment = {
  environmentAssetId: string;
  rotation: number;
  intensity: number;
  sunDirection: Vec3;
  sunIntensity: number;
  skyIntensity: number;
  exposure: number;
};

export type VisualizationRenderProfile = {
  id: "preview" | "final";
  name: string;
  width: number;
  height: number;
  sampleLimit: number;
  maxPathDepth: number;
  denoise: boolean;
  progressiveIntervalMs: number;
  backend: "auto" | "gpu" | "cpu";
};

export type VisualizationMaterialBinding = {
  sourceMaterial: Material | StructuralMaterial;
  visualMaterialId: string;
};

export type VisualizationLight = {
  id: string;
  name: string;
  kind: "point" | "spot" | "area";
  position: Vec3;
  target: Vec3;
  colorTemperature: number;
  luminousPower: number;
  efficacy: number;
  coneAngle: number;
  coneBlend: number;
  width: number;
  height: number;
  enabled: boolean;
  castShadow: boolean;
  fixtureId?: string;
  iesAssetId?: string;
};

export type VisualizationAssetInstance = {
  id: string;
  name: string;
  assetId: string;
  position: Vec3;
  rotation: Vec3;
  scale: Vec3;
  levelId?: string;
};

export type ProjectVisualization = {
  activeCameraId: string;
  cameras: VisualizationCamera[];
  environment: VisualizationEnvironment;
  renderProfiles: VisualizationRenderProfile[];
  activeRenderProfileId: VisualizationRenderProfile["id"];
  materialBindings: VisualizationMaterialBinding[];
  lights: VisualizationLight[];
  assetInstances: VisualizationAssetInstance[];
};

export const createDefaultVisualization = (): ProjectVisualization => ({
  activeCameraId: "camera-default",
  cameras: [
    {
      id: "camera-default",
      name: "Default perspective",
      position: [12.5, 7.4, 14.5],
      target: [0, 2.45, 0.15],
      fieldOfView: 44,
    },
  ],
  environment: {
    environmentAssetId: "farm-field-puresky",
    rotation: Math.PI * 0.34,
    intensity: 0.85,
    sunDirection: [-0.52, -0.78, -0.34],
    sunIntensity: 2.2,
    skyIntensity: 0.85,
    exposure: 0,
  },
  renderProfiles: [
    {
      id: "preview",
      name: "Preview",
      width: 960,
      height: 540,
      sampleLimit: 16,
      maxPathDepth: 6,
      denoise: true,
      progressiveIntervalMs: 750,
      backend: "auto",
    },
    {
      id: "final",
      name: "Photoreal Final",
      width: 3840,
      height: 2160,
      sampleLimit: 512,
      maxPathDepth: 16,
      denoise: true,
      progressiveIntervalMs: 3000,
      backend: "auto",
    },
  ],
  activeRenderProfileId: "preview",
  materialBindings: [
    { sourceMaterial: "plaster", visualMaterialId: "plaster" },
    { sourceMaterial: "concrete", visualMaterialId: "concrete" },
    { sourceMaterial: "timber", visualMaterialId: "timber" },
    { sourceMaterial: "steel", visualMaterialId: "steel" },
  ],
  lights: [],
  assetInstances: [],
});

export type BimPropertyValue = string | number | boolean;
export type BimClassification = {
  id: string;
  name: string;
  source?: string;
  edition?: string;
};
export type BimClassificationReference = {
  id: string;
  classificationId: string;
  identification: string;
  name: string;
};
export type IfcImportDiagnostic = {
  code: string;
  severity: "warning";
  entityId: string;
  message: string;
};
export type BimPropertySet = {
  id: string;
  name: string;
  properties: Record<string, BimPropertyValue>;
  templateId?: string;
};
export type IfcPropertyTemplate = {
  id: string;
  name: string;
  applicableEntity: string;
  properties: Array<{
    name: string;
    valueType: "string" | "number" | "boolean";
    required?: boolean;
  }>;
};
export type IfcQuantityMapping = {
  id: string;
  name: string;
  productKind: string;
  quantities: Array<{
    name: string;
    source: "length" | "area" | "volume" | "count" | "authored";
    authoredProperty?: string;
  }>;
};
export type BimLayer = {
  name: string;
  thickness: number;
  material: string;
};
export type BimType = {
  id: string;
  name: string;
  ifcClass:
    | "IfcWallType"
    | "IfcSlabType"
    | "IfcRoofType"
    | "IfcDoorType"
    | "IfcWindowType"
    | "IfcColumnType"
    | "IfcBeamType"
    | "IfcStairType";
  layers: BimLayer[];
  propertySetIds: string[];
};
export type BimAssignment = {
  typeId?: string;
  propertySetIds?: string[];
  classificationReferenceIds?: string[];
};
export type IfcSpatialHierarchy = {
  projectId: string;
  site: { id: string; name: string };
  building: { id: string; name: string };
  storeyIds?: string[];
};
export type IfcSemanticGroup = {
  id: string;
  name: string;
  spaceIds?: string[];
  productIds?: string[];
};
export type IfcDistributionSystem = {
  id: string;
  name: string;
  ports: Array<{
    id: string;
    name: string;
    flowDirection?: "SOURCE" | "SINK" | "SOURCEANDSINK" | "NOTDEFINED";
    productId?: string;
    connectedPortIds?: string[];
  }>;
};
export type IfcMaterialAssociation = {
  id: string;
  productId: string;
  kind: "layer" | "profile" | "constituent";
  materials: Array<{ name: string; thickness?: number }>;
};
export type IfcBaseQuantity = {
  id: string;
  productId: string;
  quantities: Record<string, number>;
};
export type IfcDocumentReference = {
  id: string;
  name: string;
  location?: string;
  productIds?: string[];
  taskIds?: string[];
};
export type IfcOwnerMetadata = {
  organization?: string;
  application?: string;
  version?: string;
};
export type IfcSchedule = {
  id: string;
  name: string;
  tasks: Array<{
    id: string;
    name: string;
    productIds?: string[];
    predecessorIds?: string[];
  }>;
};

export type Wall = BimAssignment & {
  id: string;
  name: string;
  start: Vec3;
  end: Vec3;
  height: number;
  thickness: number;
  material: Material;
  /** The side that does not use `material`; plaster unless painted. */
  interiorMaterial?: Material;
  levelId: string;
};

export type Slab = BimAssignment & {
  id: string;
  name: string;
  start: Vec3;
  end: Vec3;
  thickness: number;
  material: Material;
  /** The top surface; follows `material` unless painted. */
  finishMaterial?: Material;
  levelId: string;
};

export type Roof = BimAssignment & {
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

export type HostedOpening = BimAssignment & {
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

export type Stair = BimAssignment & {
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

export type Column = BimAssignment & {
  id: string;
  name: string;
  position: Vec3;
  width: number;
  depth: number;
  height: number;
  material: StructuralMaterial;
  levelId: string;
};

export type Beam = BimAssignment & {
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

export type RevolveRecipe = {
  kind: "revolve";
  profile: Vec3[];
  holes: Vec3[][];
  axisOrigin: Vec3;
  axisDirection: Vec3;
  angle: number;
};

export type SweepRecipe = {
  kind: "sweep";
  profile: Vec3[];
  path: Vec3[];
};

export type LoftRecipe = {
  kind: "loft";
  sections: Vec3[][];
};

export type BooleanRecipe = {
  kind: "boolean";
  operation: "union" | "subtract" | "intersect";
  left: GeometryRecipe;
  right: GeometryRecipe;
};

export type EdgeTreatmentRecipe = {
  kind: "edgeTreatment";
  source: ExtrusionRecipe;
  operation: "fillet" | "chamfer";
  distance: number;
  /** Index in the exterior profile, or -1 for all exterior corners. */
  corner: number;
};

export type GeometryRecipe =
  | EdgeTreatmentRecipe
  | ExtrusionRecipe
  | RevolveRecipe
  | SweepRecipe
  | LoftRecipe
  | TransformRecipe
  | BooleanRecipe;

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
> & {
  heightFormula?: string;
};

export type ComponentNumberParameterDefinition = {
  default: number;
  min?: number;
  max?: number;
  unit?: string;
  formula?: string;
};

export type ComponentTransformFormulas = {
  scale?: Partial<Record<"x" | "y" | "z", string>>;
  rotation?: string;
};

export type ComponentBehaviorProperty =
  | {
      id: string;
      key: string;
      kind: "visibility";
      default: boolean;
      formula?: string;
    }
  | {
      id: string;
      key: string;
      kind: "materialChoice";
      default: Material;
      choices: Material[];
      formula?: string;
    }
  | {
      id: string;
      key: string;
      kind: "repeat";
      default: number;
      min: number;
      max: number;
      formula?: string;
    };

export type ComponentBehaviorDefinition = {
  schemaVersion: 1;
  revision: number;
  properties: ComponentBehaviorProperty[];
};

export type ComponentBehaviorValue = boolean | Material | number;

export type ComponentDefinition = {
  id: string;
  name: string;
  solids: ComponentSolid[];
  parameters?: Record<string, ComponentNumberParameterDefinition>;
  behavior?: ComponentBehaviorDefinition;
};

export type ComponentInstance = {
  id: string;
  name: string;
  definitionId: string;
  position: Vec3;
  rotation: number;
  scale: Vec3;
  levelId: string;
  parameterOverrides?: Record<string, number>;
  formulas?: ComponentTransformFormulas;
  behaviorRevision?: number;
  behaviorOverrides?: Record<string, ComponentBehaviorValue>;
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
  kind: "plan" | "section" | "schedule";
  levelId: string;
  scale: 50 | 100 | 200;
  position: [number, number];
  size: [number, number];
  cropCenter?: [number, number];
  locked?: boolean;
  displayStyle?: "technical" | "presentation";
  sectionCalloutId?: string;
  sectionX?: number;
  scheduleScope?: "project" | "level";
};

export type DrawingRevision = {
  id: string;
  code: string;
  description: string;
  issuedAt: string;
};

export type DrawingIssue = {
  id: string;
  code: string;
  title: string;
  purpose: "information" | "review" | "tender" | "construction" | "record";
  status: "draft" | "issued" | "superseded";
  issuedAt: string;
  issuedBy: string;
  checkedBy?: string;
  sheetRevisions: Array<{ sheetId: string; revisionCode: string }>;
};

export type DrawingSheet = {
  id: string;
  number: string;
  name: string;
  paper: "A3";
  revision: string;
  revisions?: DrawingRevision[];
  views: SheetView[];
};

export type PublishingStandardsProfile = {
  id: string;
  name: string;
  titleBlockTemplateId: string;
  titleBlockTemplateName: string;
  paper: {
    widthMm: number;
    heightMm: number;
    marginsMm: { top: number; right: number; bottom: number; left: number };
  };
  requiredMetadata: Array<"projectNumber" | "client" | "author">;
  metadata: { projectNumber: string; client: string; author: string };
};

export type ProjectPublishing = {
  activeProfileId: string;
  profiles: PublishingStandardsProfile[];
};

export type SiteLocation = {
  latitude: number;
  longitude: number;
  elevation: number;
  trueNorth: number;
  timeZone: string;
};

export type Georeference = {
  localOrigin: Vec3;
  easting: number;
  northing: number;
  elevation: number;
  rotationToTrueNorth: number;
  crs: {
    authority?: string;
    code?: string;
    wktIdentifier?: string;
    axisOrder?: "longitude-latitude" | "easting-northing";
    horizontalUnit?: "degrees" | "metres";
  };
  units: "metres" | "international-feet";
  provenance: {
    source: string;
    importedAt?: string;
    operation?: CrsOperationProvenance;
  };
  confidence?: number;
  horizontalAccuracy?: number;
};

export type TerrainPoint = {
  id: string;
  position: Vec3;
};

export type RoadProfilePoint = { station: number; elevation: number };
export type RoadCorridor = {
  id: string;
  name: string;
  alignment: Array<[number, number]>;
  profile: RoadProfilePoint[];
  width: number;
  crossfall: number;
  sideSlopes: { cut: number; fill: number };
  catchWidth: number;
  material: string;
  provenance: { source: string; createdAt: string; createdBy?: string };
};

export type ClimateSummary = {
  sourceName: string;
  locationName: string;
  recordCount: number;
  dryBulbMean: number;
  dryBulbMinimum: number;
  dryBulbMaximum: number;
  relativeHumidityMean: number;
  globalHorizontalRadiation: number;
  directNormalRadiation: number;
  diffuseHorizontalRadiation: number;
  heatingDegreeHours: number;
  coolingDegreeHours: number;
};

export type ProjectSite = {
  location: SiteLocation;
  georeference?: Georeference;
  terrainPoints: TerrainPoint[];
  analysisInstant?: string;
  climateSummary?: ClimateSummary;
};

export type CoordinationIssueEvent = {
  id: string;
  issueId: string;
  revision: number;
  type: "status-transition";
  fromStatus: CoordinationIssue["status"];
  toStatus: CoordinationIssue["status"];
  role: "author" | "coordinator" | "reviewer";
  actor: string;
  createdAt: string;
};

export type CoordinationIssue = {
  id: string;
  title: string;
  description: string;
  status: "open" | "in-progress" | "resolved" | "closed";
  priority: "critical" | "high" | "medium" | "low";
  assignedTo: string;
  sourceClashId?: string;
  viewpoint?: VisualizationCamera;
  components?: BcfComponentState;
  snapshot?: BcfSnapshot;
  comments: Array<{
    id: string;
    author: string;
    text: string;
    createdAt: string;
  }>;
  revision?: number;
  events?: CoordinationIssueEvent[];
  createdAt: string;
  updatedAt: string;
};

export type IdsSpecificationResult = {
  id: string;
  name: string;
  status: "passed" | "failed" | "not-evaluated";
  message: string;
  entityIds: string[];
};

export type IdsValidationRun = {
  id: string;
  schemaVersion: 1;
  format: "ids-validation-results";
  projectId: string;
  modelRevision: string;
  idsTitle: string;
  validator: string;
  sourceName: string;
  importedAt: string;
  passed: number;
  failed: number;
  notEvaluated: number;
  specifications: IdsSpecificationResult[];
};

export type AiAuditCommandType =
  | "create_wall"
  | "place_opening"
  | "create_slab"
  | "create_roof"
  | "create_column"
  | "create_beam"
  | "create_dimension"
  | "create_annotation"
  | "create_room_tag"
  | "create_direct_solid"
  | "edit_direct_solid"
  | "edit_component_solid"
  | "set_material"
  | "update_entity"
  | "delete_entity"
  | "move_entity";

export type AiAuditRecord = {
  id: string;
  label: string;
  source: "ai";
  appliedAt: string;
  baseRevision: string;
  resultingRevision: string;
  commandTypes: AiAuditCommandType[];
  affectedIds: string[];
  imageProvenance?: Array<{
    id: string;
    purpose: "screenshot" | "render" | "reference";
    mediaType: "image/png";
    width: number;
    height: number;
    bytes: number;
    sha256: string;
    projectRevision: string;
  }>;
};

export type FederatedModelReference = {
  id: string;
  name: string;
  sourcePath: string;
  format: "ifc";
  translation: Vec3;
  rotationY: number;
  visible: boolean;
  linkedAt: string;
  sourceChecksum?: string;
  reloadedAt?: string;
  content?: Omit<Project, "federatedModels">;
};

export type PointCloudRegistration = {
  method:
    | "control-points-rigid"
    | "control-points-uniform-scale"
    | "automatic-icp-rigid";
  translation: Vec3;
  rotationY: number;
  scale: number;
  controlPointCount: number;
  rmsResidual: number;
  confidence: number;
  source: string;
  automaticProvenance?: {
    algorithm: "deterministic-point-to-point-icp-v1";
    sourceDatasetId: string;
    targetDatasetId: string;
    sourceRevision: string;
    targetRevision: string;
    sampledSourcePointCount: number;
    sampledTargetPointCount: number;
    inlierRatio: number;
    iterations: number;
    rmsHistory: number[];
  };
};

export type CrsOperationProvenance = {
  operation:
    | "EPSG:4326-to-EPSG:3857"
    | "EPSG:3857-to-EPSG:4326"
    | "identity"
    | "project-local-affine";
  sourceCrs: string;
  targetCrs: string;
  sourceAxisOrder: "longitude-latitude" | "easting-northing" | "local-x-z";
  targetAxisOrder: "longitude-latitude" | "easting-northing" | "local-x-z";
  sourceUnit: "degrees" | "metres" | "international-feet";
  targetUnit: "degrees" | "metres" | "international-feet";
  formula: string;
  latitudeClamp?: { minimum: number; maximum: number; applied: boolean };
};

export type PointCloudSemanticSegment = {
  id: string;
  classification:
    "ground-candidate" | "vertical-candidate" | "elevated-candidate";
  pointIndices: number[];
  confidence: number;
};

export type PointCloudDataset = {
  id: string;
  name: string;
  sourceName: string;
  format: "xyz" | "csv" | "ply" | "las" | "laz" | "e57";
  importedAt: string;
  visible: boolean;
  translation: Vec3;
  registration?: PointCloudRegistration;
  coordinateReferenceSystem?: string;
  reprojection?: CrsOperationProvenance;
  binaryAdapterProvenance?: {
    protocol: "formai.binary-point-cloud/1";
    providerId: string;
    providerVersion: string;
    license: string;
    jobId: string;
    requestSha256: string;
    sourceSha256: string;
    outputSha256: string;
    sourceCrs: string | null;
    completedAt: string;
    diagnostics: string[];
  };
  semanticClassification?: {
    algorithm: "deterministic-local-geometry-rules-v1";
    datasetRevision: string;
    proposalHash: string;
    reviewedAt: string;
    sampleCount: number;
    segments: PointCloudSemanticSegment[];
    qualification: "reviewed-proposal-not-certified";
  };
  crsAdapterProvenance?: {
    protocolVersion: 1;
    provider: "bundled-formula" | "external-proj-sidecar";
    engine: string;
    engineVersion: string;
    engineLicense: string;
    operationId: string;
    requestSha256: string;
    inputSha256: string;
    outputSha256: string;
    accuracyMetres: number | null;
    ballpark: boolean;
    diagnostics: string[];
  };
  pointCount: number;
  positions: number[];
  bounds: { minimum: Vec3; maximum: Vec3 };
};

export type SkpSceneNode = {
  id: string;
  kind: "group" | "component-instance" | "mesh";
  name: string;
  tagId?: string;
  visible: boolean;
  materialMappingId?: string;
  transform: number[];
  definitionId?: string;
  mesh?: { vertices: Vec3[]; faces: number[][] };
  children: SkpSceneNode[];
};

export type SkpSceneSemantics = {
  version: 1;
  tags: Array<{ id: string; name: string; visible: boolean }>;
  definitions: Array<{ id: string; name: string }>;
  roots: SkpSceneNode[];
  pages: Array<{
    id: string;
    name: string;
    cameraId?: string;
    visibleTagIds: string[];
    styleId?: string;
    activeSectionPlaneIds: string[];
  }>;
  styles: Array<{
    id: string;
    name: string;
    settings: Record<string, string | number | boolean>;
  }>;
  sectionPlanes: Array<{
    id: string;
    name: string;
    normal: Vec3;
    offset: number;
    active: boolean;
  }>;
  materialMappings: Array<{
    id: string;
    sourceName: string;
    projectMaterial: Material;
    visible: boolean;
  }>;
  provenance?: {
    protocol: "formai.skp-adapter/1";
    providerId: string;
    adapterVersion: string;
    skpVersion: string;
    sourceSha256: string;
    outputSha256: string;
    importedAt: string;
  };
};

export type AuthoringTag = {
  id: string;
  name: string;
  visible: boolean;
  entityIds: string[];
};

export type AuthoringScene = {
  id: string;
  name: string;
  camera: VisualizationCamera;
  style: Record<string, string | number | boolean>;
  sectionPlanes: Array<{
    id: string;
    name: string;
    normal: Vec3;
    offset: number;
    active: boolean;
  }>;
  visibleTagIds: string[];
  selectedEntityIds: string[];
};

export type EmbeddedCatalogAsset = {
  id: string;
  name: string;
  category: string;
  definitionId: string;
  favorite: boolean;
};

/** Objects that are selected and moved together; groups can hold groups. */
export type ObjectGroup = { id: string; name: string; memberIds: string[] };

/** A construction line, or a point when it has no direction. World space. */
export type Guide = { id: string; point: Vec3; direction?: Vec3 };

export type ProjectAuthoring = {
  version: 1;
  tags: AuthoringTag[];
  scenes: AuthoringScene[];
  activeSceneId?: string;
  style: Record<string, string | number | boolean>;
  sectionPlanes: AuthoringScene["sectionPlanes"];
  embeddedAssets: EmbeddedCatalogAsset[];
  groups?: ObjectGroup[];
  hiddenIds?: string[];
  guides?: Guide[];
};

export type Project = {
  schemaVersion: 3;
  id: string;
  name: string;
  units: "metric";
  level: Level;
  levels: Level[];
  activeLevelId: string;
  bimTypes: BimType[];
  propertySets: BimPropertySet[];
  propertyTemplates?: IfcPropertyTemplate[];
  quantityMappings?: IfcQuantityMapping[];
  classifications?: BimClassification[];
  classificationReferences?: BimClassificationReference[];
  ifcImportDiagnostics?: IfcImportDiagnostic[];
  spatialHierarchy?: IfcSpatialHierarchy;
  zones?: IfcSemanticGroup[];
  groups?: IfcSemanticGroup[];
  distributionSystems?: IfcDistributionSystem[];
  materialAssociations?: IfcMaterialAssociation[];
  baseQuantities?: IfcBaseQuantity[];
  documents?: IfcDocumentReference[];
  ownerMetadata?: IfcOwnerMetadata;
  schedules?: IfcSchedule[];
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
  drawingIssues: DrawingIssue[];
  publishing: ProjectPublishing;
  federatedModels: FederatedModelReference[];
  coordinationIssues: CoordinationIssue[];
  aiAuditRecords: AiAuditRecord[];
  idsValidationRuns: IdsValidationRun[];
  pointCloudDatasets: PointCloudDataset[];
  roads: RoadCorridor[];
  site?: ProjectSite;
  visualization: ProjectVisualization;
  authoring: ProjectAuthoring;
  skpScene?: SkpSceneSemantics;
  updatedAt: string;
};

export const DEFAULT_PUBLISHING_PROFILE: PublishingStandardsProfile = {
  id: "profile-iso-a3",
  name: "ISO A3 office standard",
  titleBlockTemplateId: "title-block-iso-a3",
  titleBlockTemplateName: "ISO A3 landscape",
  paper: {
    widthMm: 420,
    heightMm: 297,
    marginsMm: { top: 10, right: 10, bottom: 10, left: 10 },
  },
  requiredMetadata: ["projectNumber", "client", "author"],
  metadata: {
    projectNumber: "UNASSIGNED",
    client: "UNASSIGNED",
    author: "UNASSIGNED",
  },
};

export const createEmptyProject = (name = "Untitled project"): Project => {
  const level: Level = {
    id: crypto.randomUUID(),
    name: "Ground floor",
    elevation: 0,
  };
  const projectId = crypto.randomUUID();
  return {
    schemaVersion: 3,
    id: projectId,
    name,
    units: "metric",
    level,
    levels: [level],
    activeLevelId: level.id,
    bimTypes: [],
    propertySets: [],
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
    federatedModels: [],
    coordinationIssues: [],
    aiAuditRecords: [],
    idsValidationRuns: [],
    pointCloudDatasets: [],
    roads: [],
    authoring: {
      version: 1,
      tags: [],
      scenes: [],
      style: {},
      sectionPlanes: [],
      embeddedAssets: [],
    },
    site: {
      location: {
        latitude: 0,
        longitude: 0,
        elevation: 0,
        trueNorth: 0,
        timeZone: "UTC",
      },
      terrainPoints: [],
    },
    publishing: {
      activeProfileId: DEFAULT_PUBLISHING_PROFILE.id,
      profiles: [structuredClone(DEFAULT_PUBLISHING_PROFILE)],
    },
    drawingIssues: [],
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
    visualization: createDefaultVisualization(),
    skpScene: {
      version: 1,
      tags: [{ id: "skp-tag-untagged", name: "Untagged", visible: true }],
      definitions: [],
      roots: [],
      pages: [],
      styles: [],
      sectionPlanes: [],
      materialMappings: [],
    },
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
  | "circle"
  | "arc"
  | "freehand"
  | "pushPull"
  | "profileEdit"
  | "cutOpening"
  | "polygonOpening"
  | "move"
  | "rotate"
  | "scale"
  | "followMe"
  | "sectionPlane"
  | "place"
  | "boxSelect"
  | "eraser"
  | "tape"
  | "offset"
  | "paint"
  | "polygon"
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

const MAX_RECIPE_COORDINATE = 1e9;
const MAX_RECIPE_POINTS = 10_000;
const MIN_RECIPE_LENGTH = 1e-7;

const validateRecipePoint = (point: Vec3, path: string): void => {
  if (
    !Array.isArray(point) ||
    point.length !== 3 ||
    point.some(
      (coordinate) =>
        !Number.isFinite(coordinate) ||
        Math.abs(coordinate) > MAX_RECIPE_COORDINATE,
    )
  )
    throw new Error(`${path} must contain finite supported coordinates`);
};

const validateDistinctSequence = (
  points: Vec3[],
  path: string,
  minimum: number,
): void => {
  if (!Array.isArray(points) || points.length < minimum)
    throw new Error(`${path} requires at least ${minimum} points`);
  points.forEach((point, index) =>
    validateRecipePoint(point, `${path}[${index}]`),
  );
  const distance = (left: Vec3, right: Vec3) =>
    Math.hypot(left[0] - right[0], left[1] - right[1], left[2] - right[2]);
  for (let index = 1; index < points.length; index += 1) {
    if (distance(points[index], points[index - 1]) <= MIN_RECIPE_LENGTH)
      throw new Error(`${path} contains adjacent duplicate points`);
  }
  if (
    minimum === 3 &&
    distance(points[0], points[points.length - 1]) <= MIN_RECIPE_LENGTH
  )
    throw new Error(`${path} must not repeat its first point`);
};

export const validateGeometryRecipe = (
  recipe: GeometryRecipe,
): GeometryRecipe => {
  let pointCount = 0;
  const count = (points: Vec3[]) => {
    pointCount += points.length;
    if (pointCount > MAX_RECIPE_POINTS)
      throw new Error("Geometry recipe exceeds the point limit");
  };
  if (recipe.kind === "edgeTreatment") {
    const source = recipe.source;
    if (
      source?.kind !== "extrusion" ||
      !Array.isArray(source.profile) ||
      source.profile.length > 256 ||
      !["fillet", "chamfer"].includes(recipe.operation) ||
      !Number.isFinite(recipe.distance) ||
      recipe.distance <= MIN_RECIPE_LENGTH ||
      !Number.isInteger(recipe.corner) ||
      recipe.corner < -1 ||
      recipe.corner >= source.profile.length
    )
      throw new Error(
        "Choose a valid exterior corner and positive distance on an extrusion with up to 256 corners.",
      );
    validateDistinctSequence(source.profile, "Extrusion profile", 3);
    count(source.profile);
    if (!Array.isArray(source.holes))
      throw new Error("Extrusion holes must be an array");
    source.holes.forEach((hole, index) => {
      validateDistinctSequence(hole, `Extrusion hole ${index}`, 3);
      count(hole);
    });
    if (
      !Number.isFinite(source.height) ||
      Math.abs(source.height) <= MIN_RECIPE_LENGTH ||
      Math.abs(source.height) > MAX_RECIPE_COORDINATE
    )
      throw new Error("Extrusion height must be finite and non-zero");
  } else if (recipe.kind === "sweep") {
    validateDistinctSequence(recipe.profile, "Sweep profile", 3);
    validateDistinctSequence(recipe.path, "Sweep path", 2);
    count(recipe.profile);
    count(recipe.path);
  } else if (recipe.kind === "loft") {
    if (!Array.isArray(recipe.sections) || recipe.sections.length < 2)
      throw new Error("Loft requires at least two sections");
    recipe.sections.forEach((section, index) => {
      validateDistinctSequence(section, `Loft section ${index}`, 3);
      count(section);
    });
    const vertexCount = recipe.sections[0].length;
    if (recipe.sections.some((section) => section.length !== vertexCount))
      throw new Error("Loft sections must have matching vertex counts");
  }
  return recipe;
};

export const hashGeometryRecipe = (recipe: GeometryRecipe): string => {
  validateGeometryRecipe(recipe);
  const input = canonicalJson(recipe);
  let hash = 0xcbf29ce484222325n;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= BigInt(input.charCodeAt(index));
    hash = BigInt.asUintN(64, hash * 0x100000001b3n);
  }
  return `fnv1a64-${hash.toString(16).padStart(16, "0")}`;
};

export const sweepRecipe = (profile: Vec3[], path: Vec3[]): SweepRecipe =>
  validateGeometryRecipe({ kind: "sweep", profile, path }) as SweepRecipe;

export const loftRecipe = (sections: Vec3[][]): LoftRecipe =>
  validateGeometryRecipe({ kind: "loft", sections }) as LoftRecipe;

export const createGeometryIdentity = (
  bodyId: string,
  recipe: GeometryRecipe,
  revision = 1,
): GeometryIdentity => {
  if (!bodyId || !Number.isSafeInteger(revision) || revision < 1)
    throw new Error(
      "Geometry identity requires a body ID and positive revision",
    );
  return { bodyId, revision, recipeHash: hashGeometryRecipe(recipe), recipe };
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
type LegacyVisualizationLight = Partial<VisualizationLight> &
  Pick<VisualizationLight, "id" | "name" | "kind" | "position"> & {
    intensity?: number;
  };
type LegacyVisualization = Omit<Partial<ProjectVisualization>, "lights"> & {
  lights?: LegacyVisualizationLight[];
};
type LegacyDirectSolid = Omit<DirectSolid, "geometry"> & {
  geometry?: GeometryIdentity;
};
type LegacyProject = Omit<
  Partial<Project>,
  | "schemaVersion"
  | "directSolids"
  | "componentDefinitions"
  | "visualization"
  | "authoring"
> & {
  schemaVersion?: 1 | 2 | 3;
  directSolids?: LegacyDirectSolid[];
  visualization?: LegacyVisualization;
  authoring?: Partial<ProjectAuthoring>;
  skpScene?: Partial<SkpSceneSemantics> & {
    layers?: Array<{ id?: string; name: string; visible?: boolean }>;
  };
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
  if (solid.geometry) return solid as T & { geometry: GeometryIdentity };
  return synchronizeExtrusionGeometry(solid);
};

const stableTextId = (value: string) => {
  let hash = 2166136261;
  for (const character of value.normalize("NFC")) {
    hash ^= character.charCodeAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
};

const isPoint = (value: unknown): value is Vec3 =>
  Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);
const isTextList = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === "string");

/** Keeps only well-formed groups, hidden marks and guides from a file. */
const organisation = (
  source: Partial<ProjectAuthoring> | undefined,
): Pick<ProjectAuthoring, "groups" | "hiddenIds" | "guides"> => {
  const groups = Array.isArray(source?.groups)
    ? source.groups.filter(
        (group) =>
          group &&
          typeof group.id === "string" &&
          typeof group.name === "string" &&
          isTextList(group.memberIds),
      )
    : [];
  const guides = Array.isArray(source?.guides)
    ? source.guides.filter(
        (guide) =>
          guide &&
          typeof guide.id === "string" &&
          isPoint(guide.point) &&
          (guide.direction === undefined ||
            (isPoint(guide.direction) && Math.hypot(...guide.direction) > 0.5)),
      )
    : [];
  return {
    ...(groups.length ? { groups } : {}),
    ...(isTextList(source?.hiddenIds) && source.hiddenIds.length
      ? { hiddenIds: source.hiddenIds }
      : {}),
    ...(guides.length ? { guides } : {}),
  };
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
  const defaultVisualization = createDefaultVisualization();
  const sourceVisualization = project.visualization;
  const visualization: ProjectVisualization = sourceVisualization
    ? {
        ...defaultVisualization,
        ...sourceVisualization,
        environment:
          sourceVisualization.environment ?? defaultVisualization.environment,
        cameras: sourceVisualization.cameras ?? defaultVisualization.cameras,
        renderProfiles:
          sourceVisualization.renderProfiles ??
          defaultVisualization.renderProfiles,
        materialBindings:
          sourceVisualization.materialBindings ??
          defaultVisualization.materialBindings,
        assetInstances: sourceVisualization.assetInstances ?? [],
        lights: (sourceVisualization.lights ?? []).map((light) => ({
          ...light,
          target: light.target ?? [
            light.position[0],
            light.position[1] - 1,
            light.position[2],
          ],
          colorTemperature: light.colorTemperature ?? 3000,
          luminousPower: light.luminousPower ?? light.intensity ?? 1000,
          efficacy: light.efficacy ?? 100,
          coneAngle: light.coneAngle ?? Math.PI / 3,
          coneBlend: light.coneBlend ?? 0.15,
          width: light.width ?? 0.6,
          height: light.height ?? 0.6,
          enabled: light.enabled ?? true,
          castShadow: light.castShadow ?? true,
        })),
      }
    : defaultVisualization;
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
    schemaVersion: 3,
    level: levels.find((item) => item.id === activeLevelId) ?? levels[0],
    levels,
    ...(project.skpScene
      ? {
          skpScene: {
            version: 1 as const,
            tags: (project.skpScene.tags ?? project.skpScene.layers ?? []).map(
              (tag, index) => ({
                id:
                  tag.id?.trim() ||
                  `skp-tag-${index}-${stableTextId(tag.name)}`,
                name: tag.name,
                visible: tag.visible ?? true,
              }),
            ),
            definitions: project.skpScene.definitions ?? [],
            roots: project.skpScene.roots ?? [],
            pages: project.skpScene.pages ?? [],
            styles: project.skpScene.styles ?? [],
            sectionPlanes: project.skpScene.sectionPlanes ?? [],
            materialMappings: project.skpScene.materialMappings ?? [],
            provenance: project.skpScene.provenance,
          },
        }
      : {}),
    activeLevelId,
    authoring: {
      version: 1,
      tags: project.authoring?.tags ?? [],
      scenes: project.authoring?.scenes ?? [],
      activeSceneId: project.authoring?.activeSceneId,
      style: project.authoring?.style ?? {},
      sectionPlanes: project.authoring?.sectionPlanes ?? [],
      embeddedAssets: project.authoring?.embeddedAssets ?? [],
      ...organisation(project.authoring),
    },
    bimTypes: project.bimTypes ?? [],
    propertySets: project.propertySets ?? [],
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
        parameters: definition.parameters ?? {},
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
    federatedModels: project.federatedModels ?? [],
    coordinationIssues: (project.coordinationIssues ?? []).map((issue) => ({
      ...issue,
      viewpoint: issue.viewpoint
        ? {
            ...issue.viewpoint,
            projection: issue.viewpoint.projection ?? "perspective",
          }
        : undefined,
      components: issue.components
        ? {
            selection: issue.components.selection ?? [],
            visibility: issue.components.visibility,
            coloring: issue.components.coloring ?? [],
          }
        : undefined,
      revision:
        Number.isInteger(issue.revision) && (issue.revision ?? -1) >= 0
          ? issue.revision
          : 0,
      events: issue.events ?? [],
    })),
    aiAuditRecords: project.aiAuditRecords ?? [],
    idsValidationRuns: project.idsValidationRuns ?? [],
    pointCloudDatasets: (project.pointCloudDatasets ?? []).map((dataset) => ({
      ...dataset,
      translation: dataset.registration?.translation ??
        dataset.translation ?? [0, 0, 0],
    })),
    roads: structuredClone(project.roads ?? []),
    site: project.site ?? {
      location: {
        latitude: 0,
        longitude: 0,
        elevation: 0,
        trueNorth: 0,
        timeZone: "UTC",
      },
      terrainPoints: [],
    },
    visualization,
    publishing: project.publishing ?? {
      activeProfileId: DEFAULT_PUBLISHING_PROFILE.id,
      profiles: [structuredClone(DEFAULT_PUBLISHING_PROFILE)],
    },
    drawingIssues: structuredClone(project.drawingIssues ?? []),
    sheets: (project.sheets?.length
      ? project.sheets
      : [
          {
            id: `sheet-${project.id}`,
            number: "A-101",
            name: "Plans and sections",
            paper: "A3" as const,
            revision: "00",
            views: [
              {
                id: `view-${project.id}`,
                name: `${levels[0].name} plan`,
                kind: "plan" as const,
                levelId: levels[0].id,
                scale: 100 as const,
                position: [20, 20] as [number, number],
                size: [270, 220] as [number, number],
              },
            ],
          },
        ]
    ).map((sheet) => ({
      ...sheet,
      views: sheet.views.map((view) => ({
        ...view,
        ...(view.kind === "schedule"
          ? { scheduleScope: view.scheduleScope ?? "project" }
          : {}),
      })),
    })),
  } as Project;
};
