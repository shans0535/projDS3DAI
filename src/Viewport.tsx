import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { useEditorStore } from "./store";
import { normalizeCompoundProfile, snapPoint, type SnapMode } from "./geometry";
import {
  evaluateGeometry,
  geometryCacheKey,
  type GeometryMesh,
} from "./geometry-client";
import type { HostedOpening, Roof, Stair, Vec3, Wall } from "./model";
import { materialDefinition } from "./materials";
const disposeObjectResources = (root: THREE.Object3D) => {
  const materials = new Set<THREE.Material>();
  root.traverse((object) => {
    const renderable = object as THREE.Mesh;
    renderable.geometry?.dispose();
    const assigned = renderable.material;
    if (Array.isArray(assigned))
      assigned.forEach((material) => materials.add(material));
    else if (assigned) materials.add(assigned);
  });
  for (const material of materials) {
    for (const value of Object.values(material))
      if (value instanceof THREE.Texture) value.dispose();
    material.dispose();
  }
};

const clearAndDispose = (group: THREE.Group) => {
  disposeObjectResources(group);
  group.clear();
};

const materialFor = (kind: string, selected: boolean) => {
  const definition = materialDefinition(kind);
  return new THREE.MeshStandardMaterial({
    color: selected ? 0xe5a96a : new THREE.Color(...definition.baseColor),
    roughness: selected ? 0.5 : definition.roughness,
    metalness: selected ? 0 : definition.metallic,
    emissive: selected ? 0x39200d : 0x000000,
  });
};

export type ViewMode = "perspective" | "plan" | "section";
const geometryFromOcct = (mesh: GeometryMesh) => {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(mesh.positions, 3),
  );
  geometry.setAttribute(
    "normal",
    new THREE.Float32BufferAttribute(mesh.normals, 3),
  );
  geometry.setIndex(mesh.indices);
  geometry.computeBoundingSphere();
  return geometry;
};
export function Viewport({
  viewMode = "perspective",
  sectionX = 0,
  fitToken = 0,
}: {
  viewMode?: ViewMode;
  sectionX?: number;
  fitToken?: number;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<
    THREE.PerspectiveCamera | THREE.OrthographicCamera | null
  >(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const modelGroupRef = useRef(new THREE.Group());
  const previewGroupRef = useRef(new THREE.Group());
  const animationRef = useRef(0);
  const sectionPlaneRef = useRef(
    new THREE.Plane(new THREE.Vector3(-1, 0, 0), 0),
  );
  const drawStartRef = useRef<Vec3 | null>(null);
  const drawEndRef = useRef<Vec3 | null>(null);
  const drawPlaneYRef = useRef(0);
  const cutTargetRef = useRef<string | null>(null);
  const dragStartRef = useRef<Vec3 | null>(null);
  const dragDeltaRef = useRef<Vec3 | null>(null);
  const profileRef = useRef<Vec3[]>([]);
  const pushPullRef = useRef<{
    id: string;
    startHeight: number;
    startClientY: number;
  } | null>(null);
  const transformRef = useRef<{
    id: string;
    startClientX: number;
    rotation: number;
    scale: Vec3;
  } | null>(null);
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
  const [transformPreview, setTransformPreview] = useState<{
    id: string;
    rotation: number;
    scale: Vec3;
  } | null>(null);
  const [pushPullPreview, setPushPullPreview] = useState<{
    id: string;
    height: number;
  } | null>(null);
  const [measurement, setMeasurement] = useState("");
  const [snapMode, setSnapMode] = useState<SnapMode | null>(null);
  const [occtMeshes, setOcctMeshes] = useState<Map<string, GeometryMesh>>(
    () => new Map(),
  );
  const occtMeshesRef = useRef(occtMeshes);
  const pendingOcctKeysRef = useRef(new Set<string>());
  const requiredOcctKeysRef = useRef(new Set<string>());
  const mountedRef = useRef(true);
  const [hint, setHint] = useState(
    "Orbit: middle mouse · Pan: shift + middle mouse · Zoom: wheel",
  );
  const project = useEditorStore((state) => state.project);
  const selectedIds = useEditorStore((state) => state.selectedIds);
  const activeTool = useEditorStore((state) => state.activeTool);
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
  const updateEntity = useEditorStore((state) => state.updateEntity);
  const transformComponentInstances = useEditorStore(
    (state) => state.transformComponentInstances,
  );
  const updateDirectSolidProfile = useEditorStore(
    (state) => state.updateDirectSolidProfile,
  );
  const updateComponentSolidProfile = useEditorStore(
    (state) => state.updateComponentSolidProfile,
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      requiredOcctKeysRef.current.clear();
      clearAndDispose(modelGroupRef.current);
      clearAndDispose(previewGroupRef.current);
    };
  }, []);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x191a1b);
    scene.fog = new THREE.Fog(0x191a1b, 24, 52);
    const camera =
      viewMode === "perspective"
        ? new THREE.PerspectiveCamera(42, 1, 0.1, 200)
        : new THREE.OrthographicCamera(-10, 10, 10, -10, 0.1, 200);
    if (viewMode === "plan") camera.position.set(0, 24, 0.001);
    else if (viewMode === "section") camera.position.set(sectionX + 20, 3, 0);
    else camera.position.set(11, 9, 13);
    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: "high-performance",
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.shadowMap.enabled = true;
    renderer.localClippingEnabled = true;
    sectionPlaneRef.current.constant = sectionX;
    renderer.clippingPlanes =
      viewMode === "section" ? [sectionPlaneRef.current] : [];
    host.appendChild(renderer.domElement);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(
      viewMode === "section" ? sectionX : 0,
      viewMode === "plan" ? 0 : 1.5,
      0,
    );
    controls.enableDamping = true;
    controls.enableRotate = viewMode === "perspective";
    const grid = new THREE.GridHelper(40, 80, 0x55504a, 0x303032);
    grid.position.y = -0.012;
    scene.add(grid);
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(40, 40),
      new THREE.MeshStandardMaterial({ color: 0x202122, roughness: 0.96 }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.userData.isGround = true;
    scene.add(
      ground,
      modelGroupRef.current,
      previewGroupRef.current,
      new THREE.HemisphereLight(0xe8dfce, 0x17191b, 1.7),
    );
    const sun = new THREE.DirectionalLight(0xffead0, 3.1);
    sun.position.set(-8, 14, 7);
    sun.castShadow = true;
    scene.add(sun);
    const resize = () => {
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
    };
    const observer = new ResizeObserver(resize);
    observer.observe(host);
    resize();
    const animate = () => {
      controls.update();
      renderer.render(scene, camera);
      animationRef.current = requestAnimationFrame(animate);
    };
    animate();
    sceneRef.current = scene;
    cameraRef.current = camera;
    rendererRef.current = renderer;
    controlsRef.current = controls;
    return () => {
      cancelAnimationFrame(animationRef.current);
      observer.disconnect();
      controls.dispose();
      disposeObjectResources(grid);
      disposeObjectResources(ground);
      renderer.dispose();
      host.removeChild(renderer.domElement);
    };
  }, [viewMode]);

  useEffect(() => {
    occtMeshesRef.current = occtMeshes;
  }, [occtMeshes]);

  useEffect(() => {
    const geometries = [
      ...project.directSolids.map((solid) => solid.geometry),
      ...project.componentDefinitions.flatMap((definition) =>
        definition.solids.map((solid) => solid.geometry),
      ),
    ];
    const required = new Map(
      geometries.map((geometry) => [geometryCacheKey(geometry), geometry]),
    );
    requiredOcctKeysRef.current = new Set(required.keys());
    setOcctMeshes((current) => {
      if ([...current.keys()].every((key) => required.has(key))) return current;
      return new Map([...current].filter(([key]) => required.has(key)));
    });
    for (const [key, geometry] of required) {
      if (occtMeshesRef.current.has(key) || pendingOcctKeysRef.current.has(key))
        continue;
      pendingOcctKeysRef.current.add(key);
      void evaluateGeometry(
        geometry.bodyId,
        geometry.recipeHash,
        geometry.recipe,
      )
        .then((mesh) => {
          if (
            !mountedRef.current ||
            !requiredOcctKeysRef.current.has(key) ||
            geometryCacheKey(geometry) !== key
          )
            return;
          setOcctMeshes((current) => {
            if (current.has(key)) return current;
            const next = new Map(current);
            next.set(key, mesh);
            return next;
          });
        })
        .catch(() => undefined)
        .finally(() => pendingOcctKeysRef.current.delete(key));
    }
  }, [project.directSolids, project.componentDefinitions]);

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
  }, [sectionX, viewMode]);

  useEffect(() => {
    const group = modelGroupRef.current;
    clearAndDispose(group);
    const elevationFor = (levelId: string) =>
      project.levels.find((item) => item.id === levelId)?.elevation ?? 0;
    const materialForLevel = (kind: string, id: string, levelId: string) => {
      const material = materialFor(kind, selectedIds.includes(id));
      if (viewMode === "plan" && levelId !== project.activeLevelId) {
        material.transparent = true;
        material.opacity = 0.12;
        material.depthWrite = false;
      }
      return material;
    };
    const addBox = (
      size: [number, number, number],
      position: [number, number, number],
      rotation: number,
      material: THREE.Material,
      id: string,
      wallId?: string,
    ) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), material);
      mesh.position.set(...position);
      mesh.rotation.y = rotation;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.userData.elementId = id;
      if (wallId) mesh.userData.wallId = wallId;
      group.add(mesh);
    };
    for (const room of project.rooms) {
      const shape = new THREE.Shape();
      room.boundary.forEach((point, index) =>
        index === 0
          ? shape.moveTo(point[0], point[2])
          : shape.lineTo(point[0], point[2]),
      );
      const mesh = new THREE.Mesh(
        new THREE.ShapeGeometry(shape),
        new THREE.MeshBasicMaterial({
          color: selectedIds.includes(room.id) ? 0xe5a96a : 0x71866b,
          transparent: true,
          opacity: selectedIds.includes(room.id) ? 0.38 : 0.16,
          side: THREE.DoubleSide,
        }),
      );
      mesh.rotation.x = Math.PI / 2;
      mesh.position.y = elevationFor(room.levelId) + 0.012;
      mesh.userData.elementId = room.id;
      group.add(mesh);
    }
    for (const slab of project.slabs) {
      const width = Math.abs(slab.end[0] - slab.start[0]);
      const depth = Math.abs(slab.end[2] - slab.start[2]);
      addBox(
        [width, slab.thickness, depth],
        [
          (slab.start[0] + slab.end[0]) / 2,
          elevationFor(slab.levelId) - slab.thickness / 2,
          (slab.start[2] + slab.end[2]) / 2,
        ],
        0,
        materialForLevel(slab.material, slab.id, slab.levelId),
        slab.id,
      );
    }
    for (const roof of project.roofs)
      addRoof(
        group,
        roof,
        elevationFor(roof.levelId),
        materialForLevel(roof.material, roof.id, roof.levelId),
      );
    for (const stair of project.stairs)
      addStair(
        group,
        stair,
        elevationFor(stair.levelId),
        materialForLevel(stair.material, stair.id, stair.levelId),
      );
    for (const column of project.columns)
      addBox(
        [column.width, column.height, column.depth],
        [
          column.position[0],
          elevationFor(column.levelId) + column.height / 2,
          column.position[2],
        ],
        0,
        materialForLevel(column.material, column.id, column.levelId),
        column.id,
      );
    for (const beam of project.beams) {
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
      );
    }
    const addProfileHandles = (
      parent: THREE.Group,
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
        parent.add(vertex);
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
        parent.add(edge);
      });
    };
    for (const solid of project.directSolids) {
      if (solid.profile.length < 3) continue;
      const solidHeight =
        pushPullPreview?.id === solid.id
          ? pushPullPreview.height
          : solid.height;
      const preview =
        profilePreview?.kind === "direct" && profilePreview.id === solid.id
          ? profilePreview
          : null;
      const profile = preview?.profile ?? solid.profile;
      const holes = preview?.holes ?? solid.holes;
      const shape = new THREE.Shape();
      profile.forEach((point, index) =>
        index === 0
          ? shape.moveTo(point[0], -point[2])
          : shape.lineTo(point[0], -point[2]),
      );
      shape.closePath();
      for (const hole of holes) {
        const path = new THREE.Path();
        hole.forEach((point, index) =>
          index === 0
            ? path.moveTo(point[0], -point[2])
            : path.lineTo(point[0], -point[2]),
        );
        path.closePath();
        shape.holes.push(path);
      }
      const occtMesh =
        !preview && pushPullPreview?.id !== solid.id
          ? occtMeshes.get(geometryCacheKey(solid.geometry))
          : undefined;
      const geometry = occtMesh
        ? geometryFromOcct(occtMesh)
        : new THREE.ExtrudeGeometry(shape, {
            depth: Math.max(0.01, solidHeight),
            bevelEnabled: false,
          });
      const mesh = new THREE.Mesh(
        geometry,
        materialForLevel(solid.material, solid.id, solid.levelId),
      );
      if (!occtMesh) mesh.rotation.x = -Math.PI / 2;
      mesh.position.y = elevationFor(solid.levelId);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.userData.elementId = solid.id;
      mesh.userData.directSolidId = solid.id;
      group.add(mesh);
      if (activeTool === "profileEdit" && selectedIds.includes(solid.id)) {
        addProfileHandles(
          group,
          profile,
          elevationFor(solid.levelId) + solidHeight + 0.06,
          { kind: "direct", id: solid.id, solidId: solid.id },
          preview?.valid ?? true,
        );
        holes.forEach((hole, holeIndex) =>
          addProfileHandles(
            group,
            hole,
            elevationFor(solid.levelId) + solidHeight + 0.07,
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
      if (selectedIds.includes(solid.id)) {
        const edges = new THREE.LineSegments(
          new THREE.EdgesGeometry(geometry),
          new THREE.LineBasicMaterial({ color: 0xf6c083 }),
        );
        edges.rotation.copy(mesh.rotation);
        edges.position.copy(mesh.position);
        edges.userData.elementId = solid.id;
        edges.userData.directSolidId = solid.id;
        group.add(edges);
      }
    }
    for (const instance of project.componentInstances) {
      const definition = project.componentDefinitions.find(
        (item) => item.id === instance.definitionId,
      );
      if (!definition) continue;
      const preview =
        transformPreview?.id === instance.id ? transformPreview : instance;
      const instanceGroup = new THREE.Group();
      instanceGroup.position.set(
        instance.position[0],
        elevationFor(instance.levelId) + instance.position[1],
        instance.position[2],
      );
      instanceGroup.rotation.y = preview.rotation;
      instanceGroup.scale.set(...preview.scale);
      instanceGroup.userData.elementId = instance.id;
      instanceGroup.userData.componentInstanceId = instance.id;
      for (const solid of definition.solids) {
        const profileEdit =
          profilePreview?.kind === "component" &&
          profilePreview.definitionId === definition.id &&
          profilePreview.solidId === solid.id
            ? profilePreview
            : null;
        const profile = profileEdit?.profile ?? solid.profile;
        const holes = profileEdit?.holes ?? solid.holes;
        const shape = new THREE.Shape();
        profile.forEach((point, index) =>
          index === 0
            ? shape.moveTo(point[0], -point[2])
            : shape.lineTo(point[0], -point[2]),
        );
        shape.closePath();
        for (const hole of holes) {
          const path = new THREE.Path();
          hole.forEach((point, index) =>
            index === 0
              ? path.moveTo(point[0], -point[2])
              : path.lineTo(point[0], -point[2]),
          );
          path.closePath();
          shape.holes.push(path);
        }
        const occtMesh = !profileEdit
          ? occtMeshes.get(geometryCacheKey(solid.geometry))
          : undefined;
        const geometry = occtMesh
          ? geometryFromOcct(occtMesh)
          : new THREE.ExtrudeGeometry(shape, {
              depth: Math.max(0.01, solid.height),
              bevelEnabled: false,
            });
        const mesh = new THREE.Mesh(
          geometry,
          materialForLevel(solid.material, instance.id, instance.levelId),
        );
        if (!occtMesh) mesh.rotation.x = -Math.PI / 2;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        mesh.userData.elementId = instance.id;
        mesh.userData.componentInstanceId = instance.id;
        instanceGroup.add(mesh);
        if (activeTool === "profileEdit" && selectedIds.includes(instance.id)) {
          addProfileHandles(
            instanceGroup,
            profile,
            solid.height + 0.06,
            {
              kind: "component",
              id: instance.id,
              definitionId: definition.id,
              solidId: solid.id,
            },
            profileEdit?.valid ?? true,
          );
          holes.forEach((hole, holeIndex) =>
            addProfileHandles(
              instanceGroup,
              hole,
              solid.height + 0.07,
              {
                kind: "component",
                id: instance.id,
                definitionId: definition.id,
                solidId: solid.id,
                holeIndex,
              },
              profileEdit?.valid ?? true,
            ),
          );
        }
        if (selectedIds.includes(instance.id)) {
          const edges = new THREE.LineSegments(
            new THREE.EdgesGeometry(geometry),
            new THREE.LineBasicMaterial({ color: 0x69b7ff }),
          );
          edges.rotation.copy(mesh.rotation);
          edges.userData.elementId = instance.id;
          edges.userData.componentInstanceId = instance.id;
          instanceGroup.add(edges);
        }
      }
      group.add(instanceGroup);
    }
    for (const grid of project.grids) {
      const y = elevationFor(grid.levelId) + 0.06;
      const line = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints([
          new THREE.Vector3(grid.start[0], y, grid.start[2]),
          new THREE.Vector3(grid.end[0], y, grid.end[2]),
        ]),
        new THREE.LineDashedMaterial({
          color: selectedIds.includes(grid.id) ? 0xf0b474 : 0x65a9d9,
          dashSize: 0.35,
          gapSize: 0.18,
        }),
      );
      line.computeLineDistances();
      line.userData.elementId = grid.id;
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
    for (const wall of project.walls) {
      const dx = wall.end[0] - wall.start[0],
        dz = wall.end[2] - wall.start[2],
        length = Math.hypot(dx, dz),
        angle = -Math.atan2(dz, dx);
      const ux = dx / length,
        uz = dz / length;
      const openings = project.openings
        .filter((item) => item.hostWallId === wall.id)
        .sort((a, b) => a.offset - b.offset);
      let cursor = 0;
      const placeSegment = (
        from: number,
        to: number,
        y: number,
        height: number,
      ) => {
        if (to - from <= 0.01 || height <= 0.01) return;
        const center = (from + to) / 2;
        addBox(
          [to - from, height, wall.thickness],
          [
            wall.start[0] + ux * center,
            elevationFor(wall.levelId) + y,
            wall.start[2] + uz * center,
          ],
          angle,
          materialForLevel(wall.material, wall.id, wall.levelId),
          wall.id,
          wall.id,
        );
      };
      for (const opening of openings) {
        const left = Math.max(cursor, opening.offset - opening.width / 2),
          right = Math.min(length, opening.offset + opening.width / 2);
        placeSegment(cursor, left, wall.height / 2, wall.height);
        placeSegment(left, right, opening.sillHeight / 2, opening.sillHeight);
        const topHeight = wall.height - opening.sillHeight - opening.height;
        placeSegment(
          left,
          right,
          opening.sillHeight + opening.height + topHeight / 2,
          topHeight,
        );
        const centerX = wall.start[0] + ux * opening.offset,
          centerZ = wall.start[2] + uz * opening.offset;
        addOpeningVisual(
          group,
          opening,
          wall,
          [centerX, centerZ],
          elevationFor(wall.levelId),
          angle,
          selectedIds.includes(opening.id),
        );
        cursor = right;
      }
      placeSegment(cursor, length, wall.height / 2, wall.height);
      if (selectedIds.includes(wall.id)) {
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
          group.add(grip);
        }
      }
    }
    if (viewMode === "plan") {
      const activeLevel = project.activeLevelId;
      for (const dimension of project.dimensions.filter(
        (item) => item.levelId === activeLevel,
      )) {
        const dx = dimension.end[0] - dimension.start[0];
        const dz = dimension.end[2] - dimension.start[2];
        const length = Math.hypot(dx, dz);
        if (length < 0.001) continue;
        const nx = -dz / length;
        const nz = dx / length;
        const a = new THREE.Vector3(
          dimension.start[0] + nx * dimension.offset,
          0.08,
          dimension.start[2] + nz * dimension.offset,
        );
        const b = new THREE.Vector3(
          dimension.end[0] + nx * dimension.offset,
          0.08,
          dimension.end[2] + nz * dimension.offset,
        );
        const geometry = new THREE.BufferGeometry().setFromPoints([
          new THREE.Vector3(dimension.start[0], 0.08, dimension.start[2]),
          a,
          b,
          new THREE.Vector3(dimension.end[0], 0.08, dimension.end[2]),
        ]);
        const line = new THREE.Line(
          geometry,
          new THREE.LineBasicMaterial({
            color: selectedIds.includes(dimension.id) ? 0xf0b474 : 0xf2eee5,
          }),
        );
        line.userData.elementId = dimension.id;
        group.add(line);
        group.add(
          createLabelSprite(
            `${length.toFixed(2)} m`,
            [(a.x + b.x) / 2, 0.1, (a.z + b.z) / 2],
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
            [annotation.position[0], 0.1, annotation.position[2]],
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
              [tag.position[0], 0.11, tag.position[2]],
              tag.id,
              1.1,
            ),
          );
      }
      for (const callout of project.sectionCallouts.filter(
        (item) => item.levelId === activeLevel,
      )) {
        const line = new THREE.Line(
          new THREE.BufferGeometry().setFromPoints([
            new THREE.Vector3(callout.start[0], 0.09, callout.start[2]),
            new THREE.Vector3(callout.end[0], 0.09, callout.end[2]),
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
            [callout.start[0], 0.11, callout.start[2]],
            callout.id,
          ),
        );
      }
    }
  }, [
    activeTool,
    occtMeshes,
    profilePreview,
    project,
    pushPullPreview,
    selectedIds,
    transformPreview,
    viewMode,
  ]);

  useEffect(() => {
    const renderer = rendererRef.current,
      camera = cameraRef.current,
      scene = sceneRef.current;
    if (!renderer || !camera || !scene) return;
    const canvas = renderer.domElement,
      raycaster = new THREE.Raycaster(),
      pointer = new THREE.Vector2();
    const cast = (event: PointerEvent) => {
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
    const groundPoint = (event: PointerEvent) => planePoint(event);
    const profilePoints = project.directSolids
      .filter((solid) => solid.levelId === project.activeLevelId)
      .flatMap((solid) => solid.profile);
    const renderPreview = (start: Vec3, end: Vec3, mode: SnapMode) => {
      const preview = previewGroupRef.current;
      clearAndDispose(preview);
      const y = drawPlaneYRef.current + 0.035;
      const sourcePoints =
        (activeTool === "line" || activeTool === "polygonOpening") &&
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
      } else if (activeTool === "rectangle" || activeTool === "cutOpening") {
        const rectanglePoints: Vec3[] = [
          start,
          [end[0], 0, start[2]],
          end,
          [start[0], 0, end[2]],
        ];
        const cutTarget = project.directSolids.find(
          (solid) => solid.id === cutTargetRef.current,
        );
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
    const onPointerMove = (event: PointerEvent) => {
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
      if (
        transformRef.current &&
        (activeTool === "rotate" || activeTool === "scale")
      ) {
        const delta = event.clientX - transformRef.current.startClientX;
        if (activeTool === "rotate") {
          const step = Math.PI / 12;
          const rotation =
            Math.round((transformRef.current.rotation + delta * 0.01) / step) *
            step;
          setTransformPreview({
            id: transformRef.current.id,
            rotation,
            scale: transformRef.current.scale,
          });
          setMeasurement(((rotation * 180) / Math.PI).toFixed(0));
          setHint(
            `Rotate component · ${((rotation * 180) / Math.PI).toFixed(0)}°`,
          );
        } else {
          const factor = Math.max(
            0.1,
            Math.round((1 + delta * 0.01) * 10) / 10,
          );
          const scale = transformRef.current.scale.map((value) =>
            Math.max(0.1, Math.round(value * factor * 10) / 10),
          ) as Vec3;
          setTransformPreview({
            id: transformRef.current.id,
            rotation: transformRef.current.rotation,
            scale,
          });
          setMeasurement(scale[0].toFixed(1));
          setHint(`Scale component · ${scale[0].toFixed(1)}×`);
        }
        return;
      }
      if (pushPullRef.current && activeTool === "pushPull") {
        const delta = (pushPullRef.current.startClientY - event.clientY) * 0.02;
        const height = Math.max(
          0.1,
          Math.round((pushPullRef.current.startHeight + delta) * 10) / 10,
        );
        setPushPullPreview({ id: pushPullRef.current.id, height });
        setMeasurement(height.toFixed(1));
        setHint(`Push / pull · ${height.toFixed(1)} m`);
        return;
      }
      if (dragStartRef.current && activeTool === "select") {
        const point = groundPoint(event);
        if (!point) return;
        const delta: Vec3 = [
          Math.round((point.x - dragStartRef.current[0]) * 2) / 2,
          0,
          Math.round((point.z - dragStartRef.current[2]) * 2) / 2,
        ];
        dragDeltaRef.current = delta;
        for (const child of modelGroupRef.current.children) {
          if (!selectedIds.includes(child.userData.elementId as string))
            continue;
          const base = child.userData.dragBase as THREE.Vector3 | undefined;
          if (base)
            child.position.set(base.x + delta[0], base.y, base.z + delta[2]);
        }
        setHint(
          `Move selection · Δ ${delta[0].toFixed(1)}, ${delta[2].toFixed(1)} m`,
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
          activeTool !== "rectangle" &&
          activeTool !== "cutOpening" &&
          activeTool !== "polygonOpening" &&
          activeTool !== "dimension" &&
          activeTool !== "section")
      )
        return;
      const point = planePoint(event, drawPlaneYRef.current);
      if (!point) return;
      const cutTarget = project.directSolids.find(
        (solid) => solid.id === cutTargetRef.current,
      );
      const result = snapPoint(
        [point.x, 0, point.z],
        project.walls,
        drawStartRef.current,
        0.28,
        activeTool === "polygonOpening"
          ? []
          : project.grids.filter(
              (item) => item.levelId === project.activeLevelId,
            ),
        activeTool === "polygonOpening" && cutTarget
          ? [
              ...cutTarget.profile,
              ...cutTarget.holes.flat(),
              ...profileRef.current,
            ]
          : [...profilePoints, ...profileRef.current],
      );
      drawEndRef.current = result.point;
      setSnapMode(result.mode);
      setMeasurement(
        Math.hypot(
          result.point[0] - drawStartRef.current[0],
          result.point[2] - drawStartRef.current[2],
        ).toFixed(2),
      );
      renderPreview(drawStartRef.current, result.point, result.mode);
    };
    const onPointerDown = (event: PointerEvent) => {
      if (event.button !== 0) return;
      cast(event);
      const modelHit = raycaster.intersectObjects(
        modelGroupRef.current.children,
        true,
      )[0];
      if (activeTool === "profileEdit") {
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
      if (activeTool === "rotate" || activeTool === "scale") {
        const instanceId = modelHit?.object.userData.componentInstanceId as
          string | undefined;
        const instance = project.componentInstances.find(
          (item) => item.id === instanceId,
        );
        if (!instance) {
          setHint(`Choose a component instance to ${activeTool}`);
          return;
        }
        select(instance.id);
        transformRef.current = {
          id: instance.id,
          startClientX: event.clientX,
          rotation: instance.rotation,
          scale: instance.scale,
        };
        setTransformPreview({
          id: instance.id,
          rotation: instance.rotation,
          scale: instance.scale,
        });
        controlsRef.current!.enabled = false;
        setHint(
          activeTool === "rotate"
            ? "Drag horizontally to rotate · snaps to 15°"
            : "Drag horizontally to scale uniformly · snaps to 0.1",
        );
        return;
      }
      if (activeTool === "pushPull") {
        const solidId = modelHit?.object.userData.directSolidId as
          string | undefined;
        const solid = project.directSolids.find((item) => item.id === solidId);
        if (!solid) {
          setHint("Choose a generic solid face to push or pull");
          return;
        }
        pushPullRef.current = {
          id: solid.id,
          startHeight: solid.height,
          startClientY: event.clientY,
        };
        setPushPullPreview({ id: solid.id, height: solid.height });
        setMeasurement(solid.height.toFixed(1));
        select(solid.id);
        controlsRef.current!.enabled = false;
        setHint("Drag upward or downward to push / pull the face");
        return;
      }
      if (activeTool === "column") {
        const point = groundPoint(event);
        if (point) {
          const result = snapPoint(
            [point.x, 0, point.z],
            project.walls,
            undefined,
            0.28,
            project.grids.filter(
              (item) => item.levelId === project.activeLevelId,
            ),
          );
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
      if (activeTool === "line") {
        const point = groundPoint(event);
        if (!point) return;
        const last = profileRef.current[profileRef.current.length - 1];
        const result = snapPoint(
          [point.x, 0, point.z],
          project.walls,
          last,
          0.28,
          project.grids.filter(
            (item) => item.levelId === project.activeLevelId,
          ),
          [...profilePoints, ...profileRef.current],
        );
        if (!profileRef.current.length) {
          profileRef.current = [result.point];
          drawStartRef.current = result.point;
          drawEndRef.current = result.point;
          controlsRef.current!.enabled = false;
          setHint("Line started · add vertices and close on the first point");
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
          controlsRef.current!.enabled = true;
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
          const componentId = modelHit?.object.userData.componentInstanceId as
            string | undefined;
          const solidId = modelHit?.object.userData.directSolidId as
            string | undefined;
          const solid = project.directSolids.find(
            (item) => item.id === solidId,
          );
          const elevation = solid
            ? (project.levels.find((level) => level.id === solid.levelId)
                ?.elevation ?? 0)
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
          const result = snapPoint(
            [point.x, 0, point.z],
            project.walls,
            undefined,
            0.28,
            [],
            [...solid.profile, ...solid.holes.flat()],
          );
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
        const result = snapPoint(
          [point.x, 0, point.z],
          project.walls,
          last,
          0.28,
          [],
          [...target.profile, ...target.holes.flat(), ...profileRef.current],
        );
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
          drawPlaneYRef.current = 0;
          clearAndDispose(previewGroupRef.current);
          setMeasurement("");
          setSnapMode(null);
          controlsRef.current!.enabled = true;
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
          const componentId = modelHit?.object.userData.componentInstanceId as
            string | undefined;
          const solidId = modelHit?.object.userData.directSolidId as
            string | undefined;
          const solid = project.directSolids.find(
            (item) => item.id === solidId,
          );
          const elevation = solid
            ? (project.levels.find((level) => level.id === solid.levelId)
                ?.elevation ?? 0)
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
          const result = snapPoint(
            [point.x, 0, point.z],
            project.walls,
            undefined,
            0.28,
            [],
            [...solid.profile, ...solid.holes.flat()],
          );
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
        const result = snapPoint(
          [point.x, 0, point.z],
          project.walls,
          drawStartRef.current,
          0.28,
          [],
          [...target.profile, ...target.holes.flat()],
        );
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
        drawPlaneYRef.current = 0;
        clearAndDispose(previewGroupRef.current);
        setMeasurement("");
        setSnapMode(null);
        controlsRef.current!.enabled = true;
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
        activeTool === "dimension" ||
        activeTool === "section"
      ) {
        const point = groundPoint(event);
        if (!point) return;
        const result = snapPoint(
          [point.x, 0, point.z],
          project.walls,
          drawStartRef.current ?? undefined,
          0.28,
          project.grids.filter(
            (item) => item.levelId === project.activeLevelId,
          ),
          profilePoints,
        );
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
                        : activeTool === "dimension"
                          ? createDimension(drawStartRef.current, result.point)
                          : createSectionCallout(
                              drawStartRef.current,
                              result.point,
                            );
          drawStartRef.current = null;
          drawEndRef.current = null;
          clearAndDispose(previewGroupRef.current);
          setMeasurement("");
          controlsRef.current!.enabled = true;
          setHint(`${activeTool} created`);
        }
        return;
      }
      const hitId = (modelHit?.object.userData.elementId as string) ?? null;
      const additive = event.ctrlKey || event.metaKey || event.shiftKey;
      if (!hitId || additive || !selectedIds.includes(hitId))
        select(hitId, additive);
      if (hitId && !additive) {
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
          for (const child of modelGroupRef.current.children) {
            if (
              selectedIds.includes(child.userData.elementId as string) ||
              child.userData.elementId === hitId
            )
              child.userData.dragBase = child.position.clone();
          }
          controlsRef.current!.enabled = false;
        }
      }
    };
    const onPointerUp = () => {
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
        if (controlsRef.current) controlsRef.current.enabled = true;
        setHint(
          preview?.valid
            ? edit.kind === "component"
              ? "Linked component definition updated"
              : "Profile edit complete"
            : "Invalid profile edit rejected",
        );
        return;
      }
      if (transformRef.current) {
        const preview = transformPreview;
        if (preview && preview.id === transformRef.current.id) {
          const changed =
            Math.abs(preview.rotation - transformRef.current.rotation) >
              0.0001 ||
            preview.scale.some(
              (value, index) =>
                Math.abs(value - transformRef.current!.scale[index]) > 0.0001,
            );
          if (changed)
            transformComponentInstances([preview.id], {
              rotation: preview.rotation,
              scale: preview.scale,
            });
        }
        transformRef.current = null;
        setTransformPreview(null);
        setMeasurement("");
        if (controlsRef.current) controlsRef.current.enabled = true;
        setHint("Component transform complete");
        return;
      }
      if (pushPullRef.current) {
        const preview = pushPullPreview;
        if (
          preview &&
          preview.id === pushPullRef.current.id &&
          Math.abs(preview.height - pushPullRef.current.startHeight) > 0.001
        )
          updateEntity(preview.id, { height: preview.height });
        pushPullRef.current = null;
        setPushPullPreview(null);
        setMeasurement("");
        if (controlsRef.current) controlsRef.current.enabled = true;
        setHint("Push / pull complete");
        return;
      }
      if (!dragStartRef.current) return;
      const delta = dragDeltaRef.current;
      if (delta && (Math.abs(delta[0]) > 0.001 || Math.abs(delta[2]) > 0.001))
        moveSelection(delta);
      dragStartRef.current = null;
      dragDeltaRef.current = null;
      for (const child of modelGroupRef.current.children) {
        const base = child.userData.dragBase as THREE.Vector3 | undefined;
        if (base) child.position.copy(base);
        delete child.userData.dragBase;
      }
      if (controlsRef.current) controlsRef.current.enabled = true;
      setHint(
        viewMode === "plan"
          ? "Plan editing · drag selected geometry to move"
          : "Orbit: middle mouse · Pan: shift + middle mouse · Zoom: wheel",
      );
    };
    canvas.addEventListener("pointerdown", onPointerDown);
    canvas.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    return () => {
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
    };
  }, [
    activeTool,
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
    project.directSolids,
    project.componentDefinitions,
    project.componentInstances,
    project.activeLevelId,
    profilePreview,
    selectedIds,
    moveSelection,
    pushPullPreview,
    select,
    transformComponentInstances,
    transformPreview,
    updateComponentSolidHole,
    updateComponentSolidProfile,
    updateDirectSolidHole,
    updateDirectSolidProfile,
    updateEntity,
    viewMode,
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

  useEffect(() => {
    drawStartRef.current = null;
    drawEndRef.current = null;
    drawPlaneYRef.current = 0;
    cutTargetRef.current = null;
    profileRef.current = [];
    pushPullRef.current = null;
    transformRef.current = null;
    profileEditRef.current = null;
    setPushPullPreview(null);
    setTransformPreview(null);
    setProfilePreview(null);
    setSelectedHole(null);
    clearAndDispose(previewGroupRef.current);
    setMeasurement("");
    setSnapMode(null);
    if (controlsRef.current) controlsRef.current.enabled = true;
    setHint(
      activeTool === "door" || activeTool === "window"
        ? `Click a wall to place a ${activeTool}`
        : activeTool === "cutOpening"
          ? "Click a standalone solid top face, then draw a rectangular opening"
          : activeTool === "polygonOpening"
            ? "Click a standalone solid top face, add vertices, and close the polygon"
            : activeTool === "pushPull"
              ? "Drag a generic solid face vertically to push / pull"
              : activeTool === "profileEdit"
                ? "Select a solid or component, then drag a profile vertex or edge"
                : activeTool === "rotate" || activeTool === "scale"
                  ? `Drag a component instance horizontally to ${activeTool}`
                  : activeTool === "line"
                    ? "Click connected points and close on the first point"
                    : activeTool === "wall" ||
                        activeTool === "slab" ||
                        activeTool === "roof" ||
                        activeTool === "stair" ||
                        activeTool === "grid" ||
                        activeTool === "beam" ||
                        activeTool === "rectangle" ||
                        activeTool === "dimension" ||
                        activeTool === "section"
                      ? `Click on the grid to begin a ${activeTool}`
                      : activeTool === "column"
                        ? "Click a grid intersection or point to place a column"
                        : activeTool === "text"
                          ? "Click in Plan view to place a text annotation"
                          : viewMode === "plan"
                            ? "Plan editing · drag selected geometry to move"
                            : viewMode === "section"
                              ? "Orthographic section · adjust the X cut plane"
                              : "Orbit: middle mouse · Pan: shift + middle mouse · Zoom: wheel",
    );
  }, [activeTool, viewMode]);
  useEffect(() => {
    if (!fitToken || !cameraRef.current || !controlsRef.current) return;
    const componentPoints = project.componentInstances.flatMap((instance) => {
      const definition = project.componentDefinitions.find(
        (item) => item.id === instance.definitionId,
      );
      if (!definition) return [];
      const cosine = Math.cos(instance.rotation);
      const sine = Math.sin(instance.rotation);
      return definition.solids.flatMap((solid) =>
        [solid.profile, ...solid.holes].flatMap((loop) =>
          loop.map((point) => {
            const x = point[0] * instance.scale[0];
            const z = point[2] * instance.scale[2];
            return [
              instance.position[0] + x * cosine + z * sine,
              instance.position[1],
              instance.position[2] - x * sine + z * cosine,
            ] as Vec3;
          }),
        ),
      );
    });
    const points = [
      ...project.walls.flatMap((wall) => [wall.start, wall.end]),
      ...project.slabs.flatMap((slab) => [slab.start, slab.end]),
      ...project.roofs.flatMap((roof) => [roof.start, roof.end]),
      ...project.stairs.flatMap((stair) => [stair.start, stair.end]),
      ...project.grids.flatMap((grid) => [grid.start, grid.end]),
      ...project.columns.map((column) => column.position),
      ...project.beams.flatMap((beam) => [beam.start, beam.end]),
      ...project.directSolids.flatMap((solid) =>
        [solid.profile, ...solid.holes].flat(),
      ),
      ...componentPoints,
    ];
    if (!points.length) return;
    const minX = Math.min(...points.map((point) => point[0])),
      maxX = Math.max(...points.map((point) => point[0]));
    const minZ = Math.min(...points.map((point) => point[2])),
      maxZ = Math.max(...points.map((point) => point[2]));
    const center = new THREE.Vector3(
      (minX + maxX) / 2,
      viewMode === "plan" ? 0 : 1.5,
      (minZ + maxZ) / 2,
    );
    controlsRef.current.target.copy(center);
    if (cameraRef.current instanceof THREE.PerspectiveCamera)
      cameraRef.current.position.set(center.x + 11, 9, center.z + 13);
    else if (viewMode === "plan")
      cameraRef.current.position.set(center.x, 24, center.z + 0.001);
    else cameraRef.current.position.set(sectionX + 20, center.y, center.z);
    controlsRef.current.update();
  }, [
    fitToken,
    project.walls,
    project.slabs,
    project.roofs,
    project.stairs,
    project.grids,
    project.columns,
    project.beams,
    project.directSolids,
    project.componentDefinitions,
    project.componentInstances,
    sectionX,
    viewMode,
  ]);
  const commitMeasurement = (event: React.FormEvent) => {
    event.preventDefault();
    const start = drawStartRef.current,
      directionPoint = drawEndRef.current;
    const length = Number(measurement);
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
    if (activeTool === "cutOpening" && cutTargetRef.current) {
      createRectangularHole(cutTargetRef.current, start, end);
      cutTargetRef.current = null;
      drawPlaneYRef.current = 0;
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
                    : activeTool === "dimension"
                      ? createDimension(start, end)
                      : createSectionCallout(start, end);
    drawStartRef.current = null;
    drawEndRef.current = null;
    clearAndDispose(previewGroupRef.current);
    setMeasurement("");
    if (controlsRef.current) controlsRef.current.enabled = true;
  };
  return (
    <div
      className={`viewport ${activeTool !== "select" ? "is-drawing" : ""}`}
      ref={hostRef}
    >
      <div className="viewport-badge">
        {viewMode === "plan"
          ? "Plan · Orthographic"
          : viewMode === "section"
            ? `Section X ${sectionX.toFixed(1)}m · Orthographic`
            : "Perspective"}
      </div>
      <div className="viewport-hint">
        {hint}
        {snapMode ? ` · snap: ${snapMode}` : ""}
      </div>
      {drawStartRef.current && activeTool !== "polygonOpening" && (
        <form className="measurement-entry" onSubmit={commitMeasurement}>
          <input
            autoFocus
            value={measurement}
            onChange={(event) => setMeasurement(event.target.value)}
            aria-label="Drawing length"
          />
          <span>m</span>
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

function createLabelSprite(
  text: string,
  position: [number, number, number],
  id: string,
  scale = 1,
) {
  const lines = text.split("\n");
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = lines.length > 1 ? 160 : 96;
  const context = canvas.getContext("2d")!;
  context.fillStyle = "rgba(24, 25, 26, 0.88)";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.strokeStyle = "#d6d0c5";
  context.lineWidth = 3;
  context.strokeRect(2, 2, canvas.width - 4, canvas.height - 4);
  context.fillStyle = "#f2eee5";
  context.font = "500 34px sans-serif";
  context.textAlign = "center";
  context.textBaseline = "middle";
  lines.forEach((line, index) =>
    context.fillText(line, canvas.width / 2, 48 + index * 54),
  );
  const sprite = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: new THREE.CanvasTexture(canvas),
      transparent: true,
      depthTest: false,
    }),
  );
  sprite.position.set(...position);
  sprite.scale.set(
    2.8 * scale,
    (canvas.height / canvas.width) * 2.8 * scale,
    1,
  );
  sprite.userData.elementId = id;
  sprite.renderOrder = 10;
  return sprite;
}

function addStair(
  group: THREE.Group,
  stair: Stair,
  levelElevation: number,
  material: THREE.Material,
) {
  const dx = stair.end[0] - stair.start[0];
  const dz = stair.end[2] - stair.start[2];
  const length = Math.hypot(dx, dz);
  if (length < 0.01) return;
  const ux = dx / length;
  const uz = dz / length;
  const angle = -Math.atan2(dz, dx);
  const count = Math.max(3, Math.round(stair.riserCount));
  const run = Math.min(stair.treadDepth, length / count);
  const rise = stair.height / count;
  for (let index = 0; index < count; index++) {
    const distance = Math.min(
      length - run / 2,
      index * (length / count) + run / 2,
    );
    const height = rise * (index + 1);
    const tread = new THREE.Mesh(
      new THREE.BoxGeometry(run, height, stair.width),
      material,
    );
    tread.position.set(
      stair.start[0] + ux * distance,
      levelElevation + height / 2,
      stair.start[2] + uz * distance,
    );
    tread.rotation.y = angle;
    tread.userData.elementId = stair.id;
    tread.castShadow = true;
    tread.receiveShadow = true;
    group.add(tread);
  }
}

function addRoof(
  group: THREE.Group,
  roof: Roof,
  levelElevation: number,
  material: THREE.Material,
) {
  const x0 = Math.min(roof.start[0], roof.end[0]);
  const x1 = Math.max(roof.start[0], roof.end[0]);
  const z0 = Math.min(roof.start[2], roof.end[2]);
  const z1 = Math.max(roof.start[2], roof.end[2]);
  const ridge = roof.gableAxis === "x" ? (z0 + z1) / 2 : (x0 + x1) / 2;
  const base = levelElevation + roof.baseElevation;
  const planes: [Vec3, Vec3, Vec3, Vec3][] =
    roof.gableAxis === "x"
      ? [
          [
            [x0, base, z0],
            [x1, base, z0],
            [x1, base + roof.rise, ridge],
            [x0, base + roof.rise, ridge],
          ],
          [
            [x0, base + roof.rise, ridge],
            [x1, base + roof.rise, ridge],
            [x1, base, z1],
            [x0, base, z1],
          ],
        ]
      : [
          [
            [x0, base, z0],
            [ridge, base + roof.rise, z0],
            [ridge, base + roof.rise, z1],
            [x0, base, z1],
          ],
          [
            [ridge, base + roof.rise, z0],
            [x1, base, z0],
            [x1, base, z1],
            [ridge, base + roof.rise, z1],
          ],
        ];
  for (const corners of planes) {
    const vertices = [
      ...corners,
      ...corners.map(([x, y, z]) => [x, y - roof.thickness, z] as Vec3),
    ];
    const indices = [
      0, 1, 2, 0, 2, 3, 7, 6, 5, 7, 5, 4, 0, 4, 5, 0, 5, 1, 1, 5, 6, 1, 6, 2, 2,
      6, 7, 2, 7, 3, 3, 7, 4, 3, 4, 0,
    ];
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(vertices.flat(), 3),
    );
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(geometry, material);
    mesh.userData.elementId = roof.id;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
}

function addOpeningVisual(
  group: THREE.Group,
  opening: HostedOpening,
  wall: Wall,
  center: [number, number],
  levelElevation: number,
  angle: number,
  selected: boolean,
) {
  const depth = wall.thickness + 0.025,
    y = levelElevation + opening.sillHeight + opening.height / 2;
  const frame = new THREE.MeshStandardMaterial({
    color: selected ? 0xe5a96a : 0x72533d,
    roughness: 0.6,
  });
  const panel = new THREE.Mesh(
    new THREE.BoxGeometry(opening.width - 0.08, opening.height - 0.08, depth),
    opening.type === "window"
      ? new THREE.MeshPhysicalMaterial({
          color: 0x8cb4c3,
          transparent: true,
          opacity: 0.45,
          roughness: 0.15,
        })
      : frame,
  );
  panel.position.set(center[0], y, center[1]);
  panel.rotation.y = angle;
  panel.userData.elementId = opening.id;
  panel.castShadow = true;
  group.add(panel);
}
