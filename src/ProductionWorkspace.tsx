import { useEffect, useMemo, useRef, useState } from "react";
import {
  activateScene,
  applyBoolean,
  buildOutliner,
  createArray,
  createTag,
  LOCAL_CATALOG,
  placeCatalogAsset,
  previewBoolean,
  saveScene,
  searchCatalog,
  setTagVisibility,
  tagSelection,
  transformEntities,
  type BooleanPreview,
  type BooleanSolidEngine,
} from "./production-authoring";
import { ReleaseReadinessPanel } from "./ReleaseReadinessPanel";
import { OpenBimWorkspace } from "./OpenBimWorkspace";
import {
  TerrainWorkflowController,
  type TerrainWorkflowCommit,
  type TerrainWorkflowOperation,
  type TerrainWorkflowPreview,
} from "./terrain-workflow";
import { extractTerrainPoints } from "./point-cloud";
import {
  applyPointCloudSemanticPreview,
  applySurveyRegistration,
  previewPointCloudSemantics,
  previewSurveyRegistration,
  type PointCloudSemanticPreview,
  type SurveyRegistrationPreview,
} from "./point-cloud-review";
import {
  applyAdaptiveTerrainRemesh,
  previewAdaptiveTerrainRemesh,
  type AdaptiveTerrainRemeshPreview,
} from "./terrain-remesh";
import {
  createLocomotionState,
  neutralLocomotionInput,
  stepLocomotion,
  type LocomotionInput,
  type LocomotionMode,
  type LocomotionState,
} from "./locomotion";
import {
  EXTENSION_PERMISSIONS,
  ExtensionRegistry,
  ExtensionRuntimeCoordinator,
  type ExtensionManifest,
  type ExtensionPermission,
} from "./extension-sdk";
import type {
  Material,
  Project,
  RoadProfilePoint,
  TerrainPoint,
} from "./model";
import {
  applyModelingWorkflow,
  previewModelingWorkflow,
  type ModelingWorkflowKind,
  type ModelingWorkflowPreview,
} from "./modeling-workflow";
import {
  RasterDemAdapter,
  RASTER_DEM_LIMITS,
  RASTER_DEM_PROTOCOL,
  type RasterDemRequest,
  type RasterDemTransport,
} from "./raster-dem-adapter";
import {
  evaluateCompliance,
  exportComplianceEvaluationJson,
  exportComplianceRulePackJson,
  ILLUSTRATIVE_COMPLIANCE_PROFILE,
  markComplianceStale,
  parseComplianceRulePackJson,
  type ComplianceEvaluation,
  type ComplianceRulePack,
} from "./compliance-engine";
import {
  InstalledExtensionRegistry,
  parseExtensionCatalog,
  type CatalogEntry,
  type ExtensionChangePlan,
  type PublisherTrustStore,
} from "./extension-marketplace";
import {
  loadVerifiedExtensionPackage,
  type ArchiveDecoder,
} from "./extension-package-loader";
import {
  runSkpJob,
  SKP_QUALIFICATION_PROFILE,
  type SkpManifest,
  type SkpTransport,
} from "./skp";

export type ProductionWorkspaceTab =
  | "authoring"
  | "modeling"
  | "openbim"
  | "terrain"
  | "documents"
  | "presentation"
  | "point-clouds"
  | "skp"
  | "extensions"
  | "compliance"
  | "readiness";

const PRODUCTION_WORKFLOWS: readonly {
  id: ProductionWorkspaceTab;
  label: string;
  group: "Create" | "Coordinate" | "Deliver" | "Platform";
}[] = [
  { id: "authoring", label: "Authoring", group: "Create" },
  { id: "modeling", label: "Modeling", group: "Create" },
  { id: "openbim", label: "OpenBIM", group: "Coordinate" },
  { id: "terrain", label: "Terrain", group: "Coordinate" },
  { id: "point-clouds", label: "Point clouds", group: "Coordinate" },
  { id: "documents", label: "Documents", group: "Deliver" },
  { id: "presentation", label: "Locomotion", group: "Deliver" },
  { id: "compliance", label: "Compliance", group: "Deliver" },
  { id: "readiness", label: "Readiness", group: "Deliver" },
  { id: "skp", label: "SKP", group: "Platform" },
  { id: "extensions", label: "Extensions", group: "Platform" },
];

export type ProductionRuntimeBoundaries = {
  rasterDemTransport?: RasterDemTransport;
  skpTransport?: SkpTransport;
  extensionArchiveDecoder?: ArchiveDecoder;
  extensionTrustStore?: PublisherTrustStore;
  booleanSolidEngine?: BooleanSolidEngine;
};

const downloadJson = (name: string, value: string) => {
  const url = URL.createObjectURL(
    new Blob([value], { type: "application/json" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
};

export const sha256File = async (file: File) =>
  [
    ...new Uint8Array(
      await crypto.subtle.digest("SHA-256", await file.arrayBuffer()),
    ),
  ]
    .map((value) => value.toString(16).padStart(2, "0"))
    .join("");

const extensionManifest = (
  permissions: ExtensionPermission[],
): ExtensionManifest => ({
  schemaVersion: 1,
  id: "local.review-tools",
  version: "1.0.0",
  name: "Local review tools",
  entrypoint: "dist/index.js",
  permissions,
  contributes: { commands: [], panels: [] },
});

export function ProductionWorkspace({
  project,
  onClose,
  replaceProjectUndoable,
  runtimeBoundaries = {},
  initialTab = "authoring",
  activeTab,
  onTabChange,
  embedded = false,
}: {
  project: Project;
  onClose?: () => void;
  replaceProjectUndoable: (project: Project) => void;
  runtimeBoundaries?: ProductionRuntimeBoundaries;
  initialTab?: ProductionWorkspaceTab;
  activeTab?: ProductionWorkspaceTab;
  onTabChange?: (tab: ProductionWorkspaceTab) => void;
  embedded?: boolean;
}) {
  const [internalTab, setInternalTab] =
    useState<ProductionWorkspaceTab>(initialTab);
  const tab = activeTab ?? internalTab;
  const setTab = (nextTab: ProductionWorkspaceTab) => {
    if (activeTab === undefined) setInternalTab(nextTab);
    onTabChange?.(nextTab);
  };
  useEffect(() => {
    if (activeTab === undefined) setInternalTab(initialTab);
  }, [activeTab, initialTab]);
  const [authoringSelection, setAuthoringSelection] = useState<string[]>([]);
  const [tagName, setTagName] = useState("Working set");
  const [sceneName, setSceneName] = useState("Scene 1");
  const [transformText, setTransformText] = useState("0,0,0");
  const [rotationText, setRotationText] = useState("0");
  const [scaleText, setScaleText] = useState("1,1,1");
  const [copyTransform, setCopyTransform] = useState(false);
  const [arrayKind, setArrayKind] = useState<"linear" | "radial">("linear");
  const [arrayCount, setArrayCount] = useState(2);
  const [catalogQuery, setCatalogQuery] = useState("");
  const [catalogFavorite, setCatalogFavorite] = useState(false);
  const [booleanOperation, setBooleanOperation] = useState<
    "union" | "subtract" | "intersect"
  >("union");
  const [booleanLeft, setBooleanLeft] = useState("");
  const [booleanRight, setBooleanRight] = useState("");
  const [booleanPreview, setBooleanPreview] = useState<BooleanPreview>();
  const [message, setMessage] = useState(
    "Choose a workflow. Changes require preview or an explicit action.",
  );
  const [modelingKind, setModelingKind] =
    useState<ModelingWorkflowKind>("sweep");
  const [modelingPrimary, setModelingPrimary] = useState(
    "[[-1,0,-1],[1,0,-1],[1,0,1],[-1,0,1]]",
  );
  const [modelingSecondary, setModelingSecondary] = useState(
    "[[0,0,0],[0,3,0],[2,5,0]]",
  );
  const [modelingMaterial, setModelingMaterial] = useState<Material>("plaster");
  const [modelingPreview, setModelingPreview] =
    useState<ModelingWorkflowPreview>();
  const terrainController = useRef(new TerrainWorkflowController());
  const [terrainPreview, setTerrainPreview] =
    useState<TerrainWorkflowPreview>();
  const [terrainCommit, setTerrainCommit] = useState<TerrainWorkflowCommit>();
  const [importDraft, setImportDraft] = useState({
    format: "geojson" as "geojson" | "esri-ascii-grid" | "landxml",
    sourceCrs: project.site?.georeference
      ? `${project.site.georeference.crs.authority ?? ""}:${project.site.georeference.crs.code ?? ""}`
      : "EPSG:4326",
    mode: "replace" as "replace" | "append",
    text: "",
  });
  const [terrainDraft, setTerrainDraft] = useState<TerrainPoint[]>();
  const [brush, setBrush] = useState({ x: 0, z: 0, radius: 8, amount: 0.5 });
  const [terrainMode, setTerrainMode] = useState<
    "raise-lower" | "smooth" | "flatten"
  >("raise-lower");
  const [roadId, setRoadId] = useState(project.roads[0]?.id ?? "");
  const [profileText, setProfileText] = useState("");
  const [registrationPreview, setRegistrationPreview] =
    useState<SurveyRegistrationPreview>();
  const [semanticPreview, setSemanticPreview] =
    useState<PointCloudSemanticPreview>();
  const [remeshPreview, setRemeshPreview] =
    useState<AdaptiveTerrainRemeshPreview>();
  const [remeshEdge, setRemeshEdge] = useState(10);
  const [gridSize, setGridSize] = useState(2);
  const [documentDraft, setDocumentDraft] = useState(() => ({
    baseRevision: project.updatedAt,
    publishing: structuredClone(project.publishing),
    annotations: structuredClone(project.annotations),
    sheets: structuredClone(project.sheets),
  }));
  const [documentReview, setDocumentReview] = useState(false);
  const [locomotion, setLocomotion] = useState<LocomotionState>(() =>
    createLocomotionState({ position: [0, 1.65, 8], yaw: 0, pitch: 0 }),
  );
  const [permissions, setPermissions] = useState<ExtensionPermission[]>([
    "readProject",
  ]);
  const [extensionStatus, setExtensionStatus] = useState<"stopped" | "running">(
    "stopped",
  );
  const [rasterFile, setRasterFile] = useState<File>();
  const [rasterHash, setRasterHash] = useState("");
  const [rasterConfig, setRasterConfig] = useState({
    format: "GeoTIFF" as RasterDemRequest["source"]["format"],
    sourceCrs: "EPSG:4326",
    band: 1,
    maximumPoints: 5000,
    noData: "",
    mode: "replace" as "replace" | "append",
  });
  const [rasterPreview, setRasterPreview] =
    useState<Awaited<ReturnType<RasterDemAdapter["import"]>>>();
  const rasterAbort = useRef<AbortController | null>(null);
  const [skpPath, setSkpPath] = useState("");
  const [skpHash, setSkpHash] = useState("");
  const [skpOperation, setSkpOperation] = useState<"import" | "export">(
    "import",
  );
  const [skpReview, setSkpReview] = useState<SkpManifest>();
  const skpAbort = useRef<AbortController | null>(null);
  const [selectedSheetId, setSelectedSheetId] = useState(
    project.sheets[0]?.id ?? "",
  );
  const [extensionCatalogText, setExtensionCatalogText] = useState("");
  const [extensionArchive, setExtensionArchive] = useState<File>();
  const [extensionEntry, setExtensionEntry] = useState<CatalogEntry>();
  const [extensionPlan, setExtensionPlan] = useState<ExtensionChangePlan>();
  const [permissionApproved, setPermissionApproved] = useState(false);
  const extensionRegistry = useRef(new InstalledExtensionRegistry());
  const [rulePackText, setRulePackText] = useState(() =>
    exportComplianceRulePackJson(ILLUSTRATIVE_COMPLIANCE_PROFILE),
  );
  const [rulePack, setRulePack] = useState<ComplianceRulePack>(
    ILLUSTRATIVE_COMPLIANCE_PROFILE,
  );
  const [complianceEvaluation, setComplianceEvaluation] =
    useState<ComplianceEvaluation>();

  const terrainDocument = () => ({
    revision: project.updatedAt,
    terrain: project.site?.terrainPoints ?? [],
    roads: project.roads,
  });
  const previewTerrain = (operation: TerrainWorkflowOperation) => {
    try {
      const preview = terrainController.current.preview(
        terrainDocument(),
        operation,
      );
      setTerrainPreview(preview);
      setMessage(
        `${preview.affectedPointIds.length} terrain points affected · review diagnostics before apply.`,
      );
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "Terrain preview failed",
      );
    }
  };
  const previewBrush = () => {
    const center: [number, number] = [brush.x, brush.z];
    if (terrainMode === "raise-lower")
      previewTerrain({
        kind: "raise-lower",
        center,
        radius: brush.radius,
        strength: brush.amount,
        falloff: "smooth",
        minimumAffected: 1,
      });
    else if (terrainMode === "smooth")
      previewTerrain({
        kind: "smooth",
        center,
        radius: brush.radius,
        strength: Math.min(1, Math.max(0.01, Math.abs(brush.amount))),
        falloff: "smooth",
        minimumAffected: 1,
      });
    else
      previewTerrain({
        kind: "flatten",
        center,
        radius: brush.radius,
        targetElevation: brush.amount,
        falloff: "linear",
        minimumAffected: 1,
      });
  };
  const parseProfile = (): RoadProfilePoint[] =>
    profileText
      .split(/\r?\n/)
      .filter(Boolean)
      .map((row) => {
        const [station, elevation] = row.split(",").map(Number);
        return { station, elevation };
      });
  const applyTerrain = () => {
    if (!terrainPreview) return;
    try {
      const commit = terrainController.current.apply(
        terrainDocument(),
        terrainPreview,
        `${project.updatedAt}:terrain:${terrainPreview.id}`,
      );
      replaceProjectUndoable({
        ...project,
        site: { ...project.site!, terrainPoints: commit.document.terrain },
        roads: commit.document.roads,
      });
      setTerrainCommit(commit);
      setTerrainPreview(undefined);
      setMessage(
        "Terrain workflow applied atomically · controller undo is available.",
      );
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "Terrain apply failed",
      );
    }
  };
  const undoTerrain = () => {
    if (!terrainCommit) return;
    try {
      const restored = terrainController.current.undo(
        terrainCommit.document,
        terrainCommit.undo,
      );
      replaceProjectUndoable({
        ...project,
        site: { ...project.site!, terrainPoints: restored.terrain },
        roads: restored.roads,
      });
      setTerrainCommit(undefined);
      setMessage("Terrain workflow restored from its verified undo payload.");
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "Terrain undo failed",
      );
    }
  };
  const move = (input: Partial<LocomotionInput>) =>
    setLocomotion((state) =>
      stepLocomotion(state, { ...neutralLocomotionInput(), ...input }, 0.1),
    );
  const setLocomotionMode = (mode: LocomotionMode) =>
    setLocomotion((state) =>
      createLocomotionState(state.pose, { ...state.config, mode }),
    );
  const selectedSheet = documentDraft.sheets.find(
    ({ id }) => id === selectedSheetId,
  );
  const rasterStatus = runtimeBoundaries.rasterDemTransport
    ? "Licensed raster runtime injected"
    : "Unavailable: install and inject a licensed raster DEM runtime";
  const extensionPackageStatus =
    runtimeBoundaries.extensionArchiveDecoder &&
    runtimeBoundaries.extensionTrustStore
      ? "Archive decoder and trust store injected"
      : "Unavailable: inject an archive decoder and publisher trust store";
  const currentCompliance = complianceEvaluation
    ? markComplianceStale(complianceEvaluation, project)
    : undefined;
  const activeProfile = useMemo(
    () =>
      project.publishing.profiles.find(
        ({ id }) => id === project.publishing.activeProfileId,
      ) ?? project.publishing.profiles[0],
    [project.publishing],
  );
  const draftProfile =
    documentDraft.publishing.profiles.find(
      ({ id }) => id === activeProfile?.id,
    ) ?? documentDraft.publishing.profiles[0];
  const patchProfile = (
    metadata: Partial<NonNullable<typeof draftProfile>["metadata"]>,
  ) => {
    if (!draftProfile) return;
    setDocumentDraft((draft) => ({
      ...draft,
      publishing: {
        ...draft.publishing,
        profiles: draft.publishing.profiles.map((profile) =>
          profile.id === draftProfile.id
            ? { ...profile, metadata: { ...profile.metadata, ...metadata } }
            : profile,
        ),
      },
    }));
    setDocumentReview(false);
  };
  const applyDocumentDraft = () => {
    if (documentDraft.baseRevision !== project.updatedAt) {
      setMessage(
        "Document proposal is stale because the project revision changed.",
      );
      return;
    }
    replaceProjectUndoable({
      ...project,
      publishing: structuredClone(documentDraft.publishing),
      annotations: structuredClone(documentDraft.annotations),
      sheets: structuredClone(documentDraft.sheets),
    });
    setDocumentReview(false);
    setMessage(
      "Reviewed document controls applied atomically; editor undo is available.",
    );
  };
  const previewRaster = async () => {
    if (
      !rasterFile ||
      !runtimeBoundaries.rasterDemTransport ||
      !project.site?.georeference
    ) {
      setMessage(
        !project.site?.georeference
          ? "Configure project georeferencing before raster import."
          : rasterStatus,
      );
      return;
    }
    rasterAbort.current?.abort();
    const abort = new AbortController();
    rasterAbort.current = abort;
    try {
      const hash = rasterHash || (await sha256File(rasterFile));
      setRasterHash(hash);
      const result = await new RasterDemAdapter(
        runtimeBoundaries.rasterDemTransport,
      ).import(
        {
          protocol: RASTER_DEM_PROTOCOL,
          jobId: `raster-${hash.slice(0, 12)}`,
          source: {
            path: rasterFile.name,
            sha256: hash,
            bytes: rasterFile.size,
            format: rasterConfig.format,
          },
          sourceCrs: rasterConfig.sourceCrs,
          sampling: {
            maximumPoints: rasterConfig.maximumPoints,
            band: rasterConfig.band,
            ...(rasterConfig.noData === ""
              ? {}
              : { noData: Number(rasterConfig.noData) }),
          },
          limits: {
            timeoutMs: RASTER_DEM_LIMITS.timeoutMs,
            memoryBytes: RASTER_DEM_LIMITS.memoryBytes,
          },
        },
        project.site.georeference,
        { signal: abort.signal },
      );
      setRasterPreview(result);
      setMessage(
        `Raster preview ready · ${result.points.length} points · review provenance before apply.`,
      );
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "Raster preview failed",
      );
    }
  };
  const applyRaster = () => {
    if (!rasterPreview) return;
    const points =
      rasterConfig.mode === "append"
        ? [...(project.site?.terrainPoints ?? []), ...rasterPreview.points]
        : rasterPreview.points;
    replaceProjectUndoable({
      ...project,
      site: { ...project.site!, terrainPoints: points },
    });
    setRasterPreview(undefined);
    setMessage("Raster terrain applied as one undoable project change.");
  };
  const reviewSkp = async () => {
    if (!runtimeBoundaries.skpTransport) {
      setMessage(
        "Unavailable: install and inject a licensed SKP adapter runtime.",
      );
      return;
    }
    if (!skpPath.trim() || !/^[a-f0-9]{64}$/.test(skpHash)) {
      setMessage("SKP review requires a local path and lowercase SHA-256.");
      return;
    }
    skpAbort.current?.abort();
    const controller = new AbortController();
    skpAbort.current = controller;
    try {
      const manifest = await runSkpJob(
        runtimeBoundaries.skpTransport,
        {
          operation: skpOperation,
          jobId: crypto.randomUUID(),
          path: skpPath,
          project,
          sourceSha256: skpHash,
          scene:
            skpOperation === "export" && project.skpScene
              ? { ...project.skpScene, roots: project.skpScene.roots ?? [] }
              : undefined,
        },
        { signal: controller.signal },
      );
      setSkpReview(manifest);
      setMessage(
        "Licensed SKP manifest ready for review; no project change has occurred.",
      );
    } catch (error) {
      setSkpReview(undefined);
      setMessage(
        error instanceof Error ? error.message : "SKP adapter review failed",
      );
    } finally {
      if (skpAbort.current === controller) skpAbort.current = null;
    }
  };
  const patchSelectedSheet = (
    patch: Partial<NonNullable<typeof selectedSheet>>,
  ) => {
    if (!selectedSheet) return;
    setDocumentDraft((draft) => ({
      ...draft,
      sheets: draft.sheets.map((sheet) =>
        sheet.id === selectedSheet.id ? { ...sheet, ...patch } : sheet,
      ),
    }));
    setDocumentReview(false);
  };
  const reviewExtensionPackage = async () => {
    if (
      !extensionArchive ||
      !runtimeBoundaries.extensionArchiveDecoder ||
      !runtimeBoundaries.extensionTrustStore
    ) {
      setMessage(extensionPackageStatus);
      return;
    }
    try {
      const catalog = parseExtensionCatalog(extensionCatalogText);
      const entry = catalog.entries[0];
      if (!entry) throw new Error("Catalog has no package entry");
      const installed = extensionRegistry.current
        .list()
        .find(({ extensionId }) => extensionId === entry.extensionId);
      const load = await loadVerifiedExtensionPackage(
        entry,
        new Uint8Array(await extensionArchive.arrayBuffer()),
        runtimeBoundaries.extensionTrustStore,
        runtimeBoundaries.extensionArchiveDecoder,
        {
          hostVersion: "0.1.0",
          registryRevision: extensionRegistry.current.revision,
          installed,
          permissionApproved,
        },
      );
      setExtensionEntry(entry);
      setExtensionPlan(load.changePlan);
      setMessage(
        "Verified package change plan ready for review; no installation has occurred.",
      );
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "Package review failed",
      );
    }
  };
  const togglePermission = (permission: ExtensionPermission) =>
    setPermissions((current) =>
      current.includes(permission)
        ? current.filter((item) => item !== permission)
        : [...current, permission],
    );
  const startExtension = () => {
    try {
      const registry = new ExtensionRegistry();
      const manifest = registry.register(extensionManifest(permissions));
      const coordinator = new ExtensionRuntimeCoordinator(
        registry,
        () => project,
      );
      if (permissions.includes("readProject"))
        coordinator.handle(manifest.id, {
          protocolVersion: 1,
          requestId: "ui-check",
          type: "readProject",
        });
      setExtensionStatus("running");
      setMessage(
        "Local extension manifest validated and permission boundary checked. No package was installed.",
      );
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "Extension validation failed",
      );
    }
  };

  return (
    <section
      className={`production-workspace ${embedded ? "embedded" : ""}`}
      role={embedded ? "region" : "dialog"}
      aria-modal={embedded ? undefined : true}
      aria-label="Integrated production workspace"
    >
      <header>
        <div>
          <span className="eyebrow">PROJECT DELIVERY</span>
          <h2>Production workspace</h2>
          <p>Author, coordinate, validate, and issue project information.</p>
        </div>
        {onClose && (
          <button onClick={onClose} aria-label="Close production workspace">
            Close
          </button>
        )}
      </header>
      <nav aria-label="Production workflows" role="tablist">
        {(["Create", "Coordinate", "Deliver", "Platform"] as const).map(
          (group) => (
            <div className="production-nav-group" key={group}>
              <span>{group}</span>
              {PRODUCTION_WORKFLOWS.filter((item) => item.group === group).map(
                (item) => (
                  <button
                    key={item.id}
                    className={tab === item.id ? "active" : ""}
                    role="tab"
                    aria-label={
                      item.id === "presentation"
                        ? "locomotion"
                        : item.id.replace("-", " ")
                    }
                    aria-selected={tab === item.id}
                    onClick={() => setTab(item.id)}
                  >
                    {item.label}
                  </button>
                ),
              )}
            </div>
          ),
        )}
      </nav>
      <div className="production-body">
        <span className="sr-only">
          Workflows are bounded previews and do not imply civil-design
          certification.
        </span>
        {tab === "authoring" && (
          <>
            <div className="production-heading">
              <div>
                <span className="eyebrow">SCENE CONTROL</span>
                <h3>Outliner & production tools</h3>
              </div>
              <span className="status-chip">
                {authoringSelection.length} SELECTED
              </span>
            </div>
            <div className="authoring-layout">
              <article className="outliner-card">
                <h4>Hierarchical outliner</h4>
                <div
                  className="outliner-tree"
                  role="tree"
                  aria-label="Project outliner"
                >
                  {buildOutliner(project).map((level) => (
                    <div key={level.id} role="treeitem" aria-expanded="true">
                      <strong>{level.name}</strong>
                      {level.children.map((group) => (
                        <div key={group.id} className="outliner-group">
                          <span>{group.name}</span>
                          {group.children.map((entity) => (
                            <button
                              key={entity.id}
                              className={
                                authoringSelection.includes(entity.id)
                                  ? "active"
                                  : ""
                              }
                              onClick={() => setAuthoringSelection([entity.id])}
                            >
                              {entity.name}
                            </button>
                          ))}
                        </div>
                      ))}
                    </div>
                  ))}
                </div>
                <label>
                  Tag name
                  <input
                    aria-label="Tag name"
                    value={tagName}
                    onChange={(event) => setTagName(event.target.value)}
                  />
                </label>
                <button
                  onClick={() => {
                    try {
                      replaceProjectUndoable(
                        createTag(project, tagName, authoringSelection),
                      );
                      setMessage("Tag created with stable membership.");
                    } catch (error) {
                      setMessage(
                        error instanceof Error ? error.message : "Tag failed",
                      );
                    }
                  }}
                >
                  Tag selection
                </button>
                <div className="tag-list">
                  {project.authoring.tags.map((tag) => (
                    <div key={tag.id}>
                      <button
                        aria-label={`Toggle ${tag.name}`}
                        onClick={() =>
                          replaceProjectUndoable(
                            setTagVisibility(project, tag.id, !tag.visible),
                          )
                        }
                      >
                        {tag.visible ? "●" : "○"} {tag.name}
                      </button>
                      <button
                        onClick={() =>
                          replaceProjectUndoable(
                            setTagVisibility(project, tag.id, true, true),
                          )
                        }
                      >
                        Isolate
                      </button>
                      <button
                        onClick={() =>
                          setAuthoringSelection(tagSelection(project, tag.id))
                        }
                      >
                        Select
                      </button>
                    </div>
                  ))}
                </div>
              </article>
              <section className="authoring-tools">
                <article>
                  <h4>Scenes / pages</h4>
                  <label>
                    Scene name
                    <input
                      aria-label="Scene name"
                      value={sceneName}
                      onChange={(event) => setSceneName(event.target.value)}
                    />
                  </label>
                  <button
                    onClick={() =>
                      replaceProjectUndoable(
                        saveScene(project, sceneName, authoringSelection),
                      )
                    }
                  >
                    Save current scene
                  </button>
                  <div className="scene-chips">
                    {project.authoring.scenes.map((scene) => (
                      <button
                        key={scene.id}
                        onClick={() => {
                          const active = activateScene(project, scene.id);
                          replaceProjectUndoable(active.project);
                          setAuthoringSelection(active.selection);
                        }}
                      >
                        {scene.name}
                      </button>
                    ))}
                  </div>
                  <p>
                    Activation restores camera, style, section planes, tags, and
                    selection atomically.
                  </p>
                </article>
                <article>
                  <h4>Typed transform</h4>
                  <label>
                    Move XYZ
                    <input
                      aria-label="Move XYZ"
                      value={transformText}
                      onChange={(event) => setTransformText(event.target.value)}
                    />
                  </label>
                  <label>
                    Rotate degrees
                    <input
                      aria-label="Rotate degrees"
                      value={rotationText}
                      onChange={(event) => setRotationText(event.target.value)}
                    />
                  </label>
                  <label>
                    Scale XYZ
                    <input
                      aria-label="Scale XYZ"
                      value={scaleText}
                      onChange={(event) => setScaleText(event.target.value)}
                    />
                  </label>
                  <label className="inline-check">
                    <input
                      type="checkbox"
                      checked={copyTransform}
                      onChange={(event) =>
                        setCopyTransform(event.target.checked)
                      }
                    />{" "}
                    Copy
                  </label>
                  <button
                    onClick={() => {
                      try {
                        const parse = (text: string) =>
                          text.split(",").map(Number) as [
                            number,
                            number,
                            number,
                          ];
                        replaceProjectUndoable(
                          transformEntities(
                            project,
                            authoringSelection,
                            {
                              translation: parse(transformText),
                              rotationDegrees: Number(rotationText),
                              scale: parse(scaleText),
                            },
                            copyTransform,
                          ),
                        );
                      } catch (error) {
                        setMessage(
                          error instanceof Error
                            ? error.message
                            : "Transform failed",
                        );
                      }
                    }}
                  >
                    Apply transform
                  </button>
                  <div className="action-row">
                    <select
                      aria-label="Array kind"
                      value={arrayKind}
                      onChange={(event) =>
                        setArrayKind(event.target.value as "linear" | "radial")
                      }
                    >
                      <option value="linear">Linear array</option>
                      <option value="radial">Radial array</option>
                    </select>
                    <input
                      aria-label="Array count"
                      type="number"
                      min="2"
                      max="128"
                      value={arrayCount}
                      onChange={(event) =>
                        setArrayCount(Number(event.target.value))
                      }
                    />
                    <button
                      onClick={() => {
                        try {
                          const step =
                            arrayKind === "linear"
                              ? (transformText.split(",").map(Number) as [
                                  number,
                                  number,
                                  number,
                                ])
                              : Number(rotationText);
                          replaceProjectUndoable(
                            createArray(
                              project,
                              authoringSelection[0],
                              arrayKind,
                              arrayCount,
                              step,
                            ),
                          );
                        } catch (error) {
                          setMessage(
                            error instanceof Error
                              ? error.message
                              : "Array failed",
                          );
                        }
                      }}
                    >
                      Create array
                    </button>
                  </div>
                </article>
                <article>
                  <h4>Solid boolean</h4>
                  <div className="number-grid">
                    <select
                      aria-label="Boolean operation"
                      value={booleanOperation}
                      onChange={(event) => {
                        setBooleanOperation(
                          event.target.value as typeof booleanOperation,
                        );
                        setBooleanPreview(undefined);
                      }}
                    >
                      <option value="union">Union</option>
                      <option value="subtract">Subtract</option>
                      <option value="intersect">Intersect</option>
                    </select>
                    <select
                      aria-label="Left solid"
                      value={booleanLeft}
                      onChange={(event) => {
                        setBooleanLeft(event.target.value);
                        setBooleanPreview(undefined);
                      }}
                    >
                      <option value="">Left solid</option>
                      {project.directSolids.map((solid) => (
                        <option key={solid.id} value={solid.id}>
                          {solid.name}
                        </option>
                      ))}
                    </select>
                    <select
                      aria-label="Right solid"
                      value={booleanRight}
                      onChange={(event) => {
                        setBooleanRight(event.target.value);
                        setBooleanPreview(undefined);
                      }}
                    >
                      <option value="">Right solid</option>
                      {project.directSolids.map((solid) => (
                        <option key={solid.id} value={solid.id}>
                          {solid.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <button
                    disabled={!runtimeBoundaries.booleanSolidEngine}
                    onClick={() => {
                      try {
                        setBooleanPreview(
                          previewBoolean(
                            project,
                            booleanOperation,
                            booleanLeft,
                            booleanRight,
                            runtimeBoundaries.booleanSolidEngine!,
                          ),
                        );
                      } catch (error) {
                        setMessage(
                          error instanceof Error
                            ? error.message
                            : "Boolean preview failed",
                        );
                      }
                    }}
                  >
                    Preview boolean
                  </button>
                  {booleanPreview && (
                    <button
                      className="primary-action"
                      onClick={() => {
                        try {
                          replaceProjectUndoable(
                            applyBoolean(project, booleanPreview),
                          );
                          setBooleanPreview(undefined);
                        } catch (error) {
                          setMessage(
                            error instanceof Error
                              ? error.message
                              : "Boolean apply failed",
                          );
                        }
                      }}
                    >
                      Apply reviewed boolean
                    </button>
                  )}
                  <p>
                    {runtimeBoundaries.booleanSolidEngine
                      ? "Injected solid engine available."
                      : "Inject a qualified solid engine to enable preview."}
                  </p>
                </article>
                <article>
                  <h4>Local asset catalog</h4>
                  <label>
                    Search assets
                    <input
                      aria-label="Search assets"
                      value={catalogQuery}
                      onChange={(event) => setCatalogQuery(event.target.value)}
                    />
                  </label>
                  <label className="inline-check">
                    <input
                      type="checkbox"
                      checked={catalogFavorite}
                      onChange={(event) =>
                        setCatalogFavorite(event.target.checked)
                      }
                    />{" "}
                    Favorite placed asset
                  </label>
                  <div className="catalog-grid">
                    {searchCatalog(catalogQuery).map((asset) => (
                      <button
                        key={asset.id}
                        onClick={() =>
                          replaceProjectUndoable(
                            placeCatalogAsset(
                              project,
                              asset.id,
                              [0, 0, 0],
                              catalogFavorite,
                            ),
                          )
                        }
                      >
                        <strong>{asset.name}</strong>
                        <small>{asset.category}</small>
                      </button>
                    ))}
                  </div>
                  <p>
                    {project.authoring.embeddedAssets.length}/
                    {LOCAL_CATALOG.length} project-embedded catalog definitions.
                  </p>
                </article>
              </section>
            </div>
          </>
        )}
        {tab === "modeling" && (
          <>
            <div className="production-heading">
              <div>
                <span className="eyebrow">RECIPE AUTHORING</span>
                <h3>Sweep & loft</h3>
              </div>
              <span className="status-chip">
                {project.directSolids.length} SOLIDS
              </span>
            </div>
            <div className="production-grid">
              <article>
                <h4>Bounded geometry recipe</h4>
                <label>
                  Operation
                  <select
                    aria-label="Modeling operation"
                    value={modelingKind}
                    onChange={(event) => {
                      const kind = event.target.value as ModelingWorkflowKind;
                      setModelingKind(kind);
                      setModelingPreview(undefined);
                      setModelingPrimary(
                        kind === "sweep"
                          ? "[[-1,0,-1],[1,0,-1],[1,0,1],[-1,0,1]]"
                          : "[[[-1,0,-1],[1,0,-1],[1,0,1],[-1,0,1]],[[-2,4,-2],[2,4,-2],[2,4,2],[-2,4,2]]]",
                      );
                    }}
                  >
                    <option value="sweep">Follow-path sweep</option>
                    <option value="loft">Compatible-section loft</option>
                  </select>
                </label>
                <label>
                  {modelingKind === "sweep"
                    ? "Profile points JSON"
                    : "Sections JSON"}
                  <textarea
                    aria-label={
                      modelingKind === "sweep"
                        ? "Profile points JSON"
                        : "Sections JSON"
                    }
                    value={modelingPrimary}
                    onChange={(event) => {
                      setModelingPrimary(event.target.value);
                      setModelingPreview(undefined);
                    }}
                  />
                </label>
                {modelingKind === "sweep" && (
                  <label>
                    Path points JSON
                    <textarea
                      aria-label="Path points JSON"
                      value={modelingSecondary}
                      onChange={(event) => {
                        setModelingSecondary(event.target.value);
                        setModelingPreview(undefined);
                      }}
                    />
                  </label>
                )}
                <label>
                  Material
                  <select
                    aria-label="Modeling material"
                    value={modelingMaterial}
                    onChange={(event) => {
                      setModelingMaterial(event.target.value as Material);
                      setModelingPreview(undefined);
                    }}
                  >
                    <option value="plaster">Plaster</option>
                    <option value="concrete">Concrete</option>
                    <option value="timber">Timber</option>
                  </select>
                </label>
                <button
                  onClick={() => {
                    try {
                      const preview = previewModelingWorkflow(
                        project,
                        modelingKind,
                        modelingPrimary,
                        modelingSecondary,
                        modelingMaterial,
                      );
                      setModelingPreview(preview);
                      setMessage(
                        `${preview.kind === "sweep" ? "Sweep" : "Loft"} preview ready · ${preview.pointCount} bounded points · review before apply.`,
                      );
                    } catch (error) {
                      setModelingPreview(undefined);
                      setMessage(
                        error instanceof Error
                          ? error.message
                          : "Modeling preview failed",
                      );
                    }
                  }}
                >
                  Preview geometry
                </button>
              </article>
              <article>
                <h4>Workflow guarantees</h4>
                <p>
                  Recipes are validated before preview, persist as editable
                  geometry identities, and apply through the editor's undo
                  boundary.
                </p>
              </article>
            </div>
            {modelingPreview && (
              <div className="review-tray">
                <strong>{modelingPreview.solid.name}</strong>
                <span>
                  {modelingPreview.pointCount} points ·{" "}
                  {modelingPreview.solid.geometry.recipeHash} · stable body{" "}
                  {modelingPreview.solid.geometry.bodyId}
                </span>
                <button
                  className="primary-action"
                  onClick={() => {
                    try {
                      replaceProjectUndoable(
                        applyModelingWorkflow(project, modelingPreview),
                      );
                      setModelingPreview(undefined);
                      setMessage(
                        "Reviewed geometry applied; editor undo is available.",
                      );
                    } catch (error) {
                      setMessage(
                        error instanceof Error
                          ? error.message
                          : "Modeling apply failed",
                      );
                    }
                  }}
                >
                  Apply reviewed geometry
                </button>
                <button onClick={() => setModelingPreview(undefined)}>
                  Dismiss
                </button>
              </div>
            )}
            <p className="limitation">
              Bounded recipe workflow only. Advanced guide continuity and
              swept/lofted holes remain outside this local workflow.
            </p>
          </>
        )}
        {tab === "terrain" && (
          <>
            <div className="production-heading">
              <div>
                <span className="eyebrow">SITE OPERATIONS</span>
                <h3>Terrain & road profile</h3>
              </div>
              <span className="status-chip">
                {project.site?.terrainPoints.length ?? 0} POINTS
              </span>
            </div>
            <div className="production-grid">
              <article>
                <h4>Import terrain</h4>
                <div className="number-grid">
                  <label>
                    Format
                    <select
                      value={importDraft.format}
                      onChange={(event) =>
                        setImportDraft({
                          ...importDraft,
                          format: event.target
                            .value as typeof importDraft.format,
                        })
                      }
                    >
                      <option value="geojson">GeoJSON 3D</option>
                      <option value="esri-ascii-grid">ESRI ASCII Grid</option>
                      <option value="landxml">LandXML TIN</option>
                    </select>
                  </label>
                  <label>
                    Mode
                    <select
                      value={importDraft.mode}
                      onChange={(event) =>
                        setImportDraft({
                          ...importDraft,
                          mode: event.target.value as typeof importDraft.mode,
                        })
                      }
                    >
                      <option value="replace">Replace</option>
                      <option value="append">Append</option>
                    </select>
                  </label>
                </div>
                <label>
                  Source CRS
                  <input
                    value={importDraft.sourceCrs}
                    onChange={(event) =>
                      setImportDraft({
                        ...importDraft,
                        sourceCrs: event.target.value,
                      })
                    }
                  />
                </label>
                <label>
                  Source data
                  <textarea
                    aria-label="Terrain source data"
                    value={importDraft.text}
                    onChange={(event) =>
                      setImportDraft({
                        ...importDraft,
                        text: event.target.value,
                      })
                    }
                    placeholder="Paste bounded source text for preview"
                  />
                </label>
                <button
                  onClick={() => {
                    if (!project.site?.georeference) {
                      setMessage(
                        "Configure project georeferencing before terrain import.",
                      );
                      return;
                    }
                    previewTerrain({
                      kind: "import",
                      ...importDraft,
                      georeference: project.site.georeference,
                    });
                  }}
                >
                  Preview import
                </button>
              </article>
              <article>
                <h4>Binary raster DEM</h4>
                <p role="status" className="limitation">
                  {rasterStatus}
                </p>
                <label>
                  GeoTIFF / COG / IMG archive
                  <input
                    type="file"
                    accept=".tif,.tiff,.img"
                    onChange={async (event) => {
                      const file = event.target.files?.[0];
                      setRasterFile(file);
                      setRasterPreview(undefined);
                      setRasterHash(file ? await sha256File(file) : "");
                    }}
                  />
                </label>
                {rasterFile && (
                  <small>
                    {rasterFile.name} · {rasterFile.size.toLocaleString()} bytes
                    · SHA-256 {rasterHash || "computing…"}
                  </small>
                )}
                <div className="number-grid">
                  <label>
                    Format
                    <select
                      value={rasterConfig.format}
                      onChange={(event) =>
                        setRasterConfig({
                          ...rasterConfig,
                          format: event.target
                            .value as typeof rasterConfig.format,
                        })
                      }
                    >
                      <option>GeoTIFF</option>
                      <option>COG</option>
                      <option>IMG</option>
                    </select>
                  </label>
                  <label>
                    Mode
                    <select
                      value={rasterConfig.mode}
                      onChange={(event) =>
                        setRasterConfig({
                          ...rasterConfig,
                          mode: event.target.value as typeof rasterConfig.mode,
                        })
                      }
                    >
                      <option value="replace">Replace</option>
                      <option value="append">Append</option>
                    </select>
                  </label>
                  <label>
                    Band
                    <input
                      type="number"
                      min="1"
                      value={rasterConfig.band}
                      onChange={(event) =>
                        setRasterConfig({
                          ...rasterConfig,
                          band: Number(event.target.value),
                        })
                      }
                    />
                  </label>
                  <label>
                    Maximum points
                    <input
                      type="number"
                      min="3"
                      max="100000"
                      value={rasterConfig.maximumPoints}
                      onChange={(event) =>
                        setRasterConfig({
                          ...rasterConfig,
                          maximumPoints: Number(event.target.value),
                        })
                      }
                    />
                  </label>
                </div>
                <label>
                  Source CRS
                  <input
                    value={rasterConfig.sourceCrs}
                    onChange={(event) =>
                      setRasterConfig({
                        ...rasterConfig,
                        sourceCrs: event.target.value,
                      })
                    }
                  />
                </label>
                <label>
                  No-data override
                  <input
                    type="number"
                    value={rasterConfig.noData}
                    onChange={(event) =>
                      setRasterConfig({
                        ...rasterConfig,
                        noData: event.target.value,
                      })
                    }
                  />
                </label>
                <button
                  disabled={
                    !rasterFile || !runtimeBoundaries.rasterDemTransport
                  }
                  onClick={() => void previewRaster()}
                >
                  Preview raster import
                </button>
                {rasterPreview && (
                  <div className="review-tray">
                    <strong>Raster review</strong>
                    <span>
                      {rasterPreview.points.length} points ·{" "}
                      {rasterPreview.skippedNoData} no-data skipped ·{" "}
                      {rasterPreview.provenance.providerId}{" "}
                      {rasterPreview.provenance.version} ·{" "}
                      {rasterPreview.provenance.license}
                    </span>
                    <button className="primary-action" onClick={applyRaster}>
                      Apply raster
                    </button>
                    <button
                      onClick={() => {
                        rasterAbort.current?.abort();
                        setRasterPreview(undefined);
                      }}
                    >
                      Cancel
                    </button>
                  </div>
                )}
              </article>
              <article>
                <h4>Sculpt preview</h4>
                <label>
                  Operation
                  <select
                    value={terrainMode}
                    onChange={(event) =>
                      setTerrainMode(event.target.value as typeof terrainMode)
                    }
                  >
                    <option value="raise-lower">Raise / lower</option>
                    <option value="smooth">Smooth</option>
                    <option value="flatten">Flatten to elevation</option>
                  </select>
                </label>
                <div className="number-grid">
                  {(["x", "z", "radius", "amount"] as const).map((key) => (
                    <label key={key}>
                      {key}
                      <input
                        type="number"
                        value={brush[key]}
                        min={key === "radius" ? 0.1 : undefined}
                        onChange={(event) =>
                          setBrush({
                            ...brush,
                            [key]: Number(event.target.value),
                          })
                        }
                      />
                    </label>
                  ))}
                </div>
                <button className="primary-action" onClick={previewBrush}>
                  Preview sculpt
                </button>
              </article>
              <article>
                <h4>Road vertical profile</h4>
                <label>
                  Road
                  <select
                    value={roadId}
                    onChange={(event) => setRoadId(event.target.value)}
                  >
                    <option value="">Choose road</option>
                    {project.roads.map((road) => (
                      <option value={road.id} key={road.id}>
                        {road.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Station, elevation
                  <textarea
                    value={profileText}
                    onChange={(event) => setProfileText(event.target.value)}
                    placeholder="0, 12.5&#10;48, 13.1"
                  />
                </label>
                <button
                  onClick={() =>
                    previewTerrain({
                      kind: "road-profile",
                      roadId,
                      profile: parseProfile(),
                    })
                  }
                >
                  Validate profile
                </button>
              </article>
            </div>
            {terrainPreview && (
              <div className="review-tray">
                <strong>Preview ready</strong>
                <span>
                  {terrainPreview.diagnostics
                    .map(({ message }) => message)
                    .join(" · ")}
                </span>
                <button className="primary-action" onClick={applyTerrain}>
                  Apply atomically
                </button>
                <button
                  onClick={() => {
                    terrainController.current.cancel(terrainPreview.id);
                    setTerrainPreview(undefined);
                  }}
                >
                  Cancel
                </button>
              </div>
            )}
            {terrainCommit && (
              <button onClick={undoTerrain}>
                Undo verified terrain commit
              </button>
            )}
            <article>
              <h4>Adaptive remesh proposal</h4>
              <label>
                Maximum edge length
                <input
                  aria-label="Maximum remesh edge"
                  type="number"
                  min="0.001"
                  value={remeshEdge}
                  onChange={(event) =>
                    setRemeshEdge(Number(event.target.value))
                  }
                />
              </label>
              <button
                onClick={() => {
                  try {
                    setRemeshPreview(
                      previewAdaptiveTerrainRemesh(
                        project.updatedAt,
                        project.site?.terrainPoints ?? [],
                        remeshEdge,
                      ),
                    );
                    setMessage(
                      "Revision-bound adaptive remesh proposal ready for review.",
                    );
                  } catch (error) {
                    setMessage(String(error));
                  }
                }}
              >
                Preview adaptive remesh
              </button>
            </article>
            {remeshPreview && (
              <div className="review-tray">
                <strong>Adaptive remesh review</strong>
                <span>
                  {remeshPreview.addedPointIds.length} stable points proposed ·{" "}
                  {remeshPreview.provenance.algorithm}
                </span>
                <button
                  className="primary-action"
                  onClick={() => {
                    try {
                      const terrain = applyAdaptiveTerrainRemesh(
                        project.updatedAt,
                        project.site?.terrainPoints ?? [],
                        remeshPreview,
                      );
                      replaceProjectUndoable({
                        ...project,
                        site: { ...project.site!, terrainPoints: terrain },
                      });
                      setRemeshPreview(undefined);
                      setMessage(
                        "Reviewed adaptive remesh applied; editor undo is available.",
                      );
                    } catch (error) {
                      setMessage(String(error));
                    }
                  }}
                >
                  Apply adaptive remesh
                </button>
                <button onClick={() => setRemeshPreview(undefined)}>
                  Dismiss
                </button>
              </div>
            )}
            <p className="limitation">
              Local bounded point editing and deterministic midpoint adaptive
              remeshing only. No survey, drainage, pavement, or civil-design
              certification.
            </p>
          </>
        )}
        {tab === "documents" && (
          <>
            <div className="production-heading">
              <div>
                <span className="eyebrow">DRAWING CONTROL</span>
                <h3>Title block, schedules & annotations</h3>
              </div>
              <span className="status-chip">
                {project.sheets.length} SHEETS
              </span>
            </div>
            <div className="production-grid">
              <article>
                <h4>Active title block</h4>
                <label>
                  Project number
                  <input
                    value={draftProfile?.metadata.projectNumber ?? ""}
                    onChange={(event) =>
                      patchProfile({ projectNumber: event.target.value })
                    }
                  />
                </label>
                <label>
                  Client
                  <input
                    value={draftProfile?.metadata.client ?? ""}
                    onChange={(event) =>
                      patchProfile({ client: event.target.value })
                    }
                  />
                </label>
                <label>
                  Author
                  <input
                    value={draftProfile?.metadata.author ?? ""}
                    onChange={(event) =>
                      patchProfile({ author: event.target.value })
                    }
                  />
                </label>
                <label>
                  Template name
                  <input
                    value={draftProfile?.titleBlockTemplateName ?? ""}
                    onChange={(event) =>
                      draftProfile &&
                      setDocumentDraft((draft) => ({
                        ...draft,
                        publishing: {
                          ...draft.publishing,
                          profiles: draft.publishing.profiles.map((profile) =>
                            profile.id === draftProfile.id
                              ? {
                                  ...profile,
                                  titleBlockTemplateName: event.target.value,
                                }
                              : profile,
                          ),
                        },
                      }))
                    }
                  />
                </label>
                {draftProfile && (
                  <svg
                    className="title-block-canvas"
                    role="img"
                    aria-label="Graphical A3 title block preview"
                    viewBox={`0 0 ${draftProfile.paper.widthMm} ${draftProfile.paper.heightMm}`}
                    preserveAspectRatio="xMidYMid meet"
                  >
                    <rect
                      className="title-block-paper"
                      x="1"
                      y="1"
                      width={draftProfile.paper.widthMm - 2}
                      height={draftProfile.paper.heightMm - 2}
                    />
                    <foreignObject
                      x={draftProfile.paper.marginsMm.left}
                      y={draftProfile.paper.marginsMm.top}
                      width={Math.max(
                        1,
                        draftProfile.paper.widthMm -
                          draftProfile.paper.marginsMm.left -
                          draftProfile.paper.marginsMm.right,
                      )}
                      height={Math.max(
                        1,
                        draftProfile.paper.heightMm -
                          draftProfile.paper.marginsMm.top -
                          draftProfile.paper.marginsMm.bottom,
                      )}
                    >
                      <div className="title-block-preview-content">
                        <span>{project.name}</span>
                        <strong>
                          {draftProfile.metadata.projectNumber ||
                            "PROJECT NUMBER"}
                        </strong>
                        <small>
                          {draftProfile.metadata.client || "CLIENT"} ·{" "}
                          {draftProfile.metadata.author || "AUTHOR"}
                        </small>
                      </div>
                    </foreignObject>
                  </svg>
                )}
                <div className="number-grid">
                  {(["top", "right", "bottom", "left"] as const).map((side) => (
                    <label key={side}>
                      {side} margin
                      <input
                        type="number"
                        min="0"
                        max="40"
                        value={draftProfile?.paper.marginsMm[side] ?? 0}
                        onChange={(event) =>
                          draftProfile &&
                          setDocumentDraft((draft) => ({
                            ...draft,
                            publishing: {
                              ...draft.publishing,
                              profiles: draft.publishing.profiles.map(
                                (profile) =>
                                  profile.id === draftProfile.id
                                    ? {
                                        ...profile,
                                        paper: {
                                          ...profile.paper,
                                          marginsMm: {
                                            ...profile.paper.marginsMm,
                                            [side]: Number(event.target.value),
                                          },
                                        },
                                      }
                                    : profile,
                              ),
                            },
                          }))
                        }
                      />
                    </label>
                  ))}
                </div>
                <small>
                  {draftProfile?.titleBlockTemplateName} · A3 landscape ·
                  preview required
                </small>
              </article>
              <article>
                <h4>Schedule definition</h4>
                <label>
                  Sheet
                  <select
                    value={selectedSheetId}
                    onChange={(event) => setSelectedSheetId(event.target.value)}
                  >
                    {project.sheets.map((sheet) => (
                      <option key={sheet.id} value={sheet.id}>
                        {sheet.number} · {sheet.name}
                      </option>
                    ))}
                  </select>
                </label>
                {selectedSheet?.views
                  .filter(({ kind }) => kind === "schedule")
                  .map((view) => (
                    <div className="annotation-row" key={view.id}>
                      <input
                        aria-label={`${view.name} schedule name`}
                        value={view.name}
                        onChange={(event) =>
                          patchSelectedSheet({
                            views: selectedSheet.views.map((item) =>
                              item.id === view.id
                                ? { ...item, name: event.target.value }
                                : item,
                            ),
                          })
                        }
                      />
                      <select
                        aria-label={`${view.name} schedule scope`}
                        value={view.scheduleScope ?? "project"}
                        onChange={(event) =>
                          patchSelectedSheet({
                            views: selectedSheet.views.map((item) =>
                              item.id === view.id
                                ? {
                                    ...item,
                                    scheduleScope: event.target.value as
                                      "project" | "level",
                                  }
                                : item,
                            ),
                          })
                        }
                      >
                        <option value="project">Project</option>
                        <option value="level">Level</option>
                      </select>
                    </div>
                  ))}
                {selectedSheet && (
                  <button
                    onClick={() =>
                      patchSelectedSheet({
                        views: [
                          ...selectedSheet.views,
                          {
                            id: `schedule-${crypto.randomUUID()}`,
                            name: "Room schedule",
                            kind: "schedule",
                            levelId: project.activeLevelId,
                            scale: 100,
                            position: [20, 20],
                            size: [120, 80],
                            scheduleScope: "project",
                          },
                        ],
                      })
                    }
                  >
                    Add room schedule
                  </button>
                )}
                <small>
                  Schedule definitions generate bounded room quantity rows
                  during publishing.
                </small>
              </article>
              <article>
                <h4>View annotations</h4>
                {documentDraft.annotations.slice(0, 6).map((annotation) => (
                  <div className="annotation-row" key={annotation.id}>
                    <input
                      aria-label={`${annotation.name} annotation`}
                      value={annotation.text}
                      onChange={(event) =>
                        setDocumentDraft((draft) => ({
                          ...draft,
                          annotations: draft.annotations.map((item) =>
                            item.id === annotation.id
                              ? { ...item, text: event.target.value }
                              : item,
                          ),
                        }))
                      }
                    />
                    <input
                      aria-label={`${annotation.name} font size`}
                      type="number"
                      min="6"
                      max="72"
                      value={annotation.fontSize}
                      onChange={(event) =>
                        setDocumentDraft((draft) => ({
                          ...draft,
                          annotations: draft.annotations.map((item) =>
                            item.id === annotation.id
                              ? {
                                  ...item,
                                  fontSize: Number(event.target.value),
                                }
                              : item,
                          ),
                        }))
                      }
                    />
                  </div>
                ))}
                {!project.annotations.length && (
                  <p>
                    No model annotations yet. Place text in Plan view first.
                  </p>
                )}
                <small>
                  Room schedule rows are generated from modeled rooms; sheet
                  viewport controls remain in Sheet mode.
                </small>
              </article>
            </div>
            <div className="review-tray">
              <strong>Document changes</strong>
              <span>
                Draft is bound to project revision {documentDraft.baseRevision}
              </span>
              <button onClick={() => setDocumentReview(true)}>
                Preview document changes
              </button>
              {documentReview && (
                <button className="primary-action" onClick={applyDocumentDraft}>
                  Apply reviewed changes
                </button>
              )}
              <button
                onClick={() => {
                  setDocumentDraft({
                    baseRevision: project.updatedAt,
                    publishing: structuredClone(project.publishing),
                    annotations: structuredClone(project.annotations),
                    sheets: structuredClone(project.sheets),
                  });
                  setDocumentReview(false);
                }}
              >
                Discard draft
              </button>
            </div>
            <p className="limitation">
              Publishing remains browser-print or separately configured renderer
              output; no PDF/A or standards certification is implied.
            </p>
          </>
        )}
        {tab === "presentation" && (
          <>
            <div className="production-heading">
              <div>
                <span className="eyebrow">DEVICE-NEUTRAL INPUT</span>
                <h3>Walk / fly locomotion</h3>
              </div>
              <span className="status-chip">
                {locomotion.config.mode.toUpperCase()}
              </span>
            </div>
            <div className="locomotion-card">
              <div className="mode-switch">
                <button
                  className={locomotion.config.mode === "walk" ? "active" : ""}
                  onClick={() => setLocomotionMode("walk")}
                >
                  Walk
                </button>
                <button
                  className={locomotion.config.mode === "fly" ? "active" : ""}
                  onClick={() => setLocomotionMode("fly")}
                >
                  Fly
                </button>
              </div>
              <div className="movement-pad">
                <button
                  aria-keyshortcuts="W ArrowUp"
                  onClick={() => move({ moveZ: -1 })}
                >
                  Forward
                </button>
                <button
                  aria-keyshortcuts="A ArrowLeft"
                  onClick={() => move({ moveX: -1 })}
                >
                  Left
                </button>
                <button
                  aria-keyshortcuts="S ArrowDown"
                  onClick={() => move({ moveZ: 1 })}
                >
                  Back
                </button>
                <button
                  aria-keyshortcuts="D ArrowRight"
                  onClick={() => move({ moveX: 1 })}
                >
                  Right
                </button>
                {locomotion.config.mode === "fly" && (
                  <>
                    <button onClick={() => move({ moveY: 1 })}>Up</button>
                    <button onClick={() => move({ moveY: -1 })}>Down</button>
                  </>
                )}
              </div>
              <output aria-live="polite">
                X {locomotion.pose.position[0].toFixed(2)} · Y{" "}
                {locomotion.pose.position[1].toFixed(2)} · Z{" "}
                {locomotion.pose.position[2].toFixed(2)}
              </output>
            </div>
            <p className="limitation">
              This production preview does not replace orbit controls or
              directly drive the viewport camera. The separate viewport Walk/Fly
              controls provide live navigation; collision completeness and
              real-device qualification are not claimed.
            </p>
          </>
        )}
        {tab === "point-clouds" && (
          <>
            <div className="production-heading">
              <div>
                <span className="eyebrow">REVIEW-REQUIRED PROPOSALS</span>
                <h3>Registration & terrain extraction</h3>
              </div>
              <span className="status-chip">
                {project.pointCloudDatasets.length} DATASETS
              </span>
            </div>
            {project.pointCloudDatasets.map((dataset) => (
              <article className="dataset-card" key={dataset.id}>
                <div>
                  <strong>{dataset.name}</strong>
                  <small>
                    {dataset.pointCount.toLocaleString()} points ·{" "}
                    {dataset.format.toUpperCase()}
                  </small>
                </div>
                <label>
                  Terrain grid (m)
                  <input
                    type="number"
                    min="0.1"
                    value={gridSize}
                    onChange={(event) =>
                      setGridSize(Number(event.target.value))
                    }
                  />
                </label>
                <button
                  onClick={() => {
                    try {
                      const result = extractTerrainPoints(dataset, gridSize);
                      setTerrainDraft(result.points);
                      setMessage(
                        `Low-surface proposal ready · ${result.points.length} points · review before apply.`,
                      );
                    } catch (error) {
                      setMessage(String(error));
                    }
                  }}
                >
                  Preview low-surface draft
                </button>
                <button
                  disabled={project.pointCloudDatasets.length < 2}
                  onClick={() => {
                    const target = project.pointCloudDatasets.find(
                      ({ id }) => id !== dataset.id,
                    );
                    if (target)
                      try {
                        setRegistrationPreview(
                          previewSurveyRegistration(
                            project.updatedAt,
                            dataset,
                            target,
                          ),
                        );
                        setMessage(
                          "Survey-registration review proposal generated with explicit RMS and confidence gates.",
                        );
                      } catch (error) {
                        setMessage(String(error));
                      }
                  }}
                >
                  Preview survey registration
                </button>
                <button
                  onClick={() => {
                    try {
                      setSemanticPreview(previewPointCloudSemantics(dataset));
                      setMessage(
                        "Bounded local semantic proposal ready for review.",
                      );
                    } catch (error) {
                      setMessage(String(error));
                    }
                  }}
                >
                  Preview semantic classification
                </button>
              </article>
            ))}
            {terrainDraft && (
              <div className="review-tray">
                <strong>Segmentation proposal</strong>
                <span>
                  {terrainDraft.length.toLocaleString()} low-surface points
                  ready
                </span>
                <button
                  className="primary-action"
                  onClick={() => {
                    replaceProjectUndoable({
                      ...project,
                      site: { ...project.site!, terrainPoints: terrainDraft },
                    });
                    setTerrainDraft(undefined);
                    setMessage(
                      "Reviewed low-surface draft applied · editor undo is available.",
                    );
                  }}
                >
                  Apply terrain draft
                </button>
                <button onClick={() => setTerrainDraft(undefined)}>
                  Dismiss
                </button>
              </div>
            )}
            {semanticPreview && (
              <div className="review-tray">
                <strong>Semantic review proposal</strong>
                <span>
                  {semanticPreview.sampleCount} sampled points ·{" "}
                  {semanticPreview.segments.length} stable candidate segments
                </span>
                <button
                  className="primary-action"
                  onClick={() => {
                    try {
                      const dataset = project.pointCloudDatasets.find(
                        ({ id }) => id === semanticPreview.datasetId,
                      )!;
                      const updated = applyPointCloudSemanticPreview(
                        dataset,
                        semanticPreview,
                      );
                      replaceProjectUndoable({
                        ...project,
                        pointCloudDatasets: project.pointCloudDatasets.map(
                          (item) => (item.id === updated.id ? updated : item),
                        ),
                      });
                      setSemanticPreview(undefined);
                      setMessage(
                        "Reviewed semantic proposal persisted with provenance; editor undo is available.",
                      );
                    } catch (error) {
                      setMessage(String(error));
                    }
                  }}
                >
                  Apply reviewed semantics
                </button>
                <button onClick={() => setSemanticPreview(undefined)}>
                  Dismiss
                </button>
              </div>
            )}
            {registrationPreview && (
              <div className="review-tray">
                <strong>{registrationPreview.qualification.status}</strong>
                <span>
                  RMS{" "}
                  {(
                    registrationPreview.icp.rmsHistory[
                      registrationPreview.icp.rmsHistory.length - 1
                    ] ?? 0
                  ).toFixed(4)}{" "}
                  · {(registrationPreview.icp.confidence * 100).toFixed(0)}%
                  confidence ·{" "}
                  {registrationPreview.qualification.reasons.join(" · ") ||
                    "thresholds satisfied"}
                </span>
                <button
                  className="primary-action"
                  disabled={
                    registrationPreview.qualification.status !==
                    "review-required"
                  }
                  onClick={() => {
                    try {
                      const source = project.pointCloudDatasets.find(
                        ({ id }) => id === registrationPreview.sourceDatasetId,
                      )!;
                      const target = project.pointCloudDatasets.find(
                        ({ id }) => id === registrationPreview.targetDatasetId,
                      )!;
                      const updated = applySurveyRegistration(
                        project.updatedAt,
                        source,
                        target,
                        registrationPreview,
                      );
                      replaceProjectUndoable({
                        ...project,
                        pointCloudDatasets: project.pointCloudDatasets.map(
                          (item) => (item.id === updated.id ? updated : item),
                        ),
                      });
                      setRegistrationPreview(undefined);
                      setMessage(
                        "Reviewed registration applied with revision/provenance binding; editor undo is available.",
                      );
                    } catch (error) {
                      setMessage(String(error));
                    }
                  }}
                >
                  Apply registration
                </button>
                <button onClick={() => setRegistrationPreview(undefined)}>
                  Dismiss
                </button>
              </div>
            )}
            <p className="limitation">
              Semantic labels are deterministic local review candidates, not
              measured accuracy claims. Registration remains review assistance,
              not survey-grade qualification.
            </p>
          </>
        )}
        {tab === "skp" && (
          <>
            <div className="production-heading">
              <div>
                <span className="eyebrow">LICENSED RUNTIME BOUNDARY</span>
                <h3>SKP import / export review</h3>
              </div>
              <span className="status-chip">
                {runtimeBoundaries.skpTransport
                  ? "RUNTIME INJECTED"
                  : "UNAVAILABLE"}
              </span>
            </div>
            <article>
              <label>
                Operation
                <select
                  aria-label="SKP operation"
                  value={skpOperation}
                  onChange={(event) => {
                    setSkpOperation(event.target.value as "import" | "export");
                    setSkpReview(undefined);
                  }}
                >
                  <option value="import">Import</option>
                  <option value="export">Export</option>
                </select>
              </label>
              <label>
                Local SKP path
                <input
                  aria-label="Local SKP path"
                  value={skpPath}
                  onChange={(event) => {
                    setSkpPath(event.target.value);
                    setSkpReview(undefined);
                  }}
                />
              </label>
              <label>
                Source SHA-256
                <input
                  aria-label="SKP source SHA-256"
                  value={skpHash}
                  onChange={(event) => {
                    setSkpHash(event.target.value.trim());
                    setSkpReview(undefined);
                  }}
                />
              </label>
              <div className="action-row">
                <button
                  className="primary-action"
                  disabled={!runtimeBoundaries.skpTransport}
                  onClick={() => void reviewSkp()}
                >
                  Review adapter manifest
                </button>
                <button
                  disabled={!skpAbort.current}
                  onClick={() => skpAbort.current?.abort()}
                >
                  Cancel SKP job
                </button>
              </div>
            </article>
            {skpReview && (
              <div className="review-tray">
                <strong>
                  {skpReview.operation.toUpperCase()} · SKP{" "}
                  {skpReview.skpVersion}
                </strong>
                <span>
                  {skpReview.scene.roots.length} roots ·{" "}
                  {skpReview.scene.tags.length} tags ·{" "}
                  {skpReview.scene.pages.length} scenes ·{" "}
                  {skpReview.diagnostics.length} diagnostics ·{" "}
                  {skpReview.provenance.providerId}@
                  {skpReview.provenance.adapterVersion}
                </span>
                {skpReview.operation === "import" && (
                  <button
                    className="primary-action"
                    onClick={() => {
                      replaceProjectUndoable({
                        ...project,
                        skpScene: {
                          ...skpReview.scene,
                          provenance: {
                            protocol: skpReview.protocol,
                            providerId: skpReview.provenance.providerId,
                            adapterVersion: skpReview.provenance.adapterVersion,
                            skpVersion: skpReview.skpVersion,
                            sourceSha256: skpReview.input.sha256,
                            outputSha256: skpReview.output.sha256,
                            importedAt: skpReview.provenance.completedAt,
                          },
                        },
                      });
                      setSkpReview(undefined);
                      setMessage(
                        "Reviewed SKP scene semantics applied atomically; editor undo is available.",
                      );
                    }}
                  >
                    Apply reviewed SKP import
                  </button>
                )}
                <button onClick={() => setSkpReview(undefined)}>Dismiss</button>
              </div>
            )}
            <article>
              <h4>
                Compatibility profile v
                {SKP_QUALIFICATION_PROFILE.profileVersion}
              </h4>
              <p>{SKP_QUALIFICATION_PROFILE.requiredFeatures.join(" · ")}</p>
            </article>
            <p className="limitation">
              No SKP parser, proprietary SDK, license, SketchUp plugin host,
              Dynamic Components behavior, or compatibility certification is
              bundled. Exact SKP/plugin compatibility requires a separately
              licensed adapter and user-supplied fixture qualification.
            </p>
          </>
        )}
        {tab === "extensions" && (
          <>
            <div className="production-heading">
              <div>
                <span className="eyebrow">LOCAL SANDBOX REVIEW</span>
                <h3>Permissions & lifecycle</h3>
              </div>
              <span className={`status-chip ${extensionStatus}`}>
                {extensionStatus.toUpperCase()}
              </span>
            </div>
            <article>
              <h4>Local review tools</h4>
              <p>
                Unsigned development manifest preview · no package installed
              </p>
              <div className="permission-list">
                {EXTENSION_PERMISSIONS.map((permission) => (
                  <label key={permission}>
                    <input
                      type="checkbox"
                      checked={permissions.includes(permission)}
                      disabled={extensionStatus === "running"}
                      onChange={() => togglePermission(permission)}
                    />
                    <span>{permission}</span>
                  </label>
                ))}
              </div>
              <div className="action-row">
                <button
                  className="primary-action"
                  disabled={extensionStatus === "running"}
                  onClick={startExtension}
                >
                  Validate & start
                </button>
                <button
                  disabled={extensionStatus === "stopped"}
                  onClick={() => {
                    setExtensionStatus("stopped");
                    setMessage(
                      "Local extension session stopped. No worker process was created by this preview.",
                    );
                  }}
                >
                  Stop
                </button>
              </div>
            </article>
            <article>
              <h4>Verified package install / update</h4>
              <p role="status" className="limitation">
                {extensionPackageStatus}
              </p>
              <label>
                Signed catalog JSON
                <textarea
                  value={extensionCatalogText}
                  onChange={(event) => {
                    setExtensionCatalogText(event.target.value);
                    setExtensionPlan(undefined);
                  }}
                />
              </label>
              <label>
                Package archive
                <input
                  type="file"
                  onChange={(event) => {
                    setExtensionArchive(event.target.files?.[0]);
                    setExtensionPlan(undefined);
                  }}
                />
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={permissionApproved}
                  onChange={(event) =>
                    setPermissionApproved(event.target.checked)
                  }
                />
                Approve reviewed permission changes
              </label>
              <button
                disabled={
                  !extensionArchive ||
                  !runtimeBoundaries.extensionArchiveDecoder ||
                  !runtimeBoundaries.extensionTrustStore
                }
                onClick={() => void reviewExtensionPackage()}
              >
                Verify & review change plan
              </button>
              {extensionPlan && extensionEntry && (
                <div className="review-tray">
                  <strong>
                    {extensionPlan.compatible ? "Compatible" : "Incompatible"}
                  </strong>
                  <span>
                    {extensionPlan.operations
                      .map(
                        (operation) =>
                          `${operation.action} ${operation.extensionId} ${operation.fromVersion ?? ""} → ${operation.toVersion ?? "removed"}`,
                      )
                      .join(" · ")}{" "}
                    · added permissions:{" "}
                    {extensionPlan.permissionReview.added.join(", ") || "none"}
                  </span>
                  <button
                    className="primary-action"
                    disabled={
                      !extensionPlan.compatible ||
                      (extensionPlan.requiresPermissionApproval &&
                        !permissionApproved)
                    }
                    onClick={() => {
                      try {
                        extensionRegistry.current.apply(
                          extensionPlan,
                          extensionEntry,
                          { permissionApproved, at: new Date().toISOString() },
                        );
                        setExtensionPlan(undefined);
                        setMessage(
                          "Extension registry updated atomically; one-step rollback is available.",
                        );
                      } catch (error) {
                        setMessage(String(error));
                      }
                    }}
                  >
                    Apply plan
                  </button>
                  <button onClick={() => setExtensionPlan(undefined)}>
                    Cancel
                  </button>
                </div>
              )}
              <p>
                Installed:{" "}
                {extensionRegistry.current
                  .list()
                  .map(
                    ({ extensionId, version }) => `${extensionId}@${version}`,
                  )
                  .join(", ") || "none"}
              </p>
              <button
                disabled={!extensionRegistry.current.rollbackMetadata()}
                onClick={() => {
                  try {
                    extensionRegistry.current.rollback(
                      new Date().toISOString(),
                    );
                    setMessage("Extension registry rolled back atomically.");
                  } catch (error) {
                    setMessage(String(error));
                  }
                }}
              >
                Rollback last registry change
              </button>
            </article>
            <p className="limitation">
              Local verified packages only. Hosted marketplace, signing-key
              custody, broad compatibility qualification, and external audit are
              not provided.
            </p>
          </>
        )}
        {tab === "openbim" && (
          <OpenBimWorkspace
            project={project}
            replaceProjectUndoable={replaceProjectUndoable}
          />
        )}
        {tab === "readiness" && (
          <ReleaseReadinessPanel
            projectId={project.id}
            projectRevision={project.updatedAt}
          />
        )}
        {tab === "compliance" && (
          <>
            <div className="production-heading">
              <div>
                <span className="eyebrow">REVISION-BOUND EVIDENCE</span>
                <h3>Compliance screening</h3>
              </div>
              <span className="status-chip">
                {currentCompliance?.stale
                  ? "STALE"
                  : currentCompliance
                    ? "CURRENT"
                    : "NOT RUN"}
              </span>
            </div>
            <div className="production-grid">
              <article>
                <h4>Rule-pack source</h4>
                <label>
                  Rule-pack JSON
                  <textarea
                    value={rulePackText}
                    onChange={(event) => setRulePackText(event.target.value)}
                  />
                </label>
                <button
                  onClick={() => {
                    try {
                      const parsed = parseComplianceRulePackJson(rulePackText);
                      setRulePack(parsed);
                      setComplianceEvaluation(undefined);
                      setMessage(
                        `Loaded ${parsed.name} · ${parsed.rules.length} rules · ${parsed.sources.length} sources.`,
                      );
                    } catch (error) {
                      setMessage(
                        error instanceof Error
                          ? error.message
                          : "Rule-pack import failed",
                      );
                    }
                  }}
                >
                  Import & validate JSON
                </button>
                <button
                  onClick={() =>
                    downloadJson(
                      `${rulePack.id}.json`,
                      exportComplianceRulePackJson(rulePack),
                    )
                  }
                >
                  Download rule pack
                </button>
                <p>
                  {rulePack.profileKind} · {rulePack.jurisdiction.country} ·
                  edition {rulePack.edition}
                </p>
                <small>
                  {rulePack.provenance.publisher} ·{" "}
                  {rulePack.provenance.license.name} ·{" "}
                  {rulePack.provenance.sourceUri}
                </small>
              </article>
              <article>
                <h4>Evaluate & export evidence</h4>
                <button
                  className="primary-action"
                  onClick={() => {
                    try {
                      setComplianceEvaluation(
                        evaluateCompliance(project, rulePack),
                      );
                      setMessage(
                        "Compliance evidence generated for the current model revision.",
                      );
                    } catch (error) {
                      setMessage(String(error));
                    }
                  }}
                >
                  Run screening
                </button>
                {currentCompliance && (
                  <>
                    <div className="summary-grid">
                      {Object.entries(currentCompliance.summary).map(
                        ([status, count]) => (
                          <span key={status}>
                            <strong>{count}</strong> {status}
                          </span>
                        ),
                      )}
                    </div>
                    <p>
                      Model revision {currentCompliance.model.revision} ·{" "}
                      {currentCompliance.results.length}/
                      {currentCompliance.totalBeforeLimit} results
                      {currentCompliance.truncated ? " (truncated)" : ""}
                    </p>
                    <button
                      onClick={() =>
                        downloadJson(
                          `compliance-${project.id}.json`,
                          exportComplianceEvaluationJson(currentCompliance),
                        )
                      }
                    >
                      Download evidence JSON
                    </button>
                  </>
                )}
              </article>
            </div>
            {currentCompliance && (
              <article>
                <h4>Results, evidence & assumptions</h4>
                {currentCompliance.results.map((result) => (
                  <details key={result.id}>
                    <summary>
                      {result.status.toUpperCase()} · {result.ruleId} ·{" "}
                      {result.explanation}
                    </summary>
                    <p>
                      Evidence {result.evidence.id}:{" "}
                      {result.evidence.measuredValue ?? "unavailable"} /
                      required {result.evidence.requiredValue}{" "}
                      {result.evidence.unit}
                    </p>
                    <p>
                      Entities:{" "}
                      {result.evidence.entityIds.join(", ") || "project-level"}
                    </p>
                    <p>
                      Sources:{" "}
                      {result.sourceCitationIds
                        .map(
                          (id) =>
                            rulePack.sources.find((source) => source.id === id)
                              ?.title ?? id,
                        )
                        .join(", ")}
                    </p>
                    <p>
                      Assumptions:{" "}
                      {result.assumptions.join(" · ") || "none recorded"}
                    </p>
                  </details>
                ))}
              </article>
            )}
            <p className="limitation">
              {currentCompliance?.disclaimer ??
                "Early-design screening only; professional review remains required."}
            </p>
          </>
        )}
      </div>
      <footer role="status" aria-live="polite">
        {message}
      </footer>
    </section>
  );
}
