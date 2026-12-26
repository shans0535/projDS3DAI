import { SolidEditor } from "./SolidEditor";
import { gpuValidator, softwareRenderer } from "./gpu-validation";
import { liveViewportCamera } from "./live-camera";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { GTAOPass } from "three/examples/jsm/postprocessing/GTAOPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { WallEditor } from "./WallEditor";
import { useEditorStore } from "./store";
import {
  circleProfile,
  normalizeCompoundProfile,
  snapPoint,
  solidProfileSnapPoints,
  type SnapMode,
  type DraftAxis,
} from "./geometry";
import { CanvasTools } from "./CanvasTools";
import { insideSession, reachable } from "./component-session";
import { groupChain, hiddenIds, renameGroup, unitOf } from "./organise";
import {
  elementIdOf,
  guidePoints,
  snapToGuides,
  snapToScene,
} from "./scene-snap";
import { activeCuts, isCutAway, type SectionPlane } from "./section-planes";
import { SectionCutsPanel } from "./SectionPlaneTool";
import { cutSegments } from "./solid-faces";
import { isCanvasTool, isFaceShape, TOOL_HINTS } from "./tool-hints";
import type { ToolContext } from "./tool-kit";
import { evaluatedGeometryCache } from "./evaluated-geometry";
import {
  GeometryEngineMissingError,
  isGeometryEngineAbsent,
  isGeometryRuntimeUnavailable,
} from "./geometry-client";
import type { Vec3, VisualizationLight } from "./model";
import { createArchitecturalAssemblies } from "./architectural-assemblies";
import { createPresentationContext } from "./presentation-context";
import {
  browserPlaybackClock,
  CameraPlaybackController,
  detectWebmMime,
  recordCanvasWebm,
  type AnimationCommand,
  type AnimationEvent,
} from "./camera-animation-playback";
import { createLabelSprite, createRoadMesh } from "./viewport-scene-builders";
import {
  addBaseFramingMargin,
  applyMeterScaledUvs,
  clearAndDispose,
  disposeObjectResources,
  fitOrthographicCameraToBox,
  fitPerspectiveCameraToBox,
  extrusionGeometry,
  geometryFromOcct,
  materialFor,
  createModelMaterials,
  normalizeWheelDelta,
  snapToleranceForCamera,
  zoomCameraFromWheel,
} from "./viewport-helpers";
import { visualAssetLibrary } from "./visual-assets";
import { resolveComponentInstance } from "./component-formulas";
import { parseTypedMeasurement } from "./snapping";
import {
  applyLookDelta,
  createLocomotionState,
  neutralLocomotionInput,
  stepLocomotion,
} from "./locomotion";
import { createWalkNavigationHooks } from "./walk-navigation";
import {
  browserXrAdapter,
  detectXrCapabilities,
  XrController,
  type XrCapabilities,
  type XrMode,
} from "./xr";
import {
  entourageAsset,
  entourageLod,
  entourageUrl,
  type EntourageLod,
} from "./entourage-assets";

export type ViewMode = "perspective" | "plan" | "section";
export type CameraView = {
  position: Vec3;
  target: Vec3;
  label: string;
};

const colorFromTemperature = (kelvin: number) => {
  const temperature = Math.max(1000, Math.min(20000, kelvin)) / 100;
  const red =
    temperature <= 66
      ? 255
      : 329.698727446 * (temperature - 60) ** -0.1332047592;
  const green =
    temperature <= 66
      ? 99.4708025861 * Math.log(temperature) - 161.1195681661
      : 288.1221695283 * (temperature - 60) ** -0.0755148492;
  const blue =
    temperature >= 66
      ? 255
      : temperature <= 19
        ? 0
        : 138.5177312231 * Math.log(temperature - 10) - 305.044792731;
  return new THREE.Color().setRGB(
    Math.max(0, Math.min(255, red)) / 255,
    Math.max(0, Math.min(255, green)) / 255,
    Math.max(0, Math.min(255, blue)) / 255,
    THREE.SRGBColorSpace,
  );
};

export const authoredShadowBudget = (maxTextureUnits: number) =>
  maxTextureUnits >= 24 ? 4 : maxTextureUnits >= 20 ? 2 : 0;

const freezeOrbitInertia = (controls: OrbitControls) => {
  const orbit = controls as OrbitControls & {
    _sphericalDelta?: THREE.Spherical;
    _panOffset?: THREE.Vector3;
    _scale?: number;
  };
  orbit._sphericalDelta?.set(0, 0, 0);
  orbit._panOffset?.set(0, 0, 0);
  if (orbit._scale !== undefined) orbit._scale = 1;
};

const viewportLight = (
  source: VisualizationLight,
  castShadow = source.castShadow,
): THREE.Light => {
  const color = colorFromTemperature(source.colorTemperature);
  if (source.kind === "point") {
    const light = new THREE.PointLight(color, 1, 0, 2);
    light.power = source.luminousPower;
    light.position.set(...source.position);
    light.castShadow = castShadow;
    return light;
  }
  if (source.kind === "spot") {
    const light = new THREE.SpotLight(
      color,
      1,
      0,
      source.coneAngle / 2,
      source.coneBlend,
      2,
    );
    light.power = source.luminousPower;
    light.position.set(...source.position);
    light.target.position.set(...source.target);
    light.castShadow = castShadow;
    light.add(light.target);
    return light;
  }
  const area = Math.max(source.width * source.height, 0.0001);
  const light = new THREE.RectAreaLight(
    color,
    source.luminousPower / (Math.PI * area),
    source.width,
    source.height,
  );
  light.position.set(...source.position);
  light.lookAt(...source.target);
  return light;
};

function ViewportView({
  viewMode = "perspective",
  snapStep = 0.5,
  sectionX = 0,
  fitToken = 0,
  explore = false,
  cameraView,
  cameraToken = 0,
  showRoofs = true,
  isolateActiveLevel = false,
  levelWindow = 12,
  assetRetryToken = 0,
  navigationMode = "orbit",
  reducedMotion = false,
  onNavigationExit,
  zoomCommand = 0,
  animationCommand,
  onAnimationEvent,
}: {
  viewMode?: ViewMode;
  snapStep?: number;
  sectionX?: number;
  fitToken?: number;
  explore?: boolean;
  cameraView?: CameraView;
  cameraToken?: number;
  showRoofs?: boolean;
  isolateActiveLevel?: boolean;
  levelWindow?: number;
  assetRetryToken?: number;
  navigationMode?: "orbit" | "pan" | "walk" | "fly";
  reducedMotion?: boolean;
  onNavigationExit?: () => void;
  zoomCommand?: number;
  animationCommand?: AnimationCommand;
  onAnimationEvent?: (event: AnimationEvent) => void;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<
    THREE.PerspectiveCamera | THREE.OrthographicCamera | null
  >(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const pendingZoomRef = useRef(0);
  const locomotionZoomRef = useRef<((direction: number) => void) | null>(null);
  const orbitControlsEnabledRef = useRef(true);
  orbitControlsEnabledRef.current =
    !explore && navigationMode !== "walk" && navigationMode !== "fly";
  const appliedCameraToken = useRef(-1);
  const modelGroupRef = useRef(new THREE.Group());
  const presentationGroupRef = useRef(new THREE.Group());
  const entourageGroupRef = useRef(new THREE.Group());
  const wallOverlay = useRef(new THREE.Group());
  const guideGroup = useRef(new THREE.Group());
  const cutLinesRef = useRef(new THREE.Group());
  const occlusionRef = useRef<GTAOPass | null>(null);
  const previewGroupRef = useRef(new THREE.Group());
  const modelMaterialsRef = useRef<ReturnType<
    typeof createModelMaterials
  > | null>(null);
  const lightGroupRef = useRef(new THREE.Group());
  const playbackRef = useRef<CameraPlaybackController | null>(null);
  const videoRevokeRef = useRef<(() => void) | null>(null);
  const sectionPlaneRef = useRef(
    new THREE.Plane(new THREE.Vector3(-1, 0, 0), 0),
  );
  const [wallAxis, setWallAxis] = useState<DraftAxis>("Free");
  const wallPointer = useRef<PointerEvent | null>(null);
  const pressedAt = useRef<[number, number] | null>(null);
  const drawStartRef = useRef<Vec3 | null>(null);
  const drawEndRef = useRef<Vec3 | null>(null);
  const drawPlaneYRef = useRef(0);
  const cutTargetRef = useRef<string | null>(null);
  const dragStartRef = useRef<Vec3 | null>(null);
  const dragDeltaRef = useRef<Vec3 | null>(null);
  const interactionPreviewKeyRef = useRef("");
  const profileRef = useRef<Vec3[]>([]);
  const profileEditRef = useRef<{
    kind: "direct" | "component";
    id: string;
    definitionId?: string;
    solidId: string;
    holeIndex?: number;
    indices: number[];
    source: Vec3[];
    start: Vec3;
    planeY: number;
  } | null>(null);
  const [profilePreview, setProfilePreview] = useState<{
    kind: "direct" | "component";
    id: string;
    definitionId?: string;
    solidId: string;
    profile: Vec3[];
    holes: Vec3[][];
    valid: boolean;
  } | null>(null);
  const [selectedHole, setSelectedHole] = useState<{
    kind: "direct" | "component";
    id: string;
    definitionId?: string;
    solidId: string;
    holeIndex: number;
  } | null>(null);
  const editingLength = useRef(false);
  const [measurement, setMeasurement] = useState("");
  const [snapMode, setSnapMode] = useState<SnapMode | null>(null);
  const [geometryVersion, setGeometryVersion] = useState(0);
  const [hint, setHint] = useState(
    "Touchpad: drag to orbit · choose Pan, then drag to move · pinch to zoom",
  );
  const [hintVisible, setHintVisible] = useState(true);
  const [xrPanelDismissed, setXrPanelDismissed] = useState(false);
  const [geometryStatusDismissed, setGeometryStatusDismissed] = useState(false);
  const [xrCapabilities, setXrCapabilities] = useState<XrCapabilities | null>(
    null,
  );
  const [xrState, setXrState] = useState<ReturnType<
    XrController["getState"]
  > | null>(null);
  const xrControllerRef = useRef<XrController | null>(null);
  const project = useEditorStore((state) => state.project);

  useEffect(() => {
    setHintVisible(true);
    const timeout = window.setTimeout(() => setHintVisible(false), 4200);
    return () => window.clearTimeout(timeout);
  }, [hint]);
  const { snapWalls, snapGrids, profilePoints } = useMemo(() => {
    const onLevel = (item: { levelId: string }) =>
      item.levelId === project.activeLevelId;
    return {
      snapWalls: project.walls.filter(onLevel),
      snapGrids: project.grids.filter(onLevel),
      profilePoints: solidProfileSnapPoints(
        project.directSolids.filter(onLevel),
      ),
    };
  }, [
    project.activeLevelId,
    project.walls,
    project.grids,
    project.directSolids,
  ]);
  const architecturalAssemblies = useMemo(
    () => createArchitecturalAssemblies(project, "interactive"),
    [project],
  );
  const presentationContext = useMemo(
    () => createPresentationContext(project),
    [project],
  );
  const needsFrame = useRef(true);
  const physicalShading = useRef(false);
  const [softwareRendering, setSoftwareRendering] = useState(false);
  const selectedIds = useEditorStore((state) => state.selectedIds);
  const solidToEdit = useMemo(
    () =>
      selectedIds.length === 1
        ? project.directSolids.find(
            (s) =>
              s.id === selectedIds[0] && s.levelId === project.activeLevelId,
          )
        : undefined,
    [project, selectedIds],
  );
  const validator = useRef<ReturnType<typeof gpuValidator> | null>(null);
  const [gpuReport, setGpuReport] = useState("");
  const wallToEdit = useMemo(
    () =>
      selectedIds.length === 1 || selectedIds.length === 2
        ? snapWalls.find((w) => w.id === selectedIds[0])
        : undefined,
    [selectedIds, snapWalls],
  );
  const activeTool = useEditorStore((state) => state.activeTool);
  const editingProfile = activeTool === "profileEdit";
  const createWall = useEditorStore((state) => state.createWall);
  const createSlab = useEditorStore((state) => state.createSlab);
  const createRoof = useEditorStore((state) => state.createRoof);
  const createStair = useEditorStore((state) => state.createStair);
  const createGrid = useEditorStore((state) => state.createGrid);
  const createColumn = useEditorStore((state) => state.createColumn);
  const createBeam = useEditorStore((state) => state.createBeam);
  const createProfile = useEditorStore((state) => state.createProfile);
  const createRectangle = useEditorStore((state) => state.createRectangle);
  const createRectangularHole = useEditorStore(
    (state) => state.createRectangularHole,
  );
  const createPolygonHole = useEditorStore((state) => state.createPolygonHole);
  const updateDirectSolidHole = useEditorStore(
    (state) => state.updateDirectSolidHole,
  );
  const deleteDirectSolidHole = useEditorStore(
    (state) => state.deleteDirectSolidHole,
  );
  const updateComponentSolidHole = useEditorStore(
    (state) => state.updateComponentSolidHole,
  );
  const deleteComponentSolidHole = useEditorStore(
    (state) => state.deleteComponentSolidHole,
  );
  const createDimension = useEditorStore((state) => state.createDimension);
  const createAnnotation = useEditorStore((state) => state.createAnnotation);
  const createSectionCallout = useEditorStore(
    (state) => state.createSectionCallout,
  );
  const createOpening = useEditorStore((state) => state.createOpening);
  const select = useEditorStore((state) => state.select);
  const moveSelection = useEditorStore((state) => state.moveSelection);
  const component = useEditorStore((state) => state.component);
  const setOpenGroup = useEditorStore((state) => state.setOpenGroup);
  const openGroup = useEditorStore((state) =>
    state.project.authoring.groups?.find(({ id }) => id === state.openGroup),
  );
  const closeComponent = useEditorStore((state) => state.closeComponent);
  const openGroupId = openGroup?.id ?? null;
  const reach = useMemo(
    () => reachable({ component, openGroup: openGroupId, project }),
    [component, openGroupId, project],
  );
  const updateDirectSolidProfile = useEditorStore(
    (state) => state.updateDirectSolidProfile,
  );
  const updateComponentSolidProfile = useEditorStore(
    (state) => state.updateComponentSolidProfile,
  );
  const activeVisualizationCamera =
    project.visualization.cameras.find(
      ({ id }) => id === project.visualization.activeCameraId,
    ) ?? project.visualization.cameras[0];

  useEffect(() => {
    const unsubscribe = evaluatedGeometryCache.subscribe(() =>
      setGeometryVersion((version) => version + 1),
    );
    return () => {
      unsubscribe();
      clearAndDispose(modelGroupRef.current);
      clearAndDispose(wallOverlay.current);
      clearAndDispose(guideGroup.current);
      clearAndDispose(cutLinesRef.current);
      // The other workspaces show the finished model.
      useEditorStore.getState().closeComponent();
      clearAndDispose(presentationGroupRef.current);
      clearAndDispose(entourageGroupRef.current);
      clearAndDispose(previewGroupRef.current);
      clearAndDispose(lightGroupRef.current);
    };
  }, []);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    appliedCameraToken.current = -1;
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0xc7d5dc);
    scene.fog = new THREE.FogExp2(0xc7d5dc, 0.009);
    const liveCamera =
      liveViewportCamera.current?.id === activeVisualizationCamera?.id
        ? liveViewportCamera.current
        : activeVisualizationCamera;
    const camera =
      viewMode === "perspective"
        ? new THREE.PerspectiveCamera(
            liveCamera?.fieldOfView ?? 44,
            1,
            0.1,
            200,
          )
        : new THREE.OrthographicCamera(-10, 10, 10, -10, 0.1, 200);
    if (viewMode === "plan") camera.position.set(0, 24, 0.001);
    else if (viewMode === "section") camera.position.set(sectionX + 20, 3, 0);
    else camera.position.set(...(liveCamera?.position ?? [11, 9, 13]));
    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: "high-performance",
    });
    // CPU rasterizers can stall for seconds compiling the full PBR pipeline.
    // Keep this check local and use normal shading if the renderer is unknown.
    const gl = renderer.getContext();
    const info = gl.getExtension("WEBGL_debug_renderer_info");
    const rendererName = info
      ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL))
      : "";
    const software = softwareRenderer(rendererName);
    const check = gpuValidator(
      gl as WebGL2RenderingContext,
      rendererName,
      setGpuReport,
    );
    validator.current = check;
    const physical = viewMode === "perspective" && !software;
    physicalShading.current = physical;
    setSoftwareRendering(software);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, software ? 1 : 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = Math.pow(
      2,
      project.visualization.environment.exposure,
    );
    renderer.shadowMap.enabled = physical;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.localClippingEnabled = true;
    sectionPlaneRef.current.constant = sectionX;
    renderer.clippingPlanes =
      viewMode === "section" ? [sectionPlaneRef.current] : [];
    host.appendChild(renderer.domElement);
    const controls = new OrbitControls(camera, renderer.domElement);
    if (viewMode === "perspective" && liveCamera)
      controls.target.set(...liveCamera.target);
    else
      controls.target.set(
        viewMode === "section" ? sectionX : 0,
        viewMode === "plan" ? 0 : 1.5,
        0,
      );
    controls.enableDamping = true;
    controls.enableRotate = viewMode === "perspective";
    controls.enablePan = !explore;
    controls.enableZoom = true;
    controls.mouseButtons.MIDDLE = THREE.MOUSE.ROTATE;
    controls.mouseButtons.RIGHT = THREE.MOUSE.PAN;
    controls.touches.TWO = THREE.TOUCH.DOLLY_PAN;
    renderer.domElement.style.touchAction = "none";
    controls.zoomSpeed = 1;
    controls.zoomToCursor = true;
    controls.minDistance = explore ? 0.5 : 1;
    controls.maxDistance = explore ? 80 : 160;
    controls.minZoom = 0.05;
    controls.maxZoom = 40;
    const onWheelZoom = (event: WheelEvent) => {
      if (!controls.enabled || !controls.enableZoom || event.deltaY === 0)
        return;
      event.preventDefault();
      event.stopImmediatePropagation();
      const deltaPixels = normalizeWheelDelta(
        event.deltaY,
        event.deltaMode,
        renderer.domElement.clientHeight,
      );
      pendingZoomRef.current += THREE.MathUtils.clamp(deltaPixels, -240, 240);
      needsFrame.current = true;
    };
    renderer.domElement.addEventListener("wheel", onWheelZoom, {
      passive: false,
      capture: true,
    });
    const grid = new THREE.GridHelper(40, 80, 0x6f746f, 0x9aa29b);
    grid.position.y = -0.006;
    grid.visible = !explore;
    scene.add(grid);
    const ground = new THREE.Mesh(
      !physical
        ? new THREE.PlaneGeometry(120, 120)
        : applyMeterScaledUvs(new THREE.PlaneGeometry(120, 120)),
      !physical
        ? new THREE.MeshBasicMaterial({ color: 0xe5e8eb, toneMapped: false })
        : materialFor(
            "landscape",
            false,
            renderer.capabilities.getMaxAnisotropy(),
            project.visualization,
          ),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.02;
    ground.receiveShadow = true;
    ground.userData.isGround = true;
    scene.add(
      ground,
      presentationGroupRef.current,
      entourageGroupRef.current,
      modelGroupRef.current,
      wallOverlay.current,
      guideGroup.current,
      cutLinesRef.current,
      previewGroupRef.current,
      lightGroupRef.current,
    );
    const foundation = new THREE.Mesh(
      !physical
        ? new THREE.BoxGeometry(18, 0.38, 20)
        : applyMeterScaledUvs(new RoundedBoxGeometry(18, 0.38, 20, 2, 0.06)),
      !physical
        ? new THREE.MeshBasicMaterial({ color: 0xc3c7cc })
        : materialFor(
            "concrete",
            false,
            renderer.capabilities.getMaxAnisotropy(),
            project.visualization,
          ),
    );
    foundation.position.y = -0.23;
    foundation.castShadow = true;
    foundation.receiveShadow = true;
    foundation.userData.presentationOnly = true;
    foundation.userData.viewportRole = "foundation";
    scene.add(foundation);
    const sky = new THREE.HemisphereLight(
      0xeaf3f8,
      0x625d4f,
      project.visualization.environment.skyIntensity * 0.35,
    );
    sky.userData.viewportRole = "sky";
    scene.add(sky);
    const environmentSettings = project.visualization.environment;
    const sun = new THREE.DirectionalLight(
      0xffefd5,
      environmentSettings.sunIntensity,
    );
    sun.position.set(
      -environmentSettings.sunDirection[0] * 20,
      -environmentSettings.sunDirection[1] * 20,
      -environmentSettings.sunDirection[2] * 20,
    );
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.near = 0.5;
    sun.shadow.camera.far = 55;
    sun.shadow.camera.left = -18;
    sun.shadow.camera.right = 18;
    sun.shadow.camera.top = 18;
    sun.shadow.camera.bottom = -18;
    sun.shadow.bias = -0.0002;
    sun.shadow.normalBias = 0.025;
    sun.shadow.radius = 2;
    scene.add(sun);
    let environmentTarget: THREE.WebGLRenderTarget | null = null;
    let disposed = false;
    if (physical)
      void visualAssetLibrary
        .environment(
          "/assets/visual/environment/farm_field_puresky_1k.hdr",
          "farm-field-puresky",
        )
        .then((environment) => {
          if (disposed) return;
          needsFrame.current = true;
          environment.mapping = THREE.EquirectangularReflectionMapping;
          const pmrem = new THREE.PMREMGenerator(renderer);
          pmrem.compileEquirectangularShader();
          environmentTarget = pmrem.fromEquirectangular(environment);
          pmrem.dispose();
          scene.environment = environmentTarget.texture;
          scene.background = environment;
          scene.backgroundRotation.y = environmentSettings.rotation;
          scene.environmentRotation.y = environmentSettings.rotation;
          scene.backgroundBlurriness = 0.08;
          scene.backgroundIntensity = environmentSettings.intensity;
          scene.environmentIntensity = environmentSettings.intensity;
        })
        .catch((error: unknown) => {
          scene.userData.visualAssetError =
            error instanceof Error ? error.message : String(error);
          scene.userData.visualAssetStatus = "failed";
        });
    let composer: EffectComposer | null = null;
    let gtaoPass: GTAOPass | null = null;
    let outputPass: OutputPass | null = null;
    const disposePostProcessing = () => {
      const activeComposer = composer;
      const activeGtaoPass = gtaoPass;
      const activeOutputPass = outputPass;
      composer = null;
      gtaoPass = null;
      outputPass = null;
      if (activeGtaoPass) {
        activeGtaoPass.dispose();
        activeGtaoPass.gtaoMaterial.dispose();
        activeGtaoPass.blendMaterial.dispose();
      }
      activeOutputPass?.material.dispose();
      activeComposer?.dispose();
    };
    if (physical && camera instanceof THREE.PerspectiveCamera) {
      try {
        composer = new EffectComposer(renderer);
        composer.addPass(new RenderPass(scene, camera));
        gtaoPass = new GTAOPass(
          scene,
          camera,
          Math.max(host.clientWidth, 1),
          Math.max(host.clientHeight, 1),
        );
        occlusionRef.current = gtaoPass;
        gtaoPass.blendIntensity = explore ? 0.72 : 0.88;
        gtaoPass.updateGtaoMaterial({
          radius: explore ? 0.22 : 0.3,
          distanceExponent: 1.7,
          thickness: 1.2,
          distanceFallOff: 0.7,
          samples: 12,
        });
        gtaoPass.updatePdMaterial({ samples: 8, rings: 2, radius: 6 });
        composer.addPass(gtaoPass);
        outputPass = new OutputPass();
        composer.addPass(outputPass);
      } catch {
        disposePostProcessing();
      }
    }
    const resize = () => {
      needsFrame.current = true;
      const aspect = host.clientWidth / Math.max(host.clientHeight, 1);
      if (camera instanceof THREE.PerspectiveCamera) camera.aspect = aspect;
      else {
        camera.left = -10 * aspect;
        camera.right = 10 * aspect;
        camera.top = 10;
        camera.bottom = -10;
      }
      camera.updateProjectionMatrix();
      renderer.setSize(host.clientWidth, host.clientHeight);
      composer?.setSize(host.clientWidth, host.clientHeight);
    };
    const observer = new ResizeObserver(resize);
    observer.observe(host);
    resize();
    // Keep controls and XR ticking, skip expensive shadow and AO passes at rest.
    // A low-frequency refresh covers late texture uploads outside React.
    let lastFrame = -Infinity;
    const invalidate = () => {
      needsFrame.current = true;
    };
    controls.addEventListener("change", invalidate);
    const animate = (time: number) => {
      const pendingZoom = pendingZoomRef.current;
      if (pendingZoom !== 0 && controls.enabled && controls.enableZoom) {
        const step = pendingZoom * controls.dampingFactor;
        zoomCameraFromWheel(camera, controls.target, step, {
          minDistance: controls.minDistance,
          maxDistance: controls.maxDistance,
          minZoom: controls.minZoom,
          maxZoom: controls.maxZoom,
        });
        const rest = pendingZoom - step;
        pendingZoomRef.current = Math.abs(rest) < 0.4 ? 0 : rest;
        needsFrame.current = true;
      }
      if (orbitControlsEnabledRef.current) controls.update();
      if (check.active && !check.rendering) {
        check.frame(!!composer && !renderer.xr.isPresenting);
        needsFrame.current = true;
        return;
      }
      if (
        !check.rendering &&
        !renderer.xr.isPresenting &&
        !needsFrame.current &&
        time - lastFrame < 1000
      )
        return;
      lastFrame = time;
      needsFrame.current = false;
      if (composer)
        try {
          composer.render();
        } catch {
          disposePostProcessing();
          renderer.render(scene, camera);
        }
      else renderer.render(scene, camera);
      if (check.active) check.frame(!!composer && !renderer.xr.isPresenting);
    };
    renderer.setAnimationLoop(animate);
    sceneRef.current = scene;
    cameraRef.current = camera;
    rendererRef.current = renderer;
    controlsRef.current = controls;
    return () => {
      disposed = true;
      pendingZoomRef.current = 0;
      controls.removeEventListener("change", invalidate);
      check.dispose();
      validator.current = null;
      renderer.setAnimationLoop(null);
      observer.disconnect();
      renderer.domElement.removeEventListener("wheel", onWheelZoom, true);
      controls.dispose();
      disposeObjectResources(grid);
      disposeObjectResources(ground);
      disposeObjectResources(foundation);
      scene.environment = null;
      scene.background = null;
      environmentTarget?.dispose();
      disposePostProcessing();
      renderer.dispose();
      host.removeChild(renderer.domElement);
    };
  }, [assetRetryToken, explore, viewMode]);

  useEffect(() => {
    const controls = controlsRef.current;
    if (!controls) return;
    const locomoting =
      explore || navigationMode === "walk" || navigationMode === "fly";
    controls.mouseButtons.LEFT =
      navigationMode === "pan" ? THREE.MOUSE.PAN : THREE.MOUSE.ROTATE;
    controls.enabled =
      !locomoting && (navigationMode === "orbit" || navigationMode === "pan");
    controls.enableRotate = !locomoting && viewMode === "perspective";
    controls.enablePan = !locomoting && navigationMode === "pan";
    controls.touches.ONE =
      navigationMode === "pan" ? THREE.TOUCH.PAN : THREE.TOUCH.ROTATE;
  }, [assetRetryToken, explore, navigationMode, viewMode]);

  useEffect(() => {
    if (viewMode !== "perspective") {
      setXrCapabilities(null);
      return;
    }
    const renderer = rendererRef.current;
    const camera = cameraRef.current;
    const controls = controlsRef.current;
    if (!renderer || !camera || !controls) return;
    const adapter = browserXrAdapter();
    const controller = new XrController(adapter, {
      setXrEnabled: (enabled) => {
        renderer.xr.enabled = enabled;
      },
      bindSession: async (session) => {
        await renderer.xr.setSession(session as XRSession | null);
      },
      captureView: () => ({
        position: camera.position.clone(),
        quaternion: camera.quaternion.clone(),
        target: controls.target.clone(),
        modelPosition: modelGroupRef.current.position.clone(),
        modelScale: modelGroupRef.current.scale.clone(),
        modelRotationY: modelGroupRef.current.rotation.y,
      }),
      restoreView: (value) => {
        const snapshot = value as {
          position: THREE.Vector3;
          quaternion: THREE.Quaternion;
          target: THREE.Vector3;
          modelPosition: THREE.Vector3;
          modelScale: THREE.Vector3;
          modelRotationY: number;
        };
        camera.position.copy(snapshot.position);
        camera.quaternion.copy(snapshot.quaternion);
        controls.target.copy(snapshot.target);
        modelGroupRef.current.position.copy(snapshot.modelPosition);
        modelGroupRef.current.scale.copy(snapshot.modelScale);
        modelGroupRef.current.rotation.y = snapshot.modelRotationY;
        controls.update();
      },
      setDesktopControlsEnabled: (enabled) => {
        controls.enabled = enabled && orbitControlsEnabledRef.current;
      },
      applyModelTransform: (transform) => {
        modelGroupRef.current.position.set(
          transform.position.x,
          transform.position.y,
          transform.position.z,
        );
        modelGroupRef.current.scale.setScalar(transform.scale);
        modelGroupRef.current.rotation.y = transform.rotationY;
      },
    });
    xrControllerRef.current = controller;
    setXrState(controller.getState());
    const unsubscribe = controller.subscribe(setXrState);
    let cancelled = false;
    void detectXrCapabilities(adapter).then((capabilities) => {
      if (!cancelled) setXrCapabilities(capabilities);
    });
    return () => {
      cancelled = true;
      unsubscribe();
      xrControllerRef.current = null;
      void controller.dispose();
    };
  }, [assetRetryToken, explore, viewMode]);

  const startXr = (mode: XrMode) => {
    void xrControllerRef.current?.start(mode).catch(() => undefined);
  };

  const appliedStoredCamera = useRef("");
  useEffect(() => {
    const camera = cameraRef.current;
    const controls = controlsRef.current;
    if (
      explore ||
      viewMode !== "perspective" ||
      !(camera instanceof THREE.PerspectiveCamera) ||
      !controls ||
      !activeVisualizationCamera
    )
      return;
    const storedCameraKey = JSON.stringify([
      activeVisualizationCamera.id,
      activeVisualizationCamera.position,
      activeVisualizationCamera.target,
      activeVisualizationCamera.fieldOfView,
    ]);
    if (storedCameraKey === appliedStoredCamera.current) return;
    appliedStoredCamera.current = storedCameraKey;
    camera.position.set(...activeVisualizationCamera.position);
    camera.fov = activeVisualizationCamera.fieldOfView;
    camera.updateProjectionMatrix();
    controls.target.set(...activeVisualizationCamera.target);
    controls.update();
  }, [activeVisualizationCamera, explore, viewMode]);

  useEffect(() => {
    if (!animationCommand) return;
    if (animationCommand.action === "pause") {
      playbackRef.current?.pause();
      return;
    }
    if (animationCommand.action === "resume") {
      playbackRef.current?.resume();
      return;
    }
    if (animationCommand.action === "cancel") {
      playbackRef.current?.cancel();
      return;
    }
    const camera = cameraRef.current;
    const controls = controlsRef.current;
    const canvas = rendererRef.current?.domElement;
    if (
      !animationCommand.manifest ||
      explore ||
      viewMode !== "perspective" ||
      !(camera instanceof THREE.PerspectiveCamera) ||
      !controls ||
      !canvas
    ) {
      onAnimationEvent?.({
        kind: "unsupported",
        message: "Playback requires the perspective modeling viewport",
      });
      return;
    }
    playbackRef.current?.cancel();
    const target = {
      snapshot: () => ({
        frame: 0,
        timeSeconds: 0,
        position: camera.position.toArray() as Vec3,
        target: controls.target.toArray() as Vec3,
        fieldOfView: camera.fov,
      }),
      apply: (frame: { position: Vec3; target: Vec3; fieldOfView: number }) => {
        camera.position.set(...frame.position);
        controls.target.set(...frame.target);
        needsFrame.current = true;
        camera.fov = frame.fieldOfView;
        camera.updateProjectionMatrix();
        controls.update();
      },
      restore: (frame: {
        position: Vec3;
        target: Vec3;
        fieldOfView: number;
      }) => {
        camera.position.set(...frame.position);
        controls.target.set(...frame.target);
        needsFrame.current = true;
        camera.fov = frame.fieldOfView;
        camera.updateProjectionMatrix();
        controls.update();
      },
    };
    const controller = new CameraPlaybackController(
      animationCommand.manifest,
      target,
      browserPlaybackClock,
      (progress) => onAnimationEvent?.({ kind: "progress", progress }),
    );
    playbackRef.current = controller;
    const play = () => controller.play();
    if (animationCommand.action === "play") {
      void play().catch((error) =>
        onAnimationEvent?.({
          kind: "error",
          message: error instanceof Error ? error.message : "Playback failed",
        }),
      );
      return;
    }
    const mimeType = detectWebmMime(globalThis.MediaRecorder);
    if (!mimeType || typeof canvas.captureStream !== "function") {
      onAnimationEvent?.({
        kind: "unsupported",
        message: "WebM export unsupported; use manifest/frame-sequence export",
      });
      return;
    }
    videoRevokeRef.current?.();
    const subtle = globalThis.crypto?.subtle;
    if (!subtle) {
      onAnimationEvent?.({
        kind: "unsupported",
        message: "SHA-256 is unavailable",
      });
      return;
    }
    void recordCanvasWebm({
      canvas,
      manifest: animationCommand.manifest,
      play,
      requestedMimeType: mimeType,
      environment: {
        MediaRecorder: globalThis.MediaRecorder,
        createObjectURL: URL.createObjectURL.bind(URL),
        revokeObjectURL: URL.revokeObjectURL.bind(URL),
        nowIso: () => new Date().toISOString(),
        digest: (bytes) =>
          subtle.digest("SHA-256", Uint8Array.from(bytes).buffer),
      },
    })
      .then((result) => {
        videoRevokeRef.current = result.revoke;
        onAnimationEvent?.({ kind: "video", result });
      })
      .catch((error) =>
        onAnimationEvent?.({
          kind: "error",
          message:
            error instanceof Error ? error.message : "Video export failed",
        }),
      );
  }, [animationCommand, explore, onAnimationEvent, viewMode]);

  useEffect(
    () => () => {
      playbackRef.current?.cancel();
      videoRevokeRef.current?.();
    },
    [],
  );

  useEffect(() => {
    const renderer = rendererRef.current;
    const scene = sceneRef.current;
    if (!renderer || !scene) return;
    const environment = project.visualization.environment;
    renderer.toneMappingExposure = Math.pow(2, environment.exposure);
    scene.backgroundRotation.y = environment.rotation;
    scene.environmentRotation.y = environment.rotation;
    scene.backgroundIntensity = environment.intensity;
    scene.environmentIntensity = environment.intensity;
    const sun = scene.children.find(
      (child): child is THREE.DirectionalLight =>
        child instanceof THREE.DirectionalLight && child.castShadow,
    );
    if (sun) {
      sun.intensity = environment.sunIntensity;
      sun.position.set(
        -environment.sunDirection[0] * 20,
        -environment.sunDirection[1] * 20,
        -environment.sunDirection[2] * 20,
      );
    }
    const sky = scene.children.find(
      (child): child is THREE.HemisphereLight =>
        child instanceof THREE.HemisphereLight &&
        child.userData.viewportRole === "sky",
    );
    if (sky) sky.intensity = environment.skyIntensity * 0.35;
    needsFrame.current = true;
  }, [project.visualization.environment]);

  useEffect(() => {
    const group = lightGroupRef.current;
    const renderer = rendererRef.current;
    clearAndDispose(group);
    needsFrame.current = true;
    if (!physicalShading.current) return;
    const shadowBudget = authoredShadowBudget(
      renderer?.capabilities.maxTextures ?? 16,
    );
    let shadowCount = 0;
    for (const light of project.visualization.lights)
      if (light.enabled) {
        const castShadow = light.castShadow && shadowCount < shadowBudget;
        if (castShadow) shadowCount += 1;
        const object = viewportLight(light, castShadow);
        object.userData.lightId = light.id;
        group.add(object);
      }
  }, [project.visualization.lights, viewMode]);

  useEffect(() => {
    const camera = cameraRef.current;
    const controls = controlsRef.current;
    if (
      explore ||
      viewMode !== "perspective" ||
      !(camera instanceof THREE.PerspectiveCamera) ||
      !controls ||
      !activeVisualizationCamera
    )
      return;
    const rememberCamera = () => {
      liveViewportCamera.current = {
        id: activeVisualizationCamera.id,
        position: camera.position.toArray() as Vec3,
        target: controls.target.toArray() as Vec3,
        fieldOfView: camera.fov,
      };
    };
    rememberCamera();
    controls.addEventListener("change", rememberCamera);
    return () => controls.removeEventListener("change", rememberCamera);
  }, [activeVisualizationCamera, explore, viewMode]);

  useEffect(() => {
    if (!explore || cameraToken === appliedCameraToken.current) return;
    const camera = cameraRef.current;
    const controls = controlsRef.current;
    if (!cameraView || !camera || !controls || viewMode !== "perspective")
      return;
    appliedCameraToken.current = cameraToken;
    camera.position.set(...cameraView.position);
    controls.target.set(...cameraView.target);
    needsFrame.current = true;
    controls.update();
  }, [cameraToken, cameraView, explore, viewMode]);

  useEffect(() => {
    const locomotionEnabled =
      navigationMode === "walk" || navigationMode === "fly";
    if ((!explore && !locomotionEnabled) || viewMode !== "perspective") return;
    const pressed = new Set<string>();
    let frame = 0;
    let previous = performance.now();
    let dragging = false;
    let lookX = 0;
    let lookY = 0;
    const camera = cameraRef.current;
    const controls = controlsRef.current;
    const canvas = rendererRef.current?.domElement;
    if (!(camera instanceof THREE.PerspectiveCamera) || !controls || !canvas)
      return;
    const offset = controls.target.clone().sub(camera.position);
    const locomotionMode =
      navigationMode === "fly" || (explore && !locomotionEnabled)
        ? "fly"
        : "walk";
    let state = createLocomotionState(
      {
        position: camera.position.toArray() as Vec3,
        yaw: Math.atan2(-offset.x, -offset.z),
        pitch: Math.atan2(offset.y, Math.hypot(offset.x, offset.z)),
      },
      {
        mode: locomotionMode,
        reducedMotion,
        speedMetersPerSecond: explore && !locomotionEnabled ? 3.2 : 2.4,
      },
    );
    const walkHooks = createWalkNavigationHooks(
      [modelGroupRef.current, presentationGroupRef.current],
      0,
      state.config.eyeHeightMeters,
    );
    const lookDistance = Math.max(offset.length(), 1);
    const syncCamera = () => {
      const horizontal = Math.cos(state.pose.pitch) * lookDistance;
      camera.position.set(...state.pose.position);
      controls.target.set(
        state.pose.position[0] - Math.sin(state.pose.yaw) * horizontal,
        state.pose.position[1] + Math.sin(state.pose.pitch) * lookDistance,
        state.pose.position[2] - Math.cos(state.pose.yaw) * horizontal,
      );
      needsFrame.current = true;
      controls.update();
    };
    const moveAlongLook = (step: number) => {
      const forward = new THREE.Vector3(
        -Math.sin(state.pose.yaw) * Math.cos(state.pose.pitch),
        Math.sin(state.pose.pitch),
        -Math.cos(state.pose.yaw) * Math.cos(state.pose.pitch),
      );
      const next: Vec3 = [
        state.pose.position[0] + forward.x * step,
        state.pose.position[1] + forward.y * step,
        state.pose.position[2] + forward.z * step,
      ];
      if (state.config.mode === "walk") {
        const walkGround = walkHooks.groundHeight(
          next,
          state.config.eyeHeightMeters,
        );
        if (walkGround !== null)
          next[1] = walkGround + state.config.eyeHeightMeters;
      }
      state = {
        ...state,
        pose: { ...state.pose, position: next },
      };
      syncCamera();
    };
    pendingZoomRef.current = 0;
    locomotionZoomRef.current = (direction) =>
      moveAlongLook(direction > 0 ? 1.2 : -1.2);
    const ground = walkHooks.groundHeight(
      state.pose.position,
      state.config.eyeHeightMeters,
    );
    if (ground !== null) {
      const eyeY = ground + state.config.eyeHeightMeters;
      if (locomotionMode === "walk" || state.pose.position[1] < ground + 0.45) {
        state = {
          ...state,
          pose: {
            ...state.pose,
            position: [state.pose.position[0], eyeY, state.pose.position[2]],
          },
        };
        syncCamera();
      }
    }
    freezeOrbitInertia(controls);
    controls.enabled = false;
    controls.enableRotate = false;
    controls.enablePan = false;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && locomotionEnabled) {
        pressed.clear();
        onNavigationExit?.();
        return;
      }
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable ||
          target instanceof HTMLInputElement ||
          target instanceof HTMLSelectElement ||
          target instanceof HTMLTextAreaElement)
      )
        return;
      const key = event.key.toLowerCase();
      if (
        [
          "w",
          "a",
          "s",
          "d",
          "q",
          "e",
          "arrowup",
          "arrowdown",
          "arrowleft",
          "arrowright",
          "shift",
        ].includes(key)
      ) {
        event.preventDefault();
        pressed.add(key);
      }
    };
    const onKeyUp = (event: KeyboardEvent) =>
      pressed.delete(event.key.toLowerCase());
    const onPointerDown = (event: PointerEvent) => {
      if (event.button !== 0) return;
      dragging = true;
      canvas.setPointerCapture(event.pointerId);
    };
    const onPointerMove = (event: PointerEvent) => {
      if (!dragging) return;
      lookX += event.movementX;
      lookY += event.movementY;
    };
    const onPointerUp = (event: PointerEvent) => {
      dragging = false;
      if (canvas.hasPointerCapture(event.pointerId))
        canvas.releasePointerCapture(event.pointerId);
    };
    const move = (time: number) => {
      const delta = Math.min((time - previous) / 1000, 0.05);
      previous = time;
      const input = neutralLocomotionInput();
      input.moveZ =
        pressed.has("w") || pressed.has("arrowup")
          ? -1
          : pressed.has("s") || pressed.has("arrowdown")
            ? 1
            : 0;
      input.moveX =
        pressed.has("d") || pressed.has("arrowright")
          ? 1
          : pressed.has("a") || pressed.has("arrowleft")
            ? -1
            : 0;
      input.moveY = pressed.has("e") ? 1 : pressed.has("q") ? -1 : 0;
      input.sprint = pressed.has("shift");
      const looked = lookX !== 0 || lookY !== 0;
      if (looked) {
        state = {
          ...state,
          pose: applyLookDelta(state.pose, lookX, lookY, reducedMotion),
        };
      }
      lookX = 0;
      lookY = 0;
      if (pressed.size) {
        state = stepLocomotion(
          state,
          input,
          delta,
          state.config.mode === "walk" ? walkHooks : {},
        );
      }
      if (pressed.size || looked) syncCamera();
      frame = requestAnimationFrame(move);
    };
    const onWheel = (event: WheelEvent) => {
      if (event.deltaY === 0) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      const deltaPixels = normalizeWheelDelta(
        event.deltaY,
        event.deltaMode,
        canvas.clientHeight,
      );
      moveAlongLook(THREE.MathUtils.clamp(-deltaPixels * 0.01, -1.8, 1.8));
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    canvas.addEventListener("pointerdown", onPointerDown);
    canvas.addEventListener("pointermove", onPointerMove);
    canvas.addEventListener("pointerup", onPointerUp);
    canvas.addEventListener("pointercancel", onPointerUp);
    canvas.addEventListener("wheel", onWheel, {
      passive: false,
      capture: true,
    });
    frame = requestAnimationFrame(move);
    return () => {
      locomotionZoomRef.current = null;
      cancelAnimationFrame(frame);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerup", onPointerUp);
      canvas.removeEventListener("pointercancel", onPointerUp);
      canvas.removeEventListener("wheel", onWheel, true);
      freezeOrbitInertia(controls);
      controls.update();
    };
  }, [
    assetRetryToken,
    cameraToken,
    explore,
    navigationMode,
    onNavigationExit,
    reducedMotion,
    viewMode,
  ]);

  useEffect(() => {
    const geometries = [
      ...project.directSolids.map((solid) => solid.geometry),
      ...project.componentInstances.flatMap((instance) => {
        const definition = project.componentDefinitions.find(
          (item) => item.id === instance.definitionId,
        );
        return definition
          ? resolveComponentInstance(definition, instance).solids.map(
              (solid) => solid.geometry,
            )
          : [];
      }),
    ];
    evaluatedGeometryCache.prune(geometries);
    for (const geometry of geometries) {
      const state = evaluatedGeometryCache.get(geometry);
      if (state.status === "missing")
        void evaluatedGeometryCache.resolve(geometry).catch(() => undefined);
    }
  }, [
    project.directSolids,
    project.componentDefinitions,
    project.componentInstances,
  ]);

  useEffect(() => {
    sectionPlaneRef.current.constant = sectionX;
    if (rendererRef.current)
      rendererRef.current.clippingPlanes =
        viewMode === "section" ? [sectionPlaneRef.current] : [];
    if (viewMode === "section" && cameraRef.current && controlsRef.current) {
      cameraRef.current.position.x = sectionX + 20;
      controlsRef.current.target.x = sectionX;
      controlsRef.current.update();
    }
    needsFrame.current = true;
  }, [sectionX, viewMode]);

  useEffect(() => {
    const group = modelGroupRef.current;
    const presentationGroup = presentationGroupRef.current;
    clearAndDispose(group);
    clearAndDispose(presentationGroup);
    needsFrame.current = true;
    for (const road of project.roads) {
      try {
        group.add(createRoadMesh(road));
      } catch {
        /* Invalid persisted roads are rejected at the document boundary. */
      }
    }

    const anisotropy =
      rendererRef.current?.capabilities.getMaxAnisotropy() ?? 1;
    if (viewMode === "perspective") {
      const contextMaterial = createModelMaterials(
        project.visualization,
        anisotropy,
        physicalShading.current,
      );
      for (const primitive of presentationContext) {
        const material = contextMaterial(primitive.material, false, false);
        const geometry = physicalShading.current
          ? applyMeterScaledUvs(
              new RoundedBoxGeometry(
                ...primitive.size,
                2,
                Math.min(0.01, Math.min(...primitive.size) * 0.2),
              ),
            )
          : new THREE.BoxGeometry(...primitive.size);
        const mesh = new THREE.Mesh(geometry, material);
        mesh.position.set(...primitive.position);
        mesh.rotation.y = primitive.rotationY;
        mesh.castShadow = primitive.material !== "water";
        mesh.receiveShadow = true;
        mesh.userData.presentationOnly = true;
        presentationGroup.add(mesh);
      }
    }
    const levelIndexById = new Map(
      project.levels.map((level, index) => [level.id, index]),
    );
    const elevationByLevelId = new Map(
      project.levels.map((level) => [level.id, level.elevation]),
    );
    const elevationFor = (levelId: string) =>
      elevationByLevelId.get(levelId) ?? 0;
    const activeLevelIndex = levelIndexById.get(project.activeLevelId) ?? -1;
    const streamingEnabled =
      project.levels.length > 48 && viewMode !== "perspective";
    const visibleLevel = (levelId: string) => {
      if (isolateActiveLevel) return levelId === project.activeLevelId;
      if (!streamingEnabled) return true;
      const index = levelIndexById.get(levelId);
      return (
        index !== undefined &&
        Math.abs(index - activeLevelIndex) <= Math.max(1, levelWindow)
      );
    };
    const modelMaterial = createModelMaterials(
      project.visualization,
      anisotropy,
      physicalShading.current,
    );
    modelMaterialsRef.current = modelMaterial;
    const fadedFor = (id: string, levelId: string) =>
      (viewMode === "plan" && levelId !== project.activeLevelId) || !reach(id);
    const materialForLevel = (kind: string, id: string, levelId: string) =>
      modelMaterial(kind, false, fadedFor(id, levelId));
    const addBox = (
      size: [number, number, number],
      position: [number, number, number],
      rotation: number,
      material: THREE.Material,
      id: string,
      kind: string,
      levelId: string,
      wallId?: string,
    ) => {
      const box = new THREE.BoxGeometry(...size);
      const mesh = new THREE.Mesh(
        physicalShading.current ? applyMeterScaledUvs(box) : box,
        material,
      );
      mesh.position.set(...position);
      mesh.rotation.y = rotation;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.userData.elementId = id;
      mesh.userData.materialKind = kind;
      mesh.userData.materialFaded = fadedFor(id, levelId);
      if (wallId) mesh.userData.wallId = wallId;
      group.add(mesh);
    };
    for (const dataset of project.pointCloudDatasets) {
      if (!dataset.visible) continue;
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute(
        "position",
        new THREE.Float32BufferAttribute(dataset.positions, 3),
      );
      geometry.computeBoundingSphere();
      const points = new THREE.Points(
        geometry,
        new THREE.PointsMaterial({
          color: 0x63c7d6,
          size: 0.045,
          sizeAttenuation: true,
          transparent: true,
          opacity: 0.9,
        }),
      );
      points.position.set(...dataset.translation);
      if (dataset.registration) {
        points.rotation.y = THREE.MathUtils.degToRad(
          dataset.registration.rotationY,
        );
        points.scale.setScalar(dataset.registration.scale);
      }
      points.frustumCulled = true;
      points.userData.pointCloudDatasetId = dataset.id;
      group.add(points);
    }
    for (const room of project.rooms) {
      if (!visibleLevel(room.levelId)) continue;
      const shape = new THREE.Shape();
      room.boundary.forEach((point, index) =>
        index === 0
          ? shape.moveTo(point[0], point[2])
          : shape.lineTo(point[0], point[2]),
      );
      const mesh = new THREE.Mesh(
        new THREE.ShapeGeometry(shape),
        new THREE.MeshBasicMaterial({
          color: 0x71866b,
          transparent: true,
          opacity: 0.16,
          side: THREE.DoubleSide,
        }),
      );
      mesh.rotation.x = Math.PI / 2;
      mesh.position.y = elevationFor(room.levelId) + 0.012;
      mesh.userData.elementId = room.id;
      mesh.userData.roomFill = true;
      group.add(mesh);
    }
    for (const part of architecturalAssemblies) {
      if (!visibleLevel(part.levelId)) continue;
      if (!showRoofs && part.role.startsWith("roof-")) continue;
      const material = materialForLevel(
        part.material,
        part.ownerId,
        part.levelId,
      );
      const geometry =
        part.kind === "box"
          ? !physicalShading.current
            ? new THREE.BoxGeometry(...part.size)
            : applyMeterScaledUvs(
                new RoundedBoxGeometry(
                  part.size[0],
                  part.size[1],
                  part.size[2],
                  2,
                  Math.min(part.edgeRadius, Math.min(...part.size) * 0.24),
                ),
              )
          : new THREE.BufferGeometry()
              .setAttribute(
                "position",
                new THREE.Float32BufferAttribute(part.vertices.flat(), 3),
              )
              .setAttribute(
                "uv",
                new THREE.Float32BufferAttribute(part.uvs.flat(), 2),
              )
              .setIndex(part.indices);
      if (part.kind === "mesh") geometry.computeVertexNormals();
      const mesh = new THREE.Mesh(geometry, material);
      if (part.kind === "box") {
        mesh.position.set(...part.position);
        mesh.rotation.y = part.rotationY;
      }
      mesh.castShadow = part.role !== "window-glass";
      mesh.receiveShadow = true;
      mesh.userData.elementId = part.ownerId;
      mesh.userData.materialKind = part.material;
      mesh.userData.materialFaded = fadedFor(part.ownerId, part.levelId);
      mesh.userData.architecturalPartId = part.id;
      mesh.userData.architecturalRole = part.role;
      if (part.role === "wall-layer") mesh.userData.wallId = part.ownerId;
      group.add(mesh);
    }
    for (const column of project.columns)
      if (visibleLevel(column.levelId))
        addBox(
          [column.width, column.height, column.depth],
          [
            column.position[0],
            elevationFor(column.levelId) +
              column.position[1] +
              column.height / 2,
            column.position[2],
          ],
          0,
          materialForLevel(column.material, column.id, column.levelId),
          column.id,
          column.material,
          column.levelId,
        );
    for (const beam of project.beams) {
      if (!visibleLevel(beam.levelId)) continue;
      const dx = beam.end[0] - beam.start[0];
      const dz = beam.end[2] - beam.start[2];
      const length = Math.hypot(dx, dz);
      if (length < 0.01) continue;
      addBox(
        [length, beam.depth, beam.width],
        [
          (beam.start[0] + beam.end[0]) / 2,
          elevationFor(beam.levelId) + beam.elevation - beam.depth / 2,
          (beam.start[2] + beam.end[2]) / 2,
        ],
        -Math.atan2(dz, dx),
        materialForLevel(beam.material, beam.id, beam.levelId),
        beam.id,
        beam.material,
        beam.levelId,
      );
    }
    for (const reference of project.federatedModels) {
      if (!reference.visible || !reference.content) continue;
      const referenceGroup = new THREE.Group();
      referenceGroup.position.set(...reference.translation);
      referenceGroup.rotation.y = THREE.MathUtils.degToRad(reference.rotationY);
      const material = physicalShading.current
        ? new THREE.MeshStandardMaterial({
            color: 0x68a8b8,
            roughness: 0.75,
            metalness: 0.08,
            transparent: true,
            opacity: 0.72,
          })
        : new THREE.MeshLambertMaterial({
            color: 0x68a8b8,
            transparent: true,
            opacity: 0.72,
          });
      const addReferenceBox = (size: Vec3, position: Vec3, rotationY = 0) => {
        const box = new THREE.BoxGeometry(...size);
        const mesh = new THREE.Mesh(
          physicalShading.current ? applyMeterScaledUvs(box) : box,
          material,
        );
        mesh.position.set(...position);
        mesh.rotation.y = rotationY;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        mesh.userData.federatedReferenceId = reference.id;
        referenceGroup.add(mesh);
      };
      const referenceElevation = (levelId: string) =>
        reference.content?.levels.find((level) => level.id === levelId)
          ?.elevation ?? 0;
      for (const wall of reference.content.walls) {
        const dx = wall.end[0] - wall.start[0];
        const dz = wall.end[2] - wall.start[2];
        const length = Math.hypot(dx, dz);
        if (length < 0.01) continue;
        addReferenceBox(
          [length, wall.height, wall.thickness],
          [
            (wall.start[0] + wall.end[0]) / 2,
            referenceElevation(wall.levelId) + wall.height / 2,
            (wall.start[2] + wall.end[2]) / 2,
          ],
          -Math.atan2(dz, dx),
        );
      }
      for (const slab of reference.content.slabs)
        addReferenceBox(
          [
            Math.abs(slab.end[0] - slab.start[0]),
            slab.thickness,
            Math.abs(slab.end[2] - slab.start[2]),
          ],
          [
            (slab.start[0] + slab.end[0]) / 2,
            referenceElevation(slab.levelId) - slab.thickness / 2,
            (slab.start[2] + slab.end[2]) / 2,
          ],
        );
      for (const column of reference.content.columns)
        addReferenceBox(
          [column.width, column.height, column.depth],
          [
            column.position[0],
            referenceElevation(column.levelId) +
              column.position[1] +
              column.height / 2,
            column.position[2],
          ],
        );
      for (const beam of reference.content.beams) {
        const dx = beam.end[0] - beam.start[0];
        const dz = beam.end[2] - beam.start[2];
        const length = Math.hypot(dx, dz);
        if (length < 0.01) continue;
        addReferenceBox(
          [length, beam.depth, beam.width],
          [
            (beam.start[0] + beam.end[0]) / 2,
            referenceElevation(beam.levelId) + beam.elevation - beam.depth / 2,
            (beam.start[2] + beam.end[2]) / 2,
          ],
          -Math.atan2(dz, dx),
        );
      }
      group.add(referenceGroup);
    }
    for (const solid of project.directSolids) {
      if (!visibleLevel(solid.levelId) || solid.profile.length < 3) continue;
      const preview =
        profilePreview?.kind === "direct" && profilePreview.id === solid.id
          ? profilePreview
          : null;
      const profile = preview?.profile ?? solid.profile;
      const holes = preview?.holes ?? solid.holes;
      const transient = Boolean(preview);
      const evaluated = transient
        ? null
        : evaluatedGeometryCache.get(solid.geometry);
      const authoritativeMesh =
        evaluated?.status === "ready" ? evaluated.mesh : null;
      // Draw plain shapes straight away; other shapes wait for the engine.
      const local =
        transient ||
        (!authoritativeMesh &&
          (evaluated?.status !== "error" ||
            isGeometryEngineAbsent(evaluated.error)) &&
          solid.geometry.recipe.kind === "extrusion");
      const geometry = local
        ? extrusionGeometry(profile, holes, solid.height)
        : authoritativeMesh
          ? geometryFromOcct(authoritativeMesh)
          : new THREE.SphereGeometry(0.14, 12, 8);
      const material =
        !local && !authoritativeMesh
          ? new THREE.MeshBasicMaterial({
              color: evaluated?.status === "error" ? 0xff625f : 0xe5a96a,
              wireframe: true,
              depthTest: false,
            })
          : materialForLevel(solid.material, solid.id, solid.levelId);
      const mesh = new THREE.Mesh(geometry, material);
      if (local || authoritativeMesh)
        mesh.userData.materialKind = solid.material;
      mesh.userData.materialFaded = fadedFor(solid.id, solid.levelId);
      mesh.position.y = elevationFor(solid.levelId);
      if (!local && !authoritativeMesh) {
        mesh.position.x =
          profile.reduce((sum, point) => sum + point[0], 0) / profile.length;
        mesh.position.z =
          profile.reduce((sum, point) => sum + point[2], 0) / profile.length;
        mesh.position.y +=
          (solid.profile[0]?.[1] ?? 0) + Math.max(0.14, solid.height / 2);
        mesh.userData.geometryStatus = evaluated?.status ?? "missing";
      }
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.userData.elementId = solid.id;
      mesh.userData.directSolidId = solid.id;
      group.add(mesh);
    }
    for (const instance of project.componentInstances) {
      // An open component is shown by its solids instead.
      if (instance.id === component?.instanceId) continue;
      if (!visibleLevel(instance.levelId)) continue;
      const definition = project.componentDefinitions.find(
        (item) => item.id === instance.definitionId,
      );
      if (!definition) continue;
      const resolved = resolveComponentInstance(definition, instance);
      const instanceGroup = new THREE.Group();
      instanceGroup.position.set(
        resolved.position[0],
        elevationFor(instance.levelId) + resolved.position[1],
        resolved.position[2],
      );
      instanceGroup.rotation.y = resolved.rotation;
      instanceGroup.scale.set(...resolved.scale);
      instanceGroup.userData.elementId = instance.id;
      instanceGroup.userData.componentInstanceId = instance.id;
      for (const solid of resolved.solids) {
        const profileEdit =
          profilePreview?.kind === "component" &&
          profilePreview.definitionId === definition.id &&
          profilePreview.solidId === solid.id
            ? profilePreview
            : null;
        const profile = profileEdit?.profile ?? solid.profile;
        const holes = profileEdit?.holes ?? solid.holes;
        const evaluated = profileEdit
          ? null
          : evaluatedGeometryCache.get(solid.geometry);
        const authoritativeMesh =
          evaluated?.status === "ready" ? evaluated.mesh : null;
        const local =
          Boolean(profileEdit) ||
          (!authoritativeMesh &&
            (evaluated?.status !== "error" ||
              isGeometryEngineAbsent(evaluated.error)) &&
            solid.geometry.recipe.kind === "extrusion");
        const geometry = local
          ? extrusionGeometry(profile, holes, solid.height)
          : authoritativeMesh
            ? geometryFromOcct(authoritativeMesh)
            : new THREE.SphereGeometry(0.14, 12, 8);
        const material =
          !local && !authoritativeMesh
            ? new THREE.MeshBasicMaterial({
                color: evaluated?.status === "error" ? 0xff625f : 0xe5a96a,
                wireframe: true,
                depthTest: false,
              })
            : materialForLevel(solid.material, instance.id, instance.levelId);
        const mesh = new THREE.Mesh(geometry, material);
        if (local || authoritativeMesh) {
          mesh.userData.materialKind = solid.material;
          mesh.userData.materialFaded = fadedFor(instance.id, instance.levelId);
        }
        if (!local && !authoritativeMesh) {
          mesh.position.set(0, Math.max(0.14, solid.height / 2), 0);
          mesh.userData.geometryStatus = evaluated?.status ?? "missing";
        }
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        mesh.userData.elementId = instance.id;
        mesh.userData.componentInstanceId = instance.id;
        mesh.userData.componentSolidId = solid.id;
        instanceGroup.add(mesh);
      }
      group.add(instanceGroup);
    }
    for (const grid of project.grids) {
      if (explore || !visibleLevel(grid.levelId)) continue;
      const y = elevationFor(grid.levelId) + 0.06;
      const line = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints([
          new THREE.Vector3(grid.start[0], y, grid.start[2]),
          new THREE.Vector3(grid.end[0], y, grid.end[2]),
        ]),
        new THREE.LineDashedMaterial({
          color: 0x65a9d9,
          dashSize: 0.35,
          gapSize: 0.18,
        }),
      );
      line.computeLineDistances();
      line.userData.elementId = grid.id;
      line.userData.gridLine = true;
      group.add(line);
      group.add(
        createLabelSprite(
          grid.name,
          [grid.start[0], y + 0.03, grid.start[2]],
          grid.id,
          0.55,
        ),
      );
    }
    if (viewMode === "plan") {
      const activeLevel = project.activeLevelId;
      const activeElevation = elevationFor(activeLevel);
      for (const dimension of project.dimensions.filter(
        (item) => item.levelId === activeLevel,
      )) {
        const dx = dimension.end[0] - dimension.start[0];
        const dz = dimension.end[2] - dimension.start[2];
        const length = Math.hypot(dx, dz);
        if (length < 0.001) continue;
        const nx = -dz / length;
        const nz = dx / length;
        const lineY = activeElevation + 0.08;
        const a = new THREE.Vector3(
          dimension.start[0] + nx * dimension.offset,
          lineY,
          dimension.start[2] + nz * dimension.offset,
        );
        const b = new THREE.Vector3(
          dimension.end[0] + nx * dimension.offset,
          lineY,
          dimension.end[2] + nz * dimension.offset,
        );
        const geometry = new THREE.BufferGeometry().setFromPoints([
          new THREE.Vector3(dimension.start[0], lineY, dimension.start[2]),
          a,
          b,
          new THREE.Vector3(dimension.end[0], lineY, dimension.end[2]),
        ]);
        const line = new THREE.Line(
          geometry,
          new THREE.LineBasicMaterial({
            color: 0xf2eee5,
          }),
        );
        line.userData.elementId = dimension.id;
        line.userData.dimensionLine = true;
        group.add(line);
        group.add(
          createLabelSprite(
            `${length.toFixed(2)} m`,
            [(a.x + b.x) / 2, activeElevation + 0.1, (a.z + b.z) / 2],
            dimension.id,
          ),
        );
      }
      for (const annotation of project.annotations.filter(
        (item) => item.levelId === activeLevel,
      ))
        group.add(
          createLabelSprite(
            annotation.text,
            [
              annotation.position[0],
              activeElevation + 0.1,
              annotation.position[2],
            ],
            annotation.id,
            1.25,
          ),
        );
      for (const tag of project.roomTags.filter(
        (item) => item.levelId === activeLevel,
      )) {
        const room = project.rooms.find((item) => item.id === tag.roomId);
        if (room)
          group.add(
            createLabelSprite(
              `${room.name}\n${room.area.toFixed(1)} m²`,
              [tag.position[0], activeElevation + 0.11, tag.position[2]],
              tag.id,
              1.1,
            ),
          );
      }
      for (const callout of project.sectionCallouts.filter(
        (item) => item.levelId === activeLevel,
      )) {
        const lineY = activeElevation + 0.09;
        const line = new THREE.Line(
          new THREE.BufferGeometry().setFromPoints([
            new THREE.Vector3(callout.start[0], lineY, callout.start[2]),
            new THREE.Vector3(callout.end[0], lineY, callout.end[2]),
          ]),
          new THREE.LineDashedMaterial({
            color: 0xe5a96a,
            dashSize: 0.25,
            gapSize: 0.12,
          }),
        );
        line.computeLineDistances();
        line.userData.elementId = callout.id;
        group.add(line);
        group.add(
          createLabelSprite(
            callout.name,
            [callout.start[0], activeElevation + 0.11, callout.start[2]],
            callout.id,
          ),
        );
      }
    }
    const hidden = hiddenIds(project);
    if (hidden.size)
      for (const child of [...group.children])
        if (hidden.has(child.userData.elementId as string)) {
          group.remove(child);
          child.traverse((object) => {
            if (object instanceof THREE.Mesh || object instanceof THREE.Line)
              object.geometry.dispose();
          });
        }
  }, [
    architecturalAssemblies,
    assetRetryToken,
    geometryVersion,
    presentationContext,
    profilePreview,
    project,
    component,
    reach,
    viewMode,
    explore,
    isolateActiveLevel,
    levelWindow,
    showRoofs,
  ]);

  useEffect(() => {
    const group = modelGroupRef.current;
    const materials = modelMaterialsRef.current;
    if (!materials) return;
    const selected = new Set(selectedIds);
    const doomed: THREE.Object3D[] = [];
    group.traverse((object) => {
      if (object.userData.selectionOverlay) doomed.push(object);
    });
    for (const object of doomed) {
      object.parent?.remove(object);
      disposeObjectResources(object);
    }
    group.traverse((object) => {
      const id = object.userData.elementId as string | undefined;
      if (!id) return;
      if (
        object instanceof THREE.Mesh &&
        typeof object.userData.materialKind === "string" &&
        object.userData.materialKind
      ) {
        object.material = materials(
          object.userData.materialKind,
          selected.has(id),
          Boolean(object.userData.materialFaded),
        );
      }
      if (object.userData.roomFill && object instanceof THREE.Mesh) {
        const material = object.material as THREE.MeshBasicMaterial;
        material.color.set(selected.has(id) ? 0xe5a96a : 0x71866b);
        material.opacity = selected.has(id) ? 0.38 : 0.16;
      }
      if (object.userData.gridLine && object instanceof THREE.Line) {
        (object.material as THREE.LineDashedMaterial).color.set(
          selected.has(id) ? 0xf0b474 : 0x65a9d9,
        );
      }
      if (object.userData.dimensionLine && object instanceof THREE.Line) {
        (object.material as THREE.LineBasicMaterial).color.set(
          selected.has(id) ? 0xf0b474 : 0xf2eee5,
        );
      }
    });
    const elevationFor = (levelId: string) =>
      project.levels.find((level) => level.id === levelId)?.elevation ?? 0;
    const addOverlay = (object: THREE.Object3D, parent: THREE.Object3D) => {
      object.userData.selectionOverlay = true;
      parent.add(object);
    };
    const addProfileHandles = (
      parent: THREE.Object3D,
      profile: Vec3[],
      y: number,
      data: Record<string, string | number>,
      valid: boolean,
    ) => {
      const color = valid ? 0x62c7ff : 0xff625f;
      profile.forEach((point, index) => {
        const vertex = new THREE.Mesh(
          new THREE.SphereGeometry(0.12, 14, 10),
          new THREE.MeshBasicMaterial({ color, depthTest: false }),
        );
        vertex.position.set(point[0], y, point[2]);
        vertex.renderOrder = 20;
        vertex.userData.profileHandle = { ...data, type: "vertex", index };
        vertex.userData.elementId = data.id;
        addOverlay(vertex, parent);
        const nextIndex = (index + 1) % profile.length;
        const next = profile[nextIndex];
        const dx = next[0] - point[0];
        const dz = next[2] - point[2];
        const length = Math.hypot(dx, dz);
        const edge = new THREE.Mesh(
          new THREE.BoxGeometry(length, 0.07, 0.09),
          new THREE.MeshBasicMaterial({
            color,
            transparent: true,
            opacity: 0.85,
            depthTest: false,
          }),
        );
        edge.position.set(
          (point[0] + next[0]) / 2,
          y,
          (point[2] + next[2]) / 2,
        );
        edge.rotation.y = -Math.atan2(dz, dx);
        edge.renderOrder = 19;
        edge.userData.profileHandle = {
          ...data,
          type: "edge",
          index,
          nextIndex,
        };
        edge.userData.elementId = data.id;
        addOverlay(edge, parent);
      });
    };
    for (const wall of project.walls) {
      if (!selected.has(wall.id)) continue;
      for (const point of [wall.start, wall.end]) {
        const grip = new THREE.Mesh(
          new THREE.SphereGeometry(viewMode === "plan" ? 0.12 : 0.09, 16, 10),
          new THREE.MeshBasicMaterial({ color: 0xf0b474 }),
        );
        grip.position.set(
          point[0],
          elevationFor(wall.levelId) +
            (viewMode === "plan" ? 0.08 : wall.height / 2),
          point[2],
        );
        grip.userData.elementId = wall.id;
        grip.userData.wallId = wall.id;
        addOverlay(grip, group);
      }
    }
    const handledInstances = new Set<string>();
    group.traverse((object) => {
      if (!(object instanceof THREE.Mesh) || object.userData.selectionOverlay)
        return;
      const id = object.userData.elementId as string | undefined;
      if (!id || !selected.has(id)) return;
      if (object.userData.directSolidId === id) {
        const edges = new THREE.LineSegments(
          new THREE.EdgesGeometry(object.geometry),
          new THREE.LineBasicMaterial({ color: 0xf6c083 }),
        );
        edges.rotation.copy(object.rotation);
        edges.position.copy(object.position);
        edges.userData.elementId = id;
        edges.userData.directSolidId = id;
        addOverlay(edges, object.parent ?? group);
        if (editingProfile) {
          const solid = project.directSolids.find((item) => item.id === id);
          if (!solid) return;
          const preview =
            profilePreview?.kind === "direct" && profilePreview.id === solid.id
              ? profilePreview
              : null;
          const profile = preview?.profile ?? solid.profile;
          const holes = preview?.holes ?? solid.holes;
          const base = solid.profile[0]?.[1] ?? 0;
          const { height } = solid;
          addProfileHandles(
            group,
            profile,
            elevationFor(solid.levelId) + base + height + 0.06,
            { kind: "direct", id: solid.id, solidId: solid.id },
            preview?.valid ?? true,
          );
          holes.forEach((hole, holeIndex) =>
            addProfileHandles(
              group,
              hole,
              elevationFor(solid.levelId) + base + height + 0.07,
              {
                kind: "direct",
                id: solid.id,
                solidId: solid.id,
                holeIndex,
              },
              preview?.valid ?? true,
            ),
          );
        }
      }
      if (object.userData.componentInstanceId === id) {
        const edges = new THREE.LineSegments(
          new THREE.EdgesGeometry(object.geometry),
          new THREE.LineBasicMaterial({ color: 0x69b7ff }),
        );
        edges.rotation.copy(object.rotation);
        edges.userData.elementId = id;
        edges.userData.componentInstanceId = id;
        addOverlay(edges, object.parent ?? group);
        if (editingProfile && !handledInstances.has(id)) {
          handledInstances.add(id);
          const instance = project.componentInstances.find(
            (item) => item.id === id,
          );
          const definition = project.componentDefinitions.find(
            (item) => item.id === instance?.definitionId,
          );
          if (!instance || !definition) return;
          const resolved = resolveComponentInstance(definition, instance);
          for (const item of resolved.solids) {
            const preview =
              profilePreview?.kind === "component" &&
              profilePreview.definitionId === definition.id &&
              profilePreview.solidId === item.id
                ? profilePreview
                : null;
            addProfileHandles(
              object.parent ?? group,
              preview?.profile ?? item.profile,
              item.height + 0.06,
              {
                kind: "component",
                id: instance.id,
                definitionId: definition.id,
                solidId: item.id,
              },
              preview?.valid ?? true,
            );
          }
        }
      }
    });
    needsFrame.current = true;
  }, [
    editingProfile,
    profilePreview,
    project,
    component,
    selectedIds,
    viewMode,
    geometryVersion,
    architecturalAssemblies,
  ]);

  useEffect(() => {
    const group = entourageGroupRef.current;
    clearAndDispose(group);
    if (
      viewMode !== "perspective" ||
      project.visualization.assetInstances.length === 0
    )
      return;
    const camera = cameraRef.current;
    const loader = new GLTFLoader();
    const alive = { value: true };
    const grouped = new Map<
      string,
      typeof project.visualization.assetInstances
    >();
    for (const instance of project.visualization.assetInstances) {
      const asset = entourageAsset(instance.assetId);
      if (!asset) continue;
      const distance = camera
        ? camera.position.distanceTo(new THREE.Vector3(...instance.position))
        : 12;
      const lod = entourageLod(asset, distance);
      const key = `${instance.assetId}:${lod}`;
      grouped.set(key, [...(grouped.get(key) ?? []), instance]);
    }
    for (const [key, instances] of grouped) {
      const separator = key.lastIndexOf(":");
      const assetId = key.slice(0, separator);
      const lod = key.slice(separator + 1) as EntourageLod;
      const url = entourageUrl(assetId, lod);
      if (!url) continue;
      visualAssetLibrary.report({
        kind: "entourage",
        assetId,
        paths: [url],
        status: "loading",
      });
      loader.load(
        url,
        (gltf) => {
          if (!alive.value) return;
          needsFrame.current = true;
          gltf.scene.updateMatrixWorld(true);
          gltf.scene.traverse((object) => {
            if (!(object instanceof THREE.Mesh)) return;
            const geometry = object.geometry.clone();
            geometry.applyMatrix4(object.matrixWorld);
            const material = Array.isArray(object.material)
              ? object.material[0].clone()
              : object.material.clone();
            const mesh = new THREE.InstancedMesh(
              geometry,
              material,
              instances.length,
            );
            const matrix = new THREE.Matrix4();
            const quaternion = new THREE.Quaternion();
            const position = new THREE.Vector3();
            const scale = new THREE.Vector3();
            instances.forEach((instance, index) => {
              position.set(...instance.position);
              quaternion.setFromEuler(new THREE.Euler(...instance.rotation));
              scale.set(...instance.scale);
              matrix.compose(position, quaternion, scale);
              mesh.setMatrixAt(index, matrix);
            });
            mesh.instanceMatrix.needsUpdate = true;
            mesh.castShadow = true;
            mesh.receiveShadow = true;
            mesh.userData.assetId = assetId;
            mesh.userData.assetLod = lod;
            mesh.userData.instanceIds = instances.map(({ id }) => id);
            group.add(mesh);
          });
          visualAssetLibrary.report({
            kind: "entourage",
            assetId,
            paths: [url],
            status: "ready",
          });
        },
        undefined,
        (error) => {
          if (!alive.value) return;
          visualAssetLibrary.report({
            kind: "entourage",
            assetId,
            paths: [url],
            status: "failed",
            message: error instanceof Error ? error.message : String(error),
          });
        },
      );
    }
    return () => {
      alive.value = false;
      clearAndDispose(group);
    };
  }, [assetRetryToken, project.visualization.assetInstances, viewMode]);

  const hidingCuts = useCallback(
    (): SectionPlane[] =>
      viewMode === "section"
        ? [
            {
              id: "section-view",
              name: "Section view",
              normal: [1, 0, 0],
              offset: sectionX,
              active: true,
            },
          ]
        : activeCuts(useEditorStore.getState().project, viewMode),
    [sectionX, viewMode],
  );
  useEffect(() => {
    const renderer = rendererRef.current,
      camera = cameraRef.current,
      scene = sceneRef.current;
    if (!renderer || !camera || !scene || explore) return;
    const canvas = renderer.domElement,
      raycaster = new THREE.Raycaster(),
      pointer = new THREE.Vector2();
    const cast = (event: MouseEvent) => {
      const rect = canvas.getBoundingClientRect();
      pointer.set(
        ((event.clientX - rect.left) / rect.width) * 2 - 1,
        -((event.clientY - rect.top) / rect.height) * 2 + 1,
      );
      raycaster.setFromCamera(pointer, camera);
    };
    const planePoint = (event: PointerEvent, y = 0) => {
      cast(event);
      const point = new THREE.Vector3();
      return raycaster.ray.intersectPlane(
        new THREE.Plane(new THREE.Vector3(0, 1, 0), -y),
        point,
      );
    };
    const groundPoint = (event: PointerEvent) =>
      planePoint(event, project.level.elevation);
    const snapTolerance = (point: THREE.Vector3) =>
      snapToleranceForCamera(
        camera,
        point,
        canvas.clientHeight,
        10,
        Math.min(snapStep, 0.04),
      );
    const modelMeshes = () => {
      const found: THREE.Mesh[] = [];
      modelGroupRef.current.traverse((object) => {
        const id = elementIdOf(object);
        if (
          object instanceof THREE.Mesh &&
          id &&
          !object.userData.selectionOverlay &&
          !object.userData.geometryStatus &&
          !object.userData.roomFill &&
          insideSession(component, project, id)
        )
          found.push(object);
      });
      return found;
    };
    const snapAt = (
      point: THREE.Vector3,
      origin?: Vec3,
      target?: (typeof project.directSolids)[number],
    ) => {
      const points = target ? solidProfileSnapPoints([target]) : profilePoints;
      const flat = snapPoint(
        [point.x, 0, point.z],
        snapWalls,
        origin,
        snapTolerance(point),
        target ? [] : snapGrids,
        profileRef.current.length ? points.concat(profileRef.current) : points,
        snapStep,
        activeTool === "wall" ? wallAxis : "Free",
      );
      if (flat.mode !== "grid" || target || viewMode === "section") return flat;
      // Slabs, columns, beams and components offer their corners as well.
      const screen = point.clone().project(camera);
      const view = {
        camera,
        width: canvas.clientWidth,
        height: canvas.clientHeight,
        pointer: [
          ((screen.x + 1) / 2) * canvas.clientWidth,
          ((1 - screen.y) / 2) * canvas.clientHeight,
        ] as [number, number],
        ray: raycaster.ray.clone(),
      };
      const onLevel = (at: THREE.Vector3) =>
        viewMode === "plan" || Math.abs(at.y - project.level.elevation) < 0.03;
      const found = snapToGuides(
        view,
        project.authoring.guides ?? [],
        snapToScene(view, modelMeshes(), null, onLevel),
        onLevel,
      );
      const mode: SnapMode | null | undefined =
        found?.kind === "guide"
          ? "edge"
          : found?.kind === "edge" || found?.kind === "face"
            ? null
            : found?.kind;
      return found && mode
        ? { point: [found.point.x, 0, found.point.z] as Vec3, mode }
        : flat;
    };
    const renderPreview = (start: Vec3, end: Vec3, mode: SnapMode) => {
      needsFrame.current = true;
      const preview = previewGroupRef.current;
      clearAndDispose(preview);
      const y = drawPlaneYRef.current + 0.035;
      const sourcePoints =
        (activeTool === "line" ||
          activeTool === "freehand" ||
          activeTool === "polygonOpening") &&
        profileRef.current.length
          ? [...profileRef.current, end]
          : [start, end];
      const points = sourcePoints.map(
        (point) => new THREE.Vector3(point[0], y, point[2]),
      );
      const line = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(points),
        new THREE.LineBasicMaterial({ color: 0xe5a96a }),
      );
      const marker = new THREE.Mesh(
        new THREE.RingGeometry(0.08, 0.13, 20),
        new THREE.MeshBasicMaterial({
          color: mode === "grid" ? 0x88867f : 0xf0b474,
          side: THREE.DoubleSide,
        }),
      );
      marker.rotation.x = -Math.PI / 2;
      marker.position.set(end[0], y, end[2]);
      if (activeTool === "polygonOpening") {
        const target = project.directSolids.find(
          (solid) => solid.id === cutTargetRef.current,
        );
        const candidate = [...profileRef.current, end];
        const canValidate = candidate.length >= 3;
        const valid =
          !canValidate ||
          (target !== undefined &&
            normalizeCompoundProfile(target.profile, [
              ...target.holes,
              candidate,
            ]) !== null);
        const color = valid ? 0xe5a96a : 0xff625f;
        const polygon = new THREE.LineLoop(
          new THREE.BufferGeometry().setFromPoints(points),
          new THREE.LineBasicMaterial({ color }),
        );
        (marker.material as THREE.MeshBasicMaterial).color.set(color);
        preview.add(polygon, marker);
      } else if (activeTool === "circle") {
        const profile = circleProfile(start, end);
        const outline = new THREE.LineLoop(
          new THREE.BufferGeometry().setFromPoints(
            profile.map((point) => new THREE.Vector3(point[0], y, point[2])),
          ),
          new THREE.LineBasicMaterial({ color: 0xe5a96a }),
        );
        preview.add(outline, marker);
      } else if (activeTool === "rectangle" || activeTool === "cutOpening") {
        const rectanglePoints: Vec3[] = [
          start,
          [end[0], 0, start[2]],
          end,
          [start[0], 0, end[2]],
        ];
        const cutTarget = cutTargetRef.current
          ? project.directSolids.find(
              (solid) => solid.id === cutTargetRef.current,
            )
          : undefined;
        const cutValid =
          activeTool !== "cutOpening" ||
          (cutTarget !== undefined &&
            Math.abs(end[0] - start[0]) >= 0.1 &&
            Math.abs(end[2] - start[2]) >= 0.1 &&
            normalizeCompoundProfile(cutTarget.profile, [
              ...cutTarget.holes,
              rectanglePoints,
            ]) !== null);
        const color = cutValid ? 0xe5a96a : 0xff625f;
        const rectangle = new THREE.LineLoop(
          new THREE.BufferGeometry().setFromPoints(
            rectanglePoints.map(
              (point) => new THREE.Vector3(point[0], y, point[2]),
            ),
          ),
          new THREE.LineBasicMaterial({ color }),
        );
        (marker.material as THREE.MeshBasicMaterial).color.set(color);
        preview.add(rectangle, marker);
      } else preview.add(line, marker);
    };
    const processPointerMove = (event: PointerEvent) => {
      if (isCanvasTool(activeTool)) return;
      if (explore || navigationMode === "walk" || navigationMode === "fly")
        return;
      if (profileEditRef.current && activeTool === "profileEdit") {
        const edit = profileEditRef.current;
        const point = planePoint(event, edit.planeY);
        if (!point) return;
        let current: Vec3 = [point.x, 0, point.z];
        if (edit.kind === "component") {
          const instance = project.componentInstances.find(
            (item) => item.id === edit.id,
          );
          if (!instance) return;
          const dx = point.x - instance.position[0];
          const dz = point.z - instance.position[2];
          const cosine = Math.cos(instance.rotation);
          const sine = Math.sin(instance.rotation);
          current = [
            (dx * cosine - dz * sine) / instance.scale[0],
            0,
            (dx * sine + dz * cosine) / instance.scale[2],
          ];
        }
        current = [
          Math.round(current[0] * 10) / 10,
          0,
          Math.round(current[2] * 10) / 10,
        ];
        const delta: Vec3 = [
          current[0] - edit.start[0],
          0,
          current[2] - edit.start[2],
        ];
        const profile = edit.source.map((source, index) =>
          edit.indices.includes(index)
            ? ([source[0] + delta[0], 0, source[2] + delta[2]] as Vec3)
            : source,
        );
        const sourceSolid =
          edit.kind === "direct"
            ? project.directSolids.find((solid) => solid.id === edit.id)
            : project.componentDefinitions
                .find((definition) => definition.id === edit.definitionId)
                ?.solids.find((solid) => solid.id === edit.solidId);
        if (!sourceSolid) return;
        const holes = sourceSolid.holes.map((hole, holeIndex) =>
          holeIndex === edit.holeIndex ? profile : hole,
        );
        const outerProfile =
          edit.holeIndex === undefined ? profile : sourceSolid.profile;
        const valid = normalizeCompoundProfile(outerProfile, holes) !== null;
        const previewKey = `profile:${edit.id}:${delta[0]}:${delta[2]}:${valid}`;
        if (interactionPreviewKeyRef.current === previewKey) return;
        interactionPreviewKeyRef.current = previewKey;
        setProfilePreview({
          kind: edit.kind,
          id: edit.id,
          definitionId: edit.definitionId,
          solidId: edit.solidId,
          profile: outerProfile,
          holes,
          valid,
        });
        setMeasurement(`${delta[0].toFixed(1)}, ${delta[2].toFixed(1)}`);
        setHint(
          `${edit.indices.length === 1 ? "Move vertex" : "Move edge"} · Δ ${delta[0].toFixed(1)}, ${delta[2].toFixed(1)} m${valid ? "" : " · invalid profile"}`,
        );
        return;
      }
      if (dragStartRef.current && activeTool === "select") {
        const point = groundPoint(event);
        if (!point) return;
        const delta: Vec3 = [
          Math.round((point.x - dragStartRef.current[0]) / snapStep) * snapStep,
          0,
          Math.round((point.z - dragStartRef.current[2]) / snapStep) * snapStep,
        ];
        needsFrame.current = true;
        dragDeltaRef.current = delta;
        for (const child of modelGroupRef.current.children) {
          if (!selectedIds.includes(child.userData.elementId as string))
            continue;
          const base = child.userData.dragBase as THREE.Vector3 | undefined;
          if (base)
            child.position.set(base.x + delta[0], base.y, base.z + delta[2]);
        }
        setHint(
          `Move selection · Δ ${delta[0].toFixed(3)}, ${delta[2].toFixed(3)} m`,
        );
        return;
      }
      if (
        !drawStartRef.current ||
        (activeTool !== "wall" &&
          activeTool !== "slab" &&
          activeTool !== "roof" &&
          activeTool !== "stair" &&
          activeTool !== "grid" &&
          activeTool !== "beam" &&
          activeTool !== "line" &&
          activeTool !== "circle" &&
          activeTool !== "freehand" &&
          activeTool !== "rectangle" &&
          activeTool !== "cutOpening" &&
          activeTool !== "polygonOpening" &&
          activeTool !== "dimension" &&
          activeTool !== "section")
      )
        return;
      const point = planePoint(event, drawPlaneYRef.current);
      if (!point) return;
      const cutTarget = cutTargetRef.current
        ? project.directSolids.find(
            (solid) => solid.id === cutTargetRef.current,
          )
        : undefined;
      if (activeTool === "wall") wallPointer.current = event;
      const result = snapAt(point, drawStartRef.current, cutTarget);
      const previewKey = `draw:${activeTool}:${result.mode}:${result.point.join(":")}`;
      if (interactionPreviewKeyRef.current === previewKey) return;
      interactionPreviewKeyRef.current = previewKey;
      drawEndRef.current = result.point;
      setSnapMode(result.mode);
      if (!editingLength.current)
        setMeasurement(
          Math.hypot(
            result.point[0] - drawStartRef.current[0],
            result.point[2] - drawStartRef.current[2],
          ).toFixed(3),
        );
      renderPreview(drawStartRef.current, result.point, result.mode);
    };
    const onPointerDown = (event: PointerEvent) => {
      if (event.button !== 0 || isCanvasTool(activeTool)) return;
      if (explore || navigationMode === "walk" || navigationMode === "fly")
        return;
      wallPointer.current = null;
      editingLength.current = false;
      interactionPreviewKeyRef.current = "";
      const pickModel = () => {
        cast(event);
        const planes = hidingCuts();
        return raycaster
          .intersectObjects(modelGroupRef.current.children, true)
          .find((hit) => {
            const id = elementIdOf(hit.object);
            return (
              (!id || reach(id)) && !isCutAway(planes, hit.point.toArray())
            );
          });
      };
      if (activeTool === "profileEdit") {
        const modelHit = pickModel();
        const handle = modelHit?.object.userData.profileHandle as
          | {
              kind: "direct" | "component";
              id: string;
              definitionId?: string;
              solidId: string;
              holeIndex?: number;
              type: "vertex" | "edge";
              index: number;
              nextIndex?: number;
            }
          | undefined;
        if (!handle) {
          const instanceId = modelHit?.object.userData.componentInstanceId as
            string | undefined;
          const directId = modelHit?.object.userData.directSolidId as
            string | undefined;
          const targetId = instanceId ?? directId;
          if (targetId) select(targetId);
          setHint(
            targetId
              ? instanceId
                ? "Linked definition selected · drag a blue vertex or edge to update every instance"
                : "Solid selected · drag a blue vertex or edge"
              : "Select a generic solid or component instance to edit its profile",
          );
          return;
        }
        const definition = project.componentDefinitions.find(
          (item) => item.id === handle.definitionId,
        );
        const sourceSolid =
          handle.kind === "direct"
            ? project.directSolids.find((item) => item.id === handle.solidId)
            : definition?.solids.find((item) => item.id === handle.solidId);
        const source =
          handle.holeIndex === undefined
            ? sourceSolid?.profile
            : sourceSolid?.holes[handle.holeIndex];
        if (!source || !modelHit) return;
        const world = modelHit.point;
        const indices =
          handle.type === "edge"
            ? [handle.index, handle.nextIndex!]
            : [handle.index];
        const start: Vec3 = [
          indices.reduce((sum, index) => sum + source[index][0], 0) /
            indices.length,
          0,
          indices.reduce((sum, index) => sum + source[index][2], 0) /
            indices.length,
        ];
        profileEditRef.current = {
          kind: handle.kind,
          id: handle.id,
          definitionId: handle.definitionId,
          solidId: handle.solidId,
          holeIndex: handle.holeIndex,
          indices,
          source: source.map((point) => [...point] as Vec3),
          start,
          planeY: world.y,
        };
        setSelectedHole(
          handle.holeIndex === undefined
            ? null
            : {
                kind: handle.kind,
                id: handle.id,
                definitionId: handle.definitionId,
                solidId: handle.solidId,
                holeIndex: handle.holeIndex,
              },
        );
        setProfilePreview({
          kind: handle.kind,
          id: handle.id,
          definitionId: handle.definitionId,
          solidId: handle.solidId,
          profile: sourceSolid!.profile,
          holes: sourceSolid!.holes,
          valid: true,
        });
        controlsRef.current!.enabled = false;
        setHint(
          `${handle.type === "edge" ? "Move edge" : "Move vertex"} · snaps to 0.1 m`,
        );
        return;
      }
      if (activeTool === "column") {
        const point = groundPoint(event);
        if (point) {
          const result = snapAt(point, undefined);
          createColumn(result.point);
          setHint("Column created");
        }
        return;
      }
      if (activeTool === "text") {
        const point = groundPoint(event);
        if (point) {
          createAnnotation([point.x, 0, point.z]);
          setHint("Annotation created · edit text in the inspector");
        }
        return;
      }
      if (activeTool === "door" || activeTool === "window") {
        const modelHit = pickModel();
        const wallId = modelHit?.object.userData.wallId as string | undefined;
        const wall = project.walls.find((item) => item.id === wallId);
        if (!wall || !modelHit) {
          setHint("Choose a wall face for the opening");
          return;
        }
        const dx = wall.end[0] - wall.start[0],
          dz = wall.end[2] - wall.start[2],
          length = Math.hypot(dx, dz);
        const offset =
          ((modelHit.point.x - wall.start[0]) * dx +
            (modelHit.point.z - wall.start[2]) * dz) /
          length;
        createOpening(activeTool, wall.id, offset);
        setHint(
          `${activeTool === "door" ? "Door" : "Window"} hosted in ${wall.name}`,
        );
        return;
      }
      if (activeTool === "line" || activeTool === "freehand") {
        const point = groundPoint(event);
        if (!point) return;
        const last = profileRef.current[profileRef.current.length - 1];
        const result = snapAt(point, last);
        if (!profileRef.current.length) {
          profileRef.current = [result.point];
          drawStartRef.current = result.point;
          drawEndRef.current = result.point;
          controlsRef.current!.enabled = false;
          setHint(
            `${activeTool === "freehand" ? "Freehand" : "Line"} started · add vertices and close on the first point`,
          );
          return;
        }
        const first = profileRef.current[0];
        const closes =
          Math.hypot(result.point[0] - first[0], result.point[2] - first[2]) <=
          0.01;
        if (closes && profileRef.current.length >= 3) {
          createProfile(profileRef.current);
          profileRef.current = [];
          drawStartRef.current = null;
          drawEndRef.current = null;
          clearAndDispose(previewGroupRef.current);
          setMeasurement("");
          controlsRef.current!.enabled = orbitControlsEnabledRef.current;
          setHint("Closed face created");
        } else if (
          !last ||
          Math.hypot(result.point[0] - last[0], result.point[2] - last[2]) >=
            0.1
        ) {
          profileRef.current = [...profileRef.current, result.point];
          drawStartRef.current = result.point;
          drawEndRef.current = result.point;
          setHint(
            `${profileRef.current.length} vertices · close on the first point`,
          );
        }
        return;
      }
      if (activeTool === "polygonOpening") {
        if (!cutTargetRef.current) {
          const modelHit = pickModel();
          const componentId = modelHit?.object.userData.componentInstanceId as
            string | undefined;
          const solidId = modelHit?.object.userData.directSolidId as
            string | undefined;
          const solid = project.directSolids.find(
            (item) => item.id === solidId,
          );
          const elevation = solid
            ? (project.levels.find((level) => level.id === solid.levelId)
                ?.elevation ?? 0) + (solid.profile[0]?.[1] ?? 0)
            : 0;
          const topElevation = solid ? elevation + solid.height : 0;
          const hitTopFace =
            solid !== undefined &&
            modelHit !== undefined &&
            Math.abs(modelHit.point.y - topElevation) <= 0.02;
          if (!solid || !modelHit || !hitTopFace) {
            setHint(
              componentId
                ? "Polygon Opening currently supports standalone solids only"
                : solid
                  ? "Click the solid's top face to begin a polygon opening"
                  : "Click a standalone solid top face to begin a polygon opening",
            );
            return;
          }
          drawPlaneYRef.current = topElevation;
          const point = planePoint(event, topElevation);
          if (!point) return;
          const result = snapAt(point, undefined, solid);
          cutTargetRef.current = solid.id;
          profileRef.current = [result.point];
          drawStartRef.current = result.point;
          drawEndRef.current = result.point;
          select(solid.id);
          controlsRef.current!.enabled = false;
          setHint(
            "Polygon opening started · add vertices and close on the first point",
          );
          return;
        }
        const target = project.directSolids.find(
          (solid) => solid.id === cutTargetRef.current,
        );
        const point = planePoint(event, drawPlaneYRef.current);
        if (!target || !point) return;
        const last = profileRef.current[profileRef.current.length - 1];
        const result = snapAt(point, last, target);
        const first = profileRef.current[0];
        const closes =
          Math.hypot(result.point[0] - first[0], result.point[2] - first[2]) <=
          0.01;
        if (closes && profileRef.current.length >= 3) {
          const valid =
            normalizeCompoundProfile(target.profile, [
              ...target.holes,
              profileRef.current,
            ]) !== null;
          if (valid) createPolygonHole(target.id, profileRef.current);
          profileRef.current = [];
          drawStartRef.current = null;
          drawEndRef.current = null;
          cutTargetRef.current = null;
          drawPlaneYRef.current = project.level.elevation;
          clearAndDispose(previewGroupRef.current);
          needsFrame.current = true;
          setMeasurement("");
          setSnapMode(null);
          controlsRef.current!.enabled = orbitControlsEnabledRef.current;
          setHint(
            valid
              ? "Polygon cut-through opening created"
              : "Invalid polygon opening rejected",
          );
        } else if (
          Math.hypot(result.point[0] - last[0], result.point[2] - last[2]) >=
          0.1
        ) {
          profileRef.current = [...profileRef.current, result.point];
          drawStartRef.current = result.point;
          drawEndRef.current = result.point;
          setHint(
            `${profileRef.current.length} vertices · close on the first point`,
          );
        }
        return;
      }
      if (activeTool === "cutOpening") {
        if (!drawStartRef.current) {
          const modelHit = pickModel();
          const componentId = modelHit?.object.userData.componentInstanceId as
            string | undefined;
          const solidId = modelHit?.object.userData.directSolidId as
            string | undefined;
          const solid = project.directSolids.find(
            (item) => item.id === solidId,
          );
          const elevation = solid
            ? (project.levels.find((level) => level.id === solid.levelId)
                ?.elevation ?? 0) + (solid.profile[0]?.[1] ?? 0)
            : 0;
          const topElevation = solid ? elevation + solid.height : 0;
          const hitTopFace =
            solid !== undefined &&
            modelHit !== undefined &&
            Math.abs(modelHit.point.y - topElevation) <= 0.02;
          if (!solid || !modelHit || !hitTopFace) {
            setHint(
              componentId
                ? "Cut Opening currently supports standalone solids only"
                : solid
                  ? "Click the solid's top face to begin an opening"
                  : "Click the top face of a standalone solid to begin an opening",
            );
            return;
          }
          drawPlaneYRef.current = topElevation;
          const point = planePoint(event, drawPlaneYRef.current);
          if (!point) return;
          const result = snapAt(point, undefined, solid);
          cutTargetRef.current = solid.id;
          drawStartRef.current = result.point;
          drawEndRef.current = result.point;
          select(solid.id);
          controlsRef.current!.enabled = false;
          setSnapMode(result.mode);
          setHint("Opening start set · click the opposite corner");
          return;
        }
        const target = project.directSolids.find(
          (solid) => solid.id === cutTargetRef.current,
        );
        const point = planePoint(event, drawPlaneYRef.current);
        if (!target || !point) return;
        const result = snapAt(point, drawStartRef.current, target);
        const rectangle: Vec3[] = [
          drawStartRef.current,
          [result.point[0], 0, drawStartRef.current[2]],
          result.point,
          [drawStartRef.current[0], 0, result.point[2]],
        ];
        const valid =
          Math.abs(result.point[0] - drawStartRef.current[0]) >= 0.1 &&
          Math.abs(result.point[2] - drawStartRef.current[2]) >= 0.1 &&
          normalizeCompoundProfile(target.profile, [
            ...target.holes,
            rectangle,
          ]) !== null;
        if (valid)
          createRectangularHole(target.id, drawStartRef.current, result.point);
        drawStartRef.current = null;
        drawEndRef.current = null;
        cutTargetRef.current = null;
        drawPlaneYRef.current = project.level.elevation;
        clearAndDispose(previewGroupRef.current);
        needsFrame.current = true;
        setMeasurement("");
        setSnapMode(null);
        controlsRef.current!.enabled = orbitControlsEnabledRef.current;
        setHint(
          valid
            ? "Cut-through opening created"
            : "Invalid opening rejected · keep it inside and clear of other openings",
        );
        return;
      }
      if (
        activeTool === "wall" ||
        activeTool === "slab" ||
        activeTool === "roof" ||
        activeTool === "stair" ||
        activeTool === "grid" ||
        activeTool === "beam" ||
        activeTool === "rectangle" ||
        activeTool === "circle" ||
        activeTool === "dimension" ||
        activeTool === "section"
      ) {
        const point = groundPoint(event);
        if (!point) return;
        const result = snapAt(point, drawStartRef.current ?? undefined);
        if (!drawStartRef.current) {
          drawStartRef.current = result.point;
          drawEndRef.current = result.point;
          controlsRef.current!.enabled = false;
          setSnapMode(result.mode);
          setHint(
            `${activeTool} start set · move pointer, click endpoint, or enter length`,
          );
        } else {
          activeTool === "wall"
            ? createWall(drawStartRef.current, result.point)
            : activeTool === "slab"
              ? createSlab(drawStartRef.current, result.point)
              : activeTool === "roof"
                ? createRoof(drawStartRef.current, result.point)
                : activeTool === "stair"
                  ? createStair(drawStartRef.current, result.point)
                  : activeTool === "grid"
                    ? createGrid(drawStartRef.current, result.point)
                    : activeTool === "beam"
                      ? createBeam(drawStartRef.current, result.point)
                      : activeTool === "rectangle"
                        ? createRectangle(drawStartRef.current, result.point)
                        : activeTool === "circle"
                          ? createProfile(
                              circleProfile(drawStartRef.current, result.point),
                            )
                          : activeTool === "dimension"
                            ? createDimension(
                                drawStartRef.current,
                                result.point,
                              )
                            : createSectionCallout(
                                drawStartRef.current,
                                result.point,
                              );
          drawStartRef.current = null;
          drawEndRef.current = null;
          clearAndDispose(previewGroupRef.current);
          setMeasurement("");
          controlsRef.current!.enabled = orbitControlsEnabledRef.current;
          setHint(`${activeTool} created`);
        }
        return;
      }
      const modelHit = pickModel();
      const hitId = (modelHit?.object.userData.elementId as string) ?? null;
      const additive = event.ctrlKey || event.metaKey || event.shiftKey;
      if (!hitId || additive || !selectedIds.includes(hitId))
        select(hitId, additive);
      if (hitId && !additive && viewMode === "plan") {
        const movable =
          project.walls.some((item) => item.id === hitId) ||
          project.slabs.some((item) => item.id === hitId) ||
          project.roofs.some((item) => item.id === hitId) ||
          project.stairs.some((item) => item.id === hitId) ||
          project.grids.some((item) => item.id === hitId) ||
          project.columns.some((item) => item.id === hitId) ||
          project.beams.some((item) => item.id === hitId) ||
          project.directSolids.some((item) => item.id === hitId) ||
          project.componentInstances.some((item) => item.id === hitId) ||
          project.dimensions.some((item) => item.id === hitId) ||
          project.annotations.some((item) => item.id === hitId) ||
          project.roomTags.some((item) => item.id === hitId) ||
          project.sectionCallouts.some((item) => item.id === hitId);
        const point = groundPoint(event);
        if (movable && point) {
          dragStartRef.current = [point.x, 0, point.z];
          dragDeltaRef.current = [0, 0, 0];
          const moving = useEditorStore.getState().selectedIds;
          for (const child of modelGroupRef.current.children) {
            if (moving.includes(child.userData.elementId as string))
              child.userData.dragBase = child.position.clone();
          }
          controlsRef.current!.enabled = false;
        }
      }
    };
    const onPointerUp = () => {
      interactionPreviewKeyRef.current = "";
      if (profileEditRef.current) {
        const edit = profileEditRef.current;
        const preview = profilePreview;
        if (preview?.valid && preview.solidId === edit.solidId) {
          if (edit.holeIndex !== undefined) {
            if (edit.kind === "direct")
              updateDirectSolidHole(
                edit.id,
                edit.holeIndex,
                preview.holes[edit.holeIndex],
              );
            else if (edit.definitionId)
              updateComponentSolidHole(
                edit.definitionId,
                edit.solidId,
                edit.holeIndex,
                preview.holes[edit.holeIndex],
              );
          } else if (edit.kind === "direct")
            updateDirectSolidProfile(edit.id, preview.profile);
          else if (edit.definitionId)
            updateComponentSolidProfile(
              edit.definitionId,
              edit.solidId,
              preview.profile,
            );
        }
        profileEditRef.current = null;
        setProfilePreview(null);
        setMeasurement("");
        if (controlsRef.current)
          controlsRef.current.enabled = orbitControlsEnabledRef.current;
        setHint(
          preview?.valid
            ? edit.kind === "component"
              ? "Linked component definition updated"
              : "Profile edit complete"
            : "Invalid profile edit rejected",
        );
        return;
      }
      if (!dragStartRef.current) return;
      const delta = dragDeltaRef.current;
      if (delta && (Math.abs(delta[0]) >= 0.001 || Math.abs(delta[2]) >= 0.001))
        moveSelection(delta);
      dragStartRef.current = null;
      needsFrame.current = true;
      dragDeltaRef.current = null;
      for (const child of modelGroupRef.current.children) {
        const base = child.userData.dragBase as THREE.Vector3 | undefined;
        if (base) child.position.copy(base);
        delete child.userData.dragBase;
      }
      if (controlsRef.current)
        controlsRef.current.enabled = orbitControlsEnabledRef.current;
      setHint(
        viewMode === "plan"
          ? "Plan editing · drag selected geometry to move"
          : "Touchpad: drag to orbit · choose Pan, then drag to move · pinch to zoom",
      );
    };
    if (activeTool === "wall" && wallPointer.current && drawStartRef.current)
      processPointerMove(wallPointer.current);
    let pointerMoveFrame = 0;
    let pendingPointerMove: PointerEvent | null = null;
    const onPointerMove = (event: PointerEvent) => {
      pendingPointerMove = event;
      if (pointerMoveFrame) return;
      pointerMoveFrame = window.requestAnimationFrame(() => {
        pointerMoveFrame = 0;
        const pending = pendingPointerMove;
        pendingPointerMove = null;
        if (pending) processPointerMove(pending);
      });
    };
    // Double-click opens a component; clicking away from it closes it.
    /** What is under the pointer; inside an open group, its objects first. */
    const pickAny = (event: MouseEvent) => {
      cast(event);
      const ids = raycaster
        .intersectObjects(modelMeshes(), false)
        .map((hit) => elementIdOf(hit.object)!);
      return ids.find(reach) ?? ids[0];
    };
    const onDoubleClick = (event: MouseEvent) => {
      if (activeTool !== "select" || explore) return;
      cast(event);
      const planes = hidingCuts();
      const hits = raycaster
        .intersectObjects(modelMeshes(), false)
        .filter((item) => !isCutAway(planes, item.point.toArray()));
      const hit =
        hits.find((item) => reach(elementIdOf(item.object)!)) ?? hits[0];
      const id = hit && elementIdOf(hit.object);
      if (id && !component) {
        const { openGroup, setOpenGroup, select } = useEditorStore.getState();
        const { groupId } = unitOf(project, id, openGroup);
        if (groupId) {
          setOpenGroup(groupId);
          select(id);
          setHint("Inside the group · click objects one by one");
          return;
        }
      }
      const instanceId = hit?.object.userData.componentInstanceId as
        string | undefined;
      if (!instanceId) return;
      if (useEditorStore.getState().openComponent(instanceId))
        setHint("Editing inside the component · every copy changes with it");
    };
    const onPress = (event: PointerEvent) => {
      pressedAt.current =
        event.button === 0 ? [event.clientX, event.clientY] : null;
    };
    const onClick = (event: MouseEvent) => {
      const start = pressedAt.current;
      pressedAt.current = null;
      const { openGroup, setOpenGroup, select } = useEditorStore.getState();
      if (
        (!component && !openGroup) ||
        activeTool !== "select" ||
        !start ||
        event.detail > 1 ||
        event.shiftKey ||
        Math.hypot(event.clientX - start[0], event.clientY - start[1]) > 5
      )
        return;
      const id = pickAny(event);
      if (component) {
        if (!id) closeComponent();
      } else if (
        !id ||
        !groupChain(project, id).some((group) => group.id === openGroup)
      ) {
        setOpenGroup(null);
        if (id) select(id);
      }
    };
    canvas.addEventListener("dblclick", onDoubleClick);
    canvas.addEventListener("pointerdown", onPress);
    canvas.addEventListener("click", onClick);
    canvas.addEventListener("pointerdown", onPointerDown);
    canvas.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    return () => {
      if (pointerMoveFrame) window.cancelAnimationFrame(pointerMoveFrame);
      canvas.removeEventListener("dblclick", onDoubleClick);
      canvas.removeEventListener("pointerdown", onPress);
      canvas.removeEventListener("click", onClick);
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
    };
  }, [
    activeTool,
    explore,
    assetRetryToken,
    snapWalls,
    snapGrids,
    profilePoints,
    snapStep,
    wallAxis,
    createAnnotation,
    createBeam,
    createColumn,
    createDimension,
    createGrid,
    createOpening,
    createPolygonHole,
    createProfile,
    createRectangle,
    createRectangularHole,
    createSectionCallout,
    createSlab,
    createRoof,
    createStair,
    createWall,
    project.walls,
    project.slabs,
    project.roofs,
    project.stairs,
    project.grids,
    project.columns,
    project.beams,
    project.federatedModels,
    project.directSolids,
    project.componentDefinitions,
    project.componentInstances,
    project.activeLevelId,
    project.level.elevation,
    project.levels,
    profilePreview,
    selectedIds,
    moveSelection,
    explore,
    navigationMode,
    component,
    reach,
    select,
    updateComponentSolidHole,
    updateComponentSolidProfile,
    updateDirectSolidHole,
    updateDirectSolidProfile,
    viewMode,
    closeComponent,
    hidingCuts,
  ]);

  useEffect(() => {
    const onDeleteHole = (event: KeyboardEvent) => {
      if (
        activeTool !== "profileEdit" ||
        !selectedHole ||
        (event.key !== "Delete" && event.key !== "Backspace")
      )
        return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (selectedHole.kind === "direct")
        deleteDirectSolidHole(selectedHole.id, selectedHole.holeIndex);
      else if (selectedHole.definitionId)
        deleteComponentSolidHole(
          selectedHole.definitionId,
          selectedHole.solidId,
          selectedHole.holeIndex,
        );
      setSelectedHole(null);
      setHint("Cut-through opening deleted");
    };
    window.addEventListener("keydown", onDeleteHole, true);
    return () => window.removeEventListener("keydown", onDeleteHole, true);
  }, [
    activeTool,
    deleteComponentSolidHole,
    deleteDirectSolidHole,
    selectedHole,
  ]);

  const showCuts = useCallback((cuts: SectionPlane[]) => {
    const planes = cuts.length
      ? cuts.map(
          ({ normal: [x, y, z], offset }) =>
            new THREE.Plane(new THREE.Vector3(-x, -y, -z), offset),
        )
      : null;
    const clip = (material: THREE.Material) => {
      material.userData.side ??= material.side;
      // A cut opens objects up, so their inside faces must be drawn too.
      const side = planes ? THREE.DoubleSide : material.userData.side;
      if (
        material.side !== side ||
        material.clippingPlanes?.length !== planes?.length
      )
        material.needsUpdate = true;
      material.side = side;
      material.clippingPlanes = planes;
    };
    // The ground stays whole, so only the model's own materials are cut.
    for (const group of [
      modelGroupRef.current,
      presentationGroupRef.current,
      entourageGroupRef.current,
      cutLinesRef.current,
    ])
      group.traverse((object) => {
        if ("material" in object && object.material)
          [object.material as THREE.Material | THREE.Material[]]
            .flat()
            .forEach(clip);
      });
    if (occlusionRef.current)
      occlusionRef.current.normalMaterial.clippingPlanes = planes;
    needsFrame.current = true;
  }, []);
  const savedCuts = useMemo(
    () => (explore ? [] : activeCuts(project, viewMode)),
    [explore, project, viewMode],
  );
  useEffect(() => {
    showCuts(savedCuts);
  }, [
    showCuts,
    savedCuts,
    selectedIds,
    component,
    geometryVersion,
    profilePreview,
    assetRetryToken,
    showRoofs,
    isolateActiveLevel,
  ]);
  useEffect(() => {
    const lines = cutLinesRef.current;
    clearAndDispose(lines);
    needsFrame.current = true;
    if (!savedCuts.length) return;
    modelGroupRef.current.updateMatrixWorld(true);
    const corner = new THREE.Vector3();
    modelGroupRef.current.traverse((object) => {
      if (
        !(object instanceof THREE.Mesh) ||
        object.userData.selectionOverlay ||
        object.userData.geometryStatus ||
        !object.userData.materialKind
      )
        return;
      const position = object.geometry.getAttribute("position");
      const positions = new Float32Array(position.count * 3);
      for (let at = 0; at < position.count; at += 1)
        corner
          .fromBufferAttribute(position, at)
          .applyMatrix4(object.matrixWorld)
          .toArray(positions, at * 3);
      for (const { normal, offset } of savedCuts) {
        const segments = cutSegments(
          { positions, index: object.geometry.index?.array },
          normal,
          offset,
        );
        if (!segments.length) continue;
        const outline = new THREE.LineSegments(
          new THREE.BufferGeometry().setAttribute(
            "position",
            new THREE.Float32BufferAttribute(segments.flat(2), 3),
          ),
          new THREE.LineBasicMaterial({ color: 0x20262c }),
        );
        // Just inside the kept side, or the cut would clip its own outline.
        outline.position.set(...normal).multiplyScalar(-0.004);
        lines.add(outline);
      }
    });
    showCuts(savedCuts);
  }, [
    showCuts,
    savedCuts,
    component,
    geometryVersion,
    showRoofs,
    isolateActiveLevel,
  ]);
  useEffect(() => {
    if (explore) closeComponent();
  }, [closeComponent, explore]);
  const modelCenter = useCallback(
    () =>
      new THREE.Box3()
        .setFromObject(modelGroupRef.current)
        .getCenter(new THREE.Vector3())
        .toArray() as Vec3,
    [],
  );
  const lookAtCut = useCallback(({ normal, offset }: SectionPlane) => {
    const camera = cameraRef.current;
    const controls = controlsRef.current;
    if (!camera || !controls) return;
    const box = new THREE.Box3().setFromObject(modelGroupRef.current);
    const facing = new THREE.Vector3(...normal);
    const target = box.getCenter(new THREE.Vector3());
    target.addScaledVector(facing, offset - target.dot(facing));
    const reach = box.getSize(new THREE.Vector3()).length() * 1.1;
    controls.target.copy(target);
    camera.position.copy(target).addScaledVector(facing, reach);
    // Straight down leaves the camera without an up direction.
    if (Math.abs(normal[1]) > 0.999) camera.position.z += reach * 0.001;
    controls.update();
    needsFrame.current = true;
  }, []);
  const guides = project.authoring.guides;
  useEffect(() => {
    const group = guideGroup.current;
    clearAndDispose(group);
    needsFrame.current = true;
    if (explore) return;
    for (const { point, direction } of guides ?? []) {
      const at = new THREE.Vector3(...point);
      const options = {
        color: 0xb07cd8,
        // Seen from above, floors and roofs would hide every guide.
        depthTest: viewMode === "perspective",
      };
      const object = direction
        ? new THREE.Line(
            new THREE.BufferGeometry().setFromPoints(
              guidePoints(at, new THREE.Vector3(...direction)),
            ),
            new THREE.LineDashedMaterial({
              ...options,
              dashSize: 0.18,
              gapSize: 0.12,
            }),
          )
        : new THREE.Points(
            new THREE.BufferGeometry().setFromPoints([at]),
            new THREE.PointsMaterial({
              ...options,
              size: 8,
              sizeAttenuation: false,
            }),
          );
      if (object instanceof THREE.Line) object.computeLineDistances();
      object.renderOrder = 18;
      group.add(object);
    }
  }, [assetRetryToken, explore, guides, viewMode]);
  const toolContext = useMemo<ToolContext>(
    () => ({
      host: hostRef,
      camera: cameraRef,
      model: modelGroupRef,
      overlay: wallOverlay,
      needsFrame,
      viewMode,
      step: snapStep,
      setHint,
      cuts: hidingCuts,
      busy: () => Boolean(drawStartRef.current),
      previewCuts: (cuts) =>
        showCuts(
          cuts ?? activeCuts(useEditorStore.getState().project, viewMode),
        ),
    }),
    [hidingCuts, showCuts, snapStep, viewMode],
  );

  useEffect(() => {
    editingLength.current = false;
    wallPointer.current = null;
    drawStartRef.current = null;
    drawEndRef.current = null;
    drawPlaneYRef.current = project.level.elevation;
    cutTargetRef.current = null;
    profileRef.current = [];
    profileEditRef.current = null;
    setProfilePreview(null);
    setSelectedHole(null);
    clearAndDispose(previewGroupRef.current);
    needsFrame.current = true;
    setMeasurement("");
    setSnapMode(null);
    if (controlsRef.current)
      controlsRef.current.enabled = orbitControlsEnabledRef.current;
    setHint(
      explore
        ? "Explore · drag to look · wheel to zoom · W/A/S/D to walk · Q/E to change height"
        : navigationMode === "walk"
          ? "Walk · drag to look · W/A/S/D to move · Escape to exit"
          : navigationMode === "fly"
            ? "Fly · drag to look · W/A/S/D to move · Q/E to change height · Escape to exit"
            : isCanvasTool(activeTool)
              ? TOOL_HINTS[activeTool]
              : activeTool === "door" || activeTool === "window"
                ? `Click a wall to place a ${activeTool}`
                : activeTool === "cutOpening"
                  ? "Click a standalone solid top face, then draw a rectangular opening"
                  : activeTool === "polygonOpening"
                    ? "Click a standalone solid top face, add vertices, and close the polygon"
                    : activeTool === "profileEdit"
                      ? "Select a solid or component, then drag a profile vertex or edge"
                      : activeTool === "line" || activeTool === "freehand"
                        ? "Click connected points on the ground or a face and close on the first point"
                        : activeTool === "wall" ||
                            activeTool === "slab" ||
                            activeTool === "roof" ||
                            activeTool === "stair" ||
                            activeTool === "grid" ||
                            activeTool === "beam" ||
                            activeTool === "rectangle" ||
                            activeTool === "circle" ||
                            activeTool === "dimension" ||
                            activeTool === "section"
                          ? `Click ${isFaceShape(activeTool) ? "the ground or a face" : "on the grid"} to begin a ${activeTool}`
                          : activeTool === "column"
                            ? "Click a grid intersection or point to place a column"
                            : activeTool === "text"
                              ? "Click in Plan view to place a text annotation"
                              : viewMode === "plan"
                                ? "Plan editing · drag selected geometry to move"
                                : viewMode === "section"
                                  ? "Orthographic section · adjust the X cut plane"
                                  : navigationMode === "pan"
                                    ? "Pan mode · drag on the touchpad to move the view · pinch to zoom"
                                    : "Orbit mode · drag on the touchpad to rotate · pinch to zoom",
    );
  }, [
    activeTool,
    explore,
    navigationMode,
    viewMode,
    project.activeLevelId,
    project.level.elevation,
  ]);
  useEffect(() => {
    const camera = cameraRef.current;
    const controls = controlsRef.current;
    const host = hostRef.current;
    if (!fitToken || explore || !camera || !controls || !host) return;
    const bounds = new THREE.Box3();
    const visibleGroups = [modelGroupRef.current];
    if (viewMode === "perspective")
      visibleGroups.push(
        presentationGroupRef.current,
        entourageGroupRef.current,
      );
    for (const group of visibleGroups) {
      group.updateWorldMatrix(true, true);
      bounds.expandByObject(group, true);
    }
    if (bounds.isEmpty()) return;
    const framingBounds =
      viewMode === "perspective" ? addBaseFramingMargin(bounds) : bounds;
    needsFrame.current = true;
    const aspect = host.clientWidth / Math.max(host.clientHeight, 1);
    if (camera instanceof THREE.PerspectiveCamera) {
      const fit = fitPerspectiveCameraToBox(
        framingBounds,
        camera.position,
        controls.target,
        camera.up,
        camera.fov,
        aspect,
      );
      camera.position.copy(fit.position);
      controls.target.copy(fit.target);
      const diagonal = bounds.getSize(new THREE.Vector3()).length();
      camera.near = Math.max(0.05, fit.distance / 1000);
      camera.far = Math.max(200, fit.distance + diagonal * 4);
      controls.maxDistance = Math.max(160, fit.distance * 8);
    } else {
      const fit = fitOrthographicCameraToBox(
        bounds,
        camera.position,
        controls.target,
        camera.up,
        camera.right - camera.left,
        camera.top - camera.bottom,
      );
      camera.position.copy(fit.position);
      camera.zoom = fit.zoom;
      controls.target.copy(fit.target);
    }
    camera.updateProjectionMatrix();
    controls.update();
  }, [fitToken, viewMode]);
  useEffect(() => {
    const camera = cameraRef.current;
    const controls = controlsRef.current;
    if (
      viewMode !== "plan" ||
      !(camera instanceof THREE.OrthographicCamera) ||
      !controls
    )
      return;
    const height = project.levels.reduce(
      (y, level) => Math.max(y, level.elevation),
      0,
    );
    const bottom = project.levels.reduce(
      (y, level) => Math.min(y, level.elevation),
      0,
    );
    camera.position.y = height + 50;
    controls.target.y = project.level.elevation;
    camera.far = Math.max(200, camera.position.y - bottom + 50);
    needsFrame.current = true;
    camera.updateProjectionMatrix();
    controls.update();
  }, [
    assetRetryToken,
    viewMode,
    project.levels,
    project.level.elevation,
    fitToken,
  ]);
  const geometryStates = [
    ...project.directSolids.map((solid) => ({
      label: solid.name,
      identity: solid.geometry,
      state: evaluatedGeometryCache.get(solid.geometry),
    })),
    ...project.componentDefinitions.flatMap((definition) =>
      definition.solids.map((solid) => ({
        label: `${definition.name}/${solid.name}`,
        identity: solid.geometry,
        state: evaluatedGeometryCache.get(solid.geometry),
      })),
    ),
  ];
  const pendingGeometry = geometryStates.filter(
    ({ state }) => state.status === "missing" || state.status === "pending",
  );
  const failedGeometry = geometryStates.filter(
    ({ state }) => state.status === "error",
  );
  const geometryRuntimeUnavailable = failedGeometry.some(
    ({ state }) =>
      state.status === "error" && isGeometryRuntimeUnavailable(state.error),
  );
  const geometryEngineMissing = failedGeometry.some(
    ({ state }) =>
      state.status === "error" &&
      state.error instanceof GeometryEngineMissingError,
  );
  const retryFailedGeometry = () => {
    for (const { identity } of failedGeometry)
      void evaluatedGeometryCache.retry(identity).catch(() => undefined);
  };
  const commitMeasurement = (event: React.FormEvent) => {
    event.preventDefault();
    const start = drawStartRef.current,
      directionPoint = drawEndRef.current;
    const typedLength = parseTypedMeasurement(measurement, "length");
    const length =
      typedLength && "meters" in typedLength ? typedLength.meters : Number.NaN;
    if (
      activeTool === "polygonOpening" ||
      !start ||
      !directionPoint ||
      !Number.isFinite(length) ||
      length < 0.25
    )
      return;
    const dx = directionPoint[0] - start[0],
      dz = directionPoint[2] - start[2];
    const currentLength = Math.hypot(dx, dz);
    if (currentLength < 0.001) return;
    const end: Vec3 = [
      start[0] + (dx / currentLength) * length,
      0,
      start[2] + (dz / currentLength) * length,
    ];
    if (activeTool === "line" || activeTool === "freehand") {
      profileRef.current.push(end);
      drawStartRef.current = end;
      drawEndRef.current = end;
      editingLength.current = false;
      interactionPreviewKeyRef.current = "";
      setMeasurement("");
      clearAndDispose(previewGroupRef.current);
      needsFrame.current = true;
      setHint(
        `${profileRef.current.length} vertices · close on the first point`,
      );
      return;
    }
    if (activeTool === "cutOpening" && cutTargetRef.current) {
      createRectangularHole(cutTargetRef.current, start, end);
      cutTargetRef.current = null;
      drawPlaneYRef.current = project.level.elevation;
    } else
      activeTool === "wall"
        ? createWall(start, end)
        : activeTool === "slab"
          ? createSlab(start, end)
          : activeTool === "roof"
            ? createRoof(start, end)
            : activeTool === "stair"
              ? createStair(start, end)
              : activeTool === "grid"
                ? createGrid(start, end)
                : activeTool === "beam"
                  ? createBeam(start, end)
                  : activeTool === "rectangle"
                    ? createRectangle(start, end)
                    : activeTool === "circle"
                      ? createProfile(circleProfile(start, end))
                      : activeTool === "dimension"
                        ? createDimension(start, end)
                        : createSectionCallout(start, end);
    editingLength.current = false;
    wallPointer.current = null;
    drawStartRef.current = null;
    drawEndRef.current = null;
    clearAndDispose(previewGroupRef.current);
    needsFrame.current = true;
    setMeasurement("");
    if (controlsRef.current)
      controlsRef.current.enabled = orbitControlsEnabledRef.current;
  };
  useEffect(() => {
    if (!zoomCommand) return;
    if (locomotionZoomRef.current) {
      locomotionZoomRef.current(zoomCommand);
      return;
    }
    const camera = cameraRef.current;
    const controls = controlsRef.current;
    if (!camera || !controls) return;
    pendingZoomRef.current += zoomCommand > 0 ? -120 : 120;
    needsFrame.current = true;
  }, [zoomCommand]);
  return (
    <div
      className={`viewport ${!explore && activeTool !== "select" ? "is-drawing" : ""}`}
      ref={hostRef}
    >
      {solidToEdit &&
        activeTool === "select" &&
        !explore &&
        viewMode !== "section" && (
          <SolidEditor
            key={solidToEdit.id + project.updatedAt + viewMode}
            project={project}
            solid={solidToEdit}
            overlay={wallOverlay.current}
            needsFrame={needsFrame}
          />
        )}
      {wallToEdit &&
        activeTool === "select" &&
        !explore &&
        viewMode !== "section" && (
          <WallEditor
            key={wallToEdit.id + project.updatedAt}
            project={project}
            wall={wallToEdit}
            reference={selectedIds[1]}
            overlay={wallOverlay.current}
            needsFrame={needsFrame}
          />
        )}
      {!explore && navigationMode !== "walk" && navigationMode !== "fly" && (
        <CanvasTools key={viewMode} tool={activeTool} context={toolContext} />
      )}
      {component && !explore && (
        <div className="component-banner" role="status">
          <span>
            Editing <strong>{component.name}</strong> · every copy changes
          </span>
          <button type="button" onClick={closeComponent}>
            Done
          </button>
        </div>
      )}
      {openGroup && !component && !explore && (
        <div className="component-banner" role="status">
          <label>
            Inside{" "}
            <input
              key={openGroup.id}
              aria-label="Group name"
              defaultValue={openGroup.name}
              maxLength={80}
              onKeyDown={(event) => {
                if (event.key === "Enter") event.currentTarget.blur();
              }}
              onBlur={(event) => {
                const name = event.target.value.trim();
                if (name && name !== openGroup.name)
                  useEditorStore.getState().applyEdit((current) => ({
                    project: renameGroup(current, openGroup.id, name),
                  }));
              }}
            />
          </label>
          <button type="button" onClick={() => setOpenGroup(null)}>
            Done
          </button>
        </div>
      )}
      {viewMode === "perspective" && !explore && (
        <SectionCutsPanel center={modelCenter} faceCut={lookAtCut} />
      )}
      {activeTool === "wall" && !explore && (
        <div className="wall-axis" role="group" aria-label="Wall direction">
          {(["Free", "Ortho", "X", "Z"] as const).map((axis) => (
            <button
              type="button"
              key={axis}
              aria-pressed={axis === wallAxis}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => setWallAxis(axis)}
            >
              {axis}
            </button>
          ))}
        </div>
      )}
      {!explore && viewMode === "perspective" && (
        <div className="gpu-check">
          <button
            className="wall-launch"
            type="button"
            onClick={() =>
              gpuReport && !validator.current?.active
                ? setGpuReport("")
                : validator.current?.run()
            }
          >
            {validator.current?.active
              ? "Cancel check"
              : gpuReport
                ? "Close report"
                : "Check GPU"}
          </button>
          {gpuReport && <output>{gpuReport}</output>}
        </div>
      )}
      <div className="viewport-badge">
        {viewMode === "plan"
          ? "Plan · Orthographic"
          : viewMode === "section"
            ? `Section X ${sectionX.toFixed(1)}m · Orthographic`
            : explore
              ? `Explore · ${cameraView?.label ?? "Free walk"}`
              : softwareRendering
                ? "Perspective · Shaded"
                : "Perspective"}
      </div>
      {hintVisible && (
        <div
          className="viewport-hint"
          role="status"
          aria-live="polite"
          aria-atomic="true"
        >
          <span>
            {hint}
            {snapMode ? ` · ${snapMode} inference` : ""}
          </span>
          <button
            type="button"
            aria-label="Dismiss viewport guidance"
            onClick={() => setHintVisible(false)}
          >
            ×
          </button>
        </div>
      )}
      {viewMode === "perspective" &&
        xrCapabilities &&
        !xrPanelDismissed &&
        (xrState?.phase === "active" ||
          xrState?.phase === "starting" ||
          xrState?.phase === "error" ||
          xrCapabilities.vr === "supported" ||
          xrCapabilities.ar === "supported") && (
          <div className="xr-panel" role="status" aria-live="polite">
            {xrState?.phase !== "active" && (
              <button
                type="button"
                className="viewport-message-close"
                aria-label="Dismiss immersive mode status"
                onClick={() => setXrPanelDismissed(true)}
              >
                ×
              </button>
            )}
            {!xrCapabilities.secureContext ? (
              <span>XR requires a secure context (HTTPS or localhost).</span>
            ) : !xrCapabilities.browserAvailable ? (
              <span>WebXR is unsupported in this browser.</span>
            ) : (
              <>
                {xrState?.phase === "active" ? (
                  <>
                    <span>{xrState.message}</span>
                    {xrState.mode === "immersive-ar" && (
                      <div className="xr-controls">
                        {xrState.hitTestAvailable && (
                          <button
                            type="button"
                            onClick={() =>
                              void xrControllerRef.current?.placeFromHit()
                            }
                          >
                            Place
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            xrControllerRef.current?.setTransform({
                              scale: xrState.transform.scale * 0.9,
                            })
                          }
                        >
                          − Scale
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            xrControllerRef.current?.setTransform({
                              scale: xrState.transform.scale * 1.1,
                            })
                          }
                        >
                          + Scale
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            xrControllerRef.current?.setTransform({
                              rotationY:
                                xrState.transform.rotationY - Math.PI / 12,
                            })
                          }
                        >
                          Rotate left
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            xrControllerRef.current?.setTransform({
                              rotationY:
                                xrState.transform.rotationY + Math.PI / 12,
                            })
                          }
                        >
                          Rotate right
                        </button>
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={() => void xrControllerRef.current?.end()}
                    >
                      Exit XR
                    </button>
                  </>
                ) : (
                  <>
                    {xrCapabilities.vr === "supported" && (
                      <button
                        type="button"
                        disabled={xrState?.phase === "starting"}
                        onClick={() => startXr("immersive-vr")}
                      >
                        Enter VR
                      </button>
                    )}
                    {xrCapabilities.ar === "supported" && (
                      <button
                        type="button"
                        disabled={xrState?.phase === "starting"}
                        onClick={() => startXr("immersive-ar")}
                      >
                        Enter AR
                      </button>
                    )}
                    {xrCapabilities.vr === "unsupported" &&
                      xrCapabilities.ar === "unsupported" && (
                        <span>
                          Immersive VR and AR are unsupported on this device.
                        </span>
                      )}
                    {xrState?.phase === "error" && (
                      <span>{xrState.message}</span>
                    )}
                  </>
                )}
              </>
            )}
          </div>
        )}
      {failedGeometry.length > 0 &&
        !geometryRuntimeUnavailable &&
        !geometryStatusDismissed && (
          <div
            className={`geometry-status ${failedGeometry.length ? "error" : "pending"}`}
            role="status"
          >
            <button
              type="button"
              className="viewport-message-close"
              aria-label="Dismiss geometry status"
              onClick={() => setGeometryStatusDismissed(true)}
            >
              ×
            </button>
            <strong>
              {geometryEngineMissing
                ? "Geometry engine missing"
                : geometryRuntimeUnavailable
                  ? "Desktop runtime required"
                  : failedGeometry.length
                    ? `${failedGeometry.length} authoritative ${failedGeometry.length === 1 ? "solid" : "solids"} failed`
                    : `Evaluating ${pendingGeometry.length} authoritative ${pendingGeometry.length === 1 ? "solid" : "solids"}…`}
            </strong>
            {geometryRuntimeUnavailable ? (
              <span>
                Authoritative OCCT geometry is unavailable in browser preview.
                Start the app with npm run tauri dev.
              </span>
            ) : (
              failedGeometry[0]?.state.status === "error" && (
                <span title={failedGeometry[0].state.error.message}>
                  {!geometryEngineMissing && `${failedGeometry[0].label}: `}
                  {failedGeometry[0].state.error.message}
                </span>
              )
            )}
            {!geometryEngineMissing && !geometryRuntimeUnavailable && (
              <button type="button" onClick={retryFailedGeometry}>
                Retry OCCT
              </button>
            )}
          </div>
        )}
      {drawStartRef.current && activeTool !== "polygonOpening" && (
        <form className="measurement-entry" onSubmit={commitMeasurement}>
          <input
            autoFocus
            value={measurement}
            onChange={(event) => {
              editingLength.current = true;
              setMeasurement(event.target.value);
            }}
            onKeyDown={(event) => {
              const axis = event.key.toUpperCase();
              if (
                activeTool === "wall" &&
                !event.ctrlKey &&
                !event.metaKey &&
                !event.altKey &&
                (axis === "X" || axis === "Z")
              ) {
                event.preventDefault();
                if (!event.repeat)
                  setWallAxis((value) => (value === axis ? "Free" : axis));
              }
              if (event.key === "Escape")
                useEditorStore.getState().setTool("select");
            }}
            aria-label="Drawing length with optional unit"
            aria-describedby="drawing-length-units"
          />
          <span id="drawing-length-units">
            m, cm, mm, ft, in, or feet and inches
          </span>
        </form>
      )}
      <div className="axis-widget">
        <span className="axis-y">Y</span>
        <span className="axis-x">X</span>
        <span className="axis-z">Z</span>
      </div>
    </div>
  );
}

export const Viewport = memo(ViewportView);
