import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { open, save } from "@tauri-apps/plugin-dialog";
import {
  Box,
  BrickWall,
  ChevronDown,
  CircleHelp,
  Cloud,
  Command,
  Download,
  Upload,
  Eye,
  FileText,
  ScanLine,
  TextCursorInput,
  Layers3,
  Maximize2,
  Plus,
  Footprints,
  MousePointer2,
  Ruler,
  Save,
  Settings2,
  Sparkles,
  SquareStack,
  Sun,
  Undo2,
  Redo2,
  Copy,
  RotateCw,
  Scaling,
  Trash2,
  Home,
  Warehouse,
  WandSparkles,
} from "lucide-react";
import "./App.css";
import { useEditorStore } from "./store";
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
  EditorTool,
  GridAxis,
  HostedOpening,
  Project,
  Roof,
  Room,
  SectionCallout,
  Slab,
  Stair,
  TextAnnotation,
  Wall,
} from "./model";
import {
  createBooleanSolid,
  createEmptyProject,
  normalizeProject,
} from "./model";
import { evaluateGeometry } from "./geometry-client";
import type { ViewMode } from "./Viewport";
import { ExplorePanel } from "./ExplorePanel";
import { createExploreStops } from "./explore";
import { MATERIAL_CATALOG } from "./materials";
import {
  createRenderScene,
  createRenderSessionId,
  type RenderQuality,
} from "./render-scene";
import { createAiProjectContext, describeAiContext } from "./ai-context";
import { analyzeProposal } from "./ai-proposal";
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
  { id: "wall", label: "Wall", icon: BrickWall, key: "W" },
  { id: "slab", label: "Slab", icon: Box, key: "S" },
  { id: "roof", label: "Roof", icon: Warehouse, key: "R" },
  { id: "stair", label: "Stair", icon: Footprints, key: "T" },
  { id: "door", label: "Door", icon: SquareStack, key: "D" },
  { id: "window", label: "Window", icon: Maximize2, key: "N" },
  { id: "grid", label: "Grid", icon: Ruler, key: "G" },
  { id: "column", label: "Column", icon: SquareStack, key: "K" },
  { id: "beam", label: "Beam", icon: BrickWall, key: "B" },
  { id: "line", label: "Line / Face", icon: ScanLine, key: "L" },
  { id: "rectangle", label: "Rectangle", icon: Box, key: "Q" },
  { id: "cutOpening", label: "Cut opening", icon: SquareStack, key: "H" },
  {
    id: "polygonOpening",
    label: "Polygon opening",
    icon: ScanLine,
    key: "J",
  },
  { id: "pushPull", label: "Push / Pull", icon: Layers3, key: "P" },
  { id: "profileEdit", label: "Edit profile", icon: ScanLine, key: "E" },
  { id: "rotate", label: "Rotate component", icon: RotateCw, key: "O" },
  { id: "scale", label: "Scale component", icon: Scaling, key: "X" },
  { id: "dimension", label: "Dimension", icon: Ruler, key: "M" },
  { id: "text", label: "Text", icon: TextCursorInput, key: "A" },
  { id: "section", label: "Section callout", icon: ScanLine, key: "C" },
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
    setActiveLevel,
    createLevel,
    duplicateLevel,
    updateLevel,
    deleteLevel,
    updateEntity,
    updateSheet,
    addSheetView,
    deleteSelection,
    duplicateSelection,
    moveSelection,
    createComponentFromSelection,
    explodeComponentInstance,
    transformComponentInstances,
    commitBooleanResult,
    applyTransaction,
    selectAll,
    undo,
    redo,
  } = useEditorStore();
  const [operation, setOperation] = useState<{
    tone: "idle" | "busy" | "success" | "error";
    message: string;
  }>({ tone: "idle", message: "Model healthy" });
  const [viewMode, setViewMode] = useState<ViewMode>("perspective");
  const [showSheet, setShowSheet] = useState(false);
  const [sectionX, setSectionX] = useState(0);
  const [fitToken, setFitToken] = useState(0);
  const [explore, setExplore] = useState(false);
  const [exploreStopId, setExploreStopId] = useState("arrival");
  const [exploreCameraToken, setExploreCameraToken] = useState(0);
  const [touring, setTouring] = useState(false);
  const [showRoofs, setShowRoofs] = useState(true);
  const [isolateExploreLevel, setIsolateExploreLevel] = useState(false);
  const [projectPath, setProjectPath] = useState<string | null>(null);
  const [savedRevision, setSavedRevision] = useState(project.updatedAt);
  const [startupComplete, setStartupComplete] = useState(false);
  const [rendererAvailable, setRendererAvailable] = useState(false);
  const [rendererMessage, setRendererMessage] = useState("Checking renderer…");
  const [bimAvailable, setBimAvailable] = useState(false);
  const [bimMessage, setBimMessage] = useState("Checking IFC exporter…");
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
    quality: RenderQuality;
  } | null>(null);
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
  const aiImpact = aiProposal ? analyzeProposal(project, aiProposal) : null;
  const aiContext = createAiProjectContext(
    project,
    aiSettings.contextScope,
    selectedIds,
    { mode: viewMode, sectionX, sheetOpen: showSheet },
  );
  const aiDisclosure = describeAiContext(aiContext);
  const aiAvailable =
    aiCapabilities?.providers.find(
      (provider) => provider.id === aiSettings.provider,
    )?.available ?? false;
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

  useEffect(() => {
    Promise.all([
      invoke<string | null>("load_project", { path: null }),
      invoke<string | null>("load_recovery"),
    ])
      .then(([saved, recovery]) => {
        const selected = recovery ?? saved;
        if (!selected) return;
        const restored = normalizeProject(JSON.parse(selected) as Project);
        replaceProject(restored);
        setSavedRevision(recovery ? "" : restored.updatedAt);
        setOperation({
          tone: recovery ? "success" : "idle",
          message: recovery
            ? "Recovered autosaved project · save to keep it"
            : "Project loaded",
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
    if (!startupComplete || !dirty) return;
    const timer = window.setTimeout(() => {
      invoke("autosave_project", {
        projectJson: JSON.stringify(project, null, 2),
      }).catch((error) =>
        setOperation({
          tone: "error",
          message: `Autosave failed · ${String(error)}`,
        }),
      );
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [dirty, project, startupComplete]);

  const saveProject = async (saveAs = false) => {
    let path = projectPath;
    if (saveAs || !path) {
      path = await save({
        title: "Save FORM/AI project",
        defaultPath: `${project.name}.formai.json`,
        filters: [
          { name: "FORM/AI project", extensions: ["formai.json", "json"] },
        ],
      });
      if (!path) return;
    }
    setOperation({ tone: "busy", message: "Saving project…" });
    try {
      const savedPath = await invoke<string>("save_project", {
        projectJson: JSON.stringify(project, null, 2),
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
      const contents = await invoke<string | null>("load_project", { path });
      if (!contents) return;
      const restored = normalizeProject(JSON.parse(contents) as Project);
      replaceProject(restored);
      setProjectPath(path);
      setSavedRevision(restored.updatedAt);
      await invoke("discard_recovery");
      setOperation({ tone: "success", message: `Opened · ${path}` });
    } catch (error) {
      setOperation({
        tone: "error",
        message: `Open failed · ${String(error)}`,
      });
    }
  };

  const newProject = async () => {
    const blank = createEmptyProject();
    replaceProject(blank);
    setProjectPath(null);
    setSavedRevision("");
    await invoke("discard_recovery").catch(() => undefined);
    setOperation({ tone: "idle", message: "New project" });
  };

  const importIfc = async () => {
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
      const imported = normalizeProject(JSON.parse(contents) as Project);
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
    let disposed = false;
    const unlisten = listen<{
      jobId: string;
      stage: string;
      progress: number;
      message: string;
      imagePath: string | null;
      sampleCount: number | null;
    }>("render-progress", ({ payload }) => {
      if (!disposed)
        setRenderProgress((current) =>
          current?.jobId === payload.jobId ? payload : current,
        );
    });
    return () => {
      disposed = true;
      void unlisten.then((dispose) => dispose());
    };
  }, []);

  useEffect(() => {
    invoke<{ available: boolean; message: string }>("render_capabilities")
      .then((capabilities) => {
        setRendererAvailable(capabilities.available);
        setRendererMessage(capabilities.message);
      })
      .catch((error) => setRendererMessage(String(error)));
    invoke<{ available: boolean; message: string }>("bim_capabilities")
      .then((capabilities) => {
        setBimAvailable(capabilities.available);
        setBimMessage(capabilities.message);
      })
      .catch((error) => setBimMessage(String(error)));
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

  const runOperation = async (
    label: string,
    command: "save_project" | "export_ifc" | "export_pdf",
  ) => {
    setOperation({ tone: "busy", message: `${label}…` });
    try {
      const path = await invoke<string>(command, {
        projectJson: JSON.stringify(project, null, 2),
      });
      setOperation({ tone: "success", message: `${label} complete · ${path}` });
    } catch (error) {
      setOperation({
        tone: "error",
        message: `${label} failed · ${String(error)}`,
      });
    }
  };
  const runBoolean = async (kind: "union" | "subtract" | "intersect") => {
    const operands = selectedIds.map((id) =>
      project.directSolids.find((solid) => solid.id === id),
    );
    if (
      operands.length !== 2 ||
      !operands[0] ||
      !operands[1] ||
      operands[0].levelId !== operands[1].levelId
    ) {
      setOperation({
        tone: "error",
        message: "Boolean operations require two same-level standalone solids",
      });
      return;
    }
    const hashes: [string, string] = [
      operands[0].geometry.recipeHash,
      operands[1].geometry.recipeHash,
    ];
    const result = createBooleanSolid(kind, operands[0], operands[1]);
    setOperation({ tone: "busy", message: `Evaluating ${kind}…` });
    try {
      const mesh = await evaluateGeometry(
        result.geometry.bodyId,
        result.geometry.recipeHash,
        result.geometry.recipe,
      );
      if (!commitBooleanResult(hashes, result)) {
        setOperation({
          tone: "error",
          message: `${kind} discarded because its operands changed`,
        });
        return;
      }
      setOperation({
        tone: "success",
        message: `${kind} complete · ${mesh.stats.triangles} triangles`,
      });
    } catch (error) {
      setOperation({
        tone: "error",
        message: `${kind} failed · ${String(error)}`,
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
  const requestAiProposal = async () => {
    if (!aiAvailable) {
      setOperation({ tone: "error", message: aiMessage });
      return;
    }
    if (aiSettings.contextScope === "selected" && selectedIds.length === 0) {
      setOperation({
        tone: "error",
        message: "Select at least one object for the selected-object AI scope",
      });
      return;
    }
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
        },
      });
      const proposal: ModelTransaction = parseAiModelTransaction(
        response,
        project.updatedAt,
      );
      setAiProposal({ ...proposal, source: "ai" });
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
  const confirmAiProposal = () => {
    if (!aiProposal) return;
    const result = applyTransaction(aiProposal);
    if (result.ok) setAiProposal(null);
    setOperation({
      tone: result.ok ? "success" : "error",
      message: result.ok
        ? "AI transaction committed · undo reverses the complete proposal"
        : `AI proposal rejected · ${result.error}`,
    });
  };
  const startRender = async (quality: RenderQuality) => {
    if (!rendererAvailable) {
      setOperation({ tone: "error", message: rendererMessage });
      return;
    }
    const jobId = createRenderSessionId();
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
      }>("render_scene", {
        sceneJson: JSON.stringify(
          await createRenderScene(project, quality, undefined, jobId),
        ),
      });
      setRenderResult({ ...result, quality });
      setOperation({
        tone: "success",
        message: `${quality === "final" ? "Final" : "Preview"} render complete · ${(result.elapsedMs / 1000).toFixed(1)}s`,
      });
    } catch (error) {
      const message = String(error);
      setOperation({
        tone: message.toLowerCase().includes("cancel") ? "idle" : "error",
        message: message.toLowerCase().includes("cancel")
          ? "Render cancelled"
          : `Render failed · ${message}`,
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
      if (explore) {
        if (event.key === "Escape") {
          setExplore(false);
          setTouring(false);
        }
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") {
        event.preventDefault();
        event.shiftKey ? redo() : undo();
      }
      if (
        event.target instanceof HTMLInputElement ||
        event.target instanceof HTMLSelectElement
      )
        return;
      const tool = tools.find(
        (item) => item.key.toLowerCase() === event.key.toLowerCase(),
      );
      if (tool) setTool(tool.id);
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
        deleteSelection();
      }
      if (
        selectedId &&
        ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)
      ) {
        event.preventDefault();
        const step = event.shiftKey ? 0.1 : 0.5;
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
        select(null);
        setTool("select");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    deleteSelection,
    duplicateSelection,
    explore,
    moveSelection,
    redo,
    select,
    selectedId,
    selectAll,
    setTool,
    undo,
  ]);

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
  const toolInstruction =
    activeTool === "door" || activeTool === "window"
      ? `Click a wall to host a ${activeTool}`
      : activeTool === "cutOpening"
        ? "Click a standalone solid top face, then draw a rectangular cut-through opening"
        : activeTool === "polygonOpening"
          ? "Click a standalone solid top face, add vertices, and close on the first point"
          : activeTool === "pushPull"
            ? "Drag a generic solid face vertically to extrude"
            : activeTool === "profileEdit"
              ? "Select a solid or component, then drag a vertex or edge · linked instances update together"
              : activeTool === "rotate" || activeTool === "scale"
                ? `Drag a component instance horizontally to ${activeTool}`
                : activeTool === "line"
                  ? "Click connected points and close on the first point to create a face"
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
            <Box size={17} strokeWidth={1.8} />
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
            title="Open project"
          >
            <span>{project.name}</span>
            <ChevronDown size={14} />
          </button>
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
          <button
            className="quiet-button"
            onClick={() => void newProject()}
            title="New project"
          >
            <Plus size={15} /> New
          </button>
          <button
            className="quiet-button"
            onClick={() => void saveProject()}
            title="Save (use project name to open)"
          >
            <Save size={15} /> Save
          </button>
          <button
            className="quiet-button"
            onClick={() => void saveProject(true)}
            title="Save As"
          >
            Save As
          </button>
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
              >
                <Sun size={15} /> Render <span>Preview</span>
              </button>
              <button
                className="render-final-button"
                onClick={() => void startRender("final")}
                title="1920 × 1080 final render"
              >
                Final
              </button>
            </>
          )}
          <button className="icon-button">
            <CircleHelp size={17} />
          </button>
        </div>
      </header>

      <section className="workspace">
        <aside className="tool-rail">
          <div className="tool-group">
            {tools.map(({ id, label, icon: Icon, key }) => (
              <button
                key={id}
                className={`tool-button ${activeTool === id ? "active" : ""}`}
                onClick={() => setTool(id)}
                title={`${label} (${key})`}
              >
                <Icon size={20} strokeWidth={1.7} />
                <span>{key}</span>
              </button>
            ))}
          </div>
          <div className="rail-separator" />
          <button className="tool-button" title="Materials">
            <Sparkles size={20} />
          </button>
          <div className="rail-spacer" />
          <button className="tool-button ai-tool" title="AI design assistant">
            <WandSparkles size={20} />
            <i />
          </button>
        </aside>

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
          <div className="panel-tabs">
            <button className="active">Scene</button>
            <button>Assets</button>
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
              <button onClick={() => duplicateLevel(project.activeLevelId)}>
                Duplicate
              </button>
              <button
                disabled={project.levels.length === 1}
                onClick={() => deleteLevel(project.activeLevelId)}
              >
                Delete
              </button>
            </div>
            {project.walls
              .filter((item) => item.levelId === project.activeLevelId)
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
              .filter((item) => item.levelId === project.activeLevelId)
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
              .filter((item) => item.levelId === project.activeLevelId)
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
              .filter((item) => item.levelId === project.activeLevelId)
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
              .filter((item) => item.levelId === project.activeLevelId)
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
              .filter((item) => item.levelId === project.activeLevelId)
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
              .filter((item) => item.levelId === project.activeLevelId)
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
              .filter((item) => item.levelId === project.activeLevelId)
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
              .filter((item) => item.levelId === project.activeLevelId)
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
              .filter((item) => item.levelId === project.activeLevelId)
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
              .filter((item) => item.levelId === project.activeLevelId)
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
              .filter((item) => item.levelId === project.activeLevelId)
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
              .filter((item) => item.levelId === project.activeLevelId)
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
              .filter((item) => item.levelId === project.activeLevelId)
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

        <section className="canvas-area">
          <div className="view-toolbar">
            <button
              className={
                !showSheet && !explore && viewMode === "perspective"
                  ? "active"
                  : ""
              }
              onClick={() => {
                setExplore(false);
                setTouring(false);
                setShowSheet(false);
                setViewMode("perspective");
              }}
            >
              <Box size={15} /> 3D
            </button>
            <button
              className={!showSheet && viewMode === "plan" ? "active" : ""}
              onClick={() => {
                setExplore(false);
                setTouring(false);
                setShowSheet(false);
                setViewMode("plan");
              }}
            >
              Plan
            </button>
            <button
              className={!showSheet && viewMode === "section" ? "active" : ""}
              onClick={() => {
                setExplore(false);
                setTouring(false);
                setShowSheet(false);
                setViewMode("section");
              }}
            >
              Section
            </button>
            <button
              className={showSheet ? "active" : ""}
              onClick={() => {
                setExplore(false);
                setTouring(false);
                setShowSheet(true);
              }}
            >
              <FileText size={15} /> Sheet
            </button>
            <button
              className={explore ? "active" : ""}
              onClick={() => {
                setShowSheet(false);
                setViewMode("perspective");
                setTool("select");
                select(null);
                setExplore(true);
                setExploreCameraToken((token) => token + 1);
              }}
            >
              <Eye size={15} /> Explore
            </button>
            <span />
            <button
              title="Fit view"
              onClick={() => setFitToken((value) => value + 1)}
            >
              <Maximize2 size={15} />
            </button>
          </div>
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
              updateSheet={updateSheet}
              addView={addSheetView}
            />
          ) : (
            <Suspense
              fallback={
                <div className="viewport-loading">Loading modeling engine…</div>
              }
            >
              <Viewport
                viewMode={viewMode}
                sectionX={sectionX}
                fitToken={fitToken}
                explore={explore}
                cameraView={exploreStop}
                cameraToken={exploreCameraToken}
                showRoofs={showRoofs}
                isolateActiveLevel={isolateExploreLevel}
              />
            </Suspense>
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
                setExplore(false);
                setTouring(false);
              }}
            />
          )}
          {!explore && (
            <div className="command-bar">
              <Command size={15} />
              <span>{activeTool} tool</span>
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
              {selectedIds.length === 2 &&
                selectedIds.every((id) =>
                  project.directSolids.some((item) => item.id === id),
                ) && (
                  <>
                    <button onClick={() => void runBoolean("union")}>
                      Union
                    </button>
                    <button onClick={() => void runBoolean("subtract")}>
                      Subtract
                    </button>
                    <button onClick={() => void runBoolean("intersect")}>
                      Intersect
                    </button>
                  </>
                )}
              {selectedId && (
                <>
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
                  <button onClick={deleteSelection} title="Delete">
                    <Trash2 size={13} />
                  </button>
                </>
              )}
              <kbd>ESC</kbd>
            </div>
          )}
        </section>

        <aside className="properties-panel panel">
          <div className="panel-heading">
            <div>
              <span className="eyebrow">Inspector</span>
              <h2>{selectedEntity?.name ?? "No selection"}</h2>
            </div>
            <button className="mini-button">
              <Settings2 size={15} />
            </button>
          </div>
          {selectedEntity ? (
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
                        (selectedEntity as ComponentInstance).definitionId,
                    )
                  : undefined
              }
            />
          ) : (
            <div className="empty-inspector">
              <div className="selection-glyph">
                <MousePointer2 size={22} />
              </div>
              <strong>Select an element</strong>
              <p>
                Choose an architectural element to inspect its geometry and BIM
                properties.
              </p>
            </div>
          )}
          <div className="level-editor">
            <strong>Active level</strong>
            <input
              value={project.level.name}
              onChange={(event) =>
                updateLevel(project.activeLevelId, { name: event.target.value })
              }
            />
            <div className="unit-input">
              <input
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
            disclosure={aiDisclosure}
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
            onDiscardProposal={() => setAiProposal(null)}
          />{" "}
        </aside>
      </section>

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
      {renderResult && (
        <div className="render-result" role="dialog" aria-label="Render result">
          <div className="render-result-header">
            <div>
              <strong>{renderResult.quality} render</strong>
              <span>
                {(renderResult.elapsedMs / 1000).toFixed(1)}s ·{" "}
                {renderResult.renderer} · {renderResult.preset} ·{" "}
                {renderResult.aovs.join(", ")} · {renderResult.jobId}
              </span>
            </div>
            <button onClick={() => setRenderResult(null)}>Close</button>
          </div>
          <img
            src={convertFileSrc(renderResult.outputPath)}
            alt={`${renderResult.quality} architectural render`}
          />
          <small title={renderResult.jobPath}>{renderResult.outputPath}</small>
        </div>
      )}
      <footer className="status-bar">
        <div title={operation.message}>
          <span className={`status-dot ${operation.tone}`} />{" "}
          {operation.message}
        </div>
        <div>
          <span>Grid 0.5m</span>
          <span>Metric</span>
          <span>WebGL</span>
          <button>
            <Cloud size={13} /> Offline
          </button>
          <button onClick={() => runOperation("PDF export", "export_pdf")}>
            <FileText size={13} /> PDF export
          </button>
          <button
            disabled={!bimAvailable}
            title={bimMessage}
            onClick={() => void importIfc()}
          >
            <Upload size={13} /> IFC import
          </button>
          <button
            disabled={!bimAvailable}
            title={bimMessage}
            onClick={() => runOperation("IFC export", "export_ifc")}
          >
            <Download size={13} /> IFC export
          </button>
        </div>
      </footer>
    </main>
  );
}

function QuantitySchedule({ project }: { project: Project }) {
  const rows = createQuantitySchedule(project);
  return (
    <div className="quantity-schedule">
      <div className="quantity-heading">
        <strong>Quantity takeoff</strong>
        <span>{rows.length} grouped items</span>
      </div>
      <div className="quantity-table">
        <div className="quantity-row quantity-header">
          <span>Level / category</span>
          <span>Qty</span>
          <span>Length</span>
          <span>Area</span>
          <span>Volume</span>
          <span>Mass</span>
        </div>
        {rows.map((row) => (
          <div
            className="quantity-row"
            key={`${row.levelId}-${row.category}-${row.material ?? "none"}`}
          >
            <span>
              <strong>{row.levelName}</strong>
              {row.category}
              {row.material ? ` · ${row.material}` : ""}
            </span>
            <span>{row.count}</span>
            <span>{row.lengthM.toFixed(2)} m</span>
            <span>{row.areaM2.toFixed(2)} m²</span>
            <span>{row.volumeM3.toFixed(2)} m³</span>
            <span>{row.massKg.toFixed(0)} kg</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function SheetWorkspace({
  project,
  updateSheet,
  addView,
}: {
  project: Project;
  updateSheet: (
    id: string,
    patch: Partial<
      Pick<Project["sheets"][number], "name" | "number" | "revision">
    >,
  ) => void;
  addView: (sheetId: string, kind: "plan" | "section") => void;
}) {
  const sheet = project.sheets[0];
  return (
    <div className="sheet-workspace">
      <div className="sheet-controls">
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
        <button onClick={() => addView(sheet.id, "plan")}>+ Plan</button>
        <button onClick={() => addView(sheet.id, "section")}>+ Section</button>
      </div>
      <div className="drawing-sheet">
        {sheet.views.map((view) => {
          const walls = project.walls.filter(
            (item) => item.levelId === view.levelId,
          );
          const xs = walls.flatMap((wall) => [wall.start[0], wall.end[0]]);
          const zs = walls.flatMap((wall) => [wall.start[2], wall.end[2]]);
          const minX = Math.min(...xs, -5);
          const maxX = Math.max(...xs, 5);
          const minZ = Math.min(...zs, -5);
          const maxZ = Math.max(...zs, 5);
          return (
            <div
              key={view.id}
              className="sheet-view"
              style={{
                left: `${(view.position[0] / 420) * 100}%`,
                top: `${(view.position[1] / 297) * 100}%`,
                width: `${(view.size[0] / 420) * 100}%`,
                height: `${(view.size[1] / 297) * 100}%`,
              }}
            >
              <strong>{view.name}</strong>
              <svg
                viewBox={`${minX - 1} ${minZ - 1} ${maxX - minX + 2} ${maxZ - minZ + 2}`}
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
                {project.beams
                  .filter((item) => item.levelId === view.levelId)
                  .map((beam) => (
                    <line
                      key={beam.id}
                      x1={beam.start[0]}
                      y1={beam.start[2]}
                      x2={beam.end[0]}
                      y2={beam.end[2]}
                      strokeWidth={beam.width}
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
              <small>1:{view.scale}</small>
            </div>
          );
        })}
        <div className="title-block">
          <div>
            <strong>{project.name}</strong>
            <span>{sheet.name}</span>
          </div>
          <div>
            <strong>{sheet.number}</strong>
            <span>REV {sheet.revision}</span>
          </div>
        </div>
      </div>
      <QuantitySchedule project={project} />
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
  return (
    <button
      className={`tree-row object ${selectedIds.includes(id) ? "selected" : ""}`}
      onClick={(event) =>
        onSelect(id, event.ctrlKey || event.metaKey || event.shiftKey)
      }
    >
      {icon}
      <span>{name}</span>
      <small>{detail}</small>
    </button>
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
              {Object.values(MATERIAL_CATALOG).map((material) => (
                <option key={material.id} value={material.id}>
                  {material.label}
                </option>
              ))}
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
