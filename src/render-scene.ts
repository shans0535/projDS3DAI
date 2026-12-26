import type { GeometryMesh } from "./geometry-client";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import renderPresetCatalog from "./render-presets.json";
import {
  evaluatedGeometryCache,
  type EvaluatedGeometryCache,
} from "./evaluated-geometry";
import {
  MATERIAL_CATALOG,
  visualMaterialIdFor,
  type PbrMaterial,
} from "./materials";
import { createArchitecturalAssemblies } from "./architectural-assemblies";
import { hiddenIds } from "./organise";
import { createPresentationContext } from "./presentation-context";
import {
  createEntourageMeshes,
  transformEntourageMesh,
  type EntourageLod,
} from "./entourage-assets";
import { projectedUvs, type Vec2 } from "./render-uvs";
import { resolveComponentInstance } from "./component-formulas";
import type {
  ComponentInstance,
  GeometryIdentity,
  Project,
  VisualizationLight,
  VisualizationRenderProfile,
  Vec3,
} from "./model";

type RenderPartMetadata = {
  ownerId?: string;
  role?: string;
  instanceKey?: string;
  assetId?: string;
  assetLod?: EntourageLod;
  edgeRadius?: number;
};
export type RenderBox = RenderPartMetadata & {
  id: string;
  kind: "box";
  size: Vec3;
  position: Vec3;
  rotationY: number;
  material: string;
};
export type RenderMesh = RenderPartMetadata & {
  id: string;
  kind: "mesh";
  vertices: Vec3[];
  indices: number[];
  uvs: Vec2[];
  material: string;
};
export type RenderPrimitive = RenderBox | RenderMesh;
export type RenderMaterial = Omit<PbrMaterial, "textures"> & {
  textures?: {
    id: string;
    scaleMeters: number;
    rotation: number;
    offset: [number, number];
    resolutionTier: "1k" | "2k" | "4k";
  };
};
export type RenderLight = Omit<VisualizationLight, "name">;
export type RenderQuality = "preview" | "final";
export type RenderAov = "beauty" | "albedo" | "normal" | "depth";
export type RenderPresetSettings = Pick<
  VisualizationRenderProfile,
  | "width"
  | "height"
  | "sampleLimit"
  | "maxPathDepth"
  | "denoise"
  | "progressiveIntervalMs"
  | "backend"
>;
export type RenderPreset = {
  catalogVersion: 1;
  id: RenderQuality;
  settings: RenderPresetSettings;
};
export type RenderScene = {
  schemaVersion: 5;
  session: { id: string };
  projectId: string;
  projectRevision: string;
  quality: RenderQuality;
  units: { length: "meter"; angle: "radian" };
  colorManagement: {
    workingSpace: "linear-srgb";
    display: "srgb";
    toneMapping: "reinhard";
    exposure: number;
  };
  preset: RenderPreset;
  aovs: RenderAov[];
  assetProvenance: { policy: "packaged-trusted"; catalogVersion: 1 };
  width: number;
  height: number;
  camera: { position: Vec3; target: Vec3; fieldOfView: number };
  environment: {
    sunDirection: Vec3;
    sunIntensity: number;
    skyIntensity: number;
    image?: { id: string; rotation: number; intensity: number };
  };
  lights: RenderLight[];
  materials: Record<string, RenderMaterial>;
  primitives: RenderPrimitive[];
};

const RENDER_PRESETS = renderPresetCatalog.presets as Record<
  RenderQuality,
  { defaults: RenderPresetSettings }
>;

export const createRenderSessionId = () => crypto.randomUUID();

const VISUAL_MATERIALS: Record<string, RenderMaterial> = Object.fromEntries(
  Object.entries(MATERIAL_CATALOG).map(([id, material]) => [
    id,
    {
      ...material,
      textures: material.textures
        ? {
            id: material.textures.id,
            scaleMeters: material.textures.scaleMeters,
            rotation: material.textures.rotation,
            offset: material.textures.offset,
            resolutionTier: material.textures.resolutionTier,
          }
        : undefined,
    },
  ]),
);
const elevationFor = (project: Project, levelId: string) =>
  project.levels.find((level) => level.id === levelId)?.elevation ?? 0;
const box = (
  id: string,
  size: Vec3,
  position: Vec3,
  rotationY: number,
  material: string,
): RenderBox => ({ id, kind: "box", size, position, rotationY, material });

const EDGE_TREATED_ROLES = new Set([
  "wall-sill",
  "wall-lintel",
  "window-frame",
  "window-mullion",
  "door-frame",
  "door-leaf",
  "door-hardware",
  "roof-fascia",
  "roof-gutter",
  "roof-downpipe",
  "stair-tread",
  "stair-stringer",
  "stair-post",
  "stair-guard",
]);
const shouldTreatEdges = (primitive: RenderBox) =>
  Boolean(primitive.role && EDGE_TREATED_ROLES.has(primitive.role));

const edgeTreatedBoxMesh = (primitive: RenderBox): RenderMesh => {
  const radius = Math.min(
    primitive.edgeRadius ?? 0,
    Math.min(...primitive.size) * 0.24,
  );
  if (radius <= 0)
    throw new Error(`Edge treatment for ${primitive.id} is invalid`);
  const geometry = new RoundedBoxGeometry(
    primitive.size[0],
    primitive.size[1],
    primitive.size[2],
    2,
    radius,
  );
  const position = geometry.getAttribute("position");
  const index = geometry.getIndex();
  if (!index && position.count % 3 !== 0)
    throw new Error(`Edge treatment for ${primitive.id} is not triangulated`);
  const cosine = Math.cos(primitive.rotationY);
  const sine = Math.sin(primitive.rotationY);
  const vertices: Vec3[] = [];
  for (let offset = 0; offset < position.count; offset += 1) {
    const x = position.getX(offset);
    const y = position.getY(offset);
    const z = position.getZ(offset);
    vertices.push([
      primitive.position[0] + cosine * x + sine * z,
      primitive.position[1] + y,
      primitive.position[2] - sine * x + cosine * z,
    ]);
  }
  const indices = index
    ? Array.from(index.array)
    : Array.from({ length: position.count }, (_, vertexIndex) => vertexIndex);
  geometry.dispose();
  return {
    ...primitive,
    kind: "mesh",
    vertices,
    indices,
    uvs: projectedUvs(vertices, indices),
  };
};

const evaluatedMesh = (
  id: string,
  identity: GeometryIdentity,
  mesh: GeometryMesh,
  elevation: number,
  material: string,
  transform?: ComponentInstance,
): RenderMesh => {
  if (
    mesh.bodyId !== identity.bodyId ||
    mesh.recipeHash !== identity.recipeHash
  )
    throw new Error(
      `Authoritative geometry for ${id} returned a stale identity`,
    );
  if (
    mesh.positions.length < 9 ||
    mesh.positions.length % 3 !== 0 ||
    mesh.indices.length === 0 ||
    mesh.indices.length % 3 !== 0
  )
    throw new Error(
      `Authoritative geometry for ${id} returned a malformed mesh`,
    );
  const vertexCount = mesh.positions.length / 3;
  if (
    mesh.positions.some((value) => !Number.isFinite(value)) ||
    mesh.indices.some(
      (index) => !Number.isInteger(index) || index < 0 || index >= vertexCount,
    )
  )
    throw new Error(
      `Authoritative geometry for ${id} returned invalid mesh data`,
    );
  const cosine = transform ? Math.cos(transform.rotation) : 1;
  const sine = transform ? Math.sin(transform.rotation) : 0;
  const vertices: Vec3[] = [];
  for (let index = 0; index < mesh.positions.length; index += 3) {
    const source: Vec3 = [
      mesh.positions[index],
      mesh.positions[index + 1],
      mesh.positions[index + 2],
    ];
    if (!transform) {
      vertices.push([source[0], elevation + source[1], source[2]]);
      continue;
    }
    const x = source[0] * transform.scale[0];
    const y = source[1] * transform.scale[1];
    const z = source[2] * transform.scale[2];
    vertices.push([
      transform.position[0] + x * cosine + z * sine,
      elevation + transform.position[1] + y,
      transform.position[2] - x * sine + z * cosine,
    ]);
  }
  return {
    id,
    kind: "mesh",
    vertices,
    indices: [...mesh.indices],
    uvs: projectedUvs(vertices, mesh.indices),
    material,
  };
};

export async function createRenderScene(
  source: Project,
  quality: RenderQuality = "preview",
  geometry: Pick<EvaluatedGeometryCache, "resolve"> = evaluatedGeometryCache,
  sessionId = `${source.id}-${source.updatedAt}-${quality}`,
): Promise<RenderScene> {
  const hidden = hiddenIds(source);
  const shown = <T extends { id: string }>(items: T[]) =>
    items.filter((item) => !hidden.has(item.id));
  const project: Project = {
    ...source,
    columns: shown(source.columns),
    beams: shown(source.beams),
    directSolids: shown(source.directSolids),
    componentInstances: shown(source.componentInstances),
  };
  const presentation = createPresentationContext(project).map((primitive) =>
    box(
      primitive.id,
      primitive.size,
      primitive.position,
      primitive.rotationY,
      primitive.material,
    ),
  );
  const assetLod: EntourageLod = quality === "final" ? "high" : "medium";
  const entourage = project.visualization.assetInstances.flatMap((instance) =>
    createEntourageMeshes(assetLod).map((source) => {
      const mesh = transformEntourageMesh(source, instance);
      return {
        id: `${instance.id}-${source.role}`,
        kind: "mesh" as const,
        vertices: mesh.vertices,
        indices: mesh.indices,
        uvs: projectedUvs(mesh.vertices, mesh.indices),
        material: source.role,
        ownerId: instance.id,
        role: `entourage-${source.role}`,
        instanceKey: instance.assetId,
        assetId: instance.assetId,
        assetLod,
      };
    }),
  );
  const primitives: RenderPrimitive[] = [
    box("presentation-ground", [100, 0.12, 100], [0, -0.28, 0], 0, "landscape"),
    ...presentation,
    ...entourage,
    // A hidden door still leaves its hole, so only its own parts are dropped.
    ...createArchitecturalAssemblies(project, "render")
      .filter((part) => !hidden.has(part.ownerId))
      .map((part) => {
        const primitive = { ...part } as RenderPrimitive;
        return quality === "final" &&
          primitive.kind === "box" &&
          shouldTreatEdges(primitive)
          ? edgeTreatedBoxMesh(primitive)
          : primitive;
      }),
  ];
  for (const column of project.columns)
    primitives.push(
      box(
        column.id,
        [column.width, column.height, column.depth],
        [
          column.position[0],
          elevationFor(project, column.levelId) +
            column.position[1] +
            column.height / 2,
          column.position[2],
        ],
        0,
        column.material,
      ),
    );
  for (const beam of project.beams) {
    const dx = beam.end[0] - beam.start[0],
      dz = beam.end[2] - beam.start[2],
      length = Math.hypot(dx, dz);
    if (length >= 0.01)
      primitives.push(
        box(
          beam.id,
          [length, beam.depth, beam.width],
          [
            (beam.start[0] + beam.end[0]) / 2,
            elevationFor(project, beam.levelId) +
              beam.elevation -
              beam.depth / 2,
            (beam.start[2] + beam.end[2]) / 2,
          ],
          -Math.atan2(dz, dx),
          beam.material,
        ),
      );
  }
  for (const solid of project.directSolids) {
    try {
      const mesh = await geometry.resolve(solid.geometry);
      primitives.push(
        evaluatedMesh(
          solid.id,
          solid.geometry,
          mesh,
          elevationFor(project, solid.levelId),
          solid.material,
        ),
      );
    } catch (error) {
      throw new Error(
        `Unable to evaluate authoritative geometry for ${solid.name} (${solid.id}): ${String(error)}`,
      );
    }
  }
  for (const instance of project.componentInstances) {
    const definition = project.componentDefinitions.find(
      (item) => item.id === instance.definitionId,
    );
    if (!definition)
      throw new Error(
        `Component ${instance.name} (${instance.id}) references a missing definition`,
      );
    const resolved = resolveComponentInstance(definition, instance);
    const transform: ComponentInstance = {
      ...instance,
      position: resolved.position,
      rotation: resolved.rotation,
      scale: resolved.scale,
    };
    for (const solid of resolved.solids) {
      try {
        const mesh = await geometry.resolve(solid.geometry);
        primitives.push(
          evaluatedMesh(
            `${instance.id}-${solid.id}`,
            solid.geometry,
            mesh,
            elevationFor(project, instance.levelId),
            solid.material,
            transform,
          ),
        );
      } catch (error) {
        throw new Error(
          `Unable to evaluate authoritative geometry for ${instance.name}/${solid.name} (${instance.id}/${solid.id}): ${String(error)}`,
        );
      }
    }
  }
  const camera =
    project.visualization.cameras.find(
      ({ id }) => id === project.visualization.activeCameraId,
    ) ?? project.visualization.cameras[0];
  if (!camera) throw new Error("Active visualization camera is unavailable");
  const profile =
    project.visualization.renderProfiles.find(({ id }) => id === quality) ??
    RENDER_PRESETS[quality].defaults;
  const environment = project.visualization.environment;
  return {
    schemaVersion: 5,
    session: { id: sessionId },
    projectId: project.id,
    projectRevision: project.updatedAt,
    quality,
    units: { length: "meter", angle: "radian" },
    colorManagement: {
      workingSpace: "linear-srgb",
      display: "srgb",
      toneMapping: "reinhard",
      exposure: environment.exposure,
    },
    preset: {
      catalogVersion: renderPresetCatalog.schemaVersion as 1,
      id: quality,
      settings: {
        width: profile.width,
        height: profile.height,
        sampleLimit: profile.sampleLimit,
        maxPathDepth: profile.maxPathDepth,
        denoise: profile.denoise,
        progressiveIntervalMs: profile.progressiveIntervalMs,
        backend: profile.backend,
      },
    },
    aovs: ["beauty", "albedo", "normal", "depth"],
    assetProvenance: { policy: "packaged-trusted", catalogVersion: 1 },
    width: profile.width,
    height: profile.height,
    camera: {
      position: camera.position,
      target: camera.target,
      fieldOfView: camera.fieldOfView,
    },
    environment: {
      sunDirection: environment.sunDirection,
      sunIntensity: environment.sunIntensity,
      skyIntensity: environment.skyIntensity,
      image: {
        id: environment.environmentAssetId,
        rotation: environment.rotation,
        intensity: environment.intensity,
      },
    },
    lights: project.visualization.lights.map(
      ({ name: _name, ...light }) => light,
    ),
    materials: VISUAL_MATERIALS,
    primitives: primitives.map((primitive) => ({
      ...primitive,
      material: visualMaterialIdFor(project.visualization, primitive.material),
    })),
  };
}
