import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { open, save } from "@tauri-apps/plugin-dialog";
import {
  Box,
  BrickWall,
  ChevronDown,
  Circle,
  CircleHelp,
  Cloud,
  Command,
  Activity,
  Download,
  Upload,
  Eye,
  FileText,
  Footprints,
  ScanLine,
  TextCursorInput,
  Layers3,
  Maximize2,
  Plus,
  MousePointer2,
  Search,
  PanelLeft,
  PanelRight,
  Ruler,
  Save,
  DoorOpen,
  Grid2X2,
  Pencil,
  RectangleHorizontal,
  Spline,
  PenLine,
  Pentagon,
  Move,
  MoveUp,
  SquareDashed,
  Columns2,
  UnfoldHorizontal,
  Sparkles,
  SquareStack,
  Sun,
  Undo2,
  Redo2,
  Copy,
  RotateCw,
  Route,
  Slice,
  Eraser,
  Frame,
  Group,
  Hexagon,
  PaintBucket,
  SquareDashedMousePointer,
  Scaling,
  Trash2,
  Home,
  Map,
  PackageCheck,
  Warehouse,
  WandSparkles,
  Minus,
} from "lucide-react";
import "./App.css";
import { useEditorStore } from "./store";
import type { SolidTool } from "./solid-tools";
import { isCanvasTool, TOOL_HINTS } from "./tool-hints";
import { NavigationControls } from "./NavigationControls";
import { LazyWorkspaceBoundary } from "./LazyWorkspaceBoundary";
const ComponentAuthoringPanel = lazy(() =>
  import("./ComponentAuthoringPanel").then((module) => ({
    default: module.ComponentAuthoringPanel,
  })),
);
const ProductionWorkspace = lazy(() =>
  import("./ProductionWorkspace").then((module) => ({
    default: module.ProductionWorkspace,
  })),
);
const ModelLibraryPanel = lazy(() =>
  import("./ModelLibraryPanel").then(({ ModelLibraryPanel }) => ({
    default: ModelLibraryPanel,
  })),
);
const Viewport = lazy(() =>
  import("./Viewport").then((module) => ({ default: module.Viewport })),
);
import type {
  AlignedDimension,
  Beam,
  Column,
  ComponentDefinition,
  ComponentInstance,
  DirectSolid,
  DrawingRevision,
  EditorTool,
  GridAxis,
  HostedOpening,
  Material,
  Project,
  Roof,
  Room,
  SectionCallout,
  Slab,
  Stair,
  TextAnnotation,
  VisualizationEnvironment,
  VisualizationRenderProfile,
  Wall,
} from "./model";
import {
  createProjectFromTemplate,
  PROJECT_TEMPLATES,
  type ProjectTemplateId,
} from "./project-templates";
import {
  createSupertallProject,
  DEFAULT_SUPERTALL_CONFIG,
  type SupertallConfig,
} from "./supertall-generator";
import { createConstructionPackage } from "./construction-systems";
import { detectModelClashes, type ModelClash } from "./clash-detection";
import {
  createCoordinationAdvice,
  type CoordinationAdvice,
} from "./coordination-ai";
import { createFederatedCoordinationProject } from "./federation";
import {
  refreshedFederatedReference,
  sha256Text,
  sourceState,
  withoutNestedFederation,
} from "./federation-reference";
import { createNorthlightCompleteWorkflowDemo } from "./demo-projects";
import {
  approveEvidence,
  evaluateConstructionQualification,
  loadConstructionQualification,
  revokeEvidence,
  saveConstructionQualification,
  type ConstructionQualification,
} from "./construction-qualification";
import {
  createCalculixPackage,
  createIdsDocument,
  createOpenSeesPackage,
  createPdalPipeline,
  OPEN_SOURCE_TOOLCHAIN,
} from "./open-source-toolchain";
import {
  BCF_IMPORT_LIMITS,
  createBcfArchive,
  importBcfArchive,
} from "./bcf-archive";
import { parseIdsValidationResults } from "./ids-results";
import {
  alignPointCloudMinimumToElevation,
  centerPointCloudXZ,
  extractTerrainPoints,
  MAX_POINT_CLOUD_FILE_BYTES,
  parsePointCloud,
  previewPointCloudIcp,
  resetPointCloudTranslation,
} from "./point-cloud";
import { solveControlPointRegistration } from "./georeference";
import { projectSiteOrigin } from "./crs-reprojection";
import {
  previewBundledPointCloudReprojection,
  type PointCloudCrsPreview,
} from "./point-cloud-crs";
import { qualifyClashesExactly, type ExactClashResult } from "./exact-clash";
import {
  nextProjectRevision,
  prepareProjectDocument,
} from "./project-document";
import { resolveStartupProjects } from "./project-recovery";
import { isTauriRuntime } from "./geometry-client";
import type { ViewMode } from "./Viewport";
import { projectWithLiveCamera } from "./live-camera";
import type { ProductionWorkspaceTab } from "./ProductionWorkspace";
import {
  WORKSPACE_COMMANDS,
  workspaceCommand,
  type PrimaryWorkspaceId,
} from "./workspace-navigation";
import type { RoadGradingPreview } from "./road-corridor";
import { ExplorePanel } from "./ExplorePanel";
import { createExploreStops } from "./explore";
import { MATERIAL_CATALOG } from "./materials";
import type { RenderQuality } from "./render-scene";
import { groupMembers, hiddenIds } from "./organise";
import { SelectionActions } from "./SelectionActions";
import {
  createRenderJob,
  loadRenderHistory,
  prependRenderJob,
  saveRenderHistory,
  updateRenderJob,
  type RenderJobRecord,
} from "./render-history";
import { createAiProjectContext, describeAiContext } from "./ai-context";
import { createAiAuditDashboard, createAiAuditRecord } from "./ai-governance";
import {
  appendAiAuditRecord,
  auditRecordsForRevision,
  loadAiAuditHistory,
  saveAiAuditHistory,
  type AiAuditLoadResult,
} from "./ai-audit-history";
import { sha256CanonicalSync } from "./deterministic-hash";
import {
  AI_IMAGE_LIMITS,
  imageProvenance,
  sanitizeAiImage,
  validateAiImageSet,
  type AiImageAttachment,
  type AiImagePurpose,
} from "./ai-images";
import { visualAssetLibrary } from "./visual-assets";
import { capabilitySummary } from "./product-capabilities";
import { createCameraAnimationManifest } from "./camera-animation";
import type {
  AnimationCommand,
  AnimationEvent,
} from "./camera-animation-playback";
import {
  isValidSheetFrame,
  panPlanViewportCenter,
  planViewportWindow,
  sheetPanMoved,
} from "./sheet-viewports";
import { analyzeDocumentation } from "./documentation-diagnostics";
import {
  createPrintableHtml,
  createPublicationPackage,
  preflightPublication,
  PublishingPreflightError,
} from "./publishing";
import { createPdfRenderPackage, renderPdfPackage } from "./pdf-publishing";
import { analyzeProposal } from "./ai-proposal";
import {
  approvePlanStage,
  cancelAiPlan,
  completePlanStage,
  createLocalArchitecturalPlan,
  planStageToProposal,
  type AiPlan,
} from "./ai-plan";
import { analyzeLighting } from "./lighting-diagnostics";
import { analyzeDaylight } from "./daylight-analysis";
import { parseEpwWeather, type WeatherSummary } from "./weather-analysis";
import { analyzeEarlyEnergy } from "./energy-analysis";
import {
  createEnergySimulationJob,
  fakeEnergySimulationAdapter,
  hashEnergyWeatherFile,
  runEnergySimulation,
  stringifyNormalizedEnergyModel,
  validateEnergySimulationOutput,
  type EnergyEngineAdvertisement,
  type EnergySimulationJob,
  type EnergyWeatherProvenance,
  type ValidatedEnergySimulation,
} from "./energy-simulation";
import {
  createDesignReviewProposal,
  runDesignReview,
  type DesignReviewResult,
} from "./design-review";
import { exportProjectDxf, parseDxfLines } from "./dxf";
import {
  mapDwgInterchange,
  validateDwgCapabilities,
  validateDwgInterchange,
  type DwgCapabilities,
  type DwgInterchange,
} from "./dwg";
import { markComplianceStale } from "./compliance-engine";
import { createQuantitySchedule } from "./quantities";
import type { ModelTransaction } from "./model-command";
import { parseAiModelTransaction } from "./ai-tool-contract";
import {
  AI_PROVIDER_LABELS,
  DesignAssistantPanel,
  type AiCapabilities,
  type AiSettings,
} from "./DesignAssistantPanel";

const tools: {
  id: EditorTool;
  label: string;
  icon: typeof MousePointer2;
  key: string;
}[] = [
  { id: "select", label: "Select", icon: MousePointer2, key: "V" },
  {
    id: "boxSelect",
    label: "Box select",
    icon: SquareDashedMousePointer,
    key: "⇧V",
  },
  { id: "move", label: "Move", icon: Move, key: "M" },
  { id: "wall", label: "Wall", icon: BrickWall, key: "W" },
  { id: "slab", label: "Slab", icon: Box, key: "S" },
  { id: "roof", label: "Roof", icon: Warehouse, key: "R" },
  { id: "stair", label: "Stair", icon: Footprints, key: "T" },
  { id: "door", label: "Door", icon: DoorOpen, key: "D" },
  { id: "window", label: "Window", icon: Maximize2, key: "N" },
  { id: "grid", label: "Grid", icon: Grid2X2, key: "G" },
  { id: "column", label: "Column", icon: Columns2, key: "K" },
  { id: "beam", label: "Beam", icon: BrickWall, key: "B" },
  { id: "line", label: "Line / Face", icon: Pencil, key: "L" },
  { id: "rectangle", label: "Rectangle", icon: RectangleHorizontal, key: "Q" },
  { id: "circle", label: "Circle", icon: Circle, key: "I" },
  { id: "polygon", label: "Polygon", icon: Hexagon, key: "⇧G" },
  { id: "arc", label: "Arc", icon: Spline, key: "U" },
  { id: "freehand", label: "Freehand face", icon: PenLine, key: "F" },
  { id: "cutOpening", label: "Cut opening", icon: SquareStack, key: "H" },
  {
    id: "polygonOpening",
    label: "Polygon opening",
    icon: Pentagon,
    key: "J",
  },
  { id: "pushPull", label: "Push / Pull", icon: MoveUp, key: "P" },
  { id: "offset", label: "Offset", icon: Frame, key: "⇧F" },
  { id: "profileEdit", label: "Edit profile", icon: SquareDashed, key: "E" },
  { id: "followMe", label: "Follow Me", icon: Route, key: "" },
  { id: "rotate", label: "Rotate", icon: RotateCw, key: "O" },
  { id: "scale", label: "Scale", icon: Scaling, key: "X" },
  { id: "eraser", label: "Eraser", icon: Eraser, key: "⇧E" },
  { id: "paint", label: "Paint", icon: PaintBucket, key: "⇧B" },
  { id: "tape", label: "Tape measure", icon: Ruler, key: "⇧T" },
  { id: "dimension", label: "Dimension", icon: UnfoldHorizontal, key: "Y" },
  { id: "text", label: "Text", icon: TextCursorInput, key: "A" },
  { id: "section", label: "Section callout", icon: ScanLine, key: "C" },
  { id: "sectionPlane", label: "Section plane", icon: Slice, key: "Z" },
];

const solidTools: {
  id: SolidTool;
  label: string;
  title: string;
  many?: boolean;
}[] = [
  {
    id: "union",
    label: "Union",
    title: "Join the selected solids",
    many: true,
  },
  {
    id: "shell",
    label: "Outer shell",
    title: "Join the selected solids and fill hollows sealed inside",
    many: true,
  },
  {
    id: "subtract",
    label: "Subtract",
    title: "Cut the second solid out of the first and remove it",
  },
  {
    id: "trim",
    label: "Trim",
    title: "Cut the second solid out of the first and keep both",
  },
  { id: "intersect", label: "Intersect", title: "Keep only the overlap" },
  {
    id: "split",
    label: "Split",
    title: "Break two overlapping solids into separate pieces",
  },
];

const DEFAULT_AI_SETTINGS: AiSettings = {
  schemaVersion: 1,
  provider: "local",
  contextScope: "active_level",
  openaiModel: "gpt-4o-mini",
  openaiBaseUrl: "https://api.openai.com/v1",
  anthropicModel: "claude-haiku-4-5",
};

type Entity =
  | Wall
  | Slab
  | Roof
  | Stair
  | GridAxis
  | Column
  | Beam
  | DirectSolid
  | ComponentInstance
  | HostedOpening
  | Room
  | AlignedDimension
  | TextAnnotation
  | SectionCallout;

function App() {
  const {
    project,
    activeTool,
    selectedId,
    selectedIds,
    history,
    future,
    setTool,
    select,
    replaceProject,
    documentId,
    replaceProjectUndoable,
    setActiveLevel,
    updateVisualizationCamera,
    updateVisualizationEnvironment,
    updateRenderProfile,
    createLevel,
    duplicateLevel,
    updateLevel,
    deleteLevel,
    updateEntity,
    updateSite,
    updateGeoreference,
    updateSiteAnalysisInstant,
    updateClimateSummary,
    replaceTerrainPoints,
    flattenTerrainRegion,
    createRoad,
    removeRoad,
    previewRoadGrading,
    applyRoadGrading,
    applyCoordinationIssueImport,
    addIdsValidationRun,
    addPointCloudDataset,
    updatePointCloudDataset,
    applyPointCloudIcp,
    applyPointCloudCrsPreview,
    removePointCloudDataset,
    addFederatedModel,
    updateFederatedModel,
    removeFederatedModel,
    updatePublishing,
    updateSheet,
    updateSheetView,
    addSheetView,
    deleteSelection,
    duplicateSelection,
    moveSelection,
    createComponentFromSelection,
    explodeComponentInstance,
    transformComponentInstances,
    openComponent,
    paint,
    setPaint,
    selectMany,
    applyTransaction,
    selectAll,
    undo,
    redo,
  } = useEditorStore();
  const [operation, setOperation] = useState<{
    tone: "idle" | "busy" | "success" | "error";
    message: string;
  }>({ tone: "idle", message: "Model healthy" });
  const [crsPreview, setCrsPreview] = useState<PointCloudCrsPreview | null>(
    null,
  );
  const [roadPreview, setRoadPreview] = useState<RoadGradingPreview | null>(
    null,
  );
  const [isolatePlan, setIsolatePlan] = useState(true);
  const [snapStep, setSnapStep] = useState(0.5);
  const [viewMode, setViewMode] = useState<ViewMode>("perspective");
  const [animationCommand, setAnimationCommand] = useState<AnimationCommand>();
  const [animationEvent, setAnimationEvent] = useState<AnimationEvent>();
  const [showSheet, setShowSheet] = useState(false);
  const [showModelStructure, setShowModelStructure] = useState(
    () => window.innerWidth > 950,
  );
  const [showInspector, setShowInspector] = useState(
    () => window.innerWidth > 950,
  );
  const [projectPanelTab, setProjectPanelTab] = useState<
    "scene" | "assets" | "materials"
  >("scene");
  const [modelQuery, setModelQuery] = useState("");
  const [modelFilter, setModelFilter] = useState<
    "all" | "architecture" | "documentation"
  >("all");
  const [showHelp, setShowHelp] = useState(false);
  const [showCapabilities, setShowCapabilities] = useState(false);
  const [showExchangeMenu, setShowExchangeMenu] = useState(false);
  const [activeWorkspace, setActiveWorkspace] =
    useState<PrimaryWorkspaceId>("design");
  const [productionTab, setProductionTab] =
    useState<ProductionWorkspaceTab>("authoring");
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [commandQuery, setCommandQuery] = useState("");
  const commandPaletteRef = useRef<HTMLElement>(null);
  const commandPaletteReturnFocusRef = useRef<HTMLElement | null>(null);
  const openCommandPalette = () => {
    commandPaletteReturnFocusRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    setCommandPaletteOpen(true);
  };
  const closeCommandPalette = () => {
    setCommandPaletteOpen(false);
    window.requestAnimationFrame(() =>
      commandPaletteReturnFocusRef.current?.focus(),
    );
  };
  const [weatherSummary, setWeatherSummary] = useState<WeatherSummary | null>(
    null,
  );
  const [weatherError, setWeatherError] = useState<string | null>(null);
  const [energyWeather, setEnergyWeather] =
    useState<EnergyWeatherProvenance | null>(null);
  const [energySimulation, setEnergySimulation] =
    useState<ValidatedEnergySimulation | null>(null);
  const [energySimulationJob, setEnergySimulationJob] =
    useState<EnergySimulationJob | null>(null);
  const [energySimulationStatus, setEnergySimulationStatus] = useState(
    "No external simulation run imported.",
  );
  const [showTemplates, setShowTemplates] = useState(false);
  const [showDemos, setShowDemos] = useState(false);
  const [showProjectHealth, setShowProjectHealth] = useState(false);
  const [selectedTemplateId, setSelectedTemplateId] =
    useState<ProjectTemplateId>("sunlight-villa");
  const [templateCollection, setTemplateCollection] = useState<
    "all" | "construction" | "architecture" | "visualization"
  >("all");
  const [towerConfig, setTowerConfig] = useState<SupertallConfig>(
    DEFAULT_SUPERTALL_CONFIG,
  );
  const [levelWindow, setLevelWindow] = useState(12);
  const [qualification, setQualification] = useState<ConstructionQualification>(
    () => loadConstructionQualification(window.localStorage, project),
  );
  const [confirmation, setConfirmation] = useState<{
    title: string;
    message: string;
    confirmLabel: string;
    destructive?: boolean;
    onConfirm: () => void | Promise<void>;
    onCancel?: () => void | Promise<void>;
  } | null>(null);
  const [sectionX, setSectionX] = useState(0);
  const [fitToken, setFitToken] = useState(1);
  const [navigationMode, setNavigationMode] = useState<
    "orbit" | "pan" | "walk" | "fly"
  >("orbit");
  const exitNavigation = useCallback(() => setNavigationMode("orbit"), []);
  const [reducedMotion, setReducedMotion] = useState(
    () =>
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false,
  );
  const [zoomCommand, setZoomCommand] = useState(0);
  const [explore, setExplore] = useState(false);
  const [exploreStopId, setExploreStopId] = useState("arrival");
  const [exploreCameraToken, setExploreCameraToken] = useState(0);
  const [touring, setTouring] = useState(false);
  const [showRoofs, setShowRoofs] = useState(true);
  const [isolateExploreLevel, setIsolateExploreLevel] = useState(false);
  const [assetRetryToken, setAssetRetryToken] = useState(0);
  const visualAssetStatuses = useSyncExternalStore(
    visualAssetLibrary.subscribe,
    visualAssetLibrary.getSnapshot,
    visualAssetLibrary.getSnapshot,
  );
  const visualAssetProblems = visualAssetStatuses.filter(
    ({ status }) => status === "degraded" || status === "failed",
  );
  const lightingDiagnostics = useMemo(
    () => analyzeLighting(project),
    [project],
  );
  const lightingErrors = lightingDiagnostics.filter(
    ({ severity }) => severity === "error",
  );
  const daylightAnalysis = useMemo(
    () =>
      analyzeDaylight(
        project,
        new Date(project.site?.analysisInstant ?? Date.now()),
      ),
    [project],
  );
  const synchronizeSunStudy = () =>
    updateVisualizationEnvironment({
      sunDirection: daylightAnalysis.solar.direction,
      sunIntensity: daylightAnalysis.solar.aboveHorizon
        ? project.visualization.environment.sunIntensity || 2.2
        : 0,
    });
  const activeClimateSummary =
    weatherSummary ?? project.site?.climateSummary ?? null;
  const earlyEnergyAnalysis = useMemo(
    () =>
      activeClimateSummary
        ? analyzeEarlyEnergy(project, activeClimateSummary)
        : null,
    [project, activeClimateSummary],
  );
  const selectSunStudyInstant = (instant: string | null) => {
    if (!instant) return;
    updateSiteAnalysisInstant(instant);
    const solar = analyzeDaylight(project, new Date(instant)).solar;
    updateVisualizationEnvironment({
      sunDirection: solar.direction,
      sunIntensity: solar.aboveHorizon
        ? project.visualization.environment.sunIntensity || 2.2
        : 0,
    });
  };
  const retryVisualAssets = () => {
    visualAssetLibrary.retryFailed();
    setAssetRetryToken((token) => token + 1);
  };
  const [projectPath, setProjectPath] = useState<string | null>(null);
  const [savedRevision, setSavedRevision] = useState(project.updatedAt);
  const [startupComplete, setStartupComplete] = useState(false);
  const [rendererAvailable, setRendererAvailable] = useState(false);
  const [rendererMessage, setRendererMessage] = useState("Checking renderer…");
  const [geometryStatus, setGeometryStatus] = useState("Desktop only");
  const [bimAvailable, setBimAvailable] = useState(false);
  const [bimMessage, setBimMessage] = useState("Checking IFC exporter…");
  const [dwgCapabilities, setDwgCapabilities] =
    useState<DwgCapabilities | null>(null);
  const [dwgMessage, setDwgMessage] = useState(
    "Checking licensed DWG adapter…",
  );
  const [rendering, setRendering] = useState(false);
  const [activeRenderJob, setActiveRenderJob] = useState<string | null>(null);
  const [renderProgress, setRenderProgress] = useState<{
    jobId: string;
    stage: string;
    progress: number;
    message: string;
    imagePath: string | null;
    sampleCount: number | null;
  } | null>(null);
  const [renderResult, setRenderResult] = useState<{
    jobId: string;
    outputPath: string;
    jobPath: string;
    elapsedMs: number;
    renderer: string;
    preset: string;
    aovs: string[];
    aovPaths: Record<string, string>;
    actualBackend: "gpu" | "cpu";
    fallbackReason: string | null;
    quality: RenderQuality;
  } | null>(null);
  const [renderHistory, setRenderHistory] = useState<RenderJobRecord[]>(() =>
    loadRenderHistory(window.localStorage),
  );
  const [aiCapabilities, setAiCapabilities] = useState<AiCapabilities | null>(
    null,
  );
  const [aiSettings, setAiSettings] = useState<AiSettings>(DEFAULT_AI_SETTINGS);
  const [aiMessage, setAiMessage] = useState("Checking AI providers…");
  const [aiConfigOpen, setAiConfigOpen] = useState(false);
  const [aiCredential, setAiCredential] = useState("");
  const [aiModelLicenseAccepted, setAiModelLicenseAccepted] = useState(false);
  const [aiModelBusy, setAiModelBusy] = useState(false);
  const [aiRunning, setAiRunning] = useState(false);
  const [aiPrompt, setAiPrompt] = useState(
    "Add a 4m wall north of the building",
  );
  const [aiProposal, setAiProposal] = useState<ModelTransaction | null>(null);
  const [aiPlan, setAiPlan] = useState<AiPlan | null>(null);
  const [pendingAiPlanStageId, setPendingAiPlanStageId] = useState<
    string | null
  >(null);
  const [aiImages, setAiImages] = useState<AiImageAttachment[]>([]);
  const [aiImagePurpose, setAiImagePurpose] =
    useState<AiImagePurpose>("screenshot");
  const [aiImageStatus, setAiImageStatus] = useState(
    "Optional · PNG/JPEG/WebP · sanitized locally · 4 image maximum",
  );
  const [aiExternalImageConsent, setAiExternalImageConsent] = useState(false);
  const [aiAuditLoad, setAiAuditLoad] = useState<AiAuditLoadResult>(() =>
    loadAiAuditHistory(window.localStorage, project.id),
  );
  const [aiAuditAllRevisions, setAiAuditAllRevisions] = useState(false);
  const [pendingAiAuditRequest, setPendingAiAuditRequest] = useState<{
    id: string;
    revision: string;
    provenanceSha256: string;
  } | null>(null);
  const [pendingAiImageProvenance, setPendingAiImageProvenance] = useState<
    ReturnType<typeof imageProvenance>
  >([]);
  const [designReview, setDesignReview] = useState<DesignReviewResult | null>(
    null,
  );
  const aiImpact = aiProposal ? analyzeProposal(project, aiProposal) : null;
  const aiContext = createAiProjectContext(
    project,
    aiSettings.contextScope,
    selectedIds,
    { mode: viewMode, sectionX, sheetOpen: showSheet },
  );
  const aiDisclosure = describeAiContext(aiContext);
  const aiAuditRecords = auditRecordsForRevision(
    aiAuditLoad.history,
    aiAuditAllRevisions ? undefined : project.updatedAt,
  );
  const aiAuditDashboard = createAiAuditDashboard(
    aiAuditRecords,
    aiAuditAllRevisions ? project.updatedAt : undefined,
  );
  const appendAiAudit = async (
    event:
      | "context_prepared"
      | "policy_denied"
      | "proposal_received"
      | "proposal_applied"
      | "proposal_discarded",
    detail: string,
    request = pendingAiAuditRequest,
  ) => {
    const requestId = request?.id ?? `request-${Date.now()}`;
    const revision = request?.revision ?? project.updatedAt;
    const provenanceSha256 =
      request?.provenanceSha256 ??
      sha256CanonicalSync({ requestId, revision, context: aiContext });
    const record = await createAiAuditRecord({
      requestId,
      projectId: project.id,
      projectRevision: revision,
      event,
      provider: aiSettings.provider,
      at: new Date().toISOString(),
      retrievalSourceCount: 0,
      imageCount: aiImages.length,
      external: aiSettings.provider !== "local",
      policyDecision: event === "policy_denied" ? "denied" : "allowed",
      contextScope: aiSettings.contextScope,
      provenanceSha256,
      detail,
    });
    setAiAuditLoad((current) => {
      if (current.integrity === "rejected") return current;
      const history = appendAiAuditRecord(current.history, record);
      const persisted = saveAiAuditHistory(window.localStorage, history);
      return {
        history,
        integrity: persisted ? "verified" : "rejected",
        message: persisted
          ? `${history.entries.length} verified persistent AI audit events`
          : "AI audit persistence failed closed",
      };
    });
  };
  const aiAvailable =
    aiCapabilities?.providers.find(
      (provider) => provider.id === aiSettings.provider,
    )?.available ?? false;
  useEffect(() => {
    setAiAuditLoad(loadAiAuditHistory(window.localStorage, project.id));
    setAiAuditAllRevisions(false);
  }, [project.id]);

  useEffect(() => {
    setQualification((current) =>
      current.projectId === project.id
        ? current
        : loadConstructionQualification(window.localStorage, project),
    );
  }, [project.id]);

  useEffect(() => {
    saveConstructionQualification(window.localStorage, qualification);
  }, [qualification]);

  const dirty = project.updatedAt !== savedRevision;
  const exploreStops = useMemo(() => createExploreStops(project), [project]);
  const exploreStop =
    exploreStops.find((stop) => stop.id === exploreStopId) ?? exploreStops[0];
  const selectedEntity: Entity | null =
    project.walls.find((item) => item.id === selectedId) ??
    project.slabs.find((item) => item.id === selectedId) ??
    project.roofs.find((item) => item.id === selectedId) ??
    project.stairs.find((item) => item.id === selectedId) ??
    project.grids.find((item) => item.id === selectedId) ??
    project.columns.find((item) => item.id === selectedId) ??
    project.beams.find((item) => item.id === selectedId) ??
    project.directSolids.find((item) => item.id === selectedId) ??
    project.componentInstances.find((item) => item.id === selectedId) ??
    project.openings.find((item) => item.id === selectedId) ??
    project.rooms.find((item) => item.id === selectedId) ??
    project.dimensions.find((item) => item.id === selectedId) ??
    project.annotations.find((item) => item.id === selectedId) ??
    project.sectionCallouts.find((item) => item.id === selectedId) ??
    null;
  const selectedKind = selectedEntity
    ? project.grids.some((item) => item.id === selectedEntity.id)
      ? "grid"
      : project.columns.some((item) => item.id === selectedEntity.id)
        ? "column"
        : project.beams.some((item) => item.id === selectedEntity.id)
          ? "beam"
          : project.directSolids.some((item) => item.id === selectedEntity.id)
            ? "directSolid"
            : project.componentInstances.some(
                  (item) => item.id === selectedEntity.id,
                )
              ? "componentInstance"
              : "text" in selectedEntity
                ? "annotation"
                : "offset" in selectedEntity &&
                    "start" in selectedEntity &&
                    !("hostWallId" in selectedEntity)
                  ? "dimension"
                  : "type" in selectedEntity
                    ? selectedEntity.type
                    : "boundary" in selectedEntity
                      ? "room"
                      : "targetLevelId" in selectedEntity
                        ? "stair"
                        : "baseElevation" in selectedEntity
                          ? "roof"
                          : "start" in selectedEntity &&
                              !("height" in selectedEntity)
                            ? "section"
                            : "start" in selectedEntity &&
                                "height" in selectedEntity
                              ? "wall"
                              : "slab"
    : null;
  const productCapabilitySummary = capabilitySummary();
  const documentationDiagnostics = useMemo(
    () => analyzeDocumentation(project),
    [project],
  );
  const modelMatches = (
    name: string,
    group: "architecture" | "documentation" = "architecture",
  ) =>
    (modelFilter === "all" || modelFilter === group) &&
    name.toLocaleLowerCase().includes(modelQuery.trim().toLocaleLowerCase());

  useEffect(() => {
    if (!isTauriRuntime()) {
      setStartupComplete(true);
      return;
    }
    Promise.all([
      invoke<string | null>("load_project", { path: null }),
      invoke<string | null>("load_recovery"),
    ])
      .then(([savedContents, recoveryContents]) => {
        const { saved, recovery, errors } = resolveStartupProjects(
          savedContents,
          recoveryContents,
        );
        const restore = (restored: Project, recovered: boolean) => {
          replaceProject(restored);
          setFitToken((value) => value + 1);
          setSavedRevision(recovered ? "" : restored.updatedAt);
          setOperation({
            tone: recovered ? "success" : errors.length ? "error" : "idle",
            message: recovered
              ? "Recovered autosaved project · save to keep it"
              : errors.length
                ? `Project loaded · ${errors.join(" · ")}`
                : "Project loaded",
          });
        };
        if (!recovery) {
          if (saved) restore(saved, false);
          else if (errors.length)
            setOperation({ tone: "error", message: errors.join(" · ") });
          return;
        }
        setConfirmation({
          title: "Recover unsaved work?",
          message: saved
            ? "FORM AI found an autosave from an interrupted session. Recover it, or discard it and open the last saved project."
            : "FORM AI found unsaved work from an interrupted session. Recover it, or discard it and start with the default project.",
          confirmLabel: "Recover autosave",
          onConfirm: () => restore(recovery, true),
          onCancel: async () => {
            await invoke("discard_recovery").catch(() => undefined);
            if (saved) restore(saved, false);
          },
        });
      })
      .catch((error) =>
        setOperation({
          tone: "error",
          message: `Project load failed · ${String(error)}`,
        }),
      )
      .finally(() => setStartupComplete(true));
  }, [replaceProject]);

  useEffect(() => {
    if (!isTauriRuntime() || !startupComplete || !dirty) return;
    const timer = window.setTimeout(() => {
      invoke("autosave_project", {
        projectJson: JSON.stringify(projectWithLiveCamera(project), null, 2),
      }).catch((error) =>
        setOperation({
          tone: "error",
          message: `Autosave failed · ${String(error)}`,
        }),
      );
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [dirty, project, startupComplete]);

  const requestConfirmation = (options: NonNullable<typeof confirmation>) =>
    setConfirmation(options);

  useEffect(() => {
    const protectUnsavedWork = (event: BeforeUnloadEvent) => {
      if (!dirty) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", protectUnsavedWork);
    return () => window.removeEventListener("beforeunload", protectUnsavedWork);
  }, [dirty]);

  const saveProject = async (saveAs = false) => {
    let path = projectPath;
    let needsGrant = false;
    if (saveAs || !path) {
      path = await save({
        title: "Save FORM/AI project",
        defaultPath: `${project.name}.formai.json`,
        filters: [
          { name: "FORM/AI project", extensions: ["formai.json", "json"] },
        ],
      });
      if (!path) return;
      needsGrant = true;
    }
    setOperation({ tone: "busy", message: "Saving project…" });
    try {
      if (needsGrant) {
        path = await invoke<string>("grant_project_path", {
          path,
          scope: "write",
        });
      }
      const savedPath = await invoke<string>("save_project", {
        projectJson: JSON.stringify(projectWithLiveCamera(project), null, 2),
        path,
      });
      setProjectPath(savedPath);
      setSavedRevision(project.updatedAt);
      setOperation({ tone: "success", message: `Saved · ${savedPath}` });
    } catch (error) {
      setOperation({
        tone: "error",
        message: `Save failed · ${String(error)}`,
      });
    }
  };

  const openProject = async () => {
    if (dirty) {
      requestConfirmation({
        title: "Open another project?",
        message:
          "Unsaved changes in this project will be replaced. Save them before continuing if they are needed.",
        confirmLabel: "Open project",
        destructive: true,
        onConfirm: () => void openProjectConfirmed(),
      });
      return;
    }
    await openProjectConfirmed();
  };

  const openProjectConfirmed = async () => {
    const path = await open({
      title: "Open FORM/AI project",
      multiple: false,
      directory: false,
      filters: [
        { name: "FORM/AI project", extensions: ["formai.json", "json"] },
      ],
    });
    if (!path) return;
    try {
      const grantedPath = await invoke<string>("grant_project_path", {
        path,
        scope: "read_write",
      });
      const contents = await invoke<string | null>("load_project", {
        path: grantedPath,
      });
      if (!contents) return;
      const restored = prepareProjectDocument(JSON.parse(contents));
      replaceProject(restored);
      setProjectPath(grantedPath);
      setSavedRevision(restored.updatedAt);
      await invoke("discard_recovery");
      setOperation({ tone: "success", message: `Opened · ${grantedPath}` });
    } catch (error) {
      setOperation({
        tone: "error",
        message: `Open failed · ${String(error)}`,
      });
    }
  };

  const newProject = async () => {
    if (dirty) {
      requestConfirmation({
        title: "Open the template library?",
        message:
          "The current project has unsaved changes. Starting from a template will replace them.",
        confirmLabel: "Browse templates",
        destructive: true,
        onConfirm: () => setShowTemplates(true),
      });
      return;
    }
    setShowTemplates(true);
  };

  const newProjectConfirmed = async (templateId: ProjectTemplateId) => {
    const nextProject = createProjectFromTemplate(templateId);
    replaceProject(nextProject);
    setProjectPath(null);
    setSavedRevision("");
    setShowTemplates(false);
    await invoke("discard_recovery").catch(() => undefined);
    setOperation({
      tone: "success",
      message: `${nextProject.name} template created`,
    });
  };

  const importIfc = async () => {
    if (dirty) {
      requestConfirmation({
        title: "Import IFC project?",
        message:
          "Importing replaces the current project. Unsaved changes will be lost.",
        confirmLabel: "Import IFC",
        destructive: true,
        onConfirm: () => void importIfcConfirmed(),
      });
      return;
    }
    await importIfcConfirmed();
  };

  const applyCadImport = (
    parsed: ReturnType<typeof parseDxfLines>,
    label: string,
  ) => {
    if (!parsed.lines.length && !parsed.texts.length)
      throw new Error(
        parsed.warnings.join(" ") || "No supported geometry was returned",
      );
    const level = project.levels.find(({ id }) => id === project.activeLevelId);
    const elevation = level?.elevation ?? 0;
    const result = applyTransaction({
      schemaVersion: 1,
      label,
      source: "user",
      commands: [
        ...parsed.lines.map((line) => ({
          schemaVersion: 1 as const,
          type: "create_wall" as const,
          start: [line.start[0], elevation, line.start[2]] as [
            number,
            number,
            number,
          ],
          end: [line.end[0], elevation, line.end[2]] as [
            number,
            number,
            number,
          ],
          levelId: project.activeLevelId,
        })),
        ...parsed.texts.map((text) => ({
          schemaVersion: 1 as const,
          type: "create_annotation" as const,
          position: [text.position[0], elevation, text.position[2]] as [
            number,
            number,
            number,
          ],
          text: text.text,
          fontSize: Math.max(1, Math.min(500, text.height / 0.000352778)),
          levelId: project.activeLevelId,
        })),
      ],
    });
    if (!result.ok) throw new Error(result.error);
    return {
      level,
      warnings: parsed.warnings.length ? ` · ${parsed.warnings.join(" ")}` : "",
    };
  };

  const importDxf = () => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".dxf,application/dxf,text/plain";
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      try {
        const parsed = parseDxfLines(await file.text());
        const { level, warnings } = applyCadImport(
          parsed,
          `Import ${file.name}`,
        );
        setOperation({
          tone: "success",
          message: `DXF import complete · ${parsed.lines.length} walls · ${parsed.texts.length} annotations on ${level?.name ?? "active level"} · source units ${parsed.units}${warnings}`,
        });
      } catch (error) {
        setOperation({
          tone: "error",
          message: `DXF import failed · ${String(error)}`,
        });
      }
    };
    input.click();
  };

  const importDwg = async () => {
    if (!isTauriRuntime() || !dwgCapabilities) {
      importDxf();
      return;
    }
    const path = await open({
      multiple: false,
      filters: [{ name: "DWG drawing", extensions: ["dwg"] }],
    });
    if (!path) return;
    const jobId = `dwg-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    setOperation({
      tone: "busy",
      message: "Importing DWG through licensed local adapter…",
    });
    try {
      const result = await invoke<DwgInterchange>("import_dwg", {
        path,
        jobId,
      });
      const interchange = validateDwgInterchange(
        result,
        dwgCapabilities,
        jobId,
      );
      const parsed = mapDwgInterchange(interchange, dwgCapabilities);
      const applied = applyCadImport(
        parsed,
        `Import ${String(path).split(/[\\/]/).pop() ?? "DWG"}`,
      );
      setOperation({
        tone: "success",
        message: `DWG import complete · ${parsed.lines.length} walls · ${parsed.provenance.providerId} ${parsed.provenance.adapterVersion} · SHA-256 ${parsed.provenance.sourceSha256.slice(0, 12)}…${applied.warnings}`,
      });
    } catch (error) {
      setOperation({
        tone: "error",
        message: `DWG import failed closed · ${String(error)} · use DXF fallback if available`,
      });
    }
  };

  const importPointCloud = () => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".xyz,.csv,.ply,text/plain,text/csv";
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      if (file.size > MAX_POINT_CLOUD_FILE_BYTES) {
        setOperation({
          tone: "error",
          message: `Point-cloud import failed · file exceeds ${MAX_POINT_CLOUD_FILE_BYTES / 1024 / 1024} MiB`,
        });
        return;
      }
      setOperation({
        tone: "busy",
        message: `Validating point cloud · ${file.name}`,
      });
      try {
        const dataset = parsePointCloud(
          await file.text(),
          file.name,
          file.size,
        );
        addPointCloudDataset(dataset);
        setOperation({
          tone: "success",
          message: `Point cloud imported · ${dataset.name} · ${dataset.pointCount.toLocaleString()} points · ${dataset.format.toUpperCase()} · undo available`,
        });
      } catch (error) {
        setOperation({
          tone: "error",
          message: `Point-cloud import failed · ${error instanceof Error ? error.message : String(error)}`,
        });
      }
    };
    input.click();
  };

  const importBcf = () => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".bcfzip,application/zip";
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      if (file.size > BCF_IMPORT_LIMITS.archiveBytes) {
        setOperation({
          tone: "error",
          message: `BCF import failed · archive exceeds ${BCF_IMPORT_LIMITS.archiveBytes / 1024 / 1024} MiB`,
        });
        return;
      }
      try {
        const summary = importBcfArchive(
          new Uint8Array(await file.arrayBuffer()),
          project,
        );
        if (summary.added || summary.updated)
          applyCoordinationIssueImport(summary.issues);
        const warnings = summary.warnings.length
          ? ` · ${summary.warnings.length} warnings`
          : "";
        setOperation({
          tone: "success",
          message: `BCF imported · ${summary.added} added · ${summary.updated} updated · ${summary.skipped} skipped${warnings}${summary.added || summary.updated ? " · undo available" : ""}`,
        });
      } catch (error) {
        setOperation({
          tone: "error",
          message: `BCF import failed · ${error instanceof Error ? error.message : String(error)}`,
        });
      }
    };
    input.click();
  };

  const importIdsResults = () => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".json,application/json";
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      try {
        const run = parseIdsValidationResults(
          await file.text(),
          project,
          file.name,
        );
        addIdsValidationRun(run);
        setOperation({
          tone: run.failed ? "error" : "success",
          message: `IDS results imported · ${run.passed} passed · ${run.failed} failed · ${run.notEvaluated} not evaluated`,
        });
      } catch (error) {
        setOperation({
          tone: "error",
          message: `IDS result import failed · ${String(error)}`,
        });
      }
    };
    input.click();
  };

  const exportDxf = () => {
    downloadText(
      `${project.name}.dxf`,
      exportProjectDxf(project),
      "application/dxf",
    );
    setOperation({
      tone: "success",
      message: `DXF export complete · ${project.walls.length} walls and ${project.grids.length} grids`,
    });
  };

  const linkIfc = async () => {
    const path = await open({
      title: "Link IFC coordination model",
      multiple: false,
      directory: false,
      filters: [{ name: "Industry Foundation Classes", extensions: ["ifc"] }],
    });
    if (!path) return;
    const sourcePath = String(path);
    const name = sourcePath.split(/[\\/]/).pop() ?? "IFC reference";
    setOperation({ tone: "busy", message: `Loading IFC reference · ${name}` });
    try {
      const contents = await invoke<string>("import_ifc", { path });
      const linkedProject = prepareProjectDocument(JSON.parse(contents));
      const sourceChecksum = await sha256Text(contents);
      addFederatedModel({
        id: crypto.randomUUID(),
        name,
        sourcePath,
        format: "ifc",
        translation: [0, 0, 0],
        rotationY: 0,
        visible: true,
        linkedAt: new Date().toISOString(),
        sourceChecksum,
        content: withoutNestedFederation(linkedProject),
      });
      setOperation({
        tone: "success",
        message: `IFC linked non-destructively · ${name}`,
      });
    } catch (error) {
      setOperation({
        tone: "error",
        message: `IFC link failed · ${String(error)}`,
      });
    }
  };

  const reloadIfcReference = async (referenceId: string, checkOnly = false) => {
    const reference = project.federatedModels.find(
      ({ id }) => id === referenceId,
    );
    if (!reference) return;
    setOperation({
      tone: "busy",
      message: `Checking IFC source · ${reference.name}`,
    });
    try {
      const contents = await invoke<string>("import_ifc", {
        path: reference.sourcePath,
      });
      const sourceChecksum = await sha256Text(contents);
      const state = sourceState(reference, sourceChecksum);
      if (state === "current") {
        setOperation({
          tone: "success",
          message: `IFC reference is current · ${reference.name}`,
        });
        return;
      }
      if (checkOnly) {
        setOperation({
          tone: "busy",
          message: `IFC source changed · reload available for ${reference.name}`,
        });
        return;
      }
      const linkedProject = prepareProjectDocument(JSON.parse(contents));
      const refreshed = refreshedFederatedReference(
        reference,
        linkedProject,
        sourceChecksum,
      );
      updateFederatedModel(reference.id, {
        content: refreshed.content,
        sourceChecksum: refreshed.sourceChecksum,
        reloadedAt: refreshed.reloadedAt,
      });
      setOperation({
        tone: "success",
        message: `IFC reference reloaded · ${reference.name} · undo available`,
      });
    } catch (error) {
      setOperation({
        tone: "error",
        message: `IFC reference check failed · ${String(error)}`,
      });
    }
  };

  const importIfcConfirmed = async () => {
    const path = await open({
      title: "Import IFC4 project",
      multiple: false,
      directory: false,
      filters: [{ name: "Industry Foundation Classes", extensions: ["ifc"] }],
    });
    if (!path) return;
    setOperation({ tone: "busy", message: "Importing IFC…" });
    try {
      const contents = await invoke<string>("import_ifc", { path });
      const imported = prepareProjectDocument(JSON.parse(contents));
      replaceProject(imported);
      setProjectPath(null);
      setSavedRevision("");
      await invoke("discard_recovery").catch(() => undefined);
      setOperation({
        tone: "success",
        message: `IFC import complete · ${path}`,
      });
    } catch (error) {
      setOperation({
        tone: "error",
        message: `IFC import failed · ${String(error)}`,
      });
    }
  };

  useEffect(() => {
    saveRenderHistory(window.localStorage, renderHistory);
  }, [renderHistory]);

  useEffect(() => {
    if (!isTauriRuntime()) return;
    let disposed = false;
    const unlisten = listen<{
      jobId: string;
      stage: string;
      progress: number;
      message: string;
      imagePath: string | null;
      sampleCount: number | null;
    }>("render-progress", ({ payload }) => {
      if (!disposed) {
        setRenderProgress((current) =>
          current?.jobId === payload.jobId ? payload : current,
        );
        setRenderHistory((jobs) =>
          updateRenderJob(jobs, payload.jobId, {
            status: "running",
            updatedAt: new Date().toISOString(),
            progress: payload.progress,
            message: payload.message,
          }),
        );
      }
    }).catch(() => undefined);
    return () => {
      disposed = true;
      void unlisten.then((dispose) => dispose?.());
    };
  }, []);

  useEffect(() => {
    if (!isTauriRuntime()) {
      setRendererAvailable(false);
      setRendererMessage("Photoreal rendering is available in the desktop app");
      setBimAvailable(false);
      setBimMessage("IFC tools are available in the desktop app");
      setDwgCapabilities(null);
      setDwgMessage(
        "Licensed DWG adapters are available in the desktop app; DXF fallback remains available",
      );
      setAiMessage("Configure AI services in the desktop app");
      return;
    }
    invoke<{ available: boolean; message: string }>("render_capabilities")
      .then((capabilities) => {
        setRendererAvailable(capabilities.available);
        setRendererMessage(capabilities.message);
      })
      .catch((error) => setRendererMessage(String(error)));
    invoke<{ available: boolean; message: string }>("geometry_capabilities")
      .then(({ available }) =>
        setGeometryStatus(available ? "Native" : "Missing"),
      )
      .catch(() => setGeometryStatus("Unavailable"));
    invoke<{ available: boolean; message: string }>("bim_capabilities")
      .then((capabilities) => {
        setBimAvailable(capabilities.available);
        setBimMessage(capabilities.message);
      })
      .catch((error) => setBimMessage(String(error)));
    invoke<{
      available: boolean;
      message: string;
      capabilities: DwgCapabilities | null;
    }>("dwg_capabilities")
      .then((status) => {
        setDwgMessage(status.message);
        setDwgCapabilities(
          status.available && status.capabilities
            ? validateDwgCapabilities(status.capabilities)
            : null,
        );
      })
      .catch((error) => {
        setDwgCapabilities(null);
        setDwgMessage(String(error));
      });
    Promise.all([
      invoke<AiSettings>("load_ai_settings"),
      invoke<AiCapabilities>("ai_capabilities"),
    ])
      .then(([settings, capabilities]) => {
        setAiSettings(settings);
        setAiCapabilities(capabilities);
        const active = capabilities.providers.find(
          (provider) => provider.id === settings.provider,
        );
        setAiMessage(active?.message ?? "AI provider unavailable");
      })
      .catch((error) => setAiMessage(String(error)));
  }, []);

  const confirmDeleteSelection = () => {
    if (!selectedIds.length) return;
    requestConfirmation({
      title: `Delete ${selectedIds.length === 1 ? "selected element" : `${selectedIds.length} selected elements`}?`,
      message:
        "This removes the selection from the model. You can restore it immediately with Undo.",
      confirmLabel: "Delete",
      destructive: true,
      onConfirm: deleteSelection,
    });
  };

  const confirmDeleteLevel = () => {
    requestConfirmation({
      title: `Delete ${project.level.name}?`,
      message:
        "The level and its hosted model content will be removed. This action can be undone from the history controls.",
      confirmLabel: "Delete level",
      destructive: true,
      onConfirm: () => deleteLevel(project.activeLevelId),
    });
  };

  const runOperation = async (
    label: string,
    command: "save_project" | "export_ifc" | "export_pdf",
  ) => {
    setOperation({ tone: "busy", message: `${label}…` });
    try {
      const path = await invoke<string>(command, {
        projectJson: JSON.stringify(projectWithLiveCamera(project), null, 2),
      });
      setOperation({ tone: "success", message: `${label} complete · ${path}` });
    } catch (error) {
      setOperation({
        tone: "error",
        message: `${label} failed · ${String(error)}`,
      });
    }
  };
  const runSolids = async ({ id, label }: (typeof solidTools)[number]) => {
    setOperation({ tone: "busy", message: `${label}…` });
    try {
      const { runSolidTool } = await import("./solid-tools");
      setOperation({ tone: "success", message: await runSolidTool(id) });
    } catch (error) {
      setOperation({
        tone: "error",
        message: `${label} failed · ${error instanceof Error ? error.message : String(error)}`,
      });
    }
  };
  const refreshAiCapabilities = async () => {
    const capabilities = await invoke<AiCapabilities>("ai_capabilities");
    setAiCapabilities(capabilities);
    const active = capabilities.providers.find(
      (provider) => provider.id === aiSettings.provider,
    );
    setAiMessage(active?.message ?? "AI provider unavailable");
  };
  const persistAiSettings = async (settings: AiSettings) => {
    const saved = await invoke<AiSettings>("save_ai_settings", { settings });
    setAiSettings(saved);
    const capabilities = await invoke<AiCapabilities>("ai_capabilities");
    setAiCapabilities(capabilities);
    setAiMessage(
      capabilities.providers.find((provider) => provider.id === saved.provider)
        ?.message ?? "AI provider unavailable",
    );
  };
  const saveAiCredential = async () => {
    if (aiSettings.provider === "local") return;
    try {
      await invoke("set_ai_credential", {
        provider: aiSettings.provider,
        secret: aiCredential,
      });
      setAiCredential("");
      await refreshAiCapabilities();
      setOperation({
        tone: "success",
        message: "AI credential stored securely",
      });
    } catch (error) {
      setOperation({
        tone: "error",
        message: `Credential update failed · ${String(error)}`,
      });
    }
  };
  const deleteAiCredential = async () => {
    if (aiSettings.provider === "local") return;
    await invoke("delete_ai_credential", { provider: aiSettings.provider });
    setAiCredential("");
    await refreshAiCapabilities();
  };
  const installAiModel = async () => {
    setAiModelBusy(true);
    setOperation({
      tone: "busy",
      message: "Downloading and verifying the local AI model…",
    });
    try {
      await invoke("install_ai_model", {
        acceptLicense: aiModelLicenseAccepted,
      });
      await refreshAiCapabilities();
      setOperation({
        tone: "success",
        message: "Verified local AI model installed",
      });
    } catch (error) {
      setOperation({
        tone: "error",
        message: `Model installation failed · ${String(error)}`,
      });
    } finally {
      setAiModelBusy(false);
    }
  };
  const importAiModel = async () => {
    const source = await open({
      title: "Import verified local AI model",
      multiple: false,
      directory: false,
      filters: [{ name: "GGUF model", extensions: ["gguf"] }],
    });
    if (!source) return;
    setAiModelBusy(true);
    setOperation({
      tone: "busy",
      message: "Verifying and importing local AI model…",
    });
    try {
      await invoke("import_ai_model", {
        source,
        acceptLicense: aiModelLicenseAccepted,
      });
      await refreshAiCapabilities();
      setOperation({
        tone: "success",
        message: "Verified local AI model imported",
      });
    } catch (error) {
      setOperation({
        tone: "error",
        message: `Model import failed · ${String(error)}`,
      });
    } finally {
      setAiModelBusy(false);
    }
  };
  const removeAiModel = async () => {
    setAiModelBusy(true);
    try {
      await invoke("remove_ai_model");
      await refreshAiCapabilities();
      setOperation({ tone: "success", message: "Local AI model removed" });
    } catch (error) {
      setOperation({
        tone: "error",
        message: `Model removal failed · ${String(error)}`,
      });
    } finally {
      setAiModelBusy(false);
    }
  };
  const addAiImages = async (files: FileList) => {
    try {
      if (aiImages.length + files.length > AI_IMAGE_LIMITS.maxCount)
        throw new Error("At most 4 images may be attached");
      const sanitized = await Promise.all(
        Array.from(files).map((file) =>
          sanitizeAiImage(file, aiImagePurpose, project.updatedAt),
        ),
      );
      const next = [...aiImages, ...sanitized];
      validateAiImageSet(next, project.updatedAt);
      setAiImages(next);
      setAiExternalImageConsent(false);
      setAiImageStatus(
        `${next.length} sanitized image${next.length === 1 ? "" : "s"} bound to revision ${project.updatedAt}`,
      );
    } catch (error) {
      setAiImageStatus(String(error));
      setOperation({
        tone: "error",
        message: `Image attachment rejected · ${String(error)}`,
      });
    }
  };
  const requestAiProposal = async () => {
    const auditRequest = {
      id: `request-${Date.now()}`,
      revision: project.updatedAt,
      provenanceSha256: sha256CanonicalSync({
        context: aiContext,
        images: imageProvenance(aiImages),
      }),
    };
    if (!aiAvailable) {
      setOperation({ tone: "error", message: aiMessage });
      await appendAiAudit("policy_denied", aiMessage, auditRequest);
      return;
    }
    if (aiSettings.contextScope === "selected" && selectedIds.length === 0) {
      setOperation({
        tone: "error",
        message: "Select at least one object for the selected-object AI scope",
      });
      await appendAiAudit(
        "policy_denied",
        "Selected-object scope was empty",
        auditRequest,
      );
      return;
    }
    try {
      validateAiImageSet(aiImages, project.updatedAt);
      const provider = aiCapabilities?.providers.find(
        ({ id }) => id === aiSettings.provider,
      );
      if (aiImages.length && !provider?.supportsImages)
        throw new Error("Selected provider does not support image context");
      if (
        aiImages.length &&
        aiSettings.provider !== "local" &&
        !aiExternalImageConsent
      )
        throw new Error(
          "External image transmission requires explicit consent for this request",
        );
    } catch (error) {
      setOperation({ tone: "error", message: String(error) });
      await appendAiAudit("policy_denied", String(error), auditRequest);
      return;
    }
    setPendingAiAuditRequest(auditRequest);
    await appendAiAudit(
      "context_prepared",
      "Context, image consent, policy, and provenance validated",
      auditRequest,
    );
    setAiRunning(true);
    setOperation({
      tone: "busy",
      message: `${AI_PROVIDER_LABELS[aiSettings.provider]} is preparing a command proposal…`,
    });
    try {
      const response = await invoke<unknown>("propose_ai_transaction", {
        request: {
          prompt: aiPrompt,
          contextJson: JSON.stringify(aiContext),
          images: aiImages,
          imageConsent:
            aiImages.length > 0 && aiSettings.provider !== "local"
              ? aiExternalImageConsent
              : false,
        },
      });
      const proposal: ModelTransaction = parseAiModelTransaction(
        response,
        project.updatedAt,
      );
      setAiProposal({ ...proposal, source: "ai" });
      setPendingAiImageProvenance(imageProvenance(aiImages));
      setAiExternalImageConsent(false);
      await appendAiAudit(
        "proposal_received",
        `Validated ${proposal.commands.length} bounded model commands`,
        auditRequest,
      );
      setOperation({
        tone: "success",
        message: `AI proposal ready · review ${proposal.commands.length} command${proposal.commands.length === 1 ? "" : "s"}`,
      });
    } catch (error) {
      const message = String(error);
      setOperation({
        tone: message.toLowerCase().includes("cancel") ? "idle" : "error",
        message: message.toLowerCase().includes("cancel")
          ? "AI request cancelled"
          : `AI proposal failed · ${message}`,
      });
    } finally {
      setAiRunning(false);
    }
  };
  const cancelAiRequest = async () => {
    const cancelled = await invoke<boolean>("cancel_ai_request").catch(
      () => false,
    );
    if (cancelled)
      setOperation({ tone: "busy", message: "Cancelling AI request…" });
  };
  const runLocalDesignReview = () => {
    const review = runDesignReview(project, { maxFindings: 50 });
    setDesignReview(review);
    setOperation({
      tone: review.findings.some(({ severity }) => severity === "error")
        ? "error"
        : "success",
      message: `Local design review · ${review.findings.length}${review.truncated ? "+" : ""} finding${review.findings.length === 1 ? "" : "s"} · no data sent`,
    });
  };
  const exportDesignReview = () => {
    if (!designReview) return;
    downloadJson(`${project.name}-design-review.json`, {
      ...designReview,
      ...(designReview.compliance
        ? { compliance: markComplianceStale(designReview.compliance, project) }
        : {}),
    });
  };
  const proposeDesignReviewFinding = (findingId: string) => {
    const reviewFinding = designReview?.findings.find(
      ({ id }) => id === findingId,
    );
    if (!reviewFinding) return;
    const proposal = createDesignReviewProposal(project, reviewFinding);
    if (!proposal) {
      setOperation({
        tone: "error",
        message: "Finding is advisory or no longer targets this revision",
      });
      return;
    }
    setAiProposal(proposal.transaction);
    setOperation({
      tone: "busy",
      message:
        "Safe design-review proposal ready · inspect impact and confirm explicitly",
    });
  };
  const confirmAiProposal = () => {
    if (!aiProposal) return;
    const previousRevision = project.updatedAt;
    const result = applyTransaction({
      ...aiProposal,
      aiImageProvenance: pendingAiImageProvenance,
    });
    if (result.ok) {
      if (aiPlan && pendingAiPlanStageId) {
        try {
          setAiPlan(
            completePlanStage(
              aiPlan,
              pendingAiPlanStageId,
              previousRevision,
              nextProjectRevision(previousRevision),
            ),
          );
        } catch (error) {
          setOperation({
            tone: "error",
            message: `Stage audit failed closed · ${String(error)}`,
          });
          return;
        }
      }
      void appendAiAudit(
        "proposal_applied",
        `Proposal applied from revision ${previousRevision}`,
      );
      setPendingAiPlanStageId(null);
      setAiProposal(null);
      setPendingAiAuditRequest(null);
      setAiImages([]);
      setPendingAiImageProvenance([]);
      setAiImageStatus(
        "Optional · PNG/JPEG/WebP · sanitized locally · 4 image maximum",
      );
    }
    setOperation({
      tone: result.ok ? "success" : "error",
      message: result.ok
        ? "AI transaction committed · undo reverses the complete proposal"
        : `AI proposal rejected · ${result.error}`,
    });
  };
  const createAiPlan = () => {
    try {
      setAiPlan(createLocalArchitecturalPlan(project, aiPrompt));
      setPendingAiPlanStageId(null);
      setOperation({
        tone: "success",
        message: "Bounded local plan ready · approve stages individually",
      });
    } catch (error) {
      setOperation({
        tone: "error",
        message: `Plan failed · ${String(error)}`,
      });
    }
  };
  const approveAiPlanStage = (stageId: string) => {
    if (!aiPlan) return;
    try {
      setAiPlan(approvePlanStage(aiPlan, stageId, project));
    } catch (error) {
      setOperation({
        tone: "error",
        message: `Stage approval rejected · ${String(error)}`,
      });
    }
  };
  const proposeAiPlanStage = (stageId: string) => {
    if (!aiPlan) return;
    try {
      const prepared = planStageToProposal(
        aiPlan,
        stageId,
        project,
        imageProvenance(aiImages),
      );
      setAiPlan(prepared.plan);
      setAiProposal(prepared.transaction);
      setPendingAiPlanStageId(stageId);
      setPendingAiImageProvenance(imageProvenance(aiImages));
      setOperation({
        tone: "busy",
        message:
          "Approved stage ready for normal impact review and confirmation",
      });
    } catch (error) {
      setOperation({
        tone: "error",
        message: `Stage proposal rejected · ${String(error)}`,
      });
    }
  };
  const startRender = async (quality: RenderQuality) => {
    if (rendering) {
      setOperation({
        tone: "busy",
        message: "A render job is already running",
      });
      return;
    }
    if (!rendererAvailable) {
      setOperation({ tone: "error", message: rendererMessage });
      return;
    }
    const jobId = crypto.randomUUID();
    setRenderHistory((jobs) =>
      prependRenderJob(jobs, createRenderJob(jobId, project.id, quality)),
    );
    setActiveRenderJob(jobId);
    setRenderProgress({
      jobId,
      stage: "packaging",
      progress: 0,
      message: "Packaging authoritative scene",
      imagePath: null,
      sampleCount: null,
    });
    setRendering(true);
    setOperation({ tone: "busy", message: `Rendering ${quality} image…` });
    try {
      const result = await invoke<{
        jobId: string;
        outputPath: string;
        jobPath: string;
        elapsedMs: number;
        renderer: string;
        preset: string;
        aovs: string[];
        aovPaths: Record<string, string>;
        actualBackend: "gpu" | "cpu";
        fallbackReason: string | null;
      }>("render_scene", {
        sceneJson: JSON.stringify(
          await (
            await import("./render-scene")
          ).createRenderScene(
            projectWithLiveCamera(project),
            quality,
            undefined,
            jobId,
          ),
        ),
      });
      setRenderResult({ ...result, quality });
      setRenderHistory((jobs) =>
        updateRenderJob(jobs, jobId, {
          status: "completed",
          updatedAt: new Date().toISOString(),
          progress: 1,
          message: "Render complete",
          outputPath: result.outputPath,
          jobPath: result.jobPath,
          elapsedMs: result.elapsedMs,
          renderer: result.renderer,
          preset: result.preset,
          aovs: result.aovs,
          aovPaths: result.aovPaths,
          actualBackend: result.actualBackend,
          fallbackReason: result.fallbackReason ?? undefined,
        }),
      );
      setOperation({
        tone: "success",
        message: `${quality === "final" ? "Final" : "Preview"} render complete · ${(result.elapsedMs / 1000).toFixed(1)}s`,
      });
    } catch (error) {
      const message = String(error);
      const cancelled = message.toLowerCase().includes("cancel");
      setRenderHistory((jobs) =>
        updateRenderJob(jobs, jobId, {
          status: cancelled ? "cancelled" : "failed",
          updatedAt: new Date().toISOString(),
          message: cancelled ? "Render cancelled" : message,
        }),
      );
      setOperation({
        tone: cancelled ? "idle" : "error",
        message: cancelled ? "Render cancelled" : `Render failed · ${message}`,
      });
    } finally {
      setRendering(false);
      setActiveRenderJob(null);
    }
  };
  const cancelRender = async () => {
    if (!activeRenderJob) return;
    const cancelled = await invoke<boolean>("cancel_render", {
      jobId: activeRenderJob,
    }).catch(() => false);
    if (cancelled)
      setOperation({ tone: "busy", message: "Cancelling render…" });
  };

  useEffect(() => {
    if (!explore || !touring || exploreStops.length < 2) return;
    const timer = window.setInterval(() => {
      setExploreStopId((current) => {
        const index = exploreStops.findIndex((stop) => stop.id === current);
        const next = exploreStops[(index + 1) % exploreStops.length];
        if (next.levelId) setActiveLevel(next.levelId);
        setShowRoofs(next.showRoofs ?? true);
        setIsolateExploreLevel(next.isolateLevel ?? false);
        setExploreCameraToken((token) => token + 1);
        return next.id;
      });
    }, 6500);
    return () => window.clearInterval(timer);
  }, [explore, exploreStops, setActiveLevel, touring]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        if (commandPaletteOpen) {
          setCommandPaletteOpen(false);
          window.requestAnimationFrame(() =>
            commandPaletteReturnFocusRef.current?.focus(),
          );
        } else {
          commandPaletteReturnFocusRef.current =
            document.activeElement instanceof HTMLElement
              ? document.activeElement
              : null;
          setCommandPaletteOpen(true);
        }
        return;
      }
      if (event.key === "Escape" && commandPaletteOpen) {
        event.preventDefault();
        setCommandPaletteOpen(false);
        window.requestAnimationFrame(() =>
          commandPaletteReturnFocusRef.current?.focus(),
        );
        return;
      }
      if (explore) {
        if (event.key === "Escape") {
          setActiveWorkspace("design");
          setExplore(false);
          setTouring(false);
        }
        return;
      }
      if (navigationMode === "walk" || navigationMode === "fly") {
        if (event.key === "Escape") setNavigationMode("orbit");
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") {
        event.preventDefault();
        event.shiftKey ? redo() : undo();
      }
      if (
        event.target instanceof HTMLInputElement ||
        event.target instanceof HTMLSelectElement ||
        event.target instanceof HTMLTextAreaElement ||
        (event.target instanceof HTMLElement && event.target.isContentEditable)
      )
        return;
      const tool = tools.find(
        (item) =>
          item.key === `${event.shiftKey ? "⇧" : ""}${event.key.toUpperCase()}`,
      );
      if (tool && !event.ctrlKey && !event.metaKey && !event.altKey)
        setTool(tool.id);
      if (
        (event.ctrlKey || event.metaKey) &&
        event.key.toLowerCase() === "d" &&
        selectedId
      ) {
        event.preventDefault();
        duplicateSelection();
      }
      if ((event.key === "Delete" || event.key === "Backspace") && selectedId) {
        event.preventDefault();
        confirmDeleteSelection();
      }
      if (
        selectedId &&
        ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)
      ) {
        event.preventDefault();
        const step = event.shiftKey ? Math.min(snapStep, 0.1) : snapStep;
        const delta: [number, number, number] =
          event.key === "ArrowLeft"
            ? [-step, 0, 0]
            : event.key === "ArrowRight"
              ? [step, 0, 0]
              : event.key === "ArrowUp"
                ? [0, 0, -step]
                : [0, 0, step];
        moveSelection(delta);
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "a") {
        event.preventDefault();
        selectAll();
      }
      if (event.key === "Escape") {
        const {
          activeTool,
          component,
          closeComponent,
          openGroup,
          selectedId,
          setOpenGroup,
        } = useEditorStore.getState();
        if (activeTool === "select" && !selectedId) {
          if (component) closeComponent();
          else if (openGroup) setOpenGroup(null);
        }
        select(null);
        setTool("select");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    commandPaletteOpen,
    confirmDeleteSelection,
    duplicateSelection,
    explore,
    navigationMode,
    moveSelection,
    redo,
    select,
    selectedId,
    snapStep,
    selectAll,
    setTool,
    undo,
  ]);

  useEffect(() => {
    if (activeTool !== "paint") return;
    setShowModelStructure(true);
    setProjectPanelTab("materials");
  }, [activeTool]);

  const elementCount =
    project.walls.length +
    project.slabs.length +
    project.roofs.length +
    project.stairs.length +
    project.grids.length +
    project.columns.length +
    project.beams.length +
    project.directSolids.length +
    project.componentInstances.length +
    project.openings.length +
    project.rooms.length +
    project.dimensions.length +
    project.annotations.length +
    project.sectionCallouts.length;
  const navigateToWorkspace = (id: PrimaryWorkspaceId) => {
    const command = workspaceCommand(id);
    setActiveWorkspace(id);
    if (commandPaletteOpen) closeCommandPalette();
    setCommandQuery("");
    setTouring(false);
    if (command.productionTab) setProductionTab(command.productionTab);
    if (command.surface === "sheet") {
      setExplore(false);
      setShowSheet(true);
      setNavigationMode("orbit");
    } else if (command.surface === "explore") {
      setShowSheet(false);
      setViewMode("perspective");
      setTool("select");
      select(null);
      setNavigationMode("orbit");
      setExplore(true);
      setExploreCameraToken((token) => token + 1);
    } else if (command.surface === "design") {
      setExplore(false);
      setShowSheet(false);
    }
  };
  const matchingWorkspaceCommands = WORKSPACE_COMMANDS.filter((command) =>
    `${command.label} ${command.description}`
      .toLowerCase()
      .includes(commandQuery.trim().toLowerCase()),
  );
  const activeWorkspaceCommand = workspaceCommand(activeWorkspace);

  const toolInstruction = isCanvasTool(activeTool)
    ? TOOL_HINTS[activeTool]
    : activeTool === "door" || activeTool === "window"
      ? `Click a wall to host a ${activeTool}`
      : activeTool === "cutOpening"
        ? "Click a standalone solid top face, then draw a rectangular cut-through opening"
        : activeTool === "polygonOpening"
          ? "Click a standalone solid top face, add vertices, and close on the first point"
          : activeTool === "profileEdit"
            ? "Select a solid or component, then drag a vertex or edge · linked instances update together"
            : activeTool === "line"
              ? "Click connected points on the ground or a face, and close on the first point"
              : activeTool === "wall" ||
                  activeTool === "slab" ||
                  activeTool === "roof" ||
                  activeTool === "stair" ||
                  activeTool === "grid" ||
                  activeTool === "beam" ||
                  activeTool === "rectangle" ||
                  activeTool === "dimension" ||
                  activeTool === "section"
                ? `Click two points to create a ${activeTool}`
                : activeTool === "column"
                  ? "Click a grid intersection or point to place a column"
                  : activeTool === "text"
                    ? "Click in Plan view to place an annotation"
                    : "Select an element or choose a modeling tool";

  return (
    <main className="studio-shell">
      <header className="app-bar">
        <div className="brand">
          <div className="brand-mark">
            <svg width="32" height="32" viewBox="0 0 32 32" aria-hidden="true">
              <path
                fill="currentColor"
                d="M3 9 16 2l13 7-13 7L3 9Zm0 3 11 6v12L3 24V12Z"
              />
              <path
                fill="currentColor"
                opacity=".72"
                d="m17 18 12-6v6l-12 6z"
              />
            </svg>
          </div>
          <div>
            <strong>
              FORM<span>/</span>AI
            </strong>
            <small>Architectural Studio</small>
          </div>
        </div>
        <div className="project-identity">
          <button
            className="project-switcher"
            onClick={openProject}
            title={
              isTauriRuntime()
                ? "Open project"
                : "Project files are available in the desktop app"
            }
            disabled={!isTauriRuntime()}
          >
            <span>{project.name}</span>
            <ChevronDown size={14} />
          </button>
          <span className="breadcrumb-separator" aria-hidden="true">
            /
          </span>
          <div className="workspace-breadcrumb" aria-label="Current workspace">
            <span>Project</span>
            <strong>{activeWorkspaceCommand.label}</strong>
          </div>
          <div
            className="save-state"
            title={projectPath ?? "Not saved to a project file"}
          >
            <span className={`status-dot ${dirty ? "busy" : "success"}`} />{" "}
            {dirty ? "Unsaved changes" : "Saved locally"}
          </div>
        </div>
        <div className="header-actions">
          <button
            className="icon-button"
            title="Undo"
            disabled={!history.length}
            onClick={undo}
          >
            <Undo2 size={16} />
          </button>
          <button
            className="icon-button"
            title="Redo"
            disabled={!future.length}
            onClick={redo}
          >
            <Redo2 size={16} />
          </button>
          <span className="divider" />
          <div
            className="panel-visibility-controls"
            aria-label="Workspace panels"
          >
            <button
              className={`icon-button ${showModelStructure ? "active" : ""}`}
              title={`${showModelStructure ? "Hide" : "Show"} model structure`}
              aria-label={`${showModelStructure ? "Hide" : "Show"} model structure`}
              aria-pressed={showModelStructure}
              onClick={() => setShowModelStructure((visible) => !visible)}
            >
              <PanelLeft size={17} />
            </button>
            <button
              className={`icon-button ${showInspector ? "active" : ""}`}
              title={`${showInspector ? "Hide" : "Show"} inspector`}
              aria-label={`${showInspector ? "Hide" : "Show"} inspector`}
              aria-pressed={showInspector}
              onClick={() => setShowInspector((visible) => !visible)}
            >
              <PanelRight size={17} />
            </button>
          </div>
          <span className="divider" />
          <button
            className="icon-button"
            onClick={() => void newProject()}
            title="New project from template"
            aria-label="New project from template"
          >
            <Plus size={16} />
          </button>
          <button
            className="icon-button"
            onClick={() => setShowDemos(true)}
            title="Workflow demonstrations"
            aria-label="Workflow demonstrations"
          >
            <Eye size={16} />
          </button>
          <div className="save-control">
            <button
              className="quiet-button"
              onClick={() => void saveProject()}
              title="Save project"
            >
              <Save size={15} /> Save
            </button>
            <button
              className="save-options-button"
              onClick={() => void saveProject(true)}
              title="Save project as"
              aria-label="Save project as"
            >
              <ChevronDown size={13} />
            </button>
          </div>
          {rendering ? (
            <button
              className="render-button cancel"
              onClick={() => void cancelRender()}
            >
              Cancel {Math.round((renderProgress?.progress ?? 0) * 100)}%
            </button>
          ) : (
            <>
              <button
                className="render-button"
                onClick={() => void startRender("preview")}
                title={rendererMessage}
                disabled={!rendererAvailable}
              >
                <Sun size={15} /> Render <span>Preview</span>
              </button>
              <button
                className="render-final-button"
                onClick={() => void startRender("final")}
                title={
                  rendererAvailable
                    ? "3840 × 2160 photoreal final render"
                    : rendererMessage
                }
                disabled={!rendererAvailable}
              >
                Final
              </button>
            </>
          )}
          <button
            className={`icon-button ${showHelp ? "active" : ""}`}
            title="Help and shortcuts"
            aria-label="Help and shortcuts"
            aria-pressed={showHelp}
            onClick={() => setShowHelp((visible) => !visible)}
          >
            <CircleHelp size={17} />
          </button>
        </div>
      </header>

      <nav className="workspace-nav" aria-label="Primary workspaces">
        <div className="workspace-nav-heading">Workspaces</div>
        {WORKSPACE_COMMANDS.map((item) => {
          const Icon =
            item.id === "design"
              ? Box
              : item.id === "documentation"
                ? FileText
                : item.id === "bim"
                  ? Layers3
                  : item.id === "site"
                    ? Map
                    : item.id === "visualize"
                      ? Eye
                      : PackageCheck;
          return (
            <button
              key={item.id}
              className={activeWorkspace === item.id ? "active" : ""}
              aria-current={activeWorkspace === item.id ? "page" : undefined}
              onClick={() => navigateToWorkspace(item.id)}
              aria-label={item.label}
              title={item.description}
            >
              <Icon size={17} />
              <span>{item.label}</span>
            </button>
          );
        })}
        <button
          className="nav-command"
          onClick={openCommandPalette}
          aria-label="Quick switch"
          title="Open command palette"
        >
          <Search size={16} /> <span>Quick switch</span> <kbd>Ctrl K</kbd>
        </button>
      </nav>

      {activeWorkspaceCommand.surface === "production" ? (
        <div className="workspace-surface production-surface">
          <LazyWorkspaceBoundary label="production workspace">
            <Suspense
              fallback={
                <div className="workspace-load-state" role="status">
                  Loading workspace…
                </div>
              }
            >
              <ProductionWorkspace
                // Drafts belong to one project, so another one starts afresh.
                key={documentId}
                project={project}
                replaceProjectUndoable={replaceProjectUndoable}
                initialTab={productionTab}
                activeTab={productionTab}
                onTabChange={setProductionTab}
                embedded
              />
            </Suspense>
          </LazyWorkspaceBoundary>
        </div>
      ) : (
        <section
          className={`workspace workspace-surface ${showModelStructure ? "" : "model-structure-hidden"} ${showInspector ? "" : "inspector-hidden"}`}
        >
          <aside className="tool-rail" aria-label="Modeling tools">
            <div className="tool-group">
              {tools.map(({ id, label, icon: Icon, key }) => (
                <button
                  key={id}
                  className={`tool-button ${activeTool === id ? "active" : ""}`}
                  onClick={() => {
                    if (navigationMode === "walk" || navigationMode === "fly")
                      setNavigationMode("orbit");
                    setTool(id);
                  }}
                  title={key ? `${label} (${key})` : label}
                  aria-label={key ? `${label} (${key})` : label}
                  aria-pressed={activeTool === id}
                  data-tooltip={label}
                >
                  <Icon size={20} strokeWidth={1.7} />
                  <span>{key}</span>
                </button>
              ))}
            </div>
            <div className="rail-separator" />
            <button
              className={`tool-button ${projectPanelTab === "materials" ? "active" : ""}`}
              title="Materials"
              onClick={() => {
                setShowModelStructure(true);
                setProjectPanelTab("materials");
              }}
            >
              <Sparkles size={20} />
            </button>
            <div className="rail-spacer" />
            <button
              className="tool-button ai-tool"
              title="AI design assistant"
              onClick={() => {
                setShowInspector(true);
                setAiConfigOpen(true);
                window.setTimeout(
                  () =>
                    document
                      .querySelector<HTMLElement>(".ai-panel")
                      ?.scrollIntoView({ behavior: "smooth" }),
                  0,
                );
              }}
            >
              <WandSparkles size={20} />
              <i />
            </button>
          </aside>

          {showModelStructure && (
            <aside className="scene-panel panel">
              <div className="panel-heading">
                <div>
                  <span className="eyebrow">Project</span>
                  <h2>Model structure</h2>
                </div>
                <button
                  className="mini-button"
                  title="Add level"
                  onClick={createLevel}
                >
                  <Plus size={15} />
                </button>
              </div>
              <div
                className="panel-tabs"
                role="tablist"
                aria-label="Project resources"
              >
                <button
                  role="tab"
                  aria-selected={projectPanelTab === "scene"}
                  className={projectPanelTab === "scene" ? "active" : ""}
                  onClick={() => setProjectPanelTab("scene")}
                >
                  Scene
                </button>
                <button
                  role="tab"
                  aria-selected={projectPanelTab === "assets"}
                  className={projectPanelTab === "assets" ? "active" : ""}
                  onClick={() => setProjectPanelTab("assets")}
                >
                  Assets
                </button>
                <button
                  role="tab"
                  aria-selected={projectPanelTab === "materials"}
                  className={projectPanelTab === "materials" ? "active" : ""}
                  onClick={() => setProjectPanelTab("materials")}
                >
                  Materials
                </button>
              </div>
              {projectPanelTab === "assets" ? (
                <div className="resource-browser">
                  <Suspense fallback={<p>Loading models…</p>}>
                    <ModelLibraryPanel />
                  </Suspense>
                  <span className="resource-summary">
                    {visualAssetStatuses.length} project assets
                  </span>
                  {visualAssetStatuses.map((asset) => (
                    <div className="resource-card" key={asset.key}>
                      <div className={`resource-swatch ${asset.kind}`} />
                      <div>
                        <strong>{asset.assetId}</strong>
                        <small>
                          {asset.kind} · {asset.status}
                        </small>
                      </div>
                      <span
                        className={`status-dot ${asset.status === "ready" ? "success" : asset.status === "loading" ? "busy" : "error"}`}
                      />
                    </div>
                  ))}
                </div>
              ) : projectPanelTab === "materials" ? (
                <div className="resource-browser material-browser">
                  <span className="resource-summary">
                    {Object.keys(MATERIAL_CATALOG).length} physical materials
                  </span>
                  {Object.values(MATERIAL_CATALOG).map((material) => (
                    <button
                      className={`material-card ${activeTool === "paint" && paint === material.id ? "active" : ""}`}
                      key={material.id}
                      title={
                        selectedEntity && activeTool !== "paint"
                          ? `Apply ${material.label} to ${selectedEntity.name}`
                          : `Paint with ${material.label}`
                      }
                      onClick={() => {
                        setPaint(material.id);
                        if (activeTool === "paint") return;
                        if (selectedEntity && "material" in selectedEntity)
                          updateEntity(selectedEntity.id, {
                            material: material.id as Material,
                          });
                        else setTool("paint");
                      }}
                    >
                      <span
                        className={`material-chip material-chip-${material.id}`}
                        aria-hidden="true"
                      />
                      <span>
                        <strong>{material.label}</strong>
                        <small>{material.category}</small>
                      </span>
                    </button>
                  ))}
                </div>
              ) : (
                <>
                  <div className="model-browser-tools">
                    <label className="model-search">
                      <Search size={13} />
                      <input
                        value={modelQuery}
                        onChange={(event) => setModelQuery(event.target.value)}
                        placeholder="Search model"
                        aria-label="Search model structure"
                      />
                      {modelQuery && (
                        <button
                          onClick={() => setModelQuery("")}
                          aria-label="Clear model search"
                        >
                          ×
                        </button>
                      )}
                    </label>
                    <div
                      className="model-filter"
                      role="group"
                      aria-label="Model type filter"
                    >
                      {(["all", "architecture", "documentation"] as const).map(
                        (filter) => (
                          <button
                            key={filter}
                            className={modelFilter === filter ? "active" : ""}
                            aria-pressed={modelFilter === filter}
                            onClick={() => setModelFilter(filter)}
                          >
                            {filter === "all"
                              ? "All"
                              : filter === "architecture"
                                ? "Model"
                                : "Docs"}
                          </button>
                        ),
                      )}
                    </div>
                  </div>
                  <div className="tree">
                    <div className="tree-row root">
                      <ChevronDown size={13} />
                      <Layers3 size={15} />
                      <span>{project.name}</span>
                      <Eye size={14} />
                    </div>
                    {project.levels
                      .slice()
                      .sort((a, b) => a.elevation - b.elevation)
                      .map((level) => (
                        <button
                          key={level.id}
                          className={`tree-row level level-button ${project.activeLevelId === level.id ? "selected" : ""}`}
                          onClick={() => setActiveLevel(level.id)}
                        >
                          <SquareStack size={15} />
                          <span>{level.name}</span>
                          <small>{level.elevation.toFixed(2)}m</small>
                        </button>
                      ))}
                    <div className="level-actions">
                      <button
                        onClick={() => duplicateLevel(project.activeLevelId)}
                      >
                        Duplicate
                      </button>
                      <button
                        disabled={project.levels.length === 1}
                        onClick={confirmDeleteLevel}
                      >
                        Delete
                      </button>
                    </div>
                    {(project.authoring.groups ?? [])
                      .filter((item) => modelMatches(item.name))
                      .map((item) => {
                        const members = groupMembers(project, item.id);
                        return (
                          <TreeItem
                            key={item.id}
                            id={item.id}
                            name={item.name}
                            detail={`Group · ${members.length}`}
                            selectedIds={
                              members.every((id) => selectedIds.includes(id))
                                ? [item.id]
                                : []
                            }
                            icon={<Group size={14} />}
                            onSelect={(_id, additive) =>
                              additive &&
                              members.every((id) => selectedIds.includes(id))
                                ? selectMany(
                                    selectedIds.filter(
                                      (id) => !members.includes(id),
                                    ),
                                  )
                                : selectMany(members, additive)
                            }
                          />
                        );
                      })}
                    {project.walls
                      .filter(
                        (item) =>
                          item.levelId === project.activeLevelId &&
                          modelMatches(item.name),
                      )
                      .map((item) => (
                        <TreeItem
                          key={item.id}
                          id={item.id}
                          name={item.name}
                          detail={`${Math.hypot(item.end[0] - item.start[0], item.end[2] - item.start[2]).toFixed(1)}m`}
                          selectedIds={selectedIds}
                          icon={<BrickWall size={14} />}
                          onSelect={select}
                        />
                      ))}
                    {project.slabs
                      .filter(
                        (item) =>
                          item.levelId === project.activeLevelId &&
                          modelMatches(item.name),
                      )
                      .map((item) => (
                        <TreeItem
                          key={item.id}
                          id={item.id}
                          name={item.name}
                          detail="IfcSlab"
                          selectedIds={selectedIds}
                          icon={<Box size={14} />}
                          onSelect={select}
                        />
                      ))}
                    {project.roofs
                      .filter(
                        (item) =>
                          item.levelId === project.activeLevelId &&
                          modelMatches(item.name),
                      )
                      .map((item) => (
                        <TreeItem
                          key={item.id}
                          id={item.id}
                          name={item.name}
                          detail="IfcRoof"
                          selectedIds={selectedIds}
                          icon={<Warehouse size={14} />}
                          onSelect={select}
                        />
                      ))}
                    {project.stairs
                      .filter(
                        (item) =>
                          item.levelId === project.activeLevelId &&
                          modelMatches(item.name),
                      )
                      .map((item) => (
                        <TreeItem
                          key={item.id}
                          id={item.id}
                          name={item.name}
                          detail="IfcStair"
                          selectedIds={selectedIds}
                          icon={<Footprints size={14} />}
                          onSelect={select}
                        />
                      ))}
                    {project.grids
                      .filter(
                        (item) =>
                          item.levelId === project.activeLevelId &&
                          modelMatches(item.name),
                      )
                      .map((item) => (
                        <TreeItem
                          key={item.id}
                          id={item.id}
                          name={`Grid ${item.name}`}
                          detail="IfcGridAxis"
                          selectedIds={selectedIds}
                          icon={<Ruler size={14} />}
                          onSelect={select}
                        />
                      ))}
                    {project.columns
                      .filter(
                        (item) =>
                          item.levelId === project.activeLevelId &&
                          modelMatches(item.name),
                      )
                      .map((item) => (
                        <TreeItem
                          key={item.id}
                          id={item.id}
                          name={item.name}
                          detail="IfcColumn"
                          selectedIds={selectedIds}
                          icon={<SquareStack size={14} />}
                          onSelect={select}
                        />
                      ))}
                    {project.beams
                      .filter(
                        (item) =>
                          item.levelId === project.activeLevelId &&
                          modelMatches(item.name),
                      )
                      .map((item) => (
                        <TreeItem
                          key={item.id}
                          id={item.id}
                          name={item.name}
                          detail="IfcBeam"
                          selectedIds={selectedIds}
                          icon={<BrickWall size={14} />}
                          onSelect={select}
                        />
                      ))}
                    {project.directSolids
                      .filter(
                        (item) =>
                          item.levelId === project.activeLevelId &&
                          modelMatches(item.name),
                      )
                      .map((item) => (
                        <TreeItem
                          key={item.id}
                          id={item.id}
                          name={item.name}
                          detail={`Generic · ${item.height.toFixed(2)}m · ${item.holes.length} openings`}
                          selectedIds={selectedIds}
                          icon={<Box size={14} />}
                          onSelect={select}
                        />
                      ))}
                    {project.componentInstances
                      .filter(
                        (item) =>
                          item.levelId === project.activeLevelId &&
                          modelMatches(item.name),
                      )
                      .map((item) => {
                        const definition = project.componentDefinitions.find(
                          (definition) => definition.id === item.definitionId,
                        );
                        return (
                          <TreeItem
                            key={item.id}
                            id={item.id}
                            name={item.name}
                            detail={`Component · ${definition?.solids.length ?? 0} solids`}
                            selectedIds={selectedIds}
                            icon={<Layers3 size={14} />}
                            onSelect={select}
                          />
                        );
                      })}
                    {project.rooms
                      .filter(
                        (item) =>
                          item.levelId === project.activeLevelId &&
                          modelMatches(item.name),
                      )
                      .map((item) => (
                        <TreeItem
                          key={item.id}
                          id={item.id}
                          name={item.name}
                          detail={`${item.area.toFixed(1)}m²`}
                          selectedIds={selectedIds}
                          icon={<Home size={14} />}
                          onSelect={select}
                        />
                      ))}
                    {project.openings
                      .filter(
                        (item) =>
                          item.levelId === project.activeLevelId &&
                          modelMatches(item.name),
                      )
                      .map((item) => (
                        <TreeItem
                          key={item.id}
                          id={item.id}
                          name={item.name}
                          detail={item.type}
                          selectedIds={selectedIds}
                          icon={
                            item.type === "door" ? (
                              <SquareStack size={14} />
                            ) : (
                              <Maximize2 size={14} />
                            )
                          }
                          onSelect={select}
                        />
                      ))}
                    {project.dimensions
                      .filter(
                        (item) =>
                          item.levelId === project.activeLevelId &&
                          modelMatches(item.name, "documentation"),
                      )
                      .map((item) => (
                        <TreeItem
                          key={item.id}
                          id={item.id}
                          name={item.name}
                          detail={`${Math.hypot(item.end[0] - item.start[0], item.end[2] - item.start[2]).toFixed(2)}m`}
                          selectedIds={selectedIds}
                          icon={<Ruler size={14} />}
                          onSelect={select}
                        />
                      ))}
                    {project.annotations
                      .filter(
                        (item) =>
                          item.levelId === project.activeLevelId &&
                          modelMatches(item.name, "documentation"),
                      )
                      .map((item) => (
                        <TreeItem
                          key={item.id}
                          id={item.id}
                          name={item.name}
                          detail="note"
                          selectedIds={selectedIds}
                          icon={<TextCursorInput size={14} />}
                          onSelect={select}
                        />
                      ))}
                    {project.sectionCallouts
                      .filter(
                        (item) =>
                          item.levelId === project.activeLevelId &&
                          modelMatches(item.name, "documentation"),
                      )
                      .map((item) => (
                        <TreeItem
                          key={item.id}
                          id={item.id}
                          name={item.name}
                          detail="section"
                          selectedIds={selectedIds}
                          icon={<ScanLine size={14} />}
                          onSelect={select}
                        />
                      ))}
                  </div>
                </>
              )}
              <div className="model-stats">
                <div>
                  <strong>{elementCount}</strong>
                  <span>Elements</span>
                </div>
                <div>
                  <strong>{project.levels.length}</strong>
                  <span>Levels</span>
                </div>
                <div>
                  <strong>IFC4</strong>
                  <span>Schema</span>
                </div>
              </div>
            </aside>
          )}

          <section className="canvas-area">
            <div
              className="view-toolbar"
              role="tablist"
              aria-label="Workspace view"
            >
              <button
                role="tab"
                aria-selected={
                  !showSheet && !explore && viewMode === "perspective"
                }
                className={
                  !showSheet && !explore && viewMode === "perspective"
                    ? "active"
                    : ""
                }
                onClick={() => {
                  setActiveWorkspace("design");
                  setExplore(false);
                  setTouring(false);
                  setShowSheet(false);
                  setViewMode("perspective");
                }}
              >
                <Box size={15} /> 3D
              </button>
              <button
                role="tab"
                aria-selected={!showSheet && !explore && viewMode === "plan"}
                className={
                  !showSheet && !explore && viewMode === "plan" ? "active" : ""
                }
                onClick={() => {
                  setActiveWorkspace("design");
                  setExplore(false);
                  setTouring(false);
                  setShowSheet(false);
                  setNavigationMode("orbit");
                  setViewMode("plan");
                }}
              >
                Plan
              </button>
              <button
                role="tab"
                aria-selected={!showSheet && !explore && viewMode === "section"}
                className={
                  !showSheet && !explore && viewMode === "section"
                    ? "active"
                    : ""
                }
                onClick={() => {
                  setActiveWorkspace("design");
                  setExplore(false);
                  setTouring(false);
                  setShowSheet(false);
                  setNavigationMode("orbit");
                  setViewMode("section");
                }}
              >
                Section
              </button>
              <button
                role="tab"
                aria-selected={showSheet}
                className={showSheet ? "active" : ""}
                onClick={() => {
                  setActiveWorkspace("documentation");
                  setExplore(false);
                  setTouring(false);
                  setShowSheet(true);
                  setNavigationMode("orbit");
                }}
              >
                <FileText size={15} /> Sheet
              </button>
              <button
                role="tab"
                aria-selected={explore}
                className={explore ? "active" : ""}
                onClick={() => {
                  setActiveWorkspace("visualize");
                  setShowSheet(false);
                  setViewMode("perspective");
                  setTool("select");
                  select(null);
                  setNavigationMode("orbit");
                  setExplore(true);
                  setExploreCameraToken((token) => token + 1);
                }}
              >
                <Eye size={15} /> Explore
              </button>
              <span />
              <NavigationControls
                mode={navigationMode}
                reducedMotion={reducedMotion}
                onModeChange={(mode) => {
                  setNavigationMode(mode);
                  if (mode === "walk" || mode === "fly") {
                    setExplore(false);
                    setShowSheet(false);
                    setViewMode("perspective");
                  }
                }}
                onReducedMotionChange={setReducedMotion}
              />
              <button
                aria-label="Zoom in"
                title="Zoom in"
                onClick={() => setZoomCommand((value) => Math.abs(value) + 1)}
              >
                <Plus size={15} />
              </button>
              <button
                aria-label="Zoom out"
                title="Zoom out"
                onClick={() =>
                  setZoomCommand((value) => -Math.abs(value || 1) - 1)
                }
              >
                <Minus size={15} />
              </button>
              <span />
              <button
                title="Fit view"
                onClick={() => {
                  setNavigationMode("orbit");
                  setFitToken((value) => value + 1);
                }}
              >
                <Maximize2 size={15} />
              </button>
            </div>
            {!showSheet && viewMode === "plan" && (
              <label className="plan-isolation">
                <input
                  type="checkbox"
                  checked={isolatePlan}
                  onChange={(event) => setIsolatePlan(event.target.checked)}
                />
                Active level only
              </label>
            )}
            {viewMode === "section" && (
              <label className="section-control">
                <span>Cut X</span>
                <input
                  type="range"
                  min="-12"
                  max="12"
                  step="0.1"
                  value={sectionX}
                  onChange={(event) => setSectionX(Number(event.target.value))}
                />
                <strong>{sectionX.toFixed(1)}m</strong>
              </label>
            )}
            {showSheet ? (
              <SheetWorkspace
                project={project}
                updatePublishing={updatePublishing}
                updateSheet={updateSheet}
                updateView={updateSheetView}
                addView={addSheetView}
                reportOperation={setOperation}
              />
            ) : (
              <LazyWorkspaceBoundary label="modeling engine">
                <Suspense
                  fallback={
                    <div
                      className="viewport-loading"
                      role="status"
                      aria-live="polite"
                    >
                      Loading modeling engine…
                    </div>
                  }
                >
                  <Viewport
                    snapStep={snapStep}
                    viewMode={viewMode}
                    sectionX={sectionX}
                    fitToken={fitToken}
                    explore={explore}
                    cameraView={exploreStop}
                    cameraToken={exploreCameraToken}
                    showRoofs={showRoofs}
                    isolateActiveLevel={
                      viewMode === "plan" ? isolatePlan : isolateExploreLevel
                    }
                    levelWindow={levelWindow}
                    assetRetryToken={assetRetryToken}
                    navigationMode={navigationMode}
                    reducedMotion={reducedMotion}
                    onNavigationExit={exitNavigation}
                    zoomCommand={zoomCommand}
                    animationCommand={animationCommand}
                    onAnimationEvent={setAnimationEvent}
                  />
                </Suspense>
              </LazyWorkspaceBoundary>
            )}
            {showProjectHealth &&
              (lightingDiagnostics.length > 0 ||
                visualAssetProblems.length > 0) && (
                <aside
                  className="notification-center"
                  aria-label="Project notifications"
                >
                  <header>
                    <strong>Project health</strong>
                    <span>
                      {Number(lightingDiagnostics.length > 0) +
                        Number(visualAssetProblems.length > 0)}
                    </span>
                    <button
                      type="button"
                      aria-label="Close project health"
                      onClick={() => setShowProjectHealth(false)}
                    >
                      ×
                    </button>
                  </header>
                  {lightingDiagnostics.length > 0 && (
                    <div
                      className={`notification-item ${lightingErrors.length ? "error" : "advisory"}`}
                    >
                      <strong>
                        Lighting {lightingErrors.length ? "error" : "advisory"}
                      </strong>
                      <span>{lightingDiagnostics[0].message}</span>
                      {lightingDiagnostics.length > 1 && (
                        <small>+{lightingDiagnostics.length - 1} more</small>
                      )}
                    </div>
                  )}
                  {visualAssetProblems.length > 0 && (
                    <div className="notification-item error">
                      <strong>Visual assets</strong>
                      <span title={visualAssetProblems[0].message}>
                        {visualAssetProblems[0].assetId} ·{" "}
                        {visualAssetProblems[0].status}
                      </span>
                      <button type="button" onClick={retryVisualAssets}>
                        Retry assets
                      </button>
                    </div>
                  )}
                </aside>
              )}
            {explore && (
              <ExplorePanel
                stops={exploreStops}
                activeStopId={exploreStop?.id ?? "arrival"}
                levels={project.levels}
                activeLevelId={project.activeLevelId}
                touring={touring}
                showRoofs={showRoofs}
                isolateLevel={isolateExploreLevel}
                onSelectStop={(id) => {
                  const stop = exploreStops.find((item) => item.id === id);
                  setExploreStopId(id);
                  if (stop?.levelId) setActiveLevel(stop.levelId);
                  setShowRoofs(stop?.showRoofs ?? true);
                  setIsolateExploreLevel(stop?.isolateLevel ?? false);
                  setExploreCameraToken((token) => token + 1);
                }}
                onSelectLevel={(id) => {
                  setActiveLevel(id);
                  const roomStop = exploreStops.find(
                    (stop) => stop.levelId === id,
                  );
                  if (roomStop) setExploreStopId(roomStop.id);
                  setIsolateExploreLevel(true);
                  setShowRoofs(false);
                  setExploreCameraToken((token) => token + 1);
                }}
                onToggleTour={() => setTouring((value) => !value)}
                onToggleRoofs={() => setShowRoofs((value) => !value)}
                onToggleIsolation={() =>
                  setIsolateExploreLevel((value) => !value)
                }
                onReset={() => setExploreCameraToken((token) => token + 1)}
                onExit={() => {
                  setActiveWorkspace("design");
                  setExplore(false);
                  setTouring(false);
                }}
              />
            )}
            {!explore && (
              <div className="command-bar">
                <Command size={15} />
                <span>
                  {tools.find(({ id }) => id === activeTool)?.label ??
                    activeTool}{" "}
                  tool
                </span>
                <strong>{toolInstruction}</strong>
                {selectedIds.length > 0 &&
                  selectedIds.every((id) =>
                    project.directSolids.some((item) => item.id === id),
                  ) && (
                    <button
                      onClick={createComponentFromSelection}
                      title="Make linked component"
                    >
                      <Layers3 size={13} /> Component
                    </button>
                  )}
                {selectedIds.length >= 2 &&
                  selectedIds.every((id) =>
                    project.directSolids.some((item) => item.id === id),
                  ) &&
                  solidTools
                    .filter(({ many }) => many || selectedIds.length === 2)
                    .map((item) => (
                      <button
                        key={item.id}
                        title={item.title}
                        onClick={() => void runSolids(item)}
                      >
                        {item.label}
                      </button>
                    ))}
                <SelectionActions />
                {selectedId && (
                  <>
                    {project.componentInstances.some(
                      (item) => item.id === selectedId,
                    ) && (
                      <button
                        onClick={() => openComponent(selectedId)}
                        title="Edit inside (double-click)"
                      >
                        Edit inside
                      </button>
                    )}
                    {project.componentInstances.some(
                      (item) => item.id === selectedId,
                    ) && (
                      <button
                        onClick={() => explodeComponentInstance(selectedId)}
                        title="Explode into editable solids"
                      >
                        Explode
                      </button>
                    )}
                    <button
                      onClick={duplicateSelection}
                      title="Duplicate (Ctrl+D)"
                    >
                      <Copy size={13} />
                    </button>
                    <button onClick={confirmDeleteSelection} title="Delete">
                      <Trash2 size={13} />
                    </button>
                  </>
                )}
                <kbd>ESC</kbd>
              </div>
            )}
          </section>

          {showInspector && (
            <aside className="properties-panel panel">
              <div className="panel-heading">
                <div>
                  <span className="eyebrow">Inspector</span>
                  <h2>{selectedEntity?.name ?? "No selection"}</h2>
                </div>
                <button
                  className="mini-button"
                  title="Close inspector"
                  aria-label="Close inspector"
                  onClick={() => setShowInspector(false)}
                >
                  <PanelRight size={15} />
                </button>
              </div>
              {selectedEntity ? (
                <InspectorSections>
                  <EntityInspector
                    entity={selectedEntity}
                    kind={selectedKind!}
                    update={updateEntity}
                    levels={project.levels}
                    transformComponentInstances={transformComponentInstances}
                    componentDefinition={
                      selectedKind === "componentInstance"
                        ? project.componentDefinitions.find(
                            (item) =>
                              item.id ===
                              (selectedEntity as ComponentInstance)
                                .definitionId,
                          )
                        : undefined
                    }
                  />
                </InspectorSections>
              ) : (
                <div className="empty-inspector">
                  <div className="selection-glyph">
                    <MousePointer2 size={22} />
                  </div>
                  <strong>Select an element</strong>
                  <p>
                    Choose an architectural element to inspect its geometry and
                    BIM properties.
                  </p>
                </div>
              )}
              {(project.levels.length >= 24 ||
                project.propertySets.some((item) =>
                  item.name.includes("ConstructionSampleBasis"),
                )) && (
                <HighRiseSystemsPanel
                  project={project}
                  config={towerConfig}
                  levelWindow={levelWindow}
                  qualification={qualification}
                  onQualificationChange={setQualification}
                  onImportIdsResults={importIdsResults}
                  onImportBcf={importBcf}
                  onConfigChange={setTowerConfig}
                  onLevelWindowChange={setLevelWindow}
                  onRegenerate={() => {
                    const regenerated = createSupertallProject(towerConfig);
                    regenerated.id = project.id;
                    regenerated.updatedAt = new Date().toISOString();
                    replaceProjectUndoable(regenerated);
                    setOperation({
                      tone: "success",
                      message: `${towerConfig.storeys}-storey tower regenerated · undo available`,
                    });
                  }}
                />
              )}
              <div className="level-editor">
                <strong>Active level</strong>
                <input
                  aria-label="Active level name"
                  value={project.level.name}
                  onChange={(event) =>
                    updateLevel(project.activeLevelId, {
                      name: event.target.value,
                    })
                  }
                />
                <div className="unit-input">
                  <input
                    aria-label="Level elevation in meters"
                    type="number"
                    step="0.1"
                    value={project.level.elevation}
                    onChange={(event) =>
                      updateLevel(project.activeLevelId, {
                        elevation: Number(event.target.value),
                      })
                    }
                  />
                  <em>m</em>
                </div>
              </div>
              <RenderSettingsPanel
                project={project}
                updateCamera={updateVisualizationCamera}
                updateEnvironment={updateVisualizationEnvironment}
                updateProfile={updateRenderProfile}
                animationEvent={animationEvent}
                sendAnimationCommand={(action, manifest) =>
                  setAnimationCommand({ id: Date.now(), action, manifest })
                }
              />
              <DesignAssistantPanel
                settings={aiSettings}
                capabilities={aiCapabilities}
                message={aiMessage}
                configOpen={aiConfigOpen}
                credential={aiCredential}
                modelLicenseAccepted={aiModelLicenseAccepted}
                modelBusy={aiModelBusy}
                running={aiRunning}
                available={aiAvailable}
                prompt={aiPrompt}
                proposal={aiProposal}
                impact={aiImpact}
                designReview={designReview}
                plan={aiPlan}
                disclosure={aiDisclosure}
                images={aiImages}
                imagePurpose={aiImagePurpose}
                imageStatus={aiImageStatus}
                externalImageConsent={aiExternalImageConsent}
                auditDashboard={aiAuditDashboard}
                auditIntegrity={aiAuditLoad.integrity}
                auditAllRevisions={aiAuditAllRevisions}
                projectId={project.id}
                projectRevision={project.updatedAt}
                onAuditAllRevisionsChange={setAiAuditAllRevisions}
                onImagePurposeChange={setAiImagePurpose}
                onAddImages={(files) => void addAiImages(files)}
                onRemoveImage={(id) => {
                  setAiImages((images) =>
                    images.filter((image) => image.id !== id),
                  );
                  setAiExternalImageConsent(false);
                }}
                onExternalImageConsentChange={setAiExternalImageConsent}
                onToggleConfig={() => setAiConfigOpen((open) => !open)}
                onSettingsChange={setAiSettings}
                onPersistSettings={persistAiSettings}
                onError={(error) =>
                  setOperation({ tone: "error", message: String(error) })
                }
                onCredentialChange={setAiCredential}
                onSaveCredential={() => void saveAiCredential()}
                onDeleteCredential={() => void deleteAiCredential()}
                onLicenseAcceptedChange={setAiModelLicenseAccepted}
                onInstallModel={() => void installAiModel()}
                onImportModel={() => void importAiModel()}
                onRemoveModel={() => void removeAiModel()}
                onPromptChange={setAiPrompt}
                onRequestProposal={() => void requestAiProposal()}
                onCancelRequest={() => void cancelAiRequest()}
                onConfirmProposal={confirmAiProposal}
                onDiscardProposal={() => {
                  void appendAiAudit(
                    "proposal_discarded",
                    "User discarded the reviewed proposal",
                  );
                  setAiProposal(null);
                  setPendingAiAuditRequest(null);
                  setPendingAiPlanStageId(null);
                }}
                onRunDesignReview={runLocalDesignReview}
                onExportDesignReview={exportDesignReview}
                onProposeFinding={proposeDesignReviewFinding}
                onCreatePlan={createAiPlan}
                onApprovePlanStage={approveAiPlanStage}
                onProposePlanStage={proposeAiPlanStage}
                onCancelPlan={() => {
                  if (!aiPlan) return;
                  try {
                    setAiPlan(cancelAiPlan(aiPlan, project));
                    setAiProposal(null);
                    setPendingAiPlanStageId(null);
                  } catch (error) {
                    setOperation({ tone: "error", message: String(error) });
                  }
                }}
              />{" "}
            </aside>
          )}
        </section>
      )}

      {showDemos &&
        (() => {
          const demo = createNorthlightCompleteWorkflowDemo();
          return (
            <div
              className="dialog-backdrop demo-backdrop"
              role="presentation"
              onMouseDown={() => setShowDemos(false)}
            >
              <section
                className="demo-library"
                role="dialog"
                aria-modal="true"
                aria-labelledby="demo-library-title"
                onMouseDown={(event) => event.stopPropagation()}
              >
                <header className="template-library-header">
                  <div>
                    <span className="eyebrow">
                      Finished product demonstration
                    </span>
                    <h2 id="demo-library-title">
                      Complete multidisciplinary workflow
                    </h2>
                    <p>
                      A read-only-quality reference package showing what a fully
                      populated project delivers—using synthetic data that
                      carries no construction authority.
                    </p>
                  </div>
                  <button
                    className="template-close"
                    aria-label="Close demo library"
                    onClick={() => setShowDemos(false)}
                  >
                    ×
                  </button>
                </header>
                <div className="demo-hero">
                  <div className="demo-hero-visual">
                    <span>D01</span>
                    <strong>Northlight</strong>
                    <small>Civic hospital · coordinated delivery</small>
                  </div>
                  <div className="demo-overview">
                    <span className="demo-status">
                      Synthetic complete workflow demo
                    </span>
                    <h3>{demo.manifest.title}</h3>
                    <p>{demo.manifest.disclaimer}</p>
                    <div className="demo-metrics">
                      <span>
                        <b>{demo.project.levels.length}</b> levels
                      </span>
                      <span>
                        <b>{demo.project.sheets.length}</b> sheets
                      </span>
                      <span>
                        <b>{demo.manifest.datasets.length}</b> discipline
                        datasets
                      </span>
                      <span>
                        <b>{demo.manifest.deliverables.length}</b> deliverables
                      </span>
                    </div>
                    <div className="demo-actions">
                      <button
                        className="quiet-button"
                        onClick={() =>
                          downloadJson(
                            "northlight-demo-manifest.json",
                            demo.manifest,
                          )
                        }
                      >
                        Download data manifest
                      </button>
                      <button
                        className="primary-button"
                        onClick={() => {
                          replaceProject(demo.project);
                          setQualification(demo.qualification);
                          setShowDemos(false);
                          setProjectPath(null);
                          setSavedRevision("");
                          setOperation({
                            tone: "success",
                            message:
                              "Complete workflow demo loaded · synthetic data only",
                          });
                        }}
                      >
                        Open demo project
                      </button>
                    </div>
                  </div>
                </div>
                <div className="demo-data-grid">
                  <section>
                    <strong>Discipline data</strong>
                    {demo.manifest.datasets.map((dataset) => (
                      <div key={dataset.id}>
                        <span>{dataset.discipline}</span>
                        <small>{dataset.title}</small>
                        <i>{dataset.revision}</i>
                      </div>
                    ))}
                  </section>
                  <section>
                    <strong>Issued deliverables</strong>
                    {demo.manifest.deliverables.map((deliverable) => (
                      <div key={deliverable.id}>
                        <span>{deliverable.title}</span>
                        <small>{deliverable.format}</small>
                      </div>
                    ))}
                  </section>
                </div>
                <footer className="demo-disclaimer">
                  <b>Not for construction</b>
                  <span>
                    “Complete” describes dataset and workflow coverage. It is
                    not a real authority approval, professional seal, or
                    reusable construction design.
                  </span>
                </footer>
              </section>
            </div>
          );
        })()}
      {showTemplates && (
        <div
          className="dialog-backdrop template-backdrop"
          role="presentation"
          onMouseDown={() => setShowTemplates(false)}
        >
          <section
            className="template-library"
            role="dialog"
            aria-modal="true"
            aria-labelledby="template-library-title"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <header className="template-library-header">
              <div>
                <span className="eyebrow">Start a project</span>
                <h2 id="template-library-title">Architectural templates</h2>
                <p>
                  Choose a calibrated starting point. Every template remains
                  fully editable BIM geometry.
                </p>
              </div>
              <button
                className="template-close"
                aria-label="Close template library"
                onClick={() => setShowTemplates(false)}
              >
                ×
              </button>
            </header>
            <div
              className="template-collection-tabs"
              role="tablist"
              aria-label="Template collections"
            >
              {(
                [
                  ["all", "All templates"],
                  ["construction", "Construction coordination"],
                  ["architecture", "Architecture"],
                  ["visualization", "Visualization"],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  role="tab"
                  aria-selected={templateCollection === id}
                  className={templateCollection === id ? "active" : ""}
                  onClick={() => setTemplateCollection(id)}
                >
                  {label}
                  {id === "construction" && (
                    <span>
                      {
                        PROJECT_TEMPLATES.filter(
                          (template) => template.collection === "construction",
                        ).length
                      }
                    </span>
                  )}
                </button>
              ))}
            </div>
            {templateCollection === "construction" && (
              <div className="construction-template-notice">
                <strong>
                  Coordination models—not finished or authority-approved
                  buildings
                </strong>
                <span>
                  These editable samples demonstrate discipline workflows and
                  deliberately remain blocked until project-specific survey,
                  engineering, fabrication and professional approvals are
                  attached.
                </span>
              </div>
            )}
            <div className="template-grid">
              {PROJECT_TEMPLATES.filter(
                (template) =>
                  templateCollection === "all" ||
                  template.collection === templateCollection,
              ).map((template) => (
                <button
                  key={template.id}
                  className={`template-card ${template.tone} ${selectedTemplateId === template.id ? "selected" : ""}`}
                  onClick={() => setSelectedTemplateId(template.id)}
                  onDoubleClick={() => void newProjectConfirmed(template.id)}
                  aria-pressed={selectedTemplateId === template.id}
                >
                  <div className="template-visual" aria-hidden="true">
                    <span className="template-sun" />
                    <span className="template-mass mass-one" />
                    <span className="template-mass mass-two" />
                    <span className="template-water" />
                    <i>{template.category}</i>
                    {template.collection === "construction" && (
                      <b className="coordination-badge">
                        Requires project qualification
                      </b>
                    )}
                  </div>
                  <div className="template-copy">
                    <strong>{template.name}</strong>
                    <p>{template.description}</p>
                    <div>
                      {template.metrics.map((metric) => (
                        <span key={metric}>{metric}</span>
                      ))}
                    </div>
                  </div>
                </button>
              ))}
            </div>
            <footer className="template-library-footer">
              <span>Double-click a template or select it and continue.</span>
              <div>
                <button
                  className="quiet-button"
                  onClick={() => setShowTemplates(false)}
                >
                  Cancel
                </button>
                <button
                  className="primary-button"
                  onClick={() => void newProjectConfirmed(selectedTemplateId)}
                >
                  Create project
                </button>
              </div>
            </footer>
          </section>
        </div>
      )}
      {confirmation && (
        <div
          className="dialog-backdrop"
          role="presentation"
          onMouseDown={() => {
            const action = confirmation.onCancel;
            setConfirmation(null);
            void action?.();
          }}
        >
          <section
            className="confirmation-dialog"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="confirmation-title"
            aria-describedby="confirmation-message"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <span className="eyebrow">Confirm action</span>
            <h2 id="confirmation-title">{confirmation.title}</h2>
            <p id="confirmation-message">{confirmation.message}</p>
            <div>
              <button
                className="quiet-button"
                autoFocus
                onClick={() => {
                  const action = confirmation.onCancel;
                  setConfirmation(null);
                  void action?.();
                }}
              >
                {confirmation.onCancel ? "Discard autosave" : "Cancel"}
              </button>
              <button
                className={
                  confirmation.destructive ? "danger-button" : "primary-button"
                }
                onClick={() => {
                  const action = confirmation.onConfirm;
                  setConfirmation(null);
                  void action();
                }}
              >
                {confirmation.confirmLabel}
              </button>
            </div>
          </section>
        </div>
      )}
      {commandPaletteOpen && (
        <div
          className="command-palette-backdrop"
          role="presentation"
          onMouseDown={closeCommandPalette}
        >
          <section
            ref={commandPaletteRef}
            className="command-palette"
            role="dialog"
            aria-modal="true"
            aria-label="Switch workspace"
            onMouseDown={(event) => event.stopPropagation()}
            onKeyDown={(event) => {
              if (event.key !== "Tab") return;
              const focusable =
                commandPaletteRef.current?.querySelectorAll<HTMLElement>(
                  'input, button:not([disabled]), [tabindex]:not([tabindex="-1"])',
                );
              if (!focusable?.length) return;
              const first = focusable[0];
              const last = focusable[focusable.length - 1];
              if (event.shiftKey && document.activeElement === first) {
                event.preventDefault();
                last.focus();
              } else if (!event.shiftKey && document.activeElement === last) {
                event.preventDefault();
                first.focus();
              }
            }}
          >
            <label>
              <Search size={18} />
              <input
                autoFocus
                value={commandQuery}
                onChange={(event) => setCommandQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && matchingWorkspaceCommands[0])
                    navigateToWorkspace(matchingWorkspaceCommands[0].id);
                }}
                placeholder="Go to a workspace…"
                aria-label="Search workspaces"
              />
              <kbd>ESC</kbd>
            </label>
            <div role="listbox" aria-label="Workspaces">
              {matchingWorkspaceCommands.map((command, index) => (
                <button
                  key={command.id}
                  role="option"
                  aria-selected={activeWorkspace === command.id}
                  className={index === 0 ? "suggested" : ""}
                  onClick={() => navigateToWorkspace(command.id)}
                >
                  <span>
                    <strong>{command.label}</strong>
                    <small>{command.description}</small>
                  </span>
                  <kbd>{command.shortcut}</kbd>
                </button>
              ))}
              {!matchingWorkspaceCommands.length && (
                <p>No matching workspace</p>
              )}
            </div>
          </section>
        </div>
      )}
      {showHelp && (
        <aside
          className="floating-guide"
          role="dialog"
          aria-label="Help and shortcuts"
        >
          <header>
            <div>
              <span className="eyebrow">Quick guide</span>
              <strong>Model with confidence</strong>
            </div>
            <button aria-label="Close help" onClick={() => setShowHelp(false)}>
              ×
            </button>
          </header>
          <div className="guide-grid">
            <section>
              <strong>Navigate</strong>
              <span>
                <kbd>MMB</kbd> orbit
              </span>
              <span>
                <kbd>Shift</kbd> + <kbd>MMB</kbd> pan
              </span>
              <span>
                <kbd>Wheel</kbd> zoom
              </span>
            </section>
            <section>
              <strong>Model</strong>
              <span>
                <kbd>V</kbd> select
              </span>
              <span>
                <kbd>W</kbd> wall
              </span>
              <span>
                <kbd>I</kbd> circle
              </span>
              <span>
                <kbd>U</kbd> arc face
              </span>
              <span>
                <kbd>F</kbd> freehand
              </span>
              <span>
                <kbd>P</kbd> push / pull
              </span>
            </section>
            <section>
              <strong>Edit</strong>
              <span>
                <kbd>Ctrl Z</kbd> undo
              </span>
              <span>
                <kbd>Ctrl D</kbd> duplicate
              </span>
              <span>
                <kbd>Esc</kbd> cancel
              </span>
            </section>
          </div>
        </aside>
      )}
      {showCapabilities && (
        <aside className="capability-popover" role="status">
          <strong>
            {isTauriRuntime() ? "Desktop services" : "Browser preview"}
          </strong>
          <span>
            Interactive WebGL <b>Ready</b>
          </span>
          <span>
            Visual assets{" "}
            <b>{visualAssetProblems.length ? "Issues" : "Ready"}</b>
          </span>
          <span>
            OCCT geometry <b>{geometryStatus}</b>
          </span>
          <span>
            LuxCore rendering{" "}
            <b>{rendererAvailable ? "Ready" : "Unavailable"}</b>
          </span>
          <span>
            IFC service <b>{bimAvailable ? "Ready" : "Unavailable"}</b>
          </span>
          <span title={dwgMessage}>
            Licensed DWG adapter{" "}
            <b>{dwgCapabilities ? "Ready" : "Unavailable · DXF fallback"}</b>
          </span>
          <span>
            AI provider <b>{aiAvailable ? "Ready" : "Unavailable"}</b>
          </span>
          <strong>Site geolocation</strong>
          <label>
            Latitude
            <input
              type="number"
              min={-90}
              max={90}
              step="0.000001"
              value={project.site?.location.latitude ?? 0}
              onChange={(event) =>
                updateSite({ latitude: Number(event.target.value) })
              }
            />
          </label>
          <label>
            Longitude
            <input
              type="number"
              min={-180}
              max={180}
              step="0.000001"
              value={project.site?.location.longitude ?? 0}
              onChange={(event) =>
                updateSite({ longitude: Number(event.target.value) })
              }
            />
          </label>
          <label>
            True north
            <input
              type="number"
              min={0}
              max={359.999}
              value={project.site?.location.trueNorth ?? 0}
              onChange={(event) =>
                updateSite({ trueNorth: Number(event.target.value) })
              }
            />
          </label>
          <strong>Bounded georeference</strong>
          <span>
            {project.site?.georeference
              ? `${project.site.georeference.crs.authority ?? "WKT"}:${project.site.georeference.crs.code ?? project.site.georeference.crs.wktIdentifier} · ${project.site.georeference.units}`
              : "Not assigned"}
          </span>
          <button
            type="button"
            className="quiet-button"
            title="Deterministically converts the declared WGS84 longitude/latitude site origin to EPSG:3857. Web Mercator is not survey-grade."
            onClick={() => {
              try {
                const location = project.site?.location ?? {
                  latitude: 0,
                  longitude: 0,
                  elevation: 0,
                  trueNorth: 0,
                };
                updateGeoreference(
                  projectSiteOrigin(
                    location.longitude,
                    location.latitude,
                    location.elevation,
                    location.trueNorth,
                  ),
                );
                setOperation({
                  tone: "success",
                  message:
                    "Site WGS84 origin converted to EPSG:3857 · explicit lon/lat axis order · undo available",
                });
              } catch (error) {
                setOperation({
                  tone: "error",
                  message:
                    error instanceof Error
                      ? error.message
                      : "Site origin conversion failed",
                });
              }
            }}
          >
            Set Web Mercator site origin
          </button>
          <span>
            Terrain points <b>{project.site?.terrainPoints.length ?? 0}</b>
          </span>
          <button
            type="button"
            className="quiet-button"
            title="Preset: flatten terrain points within 10 m of the X/Z origin to the active level. Review required."
            disabled={(project.site?.terrainPoints.length ?? 0) < 3}
            onClick={() => {
              try {
                const level =
                  project.levels.find(
                    ({ id }) => id === project.activeLevelId,
                  ) ?? project.level;
                const result = flattenTerrainRegion(
                  [0, 0],
                  10,
                  level.elevation,
                  "linear",
                  3,
                );
                setOperation({
                  tone: "success",
                  message: `Terrain flatten requires review · ${result.affectedCount.toLocaleString()} points affected · 10 m origin preset with linear falloff · undo available`,
                });
              } catch (error) {
                setOperation({
                  tone: "error",
                  message:
                    error instanceof Error
                      ? `Terrain unchanged · ${error.message}`
                      : "Terrain unchanged",
                });
              }
            }}
          >
            Flatten origin 10 m · review
          </button>
          <strong>Road corridors · {project.roads.length}</strong>
          <button
            type="button"
            className="quiet-button"
            onClick={() => {
              const index = project.roads.length + 1,
                elevation = project.level.elevation;
              createRoad({
                id: `road-${crypto.randomUUID()}`,
                name: `Starter road ${index}`,
                alignment: [
                  [-10, 0],
                  [10, 0],
                ],
                profile: [
                  { station: 0, elevation },
                  { station: 20, elevation },
                ],
                width: 6,
                crossfall: 0.02,
                sideSlopes: { cut: 2, fill: 2 },
                catchWidth: 20,
                material: "asphalt",
                provenance: {
                  source: "UI starter road",
                  createdAt: new Date().toISOString(),
                },
              });
              setOperation({
                tone: "success",
                message:
                  "Starter road created · inspect and preview grading · undo available",
              });
            }}
          >
            Add starter road
          </button>
          {project.roads.map((road) => (
            <div key={road.id}>
              <span>
                {road.name} · {road.width.toFixed(1)} m · {road.material}
              </span>
              <button
                type="button"
                className="quiet-button"
                onClick={() => {
                  try {
                    const preview = previewRoadGrading(road.id);
                    setRoadPreview(preview);
                    setOperation({
                      tone: "success",
                      message: `Road preview · ${preview.affectedPointIds.length} points · cut ${preview.cutVolume.toFixed(1)} m³ · fill ${preview.fillVolume.toFixed(1)} m³${preview.warnings.length ? ` · ${preview.warnings.join("; ")}` : ""}`,
                    });
                  } catch (error) {
                    setOperation({
                      tone: "error",
                      message:
                        error instanceof Error
                          ? error.message
                          : "Road preview failed",
                    });
                  }
                }}
              >
                Preview grading
              </button>
              <button
                type="button"
                className="quiet-button"
                disabled={roadPreview?.roadId !== road.id}
                onClick={() => {
                  if (!roadPreview) return;
                  try {
                    applyRoadGrading(roadPreview);
                    setRoadPreview(null);
                    setOperation({
                      tone: "success",
                      message:
                        "Road grading applied atomically · undo available",
                    });
                  } catch (error) {
                    setOperation({
                      tone: "error",
                      message:
                        error instanceof Error
                          ? error.message
                          : "Road grading failed",
                    });
                  }
                }}
              >
                Apply preview
              </button>
              <button
                type="button"
                className="quiet-button"
                onClick={() => {
                  removeRoad(road.id);
                  if (roadPreview?.roadId === road.id) setRoadPreview(null);
                }}
              >
                Remove
              </button>
            </div>
          ))}
          <strong>Sun study</strong>
          <label>
            Analysis date and time
            <input
              type="datetime-local"
              value={(
                project.site?.analysisInstant ?? new Date().toISOString()
              ).slice(0, 16)}
              onChange={(event) => {
                const instant = new Date(event.target.value);
                if (!Number.isNaN(instant.valueOf()))
                  updateSiteAnalysisInstant(instant.toISOString());
              }}
            />
          </label>
          <button type="button" onClick={synchronizeSunStudy}>
            Apply sun to viewport
          </button>
          <label>
            Daily timeline
            <input
              type="range"
              min={0}
              max={daylightAnalysis.solarPath.samples.length - 1}
              value={Math.max(
                0,
                daylightAnalysis.solarPath.samples.findIndex(
                  ({ instant }) => instant >= daylightAnalysis.calculatedAt,
                ),
              )}
              onChange={(event) =>
                selectSunStudyInstant(
                  daylightAnalysis.solarPath.samples[Number(event.target.value)]
                    ?.instant ?? null,
                )
              }
            />
          </label>
          <div className="capability-actions">
            <button
              type="button"
              disabled={!daylightAnalysis.solarPath.sunrise}
              onClick={() =>
                selectSunStudyInstant(daylightAnalysis.solarPath.sunrise)
              }
            >
              Sunrise
            </button>
            <button
              type="button"
              onClick={() =>
                selectSunStudyInstant(daylightAnalysis.solarPath.solarNoon)
              }
            >
              Solar noon
            </button>
            <button
              type="button"
              disabled={!daylightAnalysis.solarPath.sunset}
              onClick={() =>
                selectSunStudyInstant(daylightAnalysis.solarPath.sunset)
              }
            >
              Sunset
            </button>
          </div>
          <span>
            Daylight{" "}
            <b>{daylightAnalysis.solarPath.daylightHours.toFixed(1)} h</b>
          </span>
          <strong>Weather analysis</strong>
          <label>
            EPW weather file
            <input
              type="file"
              accept=".epw,text/plain"
              onChange={async (event) => {
                const file = event.target.files?.[0];
                if (!file) return;
                try {
                  const content = await file.text();
                  const summary = parseEpwWeather(content, file.name);
                  setWeatherSummary(summary);
                  setEnergyWeather({
                    fileName: file.name,
                    sha256: await hashEnergyWeatherFile(content),
                    byteLength: new TextEncoder().encode(content).byteLength,
                    location: summary.locationName,
                    latitude: summary.latitude,
                    longitude: summary.longitude,
                    timeZone: summary.timeZone,
                    elevationM: summary.elevation,
                    recordCount: summary.recordCount,
                  });
                  setEnergySimulation(null);
                  setEnergySimulationJob(null);
                  setEnergySimulationStatus(
                    "Weather loaded; simulation export is ready.",
                  );
                  setWeatherError(null);
                  const {
                    latitude,
                    longitude,
                    elevation,
                    timeZone,
                    ...climateSummary
                  } = summary;
                  updateClimateSummary(climateSummary);
                  updateSite({
                    latitude,
                    longitude,
                    elevation,
                    timeZone: `UTC${timeZone >= 0 ? "+" : ""}${timeZone}`,
                  });
                } catch (error) {
                  setWeatherSummary(null);
                  setEnergyWeather(null);
                  setEnergySimulation(null);
                  setEnergySimulationJob(null);
                  setWeatherError(
                    error instanceof Error
                      ? error.message
                      : "Unable to read EPW weather file.",
                  );
                }
                event.target.value = "";
              }}
            />
          </label>
          {activeClimateSummary && (
            <>
              <span>
                Climate <b>{activeClimateSummary.locationName}</b>
              </span>
              <span>
                Hours <b>{activeClimateSummary.recordCount}</b>
              </span>
              <span>
                Dry bulb{" "}
                <b>{activeClimateSummary.dryBulbMean.toFixed(1)}°C mean</b>
              </span>
              <span>
                Temperature range{" "}
                <b>
                  {activeClimateSummary.dryBulbMinimum.toFixed(1)}–
                  {activeClimateSummary.dryBulbMaximum.toFixed(1)}°C
                </b>
              </span>
              <span>
                Global irradiation{" "}
                <b>
                  {(
                    activeClimateSummary.globalHorizontalRadiation / 1000
                  ).toFixed(0)}{" "}
                  kWh/m²
                </b>
              </span>
              <button
                type="button"
                onClick={() => {
                  setWeatherSummary(null);
                  setEnergyWeather(null);
                  setEnergySimulation(null);
                  setEnergySimulationJob(null);
                  setEnergySimulationStatus(
                    "No external simulation run imported.",
                  );
                  updateClimateSummary(undefined);
                }}
              >
                Clear weather file
              </button>
            </>
          )}
          {weatherError && <small>{weatherError}</small>}
          {earlyEnergyAnalysis && (
            <>
              <strong>Early energy estimate</strong>
              <span>
                Envelope{" "}
                <b>
                  {earlyEnergyAnalysis.wallArea.toFixed(0)} m² walls ·{" "}
                  {earlyEnergyAnalysis.roofArea.toFixed(0)} m² roofs
                </b>
              </span>
              <span>
                Floors{" "}
                <b>
                  {earlyEnergyAnalysis.groundFloorArea.toFixed(0)} m² ground ·{" "}
                  {earlyEnergyAnalysis.exposedFloorArea.toFixed(0)} m² exposed
                </b>
              </span>
              <span>
                Window/wall{" "}
                <b>
                  {(earlyEnergyAnalysis.windowToWallRatio * 100).toFixed(1)}%
                </b>
              </span>
              <span>
                Heating demand{" "}
                <b>{earlyEnergyAnalysis.heatingDemand.toFixed(0)} kWh</b>
              </span>
              <span>
                Cooling demand{" "}
                <b>{earlyEnergyAnalysis.coolingDemand.toFixed(0)} kWh</b>
              </span>
              <span>
                Air exchange{" "}
                <b>
                  {(
                    earlyEnergyAnalysis.breakdown.heating
                      .infiltrationVentilation +
                    earlyEnergyAnalysis.breakdown.cooling
                      .infiltrationVentilation
                  ).toFixed(0)}{" "}
                  kWh
                </b>
              </span>
              <span>
                Solar glazing{" "}
                <b>
                  {earlyEnergyAnalysis.breakdown.cooling.solarGlazing.toFixed(
                    0,
                  )}{" "}
                  kWh
                </b>
              </span>
              <span>
                Total idealized demand{" "}
                <b>{earlyEnergyAnalysis.totalDemand.toFixed(0)} kWh</b>
              </span>
              <small>{earlyEnergyAnalysis.assumptions[6]}</small>
              <strong>External energy simulation</strong>
              <span>{energySimulationStatus}</span>
              <div className="button-row">
                <button
                  type="button"
                  disabled={!energyWeather}
                  onClick={async () => {
                    if (!energyWeather) return;
                    try {
                      const job = await createEnergySimulationJob(
                        project,
                        energyWeather,
                      );
                      downloadText(
                        `${project.name}-energy-model.json`,
                        stringifyNormalizedEnergyModel(job.model),
                        "application/json",
                      );
                      downloadJson(`${project.name}-energy-job.json`, job);
                      setEnergySimulationJob(job);
                      setEnergySimulationStatus(
                        "Normalized revision-bound model exported; submit it through a separately configured compatible engine.",
                      );
                    } catch (error) {
                      setEnergySimulationStatus(
                        error instanceof Error
                          ? error.message
                          : "Energy export failed.",
                      );
                    }
                  }}
                >
                  Export model JSON
                </button>
                <label>
                  Import result JSON
                  <input
                    type="file"
                    accept="application/json,.json"
                    disabled={!energySimulationJob}
                    onChange={async (event) => {
                      const file = event.target.files?.[0];
                      if (!file || !energySimulationJob) return;
                      try {
                        const raw = JSON.parse(await file.text()) as unknown;
                        const engine =
                          raw && typeof raw === "object" && "engine" in raw
                            ? (
                                raw as {
                                  engine: EnergyEngineAdvertisement["engine"];
                                }
                              ).engine
                            : null;
                        if (!engine)
                          throw new Error(
                            "Energy result has no engine provenance.",
                          );
                        const advertisement: EnergyEngineAdvertisement = {
                          protocol: "formai.energy-simulation/1",
                          engine: { ...engine, licenseAccepted: true },
                          capabilities: [
                            "annual",
                            "monthly",
                            "peak-loads",
                            "unmet-hours",
                          ],
                          supportedInput: "normalized-json",
                          resultSchemaVersion: 1,
                          maxInputBytes: 4 * 1024 * 1024,
                        };
                        const result = validateEnergySimulationOutput(
                          raw,
                          energySimulationJob,
                          advertisement,
                          earlyEnergyAnalysis,
                        );
                        setEnergySimulation(result);
                        setEnergySimulationStatus(
                          "Imported result passed schema, unit, binding and convergence validation — not certified.",
                        );
                      } catch (error) {
                        setEnergySimulation(null);
                        setEnergySimulationStatus(
                          error instanceof Error
                            ? error.message
                            : "Energy result import failed.",
                        );
                      }
                      event.target.value = "";
                    }}
                  />
                </label>
                <button
                  type="button"
                  disabled={!energyWeather}
                  title="Development-only fake transport; does not run a physical engine"
                  onClick={async () => {
                    if (!energyWeather) return;
                    setEnergySimulationStatus(
                      "Running test-only fake adapter…",
                    );
                    try {
                      const job = await createEnergySimulationJob(
                        project,
                        energyWeather,
                      );
                      const result = await runEnergySimulation(
                        job,
                        project,
                        earlyEnergyAnalysis,
                        fakeEnergySimulationAdapter(),
                      );
                      setEnergySimulation(result);
                      setEnergySimulationStatus(
                        "Validated fake transport result — not a physical simulation or certification.",
                      );
                    } catch (error) {
                      setEnergySimulationStatus(
                        error instanceof Error
                          ? error.message
                          : "Energy simulation failed.",
                      );
                    }
                  }}
                >
                  Test adapter
                </button>
              </div>
              {energySimulation && (
                <>
                  <span>
                    Imported annual end uses{" "}
                    <b>
                      {energySimulation.comparison.simulatedAnnualKWh.toFixed(
                        0,
                      )}{" "}
                      kWh
                    </b>
                  </span>
                  <span>
                    Peak heat / cool{" "}
                    <b>
                      {energySimulation.peakLoadsKW.heating.toFixed(1)} /{" "}
                      {energySimulation.peakLoadsKW.cooling.toFixed(1)} kW
                    </b>
                  </span>
                  <span>
                    Unmet hours{" "}
                    <b>
                      {(
                        energySimulation.unmetHours.heating +
                        energySimulation.unmetHours.cooling
                      ).toFixed(1)}{" "}
                      h
                    </b>
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      downloadJson(
                        `${project.name}-energy-report.json`,
                        energySimulation,
                      )
                    }
                  >
                    Export validation report
                  </button>
                  <small>{energySimulation.comparison.interpretation}</small>
                </>
              )}
            </>
          )}
          <strong>Daylight potential</strong>
          <span>
            Sun altitude <b>{daylightAnalysis.solar.altitude.toFixed(1)}°</b>
          </span>
          <span>
            Analyzed rooms <b>{daylightAnalysis.rooms.length}</b>
          </span>
          <span>
            Low potential{" "}
            <b>
              {
                daylightAnalysis.rooms.filter(
                  ({ daylightPotential }) => daylightPotential === "low",
                ).length
              }
            </b>
          </span>
          <small>{daylightAnalysis.assumptions[2]}</small>
          <span>
            Documentation preflight{" "}
            <b>
              {
                documentationDiagnostics.filter(
                  ({ severity }) => severity === "error",
                ).length
              }{" "}
              errors ·{" "}
              {
                documentationDiagnostics.filter(
                  ({ severity }) => severity === "warning",
                ).length
              }{" "}
              warnings ·{" "}
              {
                documentationDiagnostics.filter(
                  ({ severity }) => severity === "info",
                ).length
              }{" "}
              info
            </b>
          </span>
          {documentationDiagnostics.slice(0, 3).map((diagnostic) => (
            <small
              key={`${diagnostic.code}-${diagnostic.sheetId}-${diagnostic.viewId ?? "sheet"}`}
            >
              [{diagnostic.code}] {diagnostic.message}
            </small>
          ))}
          <span>
            Product scope{" "}
            <b>
              {productCapabilitySummary.qualified} qualified ·{" "}
              {productCapabilitySummary.partial} partial ·{" "}
              {productCapabilitySummary.planned} planned
            </b>
          </span>
        </aside>
      )}
      {rendering && renderProgress && (
        <div className="render-progress" role="status" aria-live="polite">
          <div>
            <strong>{renderProgress.message}</strong>
            <span>
              {renderProgress.stage} ·{" "}
              {Math.round(renderProgress.progress * 100)}%
              {renderProgress.sampleCount
                ? ` · ${renderProgress.sampleCount} samples`
                : ""}
            </span>
          </div>
          <progress max={1} value={renderProgress.progress} />
          {renderProgress.imagePath && (
            <img
              src={convertFileSrc(renderProgress.imagePath)}
              alt="Progressive architectural render"
            />
          )}
        </div>
      )}
      {renderHistory.length > 0 && !renderResult && (
        <aside className="render-history" aria-label="Render history">
          <header>
            <strong>Render history</strong>
            <span>{renderHistory.length} jobs</span>
          </header>
          {renderHistory.slice(0, 5).map((job) => (
            <button
              key={job.id}
              type="button"
              disabled={!job.outputPath}
              onClick={() =>
                job.outputPath &&
                setRenderResult({
                  jobId: job.id,
                  outputPath: job.outputPath,
                  jobPath: job.jobPath ?? "",
                  elapsedMs: job.elapsedMs ?? 0,
                  renderer: job.renderer ?? "luxcore",
                  preset: job.preset ?? job.quality,
                  aovs: job.aovs ?? ["beauty"],
                  aovPaths: job.aovPaths ?? { beauty: job.outputPath },
                  actualBackend: job.actualBackend ?? "cpu",
                  fallbackReason: job.fallbackReason ?? null,
                  quality: job.quality,
                })
              }
            >
              <span className={`render-job-status ${job.status}`} />
              <span>
                <strong>{job.quality}</strong>
                <small>{job.message}</small>
              </span>
              <em>{Math.round(job.progress * 100)}%</em>
            </button>
          ))}
        </aside>
      )}
      {renderResult && (
        <div className="render-result" role="dialog" aria-label="Render result">
          <div className="render-result-header">
            <div>
              <strong>{renderResult.quality} render</strong>
              <span>
                {(renderResult.elapsedMs / 1000).toFixed(1)}s ·{" "}
                {renderResult.renderer}/{renderResult.actualBackend} ·{" "}
                {renderResult.preset} · {renderResult.aovs.join(", ")} ·{" "}
                {renderResult.jobId}
              </span>
            </div>
            <button onClick={() => setRenderResult(null)}>Close</button>
          </div>
          <img
            src={convertFileSrc(renderResult.outputPath)}
            alt={`${renderResult.quality} architectural render`}
          />
          <div className="render-result-diagnostics">
            {renderResult.fallbackReason && (
              <span title={renderResult.fallbackReason}>
                GPU fallback · {renderResult.fallbackReason}
              </span>
            )}
            <small title={renderResult.jobPath}>
              {renderResult.outputPath}
            </small>
            <small>
              {Object.keys(renderResult.aovPaths).length} validated AOV files
            </small>
          </div>
        </div>
      )}
      {project.pointCloudDatasets.length > 0 && (
        <aside
          className="federation-strip"
          aria-label="Survey point-cloud datasets"
        >
          <strong>Point clouds · {project.pointCloudDatasets.length}</strong>
          <span
            className="crs-capability-pill"
            title="Provider-neutral formai.crs-transform/1 boundary is available for an injected, separately installed PROJ-based sidecar. No sidecar, PROJ runtime, grids, or survey certification is bundled."
          >
            CRS · bundled 4326↔3857 fallback · external sidecar not connected
          </span>
          {project.pointCloudDatasets.map((dataset) => (
            <div key={dataset.id}>
              <button
                className="quiet-button"
                onClick={() => {
                  updatePointCloudDataset(dataset.id, {
                    visible: !dataset.visible,
                  });
                  setOperation({
                    tone: "success",
                    message: `${dataset.name} ${dataset.visible ? "hidden" : "shown"} · undo available`,
                  });
                }}
              >
                {dataset.visible ? "Visible" : "Hidden"}
              </button>
              <span
                title={`${dataset.sourceName} · ${dataset.registration?.method === "automatic-icp-rigid" ? "bounded automatic ICP" : dataset.registration ? "control-point registration" : "manual placement"}`}
              >
                {dataset.name} · {dataset.pointCount.toLocaleString()} pts ·{" "}
                {dataset.format.toUpperCase()}
                {dataset.registration
                  ? ` · RMS ${dataset.registration.rmsResidual.toFixed(3)} · ${(dataset.registration.confidence * 100).toFixed(0)}% confidence`
                  : ""}
              </span>
              {dataset.coordinateReferenceSystem &&
                dataset.coordinateReferenceSystem !== "EPSG:3857" &&
                dataset.pointCount <= 100_000 && (
                  <>
                    <button
                      className="quiet-button"
                      title="Preview the explicitly bundled EPSG:4326 → EPSG:3857 fallback. Other authority-code operations require a separately installed PROJ sidecar."
                      onClick={async () => {
                        try {
                          const preview =
                            await previewBundledPointCloudReprojection(
                              dataset,
                              "EPSG:3857",
                            );
                          setCrsPreview(preview);
                          setOperation({
                            tone: "success",
                            message: `${dataset.name} CRS preview ready · ${preview.sourceCrs} → ${preview.targetCrs} · review before apply`,
                          });
                        } catch (error) {
                          setOperation({
                            tone: "error",
                            message:
                              error instanceof Error
                                ? error.message
                                : "CRS preview failed",
                          });
                        }
                      }}
                    >
                      Preview CRS
                    </button>
                    {crsPreview?.datasetId === dataset.id && (
                      <span
                        className="crs-preview-pill"
                        title={`Source SHA-256 ${crsPreview.sourceSha256}`}
                      >
                        <b>
                          {crsPreview.sourceCrs} → {crsPreview.targetCrs}
                        </b>
                        <small>
                          {crsPreview.pointCount.toLocaleString()} pts ·{" "}
                          {crsPreview.provenance.ballpark
                            ? "ballpark"
                            : "deterministic"}
                        </small>
                        <button
                          className="quiet-button"
                          onClick={async () => {
                            try {
                              await applyPointCloudCrsPreview(crsPreview);
                              setCrsPreview(null);
                              setOperation({
                                tone: "success",
                                message: `${dataset.name} CRS preview applied atomically · provenance persisted · undo available`,
                              });
                            } catch (error) {
                              setOperation({
                                tone: "error",
                                message:
                                  error instanceof Error
                                    ? error.message
                                    : "CRS apply failed",
                              });
                            }
                          }}
                        >
                          Apply
                        </button>
                        <button
                          className="quiet-button"
                          onClick={() => setCrsPreview(null)}
                        >
                          Dismiss
                        </button>
                      </span>
                    )}
                  </>
                )}
              {project.pointCloudDatasets.length > 1 && (
                <button
                  className="quiet-button"
                  title="Deterministic bounded point-to-point ICP in XZ against the first other cloud. Preview is revision-bound; this is not survey-grade registration."
                  onClick={() => {
                    const target = project.pointCloudDatasets.find(
                      ({ id }) => id !== dataset.id,
                    );
                    if (!target) return;
                    try {
                      const preview = previewPointCloudIcp(dataset, target);
                      if (!preview.converged) {
                        setOperation({
                          tone: "error",
                          message: `ICP not applied · ${preview.state} · ${preview.iterations} iterations`,
                        });
                        return;
                      }
                      applyPointCloudIcp(preview);
                      const rms =
                        preview.rmsHistory[preview.rmsHistory.length - 1] ?? 0;
                      setOperation({
                        tone: "success",
                        message: `Bounded ICP applied to ${dataset.name} against ${target.name} · RMS ${rms.toFixed(3)} · ${(preview.inlierRatio * 100).toFixed(0)}% inliers · not survey-grade · undo available`,
                      });
                    } catch (error) {
                      setOperation({
                        tone: "error",
                        message:
                          error instanceof Error
                            ? `ICP not applied · ${error.message}`
                            : "ICP not applied",
                      });
                    }
                  }}
                >
                  Register to reference
                </button>
              )}
              <button
                className="quiet-button"
                title="Deterministic 2D rigid transform from source (0,0)-(10,0) to current translation and true-north direction; edit via imported control points in the API. No ICP."
                onClick={() => {
                  const angle =
                    ((project.site?.georeference?.rotationToTrueNorth ??
                      project.site?.location.trueNorth ??
                      0) *
                      Math.PI) /
                    180;
                  const origin: [number, number] = [
                    dataset.translation[0],
                    dataset.translation[2],
                  ];
                  const registration = solveControlPointRegistration(
                    [
                      { source: [0, 0], target: origin },
                      {
                        source: [10, 0],
                        target: [
                          origin[0] + 10 * Math.cos(angle),
                          origin[1] + 10 * Math.sin(angle),
                        ],
                      },
                    ],
                    { source: "UI true-north two-point preset" },
                  );
                  updatePointCloudDataset(dataset.id, {
                    registration,
                    translation: registration.translation,
                  });
                  setOperation({
                    tone: "success",
                    message: `${dataset.name} registered from two explicit control pairs · RMS ${registration.rmsResidual.toFixed(3)} · no ICP · undo available`,
                  });
                }}
              >
                Register to true north
              </button>
              <button
                className="quiet-button"
                onClick={() => {
                  updatePointCloudDataset(dataset.id, {
                    translation: resetPointCloudTranslation(),
                    registration: undefined,
                  });
                  setOperation({
                    tone: "success",
                    message: `${dataset.name} translation reset · undo available`,
                  });
                }}
              >
                Reset
              </button>
              <button
                className="quiet-button"
                onClick={() => {
                  updatePointCloudDataset(dataset.id, {
                    translation: centerPointCloudXZ(dataset),
                    registration: undefined,
                  });
                  setOperation({
                    tone: "success",
                    message: `${dataset.name} centered on project X/Z origin · manual translation only · undo available`,
                  });
                }}
              >
                Center XZ
              </button>
              <button
                className="quiet-button"
                onClick={() => {
                  const level =
                    project.levels.find(
                      ({ id }) => id === project.activeLevelId,
                    ) ?? project.level;
                  updatePointCloudDataset(dataset.id, {
                    translation: alignPointCloudMinimumToElevation(
                      dataset,
                      level.elevation,
                    ),
                    registration: undefined,
                  });
                  setOperation({
                    tone: "success",
                    message: `${dataset.name} minimum elevation aligned to ${level.name} · manual translation only · undo available`,
                  });
                }}
              >
                To level
              </button>
              <button
                className="quiet-button"
                title="Deterministic gridded low-surface draft; review required. This is not ground segmentation."
                onClick={() => {
                  try {
                    const result = extractTerrainPoints(dataset);
                    replaceTerrainPoints(result.points);
                    setOperation({
                      tone: "success",
                      message: `Terrain draft requires review · sampled ${result.sampledPointCount.toLocaleString()} points · output ${result.points.length.toLocaleString()} terrain points · not segmentation · undo available`,
                    });
                  } catch (error) {
                    setOperation({
                      tone: "error",
                      message:
                        error instanceof Error
                          ? `Terrain draft not created · ${error.message}`
                          : "Terrain draft not created",
                    });
                  }
                }}
              >
                Draft terrain · review
              </button>
              <button
                className="quiet-button"
                onClick={() => {
                  removePointCloudDataset(dataset.id);
                  setOperation({
                    tone: "success",
                    message: `Point cloud removed · ${dataset.name} · undo available`,
                  });
                }}
              >
                Remove
              </button>
            </div>
          ))}
        </aside>
      )}
      {project.federatedModels.length > 0 && (
        <aside className="federation-strip" aria-label="Federated IFC models">
          <strong>Federation · {project.federatedModels.length}</strong>
          {project.federatedModels.map((reference) => (
            <div key={reference.id}>
              <button
                className="quiet-button"
                onClick={() =>
                  updateFederatedModel(reference.id, {
                    visible: !reference.visible,
                  })
                }
              >
                {reference.visible ? "Visible" : "Hidden"}
              </button>
              <span title={reference.sourcePath}>
                {reference.name}
                {reference.reloadedAt
                  ? ` · reloaded ${new Date(reference.reloadedAt).toLocaleDateString()}`
                  : ""}
              </span>
              <button
                className="quiet-button"
                onClick={() => void reloadIfcReference(reference.id, true)}
              >
                Check
              </button>
              <button
                className="quiet-button"
                onClick={() => void reloadIfcReference(reference.id)}
              >
                Reload
              </button>
              <label>
                X
                <input
                  type="number"
                  step="0.1"
                  value={reference.translation[0]}
                  onChange={(event) =>
                    updateFederatedModel(reference.id, {
                      translation: [
                        Number(event.target.value),
                        reference.translation[1],
                        reference.translation[2],
                      ],
                    })
                  }
                />
              </label>
              <label>
                Z
                <input
                  type="number"
                  step="0.1"
                  value={reference.translation[2]}
                  onChange={(event) =>
                    updateFederatedModel(reference.id, {
                      translation: [
                        reference.translation[0],
                        reference.translation[1],
                        Number(event.target.value),
                      ],
                    })
                  }
                />
              </label>
              <label>
                Rotation
                <input
                  type="number"
                  step="1"
                  value={reference.rotationY}
                  onChange={(event) =>
                    updateFederatedModel(reference.id, {
                      rotationY: Number(event.target.value),
                    })
                  }
                />
              </label>
              <button
                className="quiet-button"
                onClick={() => removeFederatedModel(reference.id)}
              >
                Unlink
              </button>
            </div>
          ))}
        </aside>
      )}
      <footer className="status-bar">
        <div title={operation.message}>
          <span className={`status-dot ${operation.tone}`} />{" "}
          {operation.message}
        </div>
        <button
          className="project-health-trigger"
          type="button"
          aria-expanded={showProjectHealth}
          onClick={() => setShowProjectHealth((visible) => !visible)}
          title="Open project diagnostics"
        >
          <Activity size={12} />
          <span
            className={`status-dot ${lightingErrors.length || visualAssetProblems.length ? "error" : lightingDiagnostics.length ? "busy" : "success"}`}
          />
          {lightingDiagnostics.length || visualAssetProblems.length
            ? `${lightingDiagnostics.length + visualAssetProblems.length} project ${lightingDiagnostics.length + visualAssetProblems.length === 1 ? "notice" : "notices"}`
            : "Project healthy"}
        </button>
        <div>
          <label
            className="snap-step"
            title="Fallback spacing for drawing and moving selections"
          >
            Snap
            <select
              aria-label="Snap increment"
              value={snapStep}
              onChange={(event) => setSnapStep(Number(event.target.value))}
            >
              {[500, 100, 50, 10, 5, 1].map((mm) => (
                <option key={mm} value={mm / 1000}>
                  {mm} mm
                </option>
              ))}
            </select>
          </label>
          <span>Metric</span>
          <button
            onClick={() => setShowCapabilities((visible) => !visible)}
            aria-expanded={showCapabilities}
            title="Environment and service status"
          >
            <Cloud size={13} />{" "}
            {isTauriRuntime() ? "Desktop ready" : "Browser preview"}
          </button>
          <div className="exchange-control">
            <button
              onClick={() => setShowExchangeMenu((visible) => !visible)}
              aria-expanded={showExchangeMenu}
              aria-haspopup="menu"
              title="Import, link, and export model data"
            >
              <Upload size={13} /> Exchange
              <ChevronDown size={11} />
            </button>
            {showExchangeMenu && (
              <div className="exchange-menu" role="menu">
                <strong>Model exchange</strong>
                <button role="menuitem" onClick={() => void importDwg()}>
                  <Upload size={14} />
                  <span>
                    {dwgCapabilities ? "Import DWG" : "Import DXF"}
                    <small>CAD geometry</small>
                  </span>
                </button>
                <button role="menuitem" onClick={importPointCloud}>
                  <Upload size={14} />
                  <span>
                    Import point cloud<small>XYZ, CSV, or PLY survey</small>
                  </span>
                </button>
                <button role="menuitem" onClick={exportDxf}>
                  <Download size={14} />
                  <span>
                    Export DXF<small>Wall centerlines and grids</small>
                  </span>
                </button>
                <button
                  role="menuitem"
                  disabled={!bimAvailable}
                  title={bimMessage}
                  onClick={() => void linkIfc()}
                >
                  <Plus size={14} />
                  <span>
                    Link IFC<small>Federated reference</small>
                  </span>
                </button>
                <button
                  role="menuitem"
                  disabled={!bimAvailable}
                  title={bimMessage}
                  onClick={() => void importIfc()}
                >
                  <Upload size={14} />
                  <span>
                    Import IFC<small>OpenBIM model</small>
                  </span>
                </button>
                <button
                  role="menuitem"
                  disabled={!bimAvailable}
                  title={bimMessage}
                  onClick={() => runOperation("IFC export", "export_ifc")}
                >
                  <Download size={14} />
                  <span>
                    Export IFC<small>Coordination model</small>
                  </span>
                </button>
              </div>
            )}
          </div>
        </div>
      </footer>
    </main>
  );
}

function downloadText(filename: string, value: string, type: string) {
  const url = URL.createObjectURL(new Blob([value], { type }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

function downloadJson(filename: string, value: unknown) {
  downloadText(filename, JSON.stringify(value, null, 2), "application/json");
}

function downloadBytes(filename: string, value: Uint8Array, type: string) {
  const bytes = new Uint8Array(value.byteLength);
  bytes.set(value);
  const url = URL.createObjectURL(new Blob([bytes.buffer], { type }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

function HighRiseSystemsPanel({
  project,
  config,
  levelWindow,
  qualification,
  onQualificationChange,
  onImportIdsResults,
  onImportBcf,
  onConfigChange,
  onLevelWindowChange,
  onRegenerate,
}: {
  project: Project;
  config: SupertallConfig;
  levelWindow: number;
  qualification: ConstructionQualification;
  onQualificationChange: (value: ConstructionQualification) => void;
  onImportIdsResults: () => void;
  onImportBcf: () => void;
  onConfigChange: (config: SupertallConfig) => void;
  onLevelWindowChange: (value: number) => void;
  onRegenerate: () => void;
}) {
  const createIssue = useEditorStore((state) => state.createCoordinationIssue);
  const updateIssue = useEditorStore((state) => state.updateCoordinationIssue);
  const transitionIssue = useEditorStore(
    (state) => state.transitionCoordinationIssue,
  );
  const addIssueComment = useEditorStore(
    (state) => state.addCoordinationComment,
  );
  const applyTransaction = useEditorStore((state) => state.applyTransaction);
  const [coordinationAdvice, setCoordinationAdvice] =
    useState<CoordinationAdvice | null>(null);
  const [exactClashes, setExactClashes] = useState<ExactClashResult[] | null>(
    null,
  );
  const [isQualifyingClashes, setIsQualifyingClashes] = useState(false);
  const construction = useMemo(
    () => createConstructionPackage(project),
    [project],
  );
  const modelClashes = useMemo(
    () => detectModelClashes(createFederatedCoordinationProject(project)),
    [project],
  );
  useEffect(() => setExactClashes(null), [project.updatedAt]);
  const onQualifyClashes = async () => {
    setIsQualifyingClashes(true);
    setExactClashes(await qualifyClashesExactly(project, modelClashes));
    setIsQualifyingClashes(false);
  };
  const isParametricTower = project.name.includes("Supertall");
  const readiness = useMemo(
    () => evaluateConstructionQualification(project, qualification),
    [project, qualification],
  );
  const updateNumber = (field: keyof SupertallConfig, value: string) =>
    onConfigChange({ ...config, [field]: Number(value) });
  const explainClash = (clash: ModelClash) =>
    setCoordinationAdvice(createCoordinationAdvice(project, clash));
  const applyCoordinationResolution = () => {
    if (!coordinationAdvice?.resolution) return;
    const result = applyTransaction(coordinationAdvice.resolution);
    if (result.ok) setCoordinationAdvice(null);
    else
      window.alert(
        `AI coordination proposal could not be applied: ${result.error}`,
      );
  };
  return (
    <section className="high-rise-systems">
      <div className="render-settings-heading">
        <div>
          <span className="eyebrow">Construction systems</span>
          <strong>Parametric tower</strong>
        </div>
        <small>{project.levels.length} levels</small>
      </div>
      <div className="tower-impact">
        <span>
          <b>{construction.curtainWall.panels.length}</b> façade panels
        </span>
        <span>
          <b>{construction.verticalTransport.zones.length}</b> elevator zones
        </span>
        <span>
          <b>{construction.analytical.members.length}</b> analytical members
        </span>
        <span>
          <b>{construction.mep.penetrations}</b> penetrations
        </span>
      </div>
      {isParametricTower && (
        <div className="render-settings-grid">
          <label>
            <span>Storeys</span>
            <input
              type="number"
              min="24"
              max="240"
              value={config.storeys}
              onChange={(event) => updateNumber("storeys", event.target.value)}
            />
          </label>
          <label>
            <span>Floor height</span>
            <input
              type="number"
              min="3"
              max="6"
              step="0.1"
              value={config.floorToFloor}
              onChange={(event) =>
                updateNumber("floorToFloor", event.target.value)
              }
            />
          </label>
          <label>
            <span>Base radius</span>
            <input
              type="number"
              min="18"
              max="60"
              step="1"
              value={config.baseRadius}
              onChange={(event) =>
                updateNumber("baseRadius", event.target.value)
              }
            />
          </label>
          <label>
            <span>Crown radius</span>
            <input
              type="number"
              min="5"
              max="18"
              step="1"
              value={config.topRadius}
              onChange={(event) =>
                updateNumber("topRadius", event.target.value)
              }
            />
          </label>
          <label>
            <span>Mechanical interval</span>
            <input
              type="number"
              min="8"
              max="40"
              value={config.mechanicalInterval}
              onChange={(event) =>
                updateNumber("mechanicalInterval", event.target.value)
              }
            />
          </label>
          <label>
            <span>Spire height</span>
            <input
              type="number"
              min="20"
              max="220"
              value={config.spireHeight}
              onChange={(event) =>
                updateNumber("spireHeight", event.target.value)
              }
            />
          </label>
          <label>
            <span>Stream ± levels</span>
            <input
              type="number"
              min="1"
              max="30"
              value={levelWindow}
              onChange={(event) =>
                onLevelWindowChange(
                  Math.max(1, Math.min(30, Number(event.target.value))),
                )
              }
            />
          </label>
        </div>
      )}
      <div className="qualification-gate">
        <div>
          <span className="eyebrow">Release gate</span>
          <strong className={readiness.qualified ? "qualified" : "blocked"}>
            {readiness.qualified
              ? "Evidence gate passed"
              : `Blocked · ${readiness.score}%`}
          </strong>
        </div>
        <small>
          {readiness.approvedEvidence}/{readiness.requiredEvidence} approvals
        </small>
        <progress
          className="qualification-progress"
          value={readiness.score}
          max={100}
          aria-label="Release qualification score"
        >
          {readiness.score}%
        </progress>
        <label>
          <span>Jurisdiction</span>
          <input
            value={qualification.jurisdiction}
            onChange={(event) =>
              onQualificationChange({
                ...qualification,
                jurisdiction: event.target.value,
                generatedAt: new Date().toISOString(),
              })
            }
          />
        </label>
        <label>
          <span>Code edition</span>
          <input
            value={qualification.codeEdition}
            onChange={(event) =>
              onQualificationChange({
                ...qualification,
                codeEdition: event.target.value,
                generatedAt: new Date().toISOString(),
              })
            }
          />
        </label>
        <label>
          <span>Intended use</span>
          <select
            value={qualification.intendedUse}
            onChange={(event) =>
              onQualificationChange({
                ...qualification,
                intendedUse: event.target
                  .value as ConstructionQualification["intendedUse"],
                generatedAt: new Date().toISOString(),
              })
            }
          >
            <option value="coordination">Coordination</option>
            <option value="permit">Permit</option>
            <option value="construction">Construction</option>
            <option value="fabrication">Fabrication</option>
          </select>
        </label>
        <ul>
          {readiness.blockers.slice(0, 3).map((blocker) => (
            <li key={blocker}>{blocker}</li>
          ))}
        </ul>
      </div>
      <details className="qualification-evidence">
        <summary>
          Review evidence register · {readiness.approvedEvidence}/
          {readiness.requiredEvidence}
        </summary>
        <div className="evidence-list">
          {qualification.evidence.map((evidence) => (
            <div
              className={`evidence-row ${evidence.status}`}
              key={evidence.id}
            >
              <div>
                <strong>{evidence.title}</strong>
                <span>
                  {evidence.discipline} · {evidence.status}
                </span>
              </div>
              {evidence.status === "approved" ? (
                <button
                  className="quiet-button"
                  onClick={() =>
                    onQualificationChange(
                      revokeEvidence(qualification, evidence.id),
                    )
                  }
                >
                  Revoke
                </button>
              ) : (
                <button
                  className="quiet-button"
                  onClick={() => {
                    const reference = window.prompt(
                      `Document/CDE reference for ${evidence.title}`,
                    );
                    if (!reference?.trim()) return;
                    const approvedBy = window
                      .prompt("Reviewer identity and role")
                      ?.trim();
                    if (!approvedBy) return;
                    const checksum = window
                      .prompt("Document SHA-256 checksum")
                      ?.trim();
                    if (!checksum) return;
                    onQualificationChange(
                      approveEvidence(qualification, evidence.id, {
                        reference: reference.trim(),
                        approvedBy,
                        checksum,
                        approvedAt: new Date().toISOString(),
                      }),
                    );
                  }}
                >
                  Attach approval
                </button>
              )}
            </div>
          ))}
        </div>
      </details>
      <div className="systems-status">
        <span
          className={
            construction.validation.failed || modelClashes.length
              ? "error"
              : "success"
          }
        >
          {modelClashes.length
            ? `${modelClashes.length} model clashes`
            : construction.validation.failed
              ? `${construction.validation.failed} coordination issues`
              : "IDS and clash checks passed"}
        </span>
        <span>
          {construction.documents.drawingRegister.length} registered drawings
        </span>
        <span>
          {project.idsValidationRuns.length
            ? `${project.idsValidationRuns.length} imported IDS result run${project.idsValidationRuns.length === 1 ? "" : "s"} · latest ${project.idsValidationRuns[project.idsValidationRuns.length - 1].failed} failed`
            : "No imported IDS results"}
        </span>
      </div>
      {modelClashes.length > 0 && (
        <details className="qualification-evidence">
          <summary>
            Architecture/structure clashes · {modelClashes.length}
          </summary>
          <div className="systems-actions">
            <button
              className="quiet-button"
              disabled={isQualifyingClashes}
              onClick={onQualifyClashes}
            >
              {isQualifyingClashes
                ? "Running OCCT…"
                : "Qualify with exact B-rep"}
            </button>
            <span>
              {exactClashes
                ? `${exactClashes.filter(({ status }) => status === "confirmed").length} exact · ${exactClashes.filter(({ status }) => status === "clear").length} cleared · ${exactClashes.filter(({ status }) => status === "error").length} unavailable`
                : "AABB broad-phase only"}
            </span>
          </div>
          <div className="evidence-list">
            {modelClashes.slice(0, 20).map((clash) => (
              <div className="evidence-row pending" key={clash.id}>
                <div>
                  <strong>{clash.title}</strong>
                  <span>{clash.description}</span>
                  <span>
                    {(() => {
                      const exact = exactClashes?.find(
                        ({ candidateId }) => candidateId === clash.id,
                      );
                      return exact
                        ? exact.status === "confirmed"
                          ? `OCCT exact intersection · ${exact.intersectionVolume.toFixed(6)} m³`
                          : exact.status === "clear"
                            ? "OCCT exact · broad-phase false positive"
                            : `Exact qualification unavailable · ${exact.message}`
                        : "Approximate AABB candidate";
                    })()}
                  </span>
                </div>
                <button
                  className="quiet-button"
                  onClick={() => explainClash(clash)}
                >
                  AI explain
                </button>
                {project.coordinationIssues.some(
                  ({ sourceClashId }) => sourceClashId === clash.id,
                ) ? (
                  <b>tracked</b>
                ) : (
                  <button
                    className="quiet-button"
                    onClick={() => {
                      createIssue(
                        createCoordinationAdvice(project, clash).issue,
                      );
                    }}
                  >
                    AI draft issue
                  </button>
                )}
              </div>
            ))}
          </div>
        </details>
      )}
      {coordinationAdvice && (
        <div className="qualification-gate ai-coordination-advice">
          <div>
            <span className="eyebrow">AI coordination review</span>
            <strong>{coordinationAdvice.confidence} confidence</strong>
          </div>
          <p>{coordinationAdvice.explanation}</p>
          <p>{coordinationAdvice.recommendation}</p>
          {coordinationAdvice.resolutionBlockedReason && (
            <small>{coordinationAdvice.resolutionBlockedReason}</small>
          )}
          <div className="systems-actions">
            {!project.coordinationIssues.some(
              ({ sourceClashId }) =>
                sourceClashId === coordinationAdvice.clashId,
            ) && (
              <button
                className="quiet-button"
                onClick={() => createIssue(coordinationAdvice.issue)}
              >
                Create drafted issue
              </button>
            )}
            {coordinationAdvice.resolution && (
              <button
                className="primary-button"
                onClick={applyCoordinationResolution}
              >
                Apply reviewed move · undo available
              </button>
            )}
            <button
              className="quiet-button"
              onClick={() => setCoordinationAdvice(null)}
            >
              Dismiss
            </button>
          </div>
        </div>
      )}
      {project.coordinationIssues.length > 0 && (
        <details className="qualification-evidence" open>
          <summary>
            Coordination issues · {project.coordinationIssues.length}
          </summary>
          <div className="evidence-list">
            {project.coordinationIssues.map((issue) => (
              <div
                className={`evidence-row ${issue.status === "open" ? "pending" : issue.status}`}
                key={issue.id}
              >
                <div>
                  <strong>{issue.title}</strong>
                  <span>
                    {issue.priority} · {issue.assignedTo || "unassigned"} ·{" "}
                    {issue.comments.length} comments
                  </span>
                </div>
                <select
                  value={issue.status}
                  onChange={(event) =>
                    transitionIssue(
                      issue.id,
                      event.target.value as typeof issue.status,
                      "coordinator",
                      "Local coordinator",
                    )
                  }
                >
                  <option value="open">Open</option>
                  <option value="in-progress">In progress</option>
                  <option value="resolved">Resolved</option>
                  <option value="closed">Closed</option>
                </select>
                <button
                  className="quiet-button"
                  onClick={() => {
                    const assignedTo = window
                      .prompt("Assign issue to", issue.assignedTo)
                      ?.trim();
                    if (assignedTo !== undefined)
                      updateIssue(issue.id, { assignedTo });
                  }}
                >
                  Assign
                </button>
                <button
                  className="quiet-button"
                  onClick={() => {
                    const text = window.prompt("Coordination comment")?.trim();
                    if (text) addIssueComment(issue.id, "FORM AI Studio", text);
                  }}
                >
                  Comment
                </button>
              </div>
            ))}
          </div>
        </details>
      )}
      <div className="toolchain-summary">
        <span>{OPEN_SOURCE_TOOLCHAIN.length} open integrations</span>
        <span>
          {
            OPEN_SOURCE_TOOLCHAIN.filter(
              (tool) => tool.commercialReview === "approved-stack",
            ).length
          }{" "}
          approved stack
        </span>
      </div>
      <div className="systems-actions">
        <button
          className="quiet-button"
          onClick={() =>
            downloadJson(
              `${project.name}-opensees.json`,
              createOpenSeesPackage(project),
            )
          }
        >
          OpenSees package
        </button>
        <button
          className="quiet-button"
          onClick={() =>
            downloadJson(
              `${project.name}-calculix.json`,
              createCalculixPackage(project),
            )
          }
        >
          CalculiX package
        </button>
        <button
          className="quiet-button"
          onClick={() => {
            const url = URL.createObjectURL(
              new Blob([createIdsDocument(project)], {
                type: "application/xml",
              }),
            );
            const anchor = document.createElement("a");
            anchor.href = url;
            anchor.download = `${project.name}.ids`;
            anchor.click();
            URL.revokeObjectURL(url);
          }}
        >
          IFC IDS requirements
        </button>
        <button className="quiet-button" onClick={onImportIdsResults}>
          Import IDS results
        </button>
        <button className="quiet-button" onClick={onImportBcf}>
          Import BCF package
        </button>
        <button
          className="quiet-button"
          onClick={() =>
            downloadBytes(
              `${project.name}.bcfzip`,
              createBcfArchive(
                projectWithLiveCamera(project),
                qualification,
                readiness,
                modelClashes,
              ),
              "application/zip",
            )
          }
        >
          BCF issue package
        </button>
        <button
          className="quiet-button"
          onClick={() =>
            downloadJson(
              `${project.name}-pdal-pipeline.json`,
              createPdalPipeline(project),
            )
          }
        >
          PDAL survey pipeline
        </button>
        <button
          className="quiet-button"
          onClick={() =>
            downloadJson(`${project.name}-qualification-report.json`, {
              qualification,
              readiness,
              issues: construction.validation.issues,
              drawingRegister: construction.documents.drawingRegister,
              audit: construction.audit,
            })
          }
        >
          Qualification report
        </button>
      </div>
      {isParametricTower && (
        <button
          className="primary-button tower-regenerate"
          onClick={onRegenerate}
        >
          Regenerate tower · one-step undo
        </button>
      )}
    </section>
  );
}

function RenderSettingsPanel({
  project,
  updateCamera,
  updateEnvironment,
  updateProfile,
  animationEvent,
  sendAnimationCommand,
}: {
  project: Project;
  updateCamera: (
    id: string,
    patch: Partial<
      Pick<Project["visualization"]["cameras"][number], "fieldOfView">
    >,
  ) => void;
  updateEnvironment: (patch: Partial<VisualizationEnvironment>) => void;
  updateProfile: (
    id: VisualizationRenderProfile["id"],
    patch: Partial<Omit<VisualizationRenderProfile, "id">>,
  ) => void;
  animationEvent?: AnimationEvent;
  sendAnimationCommand: (
    action: AnimationCommand["action"],
    manifest?: ReturnType<typeof createCameraAnimationManifest>,
  ) => void;
}) {
  const camera =
    project.visualization.cameras.find(
      ({ id }) => id === project.visualization.activeCameraId,
    ) ?? project.visualization.cameras[0];
  const environment = project.visualization.environment;
  const profile =
    project.visualization.renderProfiles.find(
      ({ id }) => id === project.visualization.activeRenderProfileId,
    ) ?? project.visualization.renderProfiles[0];
  const [animationStatus, setAnimationStatus] = useState("");
  const manifest = () => createCameraAnimationManifest(project.visualization);
  const runAnimation = (action: "play" | "record") => {
    try {
      sendAnimationCommand(action, manifest());
    } catch (error) {
      setAnimationStatus(
        error instanceof Error ? error.message : "Animation failed",
      );
    }
  };
  const exportCameraAnimation = () => {
    try {
      const value = manifest();
      downloadJson(`${project.name}-camera-animation.json`, value);
      setAnimationStatus(
        `Exported ${value.frames.length} frames · ${value.durationSeconds}s`,
      );
    } catch (error) {
      setAnimationStatus(
        error instanceof Error ? error.message : "Animation export failed",
      );
    }
  };
  useEffect(() => {
    if (!animationEvent) return;
    if (animationEvent.kind === "progress") {
      const { state, frame, frameCount } = animationEvent.progress;
      setAnimationStatus(`${state} · frame ${frame + 1}/${frameCount}`);
    } else if (animationEvent.kind === "video") {
      const anchor = document.createElement("a");
      anchor.href = animationEvent.result.url;
      anchor.download = `${project.name}-camera-animation.webm`;
      anchor.click();
      downloadJson(
        `${project.name}-camera-animation.provenance.json`,
        animationEvent.result.provenance,
      );
      setAnimationStatus(
        `WebM exported · ${animationEvent.result.provenance.frameCount} frames · codec bytes are not deterministic`,
      );
    } else setAnimationStatus(animationEvent.message);
  }, [animationEvent, project.name]);
  const bounded = (
    value: string,
    minimum: number,
    maximum: number,
    integer = false,
  ) => {
    const parsed = Number(value);
    const finite = Number.isFinite(parsed) ? parsed : minimum;
    const clamped = Math.min(maximum, Math.max(minimum, finite));
    return integer ? Math.round(clamped) : clamped;
  };
  if (!camera || !profile) return null;
  return (
    <details className="render-settings" open>
      <summary className="render-settings-heading">
        <div>
          <span className="eyebrow">Visualization</span>
          <strong>Render settings</strong>
        </div>
        <small>{profile.name}</small>
        <ChevronDown size={14} />
      </summary>
      <div className="render-settings-grid">
        <label>
          <span>Field of view</span>
          <input
            key={`fov-${camera.fieldOfView}`}
            type="number"
            min="5"
            max="150"
            defaultValue={camera.fieldOfView}
            onBlur={(event) =>
              updateCamera(camera.id, {
                fieldOfView: bounded(event.target.value, 5, 150),
              })
            }
          />
        </label>
        <label>
          <span>Exposure EV</span>
          <input
            key={`exposure-${environment.exposure}`}
            type="number"
            min="-20"
            max="20"
            step="0.1"
            defaultValue={environment.exposure}
            onBlur={(event) =>
              updateEnvironment({
                exposure: bounded(event.target.value, -20, 20),
              })
            }
          />
        </label>
        <label>
          <span>HDR rotation</span>
          <input
            key={`rotation-${environment.rotation}`}
            type="number"
            min={-Math.PI * 2}
            max={Math.PI * 2}
            step="0.1"
            defaultValue={environment.rotation}
            onBlur={(event) =>
              updateEnvironment({
                rotation: bounded(
                  event.target.value,
                  -Math.PI * 2,
                  Math.PI * 2,
                ),
              })
            }
          />
        </label>
        <label>
          <span>HDR intensity</span>
          <input
            key={`intensity-${environment.intensity}`}
            type="number"
            min="0"
            max="100"
            step="0.05"
            defaultValue={environment.intensity}
            onBlur={(event) =>
              updateEnvironment({
                intensity: bounded(event.target.value, 0, 100),
              })
            }
          />
        </label>
        <label>
          <span>Width</span>
          <input
            key={`width-${profile.width}`}
            type="number"
            min="320"
            max="8192"
            defaultValue={profile.width}
            onBlur={(event) =>
              updateProfile(profile.id, {
                width: bounded(event.target.value, 320, 8192, true),
              })
            }
          />
        </label>
        <label>
          <span>Height</span>
          <input
            key={`height-${profile.height}`}
            type="number"
            min="240"
            max="8192"
            defaultValue={profile.height}
            onBlur={(event) =>
              updateProfile(profile.id, {
                height: bounded(event.target.value, 240, 8192, true),
              })
            }
          />
        </label>
        <label>
          <span>Samples</span>
          <input
            key={`samples-${profile.sampleLimit}`}
            type="number"
            min="1"
            max="8192"
            defaultValue={profile.sampleLimit}
            onBlur={(event) =>
              updateProfile(profile.id, {
                sampleLimit: bounded(event.target.value, 1, 8192, true),
              })
            }
          />
        </label>
        <label>
          <span>Path depth</span>
          <input
            key={`depth-${profile.maxPathDepth}`}
            type="number"
            min="1"
            max="64"
            defaultValue={profile.maxPathDepth}
            onBlur={(event) =>
              updateProfile(profile.id, {
                maxPathDepth: bounded(event.target.value, 1, 64, true),
              })
            }
          />
        </label>
      </div>
      <div className="render-settings-options">
        <label>
          <span>Backend</span>
          <select
            value={profile.backend}
            onChange={(event) =>
              updateProfile(profile.id, {
                backend: event.target
                  .value as VisualizationRenderProfile["backend"],
              })
            }
          >
            <option value="auto">Auto</option>
            <option value="gpu">GPU</option>
            <option value="cpu">CPU</option>
          </select>
        </label>
        <label className="render-checkbox">
          <input
            type="checkbox"
            checked={profile.denoise}
            onChange={(event) =>
              updateProfile(profile.id, { denoise: event.target.checked })
            }
          />
          Denoise
        </label>
      </div>
      <div className="camera-animation-export">
        <div className="camera-animation-actions">
          <button
            className="quiet-button"
            type="button"
            onClick={() => runAnimation("play")}
          >
            Play
          </button>
          <button
            className="quiet-button"
            type="button"
            onClick={() => sendAnimationCommand("pause")}
          >
            Pause
          </button>
          <button
            className="quiet-button"
            type="button"
            onClick={() => sendAnimationCommand("resume")}
          >
            Resume
          </button>
          <button
            className="quiet-button"
            type="button"
            onClick={() => sendAnimationCommand("cancel")}
          >
            Cancel
          </button>
        </div>
        <button
          className="quiet-button"
          type="button"
          onClick={() => runAnimation("record")}
        >
          <Download size={13} /> Export WebM where supported
        </button>
        <button
          className="quiet-button"
          type="button"
          onClick={exportCameraAnimation}
        >
          <Download size={13} /> Export manifest + frame sequence JSON
        </button>
        <small role="status">
          {animationStatus ||
            `${project.visualization.cameras.length} saved cameras · 30 fps · 2s per transition`}
        </small>
      </div>
    </details>
  );
}

function PlanSheetView({
  project,
  view,
}: {
  project: Project;
  view: Project["sheets"][number]["views"][number];
}) {
  const walls = project.walls.filter((item) => item.levelId === view.levelId);
  const viewport = planViewportWindow(project, view);
  return (
    <svg
      viewBox={`${viewport.minX} ${viewport.minY} ${viewport.width} ${viewport.height}`}
      preserveAspectRatio="xMidYMid meet"
      data-content-fits={viewport.contentFits}
    >
      {walls.map((wall) => (
        <line
          key={wall.id}
          x1={wall.start[0]}
          y1={wall.start[2]}
          x2={wall.end[0]}
          y2={wall.end[2]}
          strokeWidth={wall.thickness}
        />
      ))}
      {project.grids
        .filter((item) => item.levelId === view.levelId)
        .map((grid) => (
          <line
            key={grid.id}
            x1={grid.start[0]}
            y1={grid.start[2]}
            x2={grid.end[0]}
            y2={grid.end[2]}
            strokeWidth={0.04}
            strokeDasharray="0.25 0.15"
          />
        ))}
      {project.columns
        .filter((item) => item.levelId === view.levelId)
        .map((column) => (
          <rect
            key={column.id}
            x={column.position[0] - column.width / 2}
            y={column.position[2] - column.depth / 2}
            width={column.width}
            height={column.depth}
          />
        ))}
    </svg>
  );
}

function SectionSheetView({
  project,
  view,
}: {
  project: Project;
  view: Project["sheets"][number]["views"][number];
}) {
  const callout = project.sectionCallouts.find(
    (item) => item.id === view.sectionCalloutId,
  );
  const start = callout?.start ?? [view.sectionX ?? 0, 0, -10];
  const end = callout?.end ?? [view.sectionX ?? 0, 0, 10];
  const length = Math.max(
    0.001,
    Math.hypot(end[0] - start[0], end[2] - start[2]),
  );
  const direction = [
    (end[0] - start[0]) / length,
    (end[2] - start[2]) / length,
  ];
  const intersections = project.walls.flatMap((wall) => {
    const ax = wall.start[0];
    const az = wall.start[2];
    const bx = wall.end[0];
    const bz = wall.end[2];
    const cx = start[0];
    const cz = start[2];
    const dx = end[0];
    const dz = end[2];
    const denominator = (ax - bx) * (cz - dz) - (az - bz) * (cx - dx);
    if (Math.abs(denominator) < 1e-6) return [];
    const t = ((ax - cx) * (cz - dz) - (az - cz) * (cx - dx)) / denominator;
    const u = -((ax - bx) * (az - cz) - (az - bz) * (ax - cx)) / denominator;
    if (t < 0 || t > 1 || u < 0 || u > 1) return [];
    const x = ax + t * (bx - ax);
    const z = az + t * (bz - az);
    const offset =
      (x - start[0]) * direction[0] + (z - start[2]) * direction[1];
    const level = project.levels.find((item) => item.id === wall.levelId);
    return [{ wall, offset, elevation: level?.elevation ?? 0 }];
  });
  const maximumHeight = Math.max(
    ...intersections.map((item) => item.elevation + item.wall.height),
    4,
  );
  return (
    <svg
      viewBox={`-0.5 -0.5 ${length + 1} ${maximumHeight + 1}`}
      preserveAspectRatio="xMidYMid meet"
    >
      <g transform={`translate(0 ${maximumHeight}) scale(1 -1)`}>
        <line x1="0" y1="0" x2={length} y2="0" strokeWidth="0.05" />
        {intersections.map(({ wall, offset, elevation }) => (
          <rect
            key={wall.id}
            x={offset - wall.thickness / 2}
            y={elevation}
            width={wall.thickness}
            height={wall.height}
            className="section-cut"
          />
        ))}
      </g>
    </svg>
  );
}

function ScheduleSheetView({
  project,
  view,
}: {
  project: Project;
  view: Project["sheets"][number]["views"][number];
}) {
  const rows = createQuantitySchedule(project).filter(
    (row) => view.scheduleScope !== "level" || row.levelId === view.levelId,
  );
  return (
    <div className="sheet-schedule">
      <div className="sheet-schedule-row header">
        <span>Level / category</span>
        <span>Qty</span>
        <span>Area m²</span>
        <span>Volume m³</span>
        <span>Mass kg</span>
      </div>
      {rows.map((row) => (
        <div
          className="sheet-schedule-row"
          key={`${row.levelId}-${row.category}-${row.material ?? "none"}`}
        >
          <span>
            {row.levelName} · {row.category}
            {row.material ? ` · ${row.material}` : ""}
          </span>
          <span>{row.count}</span>
          <span>{row.areaM2.toFixed(2)}</span>
          <span>{row.volumeM3.toFixed(2)}</span>
          <span>{row.massKg.toFixed(0)}</span>
        </div>
      ))}
    </div>
  );
}

function SheetWorkspace({
  project,
  updatePublishing,
  updateSheet,
  updateView,
  addView,
  reportOperation,
}: {
  project: Project;
  updatePublishing: (publishing: Project["publishing"]) => void;
  updateSheet: (
    id: string,
    patch: Partial<
      Pick<
        Project["sheets"][number],
        "name" | "number" | "revision" | "revisions"
      >
    >,
  ) => void;
  updateView: (
    sheetId: string,
    viewId: string,
    patch: Partial<
      Pick<
        Project["sheets"][number]["views"][number],
        "scale" | "position" | "size" | "cropCenter" | "locked" | "displayStyle"
      >
    >,
  ) => void;
  addView: (sheetId: string, kind: "plan" | "section" | "schedule") => void;
  reportOperation: (operation: {
    tone: "idle" | "busy" | "success" | "error";
    message: string;
  }) => void;
}) {
  const [selectedSheetId, setSelectedSheetId] = useState(
    project.sheets[0]?.id ?? "",
  );
  const [selectedViewId, setSelectedViewId] = useState("");
  const [publishSheetIds, setPublishSheetIds] = useState<string[]>(() =>
    project.sheets.map(({ id }) => id),
  );
  const [pdfStatus, setPdfStatus] = useState(
    "PDF: unverified · explicit browser print flow",
  );
  const profile =
    project.publishing.profiles.find(
      ({ id }) => id === project.publishing.activeProfileId,
    ) ?? project.publishing.profiles[0];
  const publicationPreflight = useMemo(
    () => preflightPublication(project, publishSheetIds),
    [project, publishSheetIds],
  );
  const patchProfile = (patch: Partial<typeof profile>) => {
    if (!profile) return;
    updatePublishing({
      ...project.publishing,
      profiles: project.publishing.profiles.map((item) =>
        item.id === profile.id ? { ...item, ...patch } : item,
      ),
    });
  };
  const publish = async () => {
    try {
      const publication = await createPublicationPackage(
        project,
        publishSheetIds,
      );
      downloadJson(`${project.name}-print-package.json`, publication);
      const pdfRequest = await createPdfRenderPackage(publication);
      const pdfResult = await renderPdfPackage(pdfRequest, project);
      downloadText(
        `${project.name}-print.html`,
        createPrintableHtml(publication),
        "text/html",
      );
      setPdfStatus(
        pdfResult.kind === "user-print-flow"
          ? "PDF: unverified · open HTML and use Print → Save as PDF"
          : `PDF: ${pdfResult.verificationStatus} · ${pdfResult.sha256.slice(0, 12)}…`,
      );
      reportOperation({
        tone: "success",
        message: `Published ${publication.sheets.length} printable HTML sheets and package JSON · PDF remains unverified until printed or externally rendered`,
      });
    } catch (error) {
      reportOperation({
        tone: "error",
        message:
          error instanceof PublishingPreflightError
            ? `Publishing blocked · ${error.preflight.errors.join(" · ")}`
            : `Publishing failed · ${String(error)}`,
      });
    }
  };
  const [panPreview, setPanPreview] = useState<{
    viewId: string;
    cropCenter: [number, number];
  } | null>(null);
  const panRef = useRef<{
    viewId: string;
    start: [number, number];
    displaySize: [number, number];
    viewport: ReturnType<typeof planViewportWindow>;
    cropCenter: [number, number];
    moved: boolean;
  } | null>(null);
  const sheet =
    project.sheets.find((item) => item.id === selectedSheetId) ??
    project.sheets[0];
  useEffect(() => {
    if (sheet && sheet.id !== selectedSheetId) setSelectedSheetId(sheet.id);
  }, [selectedSheetId, sheet]);
  const selectedView = sheet?.views.find(({ id }) => id === selectedViewId);
  const updateRevision = (
    revisionId: string,
    patch: Partial<Pick<DrawingRevision, "description" | "issuedAt">>,
  ) => {
    if (!sheet) return;
    updateSheet(sheet.id, {
      revisions: (sheet.revisions ?? []).map((revision) =>
        revision.id === revisionId ? { ...revision, ...patch } : revision,
      ),
    });
  };
  const adjustSelectedFrame = (
    positionDelta: [number, number],
    sizeDelta: [number, number] = [0, 0],
  ) => {
    if (!sheet || !selectedView || selectedView.locked) return;
    const frame = {
      position: [
        selectedView.position[0] + positionDelta[0],
        selectedView.position[1] + positionDelta[1],
      ] as [number, number],
      size: [
        selectedView.size[0] + sizeDelta[0],
        selectedView.size[1] + sizeDelta[1],
      ] as [number, number],
    };
    const otherFrames = sheet.views
      .filter(({ id }) => id !== selectedView.id)
      .map(({ position, size }) => ({ position, size }));
    if (isValidSheetFrame(frame, otherFrames)) {
      updateView(sheet.id, selectedView.id, frame);
    }
  };
  const startViewportPan = (
    event: React.PointerEvent<HTMLDivElement>,
    view: Project["sheets"][number]["views"][number],
  ) => {
    if (!sheet || view.kind !== "plan" || view.locked || event.button !== 0)
      return;
    const svg = event.currentTarget.querySelector("svg");
    if (!svg) return;
    const bounds = svg.getBoundingClientRect();
    const viewport = planViewportWindow(project, view);
    const cropCenter: [number, number] = [
      viewport.minX + viewport.width / 2,
      viewport.minY + viewport.height / 2,
    ];
    panRef.current = {
      viewId: view.id,
      start: [event.clientX, event.clientY],
      displaySize: [bounds.width, bounds.height],
      viewport,
      cropCenter,
      moved: false,
    };
    setSelectedViewId(view.id);
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const moveViewportPan = (event: React.PointerEvent<HTMLDivElement>) => {
    const pan = panRef.current;
    if (!pan || pan.viewId !== event.currentTarget.dataset.viewId) return;
    const delta: [number, number] = [
      event.clientX - pan.start[0],
      event.clientY - pan.start[1],
    ];
    if (!pan.moved && !sheetPanMoved(delta)) return;
    pan.moved = true;
    const cropCenter = panPlanViewportCenter(
      pan.viewport,
      delta,
      pan.displaySize,
    );
    pan.cropCenter = cropCenter;
    setPanPreview({ viewId: pan.viewId, cropCenter });
  };
  const finishViewportPan = (
    event: React.PointerEvent<HTMLDivElement>,
    commitPan: boolean,
  ) => {
    const pan = panRef.current;
    if (!pan || !sheet || pan.viewId !== event.currentTarget.dataset.viewId)
      return;
    if (commitPan && pan.moved) {
      updateView(sheet.id, pan.viewId, { cropCenter: pan.cropCenter });
    }
    if (event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId);
    panRef.current = null;
    setPanPreview(null);
  };
  if (!sheet) return <div className="sheet-workspace">No drawing sheets</div>;
  return (
    <div className="sheet-workspace">
      <div className="sheet-controls">
        {profile && (
          <>
            <select
              value={project.publishing.activeProfileId}
              aria-label="Publishing standards profile"
              onChange={(event) =>
                updatePublishing({
                  ...project.publishing,
                  activeProfileId: event.target.value,
                })
              }
            >
              {project.publishing.profiles.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
            <input
              aria-label="Project number"
              value={profile.metadata.projectNumber}
              onChange={(event) =>
                patchProfile({
                  metadata: {
                    ...profile.metadata,
                    projectNumber: event.target.value,
                  },
                })
              }
              placeholder="Project number"
            />
            <input
              aria-label="Publishing client"
              value={profile.metadata.client}
              onChange={(event) =>
                patchProfile({
                  metadata: { ...profile.metadata, client: event.target.value },
                })
              }
              placeholder="Client"
            />
            <input
              aria-label="Publishing author"
              value={profile.metadata.author}
              onChange={(event) =>
                patchProfile({
                  metadata: { ...profile.metadata, author: event.target.value },
                })
              }
              placeholder="Author"
            />
            <select
              aria-label="Title-block preset"
              value={profile.titleBlockTemplateId}
              onChange={(event) =>
                patchProfile(
                  event.target.value === "title-block-iso-a3-compact"
                    ? {
                        titleBlockTemplateId: "title-block-iso-a3-compact",
                        titleBlockTemplateName: "ISO A3 compact",
                        paper: {
                          ...profile.paper,
                          marginsMm: {
                            top: 10,
                            right: 10,
                            bottom: 10,
                            left: 10,
                          },
                        },
                      }
                    : {
                        titleBlockTemplateId: "title-block-iso-a3",
                        titleBlockTemplateName: "ISO A3 landscape",
                        paper: {
                          ...profile.paper,
                          marginsMm: {
                            top: 10,
                            right: 10,
                            bottom: 10,
                            left: 10,
                          },
                        },
                      },
                )
              }
            >
              <option value="title-block-iso-a3">ISO A3 landscape</option>
              <option value="title-block-iso-a3-compact">ISO A3 compact</option>
            </select>
            <button
              type="button"
              disabled={publicationPreflight.errors.length > 0}
              onClick={() => void publish()}
              title={
                publicationPreflight.errors.join(" · ") ||
                "Export printable HTML and package JSON for explicit Print → Save as PDF"
              }
            >
              Publish {publishSheetIds.length} sheets
            </button>
            <small role="status">{pdfStatus}</small>
          </>
        )}
        <select
          value={sheet.id}
          onChange={(event) => setSelectedSheetId(event.target.value)}
          aria-label="Drawing sheet"
        >
          {project.sheets.map((item) => (
            <option key={item.id} value={item.id}>
              {item.number} · {item.name}
            </option>
          ))}
        </select>
        <label title="Include this sheet in the publication">
          <input
            type="checkbox"
            checked={publishSheetIds.includes(sheet.id)}
            onChange={(event) =>
              setPublishSheetIds((ids) =>
                event.target.checked
                  ? [...new Set([...ids, sheet.id])]
                  : ids.filter((id) => id !== sheet.id),
              )
            }
          />{" "}
          Publish
        </label>
        <input
          value={sheet.number}
          onChange={(event) =>
            updateSheet(sheet.id, { number: event.target.value })
          }
          aria-label="Sheet number"
        />
        <input
          value={sheet.name}
          onChange={(event) =>
            updateSheet(sheet.id, { name: event.target.value })
          }
          aria-label="Sheet name"
        />
        {selectedView && selectedView.kind !== "schedule" && (
          <>
            <select
              value={selectedView.scale}
              disabled={selectedView.locked}
              aria-label="Viewport scale"
              onChange={(event) =>
                updateView(sheet.id, selectedView.id, {
                  scale: Number(event.target.value) as 50 | 100 | 200,
                })
              }
            >
              <option value={50}>1:50</option>
              <option value={100}>1:100</option>
              <option value={200}>1:200</option>
            </select>
            <select
              value={selectedView.displayStyle ?? "technical"}
              disabled={selectedView.locked}
              aria-label="Viewport display style"
              onChange={(event) =>
                updateView(sheet.id, selectedView.id, {
                  displayStyle: event.target.value as
                    "technical" | "presentation",
                })
              }
            >
              <option value="technical">Technical</option>
              <option value="presentation">Presentation</option>
            </select>
            <button
              onClick={() =>
                updateView(sheet.id, selectedView.id, {
                  locked: !selectedView.locked,
                })
              }
            >
              {selectedView.locked ? "Unlock viewport" : "Lock viewport"}
            </button>
            <button
              disabled={selectedView.locked}
              aria-label="Move viewport left"
              onClick={() => adjustSelectedFrame([-5, 0])}
            >
              ←
            </button>
            <button
              disabled={selectedView.locked}
              aria-label="Move viewport right"
              onClick={() => adjustSelectedFrame([5, 0])}
            >
              →
            </button>
            <button
              disabled={selectedView.locked}
              aria-label="Move viewport up"
              onClick={() => adjustSelectedFrame([0, -5])}
            >
              ↑
            </button>
            <button
              disabled={selectedView.locked}
              aria-label="Move viewport down"
              onClick={() => adjustSelectedFrame([0, 5])}
            >
              ↓
            </button>
            <button
              disabled={selectedView.locked}
              onClick={() => adjustSelectedFrame([0, 0], [10, 10])}
            >
              Enlarge frame
            </button>
            <button
              disabled={selectedView.locked}
              onClick={() => adjustSelectedFrame([0, 0], [-10, -10])}
            >
              Reduce frame
            </button>
          </>
        )}
        <button
          onClick={() => {
            const code = String((sheet.revisions?.length ?? 0) + 1).padStart(
              2,
              "0",
            );
            updateSheet(sheet.id, {
              revision: code,
              revisions: [
                ...(sheet.revisions ?? []),
                {
                  id: crypto.randomUUID(),
                  code,
                  description: "Documentation issue",
                  issuedAt: new Date().toISOString(),
                },
              ],
            });
          }}
        >
          + Revision
        </button>
        <button onClick={() => addView(sheet.id, "plan")}>+ Plan</button>
        <button onClick={() => addView(sheet.id, "section")}>+ Section</button>
        <button onClick={() => addView(sheet.id, "schedule")}>
          + Schedule
        </button>
      </div>
      {(sheet.revisions?.length ?? 0) > 0 && (
        <div className="revision-editor" aria-label="Revision schedule">
          <strong>Revision schedule</strong>
          {(sheet.revisions ?? []).map((revision) => (
            <div className="revision-editor-row" key={revision.id}>
              <span>{revision.code}</span>
              <input
                aria-label={`Revision ${revision.code} description`}
                value={revision.description}
                onChange={(event) =>
                  updateRevision(revision.id, {
                    description: event.target.value,
                  })
                }
              />
              <input
                type="date"
                aria-label={`Revision ${revision.code} date`}
                value={revision.issuedAt.slice(0, 10)}
                onChange={(event) => {
                  const issuedAt = new Date(
                    `${event.target.value}T00:00:00.000Z`,
                  );
                  if (!Number.isNaN(issuedAt.valueOf())) {
                    updateRevision(revision.id, {
                      issuedAt: issuedAt.toISOString(),
                    });
                  }
                }}
              />
            </div>
          ))}
        </div>
      )}
      <div className="drawing-sheet">
        <svg
          className="sheet-view-layer"
          viewBox="0 0 420 297"
          preserveAspectRatio="none"
          aria-label="Drawing sheet viewports"
        >
          {sheet.views.map((view) => {
            const displayedView =
              panPreview?.viewId === view.id
                ? { ...view, cropCenter: panPreview.cropCenter }
                : view;
            return (
              <foreignObject
                key={view.id}
                x={view.position[0]}
                y={view.position[1]}
                width={view.size[0]}
                height={view.size[1]}
              >
                <div
                  data-view-id={view.id}
                  className={`sheet-view ${view.kind}${view.id === selectedViewId ? " selected" : ""}${view.displayStyle === "presentation" ? " presentation" : ""}${view.locked ? " locked" : ""}${panPreview?.viewId === view.id ? " panning" : ""}`}
                  onClick={() => setSelectedViewId(view.id)}
                  onPointerDown={(event) => startViewportPan(event, view)}
                  onPointerMove={moveViewportPan}
                  onPointerUp={(event) => finishViewportPan(event, true)}
                  onPointerCancel={(event) => finishViewportPan(event, false)}
                >
                  <strong>
                    {view.name}
                    {view.locked ? " · locked" : ""}
                  </strong>
                  {view.kind === "plan" ? (
                    <PlanSheetView project={project} view={displayedView} />
                  ) : view.kind === "section" ? (
                    <SectionSheetView project={project} view={view} />
                  ) : (
                    <ScheduleSheetView project={project} view={view} />
                  )}
                  <small>
                    {view.kind === "schedule"
                      ? "AUTHORITATIVE TAKEOFF"
                      : view.kind === "plan" &&
                          !planViewportWindow(project, view).contentFits
                        ? `1:${view.scale} · MODEL CROPPED`
                        : `1:${view.scale}`}
                  </small>
                </div>
              </foreignObject>
            );
          })}
        </svg>
        <div className="title-block">
          <div>
            <strong>{project.name}</strong>
            <span>{sheet.name}</span>
          </div>
          <div>
            <strong>{sheet.number}</strong>
            <span>REV {sheet.revision}</span>
            <div className="title-block-revisions">
              {(sheet.revisions ?? []).slice(-3).map((revision) => (
                <small key={revision.id}>
                  {revision.code} · {revision.issuedAt.slice(0, 10)} ·{" "}
                  {revision.description}
                </small>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function TreeItem({
  id,
  name,
  detail,
  selectedIds,
  icon,
  onSelect,
}: {
  id: string;
  name: string;
  detail: string;
  selectedIds: string[];
  icon: React.ReactNode;
  onSelect: (id: string, additive?: boolean) => void;
}) {
  const hidden = useEditorStore((state) => hiddenIds(state.project).has(id));
  return (
    <button
      className={`tree-row object ${selectedIds.includes(id) ? "selected" : ""} ${hidden ? "is-hidden" : ""}`}
      onClick={(event) =>
        onSelect(id, event.ctrlKey || event.metaKey || event.shiftKey)
      }
    >
      {icon}
      <span>{name}</span>
      <small>{hidden ? "hidden" : detail}</small>
    </button>
  );
}

function InspectorSections({ children }: { children: React.ReactNode }) {
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  useEffect(() => {
    const sections = [
      ...document.querySelectorAll<HTMLElement>(
        ".property-content > .property-section",
      ),
    ];
    sections.forEach((section, index) => {
      const id =
        section.querySelector("h3")?.textContent?.trim() ?? `section-${index}`;
      section.dataset.sectionId = id;
      section.classList.toggle("collapsed", collapsed.has(id));
    });
  }, [children, collapsed]);
  return (
    <div
      className="inspector-sections"
      onClick={(event) => {
        const heading = (event.target as HTMLElement).closest(
          ".property-section h3",
        );
        if (!heading) return;
        const section = heading.closest<HTMLElement>(".property-section");
        const id = section?.dataset.sectionId;
        if (!id) return;
        setCollapsed((current) => {
          const next = new Set(current);
          next.has(id) ? next.delete(id) : next.add(id);
          return next;
        });
      }}
    >
      {children}
    </div>
  );
}

function EntityInspector({
  entity,
  kind,
  update,
  levels,
  transformComponentInstances,
  componentDefinition,
}: {
  entity: Entity;
  kind: string;
  update: (id: string, patch: Record<string, string | number>) => void;
  levels: Project["levels"];
  transformComponentInstances: (
    ids: string[],
    patch: Partial<Pick<ComponentInstance, "position" | "rotation" | "scale">>,
  ) => void;
  componentDefinition?: ComponentDefinition;
}) {
  const hasHeight = "height" in entity;
  const hasWidth = "width" in entity;
  const hasThickness = "thickness" in entity;
  const hasMaterial = "material" in entity;
  const ifcClass =
    kind === "dimension" || kind === "annotation" || kind === "section"
      ? "Documentation"
      : kind === "directSolid"
        ? "Generic geometry"
        : kind === "componentInstance"
          ? "Linked component"
          : kind === "wall"
            ? "IfcWall"
            : kind === "slab"
              ? "IfcSlab"
              : kind === "roof"
                ? "IfcRoof"
                : kind === "stair"
                  ? "IfcStair"
                  : kind === "grid"
                    ? "IfcGridAxis"
                    : kind === "column"
                      ? "IfcColumn"
                      : kind === "beam"
                        ? "IfcBeam"
                        : kind === "room"
                          ? "IfcSpace"
                          : kind === "door"
                            ? "IfcDoor"
                            : "IfcWindow";
  return (
    <div className="property-content">
      <section className="property-section">
        <h3>Identity</h3>
        <label>
          <span>Name</span>
          <input
            value={entity.name}
            onChange={(event) =>
              update(entity.id, { name: event.target.value })
            }
          />
        </label>
        <label>
          <span>IFC class</span>
          <div className="readonly">
            {ifcClass}
            <span>IFC4</span>
          </div>
        </label>
      </section>
      {"text" in entity && (
        <section className="property-section">
          <h3>Annotation</h3>
          <label>
            <span>Text</span>
            <input
              value={entity.text}
              onChange={(event) =>
                update(entity.id, { text: event.target.value })
              }
            />
          </label>
          <NumberField
            label="Text size"
            value={entity.fontSize}
            min={1}
            update={(value) => update(entity.id, { fontSize: value })}
          />
        </section>
      )}
      {kind === "componentInstance" &&
        "definitionId" in entity &&
        componentDefinition && (
          <section className="property-section">
            <h3>Linked definition</h3>
            <div className="readonly">
              {componentDefinition.name}
              <span>
                {componentDefinition.solids.length} solids ·{" "}
                {componentDefinition.solids.reduce(
                  (count, solid) => count + solid.holes.length,
                  0,
                )}{" "}
                openings
              </span>
            </div>
            <small>
              Profile Edit changes outer and opening boundaries in this
              definition and every linked instance.
            </small>
          </section>
        )}
      {kind === "componentInstance" &&
        "definitionId" in entity &&
        componentDefinition && (
          <LazyWorkspaceBoundary label="component authoring workspace">
            <Suspense
              fallback={
                <div
                  className="workspace-load-state"
                  role="status"
                  aria-live="polite"
                >
                  Loading component authoring workspace…
                </div>
              }
            >
              <ComponentAuthoringPanel
                instance={entity as ComponentInstance}
                definition={componentDefinition}
              />
            </Suspense>
          </LazyWorkspaceBoundary>
        )}
      {kind === "componentInstance" &&
        "position" in entity &&
        "rotation" in entity &&
        "scale" in entity && (
          <section className="property-section">
            <h3>Transform</h3>
            <div className="property-grid">
              {["X", "Y", "Z"].map((axis, index) => (
                <NumberField
                  key={`position-${axis}`}
                  label={`Position ${axis}`}
                  value={entity.position[index]}
                  min={-1000}
                  update={(value) => {
                    const position = [...entity.position] as [
                      number,
                      number,
                      number,
                    ];
                    position[index] = value;
                    transformComponentInstances([entity.id], { position });
                  }}
                />
              ))}
              <NumberField
                label="Rotation"
                value={(entity.rotation * 180) / Math.PI}
                min={-360}
                unit="°"
                update={(value) =>
                  transformComponentInstances([entity.id], {
                    rotation: (value * Math.PI) / 180,
                  })
                }
              />
              {["X", "Y", "Z"].map((axis, index) => (
                <NumberField
                  key={`scale-${axis}`}
                  label={`Scale ${axis}`}
                  value={entity.scale[index]}
                  min={0.1}
                  unit="×"
                  update={(value) => {
                    const scale = [...entity.scale] as [number, number, number];
                    scale[index] = Math.max(0.1, value);
                    transformComponentInstances([entity.id], { scale });
                  }}
                />
              ))}
            </div>
          </section>
        )}
      {kind === "directSolid" && "holes" in entity && (
        <section className="property-section">
          <h3>Profile</h3>
          <div className="readonly">
            Cut-through openings
            <span>{entity.holes.length}</span>
          </div>
          <small>
            Use Cut Opening (H) for rectangles or Polygon Opening (J) for custom
            loops. Edit Profile (E) changes vertices and edges; Delete removes
            the selected opening.
          </small>
        </section>
      )}
      {hasMaterial && (
        <section className="property-section">
          <h3>Material</h3>
          <label>
            <span>PBR finish</span>
            <select
              value={entity.material}
              onChange={(event) =>
                update(entity.id, { material: event.target.value })
              }
            >
              {(["plaster", "concrete", "timber", "steel"] as const).map(
                (id) => (
                  <option key={id} value={id}>
                    {MATERIAL_CATALOG[id].label}
                  </option>
                ),
              )}
            </select>
          </label>
        </section>
      )}
      <section className="property-section">
        <h3>Dimensions</h3>
        <div className="property-grid">
          {kind === "dimension" && "offset" in entity && (
            <NumberField
              label="Witness offset"
              value={entity.offset}
              min={-10}
              update={(value) => update(entity.id, { offset: value })}
            />
          )}
          {hasHeight && (
            <NumberField
              label={kind === "directSolid" ? "Push / pull" : "Height"}
              value={entity.height}
              min={0.2}
              update={(value) => update(entity.id, { height: value })}
            />
          )}
          {hasWidth && (
            <NumberField
              label="Width"
              value={entity.width}
              min={0.2}
              update={(value) => update(entity.id, { width: value })}
            />
          )}
          {"depth" in entity && (
            <NumberField
              label="Depth"
              value={entity.depth}
              min={0.1}
              update={(value) => update(entity.id, { depth: value })}
            />
          )}
          {"elevation" in entity && kind === "beam" && (
            <NumberField
              label="Elevation"
              value={entity.elevation}
              min={0}
              update={(value) => update(entity.id, { elevation: value })}
            />
          )}
          {hasThickness && (
            <NumberField
              label="Thickness"
              value={entity.thickness}
              min={0.05}
              update={(value) => update(entity.id, { thickness: value })}
            />
          )}
          {"baseElevation" in entity && (
            <>
              <NumberField
                label="Base elevation"
                value={entity.baseElevation}
                min={0}
                update={(value) => update(entity.id, { baseElevation: value })}
              />
              <NumberField
                label="Rise"
                value={entity.rise}
                min={0.1}
                update={(value) => update(entity.id, { rise: value })}
              />
            </>
          )}
          {"targetLevelId" in entity && (
            <>
              <NumberField
                label="Risers"
                value={entity.riserCount}
                min={3}
                update={(value) =>
                  update(entity.id, { riserCount: Math.round(value) })
                }
              />
              <NumberField
                label="Tread"
                value={entity.treadDepth}
                min={0.1}
                update={(value) => update(entity.id, { treadDepth: value })}
              />
            </>
          )}
          {"sillHeight" in entity && entity.type === "window" && (
            <NumberField
              label="Sill"
              value={entity.sillHeight}
              min={0}
              update={(value) => update(entity.id, { sillHeight: value })}
            />
          )}
        </div>
      </section>
      {"area" in entity && (
        <section className="property-section">
          <h3>Room quantities</h3>
          <div className="property-grid">
            <label>
              <span>Area</span>
              <div className="readonly">{entity.area.toFixed(2)} m²</div>
            </label>
            <label>
              <span>Perimeter</span>
              <div className="readonly">{entity.perimeter.toFixed(2)} m</div>
            </label>
          </div>
        </section>
      )}
      {"finish" in entity && (
        <section className="property-section">
          <h3>Floor finish</h3>
          <label>
            <span>Material</span>
            <select
              value={entity.finish}
              onChange={(event) =>
                update(entity.id, { finish: event.target.value })
              }
            >
              <option value="plaster">Neutral finish</option>
              <option value="concrete">Polished concrete</option>
              <option value="timber">Natural timber</option>
            </select>
          </label>
        </section>
      )}
      {"targetLevelId" in entity && (
        <section className="property-section">
          <h3>Stair connection</h3>
          <label>
            <span>Target level</span>
            <select
              value={entity.targetLevelId}
              onChange={(event) =>
                update(entity.id, { targetLevelId: event.target.value })
              }
            >
              {levels
                .filter((level) => level.id !== entity.levelId)
                .map((level) => (
                  <option key={level.id} value={level.id}>
                    {level.name}
                  </option>
                ))}
            </select>
          </label>
        </section>
      )}
      {"gableAxis" in entity && (
        <section className="property-section">
          <h3>Roof geometry</h3>
          <label>
            <span>Ridge axis</span>
            <select
              value={entity.gableAxis}
              onChange={(event) =>
                update(entity.id, { gableAxis: event.target.value })
              }
            >
              <option value="x">X axis</option>
              <option value="z">Z axis</option>
            </select>
          </label>
        </section>
      )}
      {hasMaterial && (
        <section className="property-section">
          <h3>Appearance</h3>
          <label>
            <span>Material</span>
            <select
              value={entity.material}
              onChange={(event) =>
                update(entity.id, { material: event.target.value })
              }
            >
              <option value="plaster">Warm plaster</option>
              <option value="concrete">Architectural concrete</option>
              {kind === "column" || kind === "beam" ? (
                <option value="steel">Structural steel</option>
              ) : null}
              <option value="timber">Natural timber</option>
            </select>
          </label>
        </section>
      )}
      <section className="bim-card">
        <div className="bim-icon">IFC</div>
        <div>
          <strong>BIM data connected</strong>
          <span>This element exports with semantic relationships.</span>
        </div>
      </section>
    </div>
  );
}

function NumberField({
  label,
  value,
  min,
  unit = "m",
  update,
}: {
  label: string;
  value: number;
  min: number;
  unit?: string;
  update: (value: number) => void;
}) {
  return (
    <label>
      <span>{label}</span>
      <div className="unit-input">
        <input
          type="number"
          min={min}
          step="0.1"
          value={value}
          onChange={(event) => update(Number(event.target.value))}
        />
        <em>{unit}</em>
      </div>
    </label>
  );
}

export default App;
