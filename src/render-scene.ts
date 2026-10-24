import type { GeometryMesh } from "./geometry-client";
import {
  evaluatedGeometryCache,
  type EvaluatedGeometryCache,
} from "./evaluated-geometry";
import { MATERIAL_CATALOG, type PbrMaterial } from "./materials";
import {
  createPresentationContext,
  type PresentationEllipsoid,
} from "./presentation-context";
import { projectedUvs, type Vec2 } from "./render-uvs";
import type {
  ComponentInstance,
  GeometryIdentity,
  Project,
  Roof,
  Stair,
  Vec3,
  Wall,
} from "./model";

export type RenderBox = {
  id: string;
  kind: "box";
  size: Vec3;
  position: Vec3;
  rotationY: number;
  material: string;
};
export type RenderMesh = {
  id: string;
  kind: "mesh";
  vertices: Vec3[];
  indices: number[];
  uvs: Vec2[];
  material: string;
};
export type RenderPrimitive = RenderBox | RenderMesh;
export type RenderMaterial = Omit<PbrMaterial, "textures"> & {
  textures?: { id: string; scaleMeters: number };
  transmission?: number;
  opacity?: number;
};
export type RenderQuality = "preview" | "final";
export type RenderAov = "beauty" | "albedo" | "normal" | "depth";
export type RenderPreset = {
  id: RenderQuality;
  sampleLimit: number;
  maxPathDepth: number;
  denoise: boolean;
  progressiveIntervalMs: number;
};
export type RenderScene = {
  schemaVersion: 4;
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
  materials: Record<string, RenderMaterial>;
  primitives: RenderPrimitive[];
};

const RENDER_PRESETS: Record<RenderQuality, RenderPreset> = {
  preview: {
    id: "preview",
    sampleLimit: 16,
    maxPathDepth: 6,
    denoise: true,
    progressiveIntervalMs: 750,
  },
  final: {
    id: "final",
    sampleLimit: 96,
    maxPathDepth: 10,
    denoise: true,
    progressiveIntervalMs: 1500,
  },
};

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
          }
        : undefined,
    },
  ]),
);
Object.assign(VISUAL_MATERIALS, {
  glass: {
    id: "glass" as PbrMaterial["id"],
    label: "Architectural glazing",
    baseColor: [0.56, 0.72, 0.78],
    roughness: 0.05,
    metallic: 0,
    densityKgM3: 2500,
    transmission: 0.96,
    opacity: 0.12,
  },
  frame: {
    id: "frame" as PbrMaterial["id"],
    label: "Powder-coated window frame",
    baseColor: [0.055, 0.065, 0.07],
    roughness: 0.24,
    metallic: 0.78,
    densityKgM3: 2700,
  },
  water: {
    id: "water" as PbrMaterial["id"],
    label: "Reflecting pool water",
    baseColor: [0.17, 0.42, 0.48],
    roughness: 0.08,
    metallic: 0,
    densityKgM3: 1000,
    transmission: 0.88,
    opacity: 0.72,
  },
  soil: {
    id: "soil" as PbrMaterial["id"],
    label: "Planter soil",
    baseColor: [0.12, 0.075, 0.04],
    roughness: 0.98,
    metallic: 0,
    densityKgM3: 1300,
  },
  bark: {
    id: "bark" as PbrMaterial["id"],
    label: "Plant stems",
    baseColor: [0.2, 0.11, 0.045],
    roughness: 0.92,
    metallic: 0,
    densityKgM3: 650,
  },
  foliage: {
    id: "foliage" as PbrMaterial["id"],
    label: "Deep green foliage",
    baseColor: [0.08, 0.24, 0.07],
    roughness: 0.78,
    metallic: 0,
    densityKgM3: 450,
  },
  "foliage-light": {
    id: "foliage-light" as PbrMaterial["id"],
    label: "Sunlit foliage",
    baseColor: [0.18, 0.38, 0.1],
    roughness: 0.74,
    metallic: 0,
    densityKgM3: 450,
  },
  "shadow-gap": {
    id: "shadow-gap" as PbrMaterial["id"],
    label: "Architectural shadow gap",
    baseColor: [0.025, 0.028, 0.026],
    roughness: 0.72,
    metallic: 0,
    densityKgM3: 1200,
  },
});
const elevationFor = (project: Project, levelId: string) =>
  project.levels.find((level) => level.id === levelId)?.elevation ?? 0;
const box = (
  id: string,
  size: Vec3,
  position: Vec3,
  rotationY: number,
  material: string,
): RenderBox => ({ id, kind: "box", size, position, rotationY, material });

const ellipsoidMesh = (primitive: PresentationEllipsoid): RenderMesh => {
  const segments = 12;
  const rings = 6;
  const vertices: Vec3[] = [];
  const indices: number[] = [];
  for (let ring = 0; ring <= rings; ring += 1) {
    const polar = (ring / rings) * Math.PI;
    const sinPolar = Math.sin(polar);
    const cosPolar = Math.cos(polar);
    for (let segment = 0; segment < segments; segment += 1) {
      const azimuth = (segment / segments) * Math.PI * 2;
      vertices.push([
        primitive.position[0] +
          primitive.radius[0] * sinPolar * Math.cos(azimuth),
        primitive.position[1] + primitive.radius[1] * cosPolar,
        primitive.position[2] +
          primitive.radius[2] * sinPolar * Math.sin(azimuth),
      ]);
    }
  }
  for (let ring = 0; ring < rings; ring += 1)
    for (let segment = 0; segment < segments; segment += 1) {
      const next = (segment + 1) % segments;
      const current = ring * segments + segment;
      const above = (ring + 1) * segments + segment;
      const currentNext = ring * segments + next;
      const aboveNext = (ring + 1) * segments + next;
      indices.push(current, above, currentNext, currentNext, above, aboveNext);
    }
  return {
    id: primitive.id,
    kind: "mesh",
    vertices,
    indices,
    uvs: projectedUvs(vertices, indices),
    material: primitive.material,
  };
};

const wallPrimitives = (project: Project, wall: Wall): RenderPrimitive[] => {
  const dx = wall.end[0] - wall.start[0],
    dz = wall.end[2] - wall.start[2],
    length = Math.hypot(dx, dz);
  if (length < 0.01) return [];
  const ux = dx / length,
    uz = dz / length,
    rotationY = -Math.atan2(dz, dx),
    elevation = elevationFor(project, wall.levelId);
  const openings = project.openings
    .filter((item) => item.hostWallId === wall.id)
    .sort((a, b) => a.offset - b.offset);
  const result: RenderPrimitive[] = [];
  let cursor = 0;
  const add = (
    from: number,
    to: number,
    bottom: number,
    height: number,
    suffix: string,
  ) => {
    if (to - from <= 0.01 || height <= 0.01) return;
    const center = (from + to) / 2;
    result.push(
      box(
        `${wall.id}-${suffix}`,
        [to - from, height, wall.thickness],
        [
          wall.start[0] + ux * center,
          elevation + bottom + height / 2,
          wall.start[2] + uz * center,
        ],
        rotationY,
        wall.material,
      ),
    );
  };
  openings.forEach((opening, index) => {
    const left = Math.max(cursor, opening.offset - opening.width / 2),
      right = Math.min(length, opening.offset + opening.width / 2);
    add(cursor, left, 0, wall.height, `${index}-left`);
    add(left, right, 0, opening.sillHeight, `${index}-sill`);
    add(
      left,
      right,
      opening.sillHeight + opening.height,
      wall.height - opening.sillHeight - opening.height,
      `${index}-head`,
    );
    const openingX = wall.start[0] + ux * opening.offset;
    const openingZ = wall.start[2] + uz * opening.offset;
    const openingY = elevation + opening.sillHeight + opening.height / 2;
    const frameWidth = Math.min(0.11, opening.width * 0.09);
    const panelWidth = Math.max(0.08, opening.width - frameWidth * 2);
    const panelHeight = Math.max(0.08, opening.height - frameWidth * 2);
    const frameDepth = wall.thickness + 0.055;
    const detail = (
      suffix: string,
      size: Vec3,
      along: number,
      vertical: number,
      material: string,
    ) =>
      box(
        `${opening.id}-${suffix}`,
        size,
        [openingX + ux * along, openingY + vertical, openingZ + uz * along],
        rotationY,
        material,
      );
    result.push(
      detail(
        "frame-left",
        [frameWidth, opening.height, frameDepth],
        -opening.width / 2 + frameWidth / 2,
        0,
        opening.type === "window" ? "frame" : "timber",
      ),
      detail(
        "frame-right",
        [frameWidth, opening.height, frameDepth],
        opening.width / 2 - frameWidth / 2,
        0,
        opening.type === "window" ? "frame" : "timber",
      ),
      detail(
        "frame-head",
        [panelWidth, frameWidth, frameDepth],
        0,
        opening.height / 2 - frameWidth / 2,
        opening.type === "window" ? "frame" : "timber",
      ),
      detail(
        "frame-sill",
        [panelWidth, frameWidth, frameDepth],
        0,
        -opening.height / 2 + frameWidth / 2,
        opening.type === "window" ? "frame" : "timber",
      ),
    );
    if (opening.type === "window") {
      result.push(
        detail("glass", [panelWidth, panelHeight, 0.022], 0, 0, "glass"),
      );
      if (opening.width > 1.25)
        result.push(
          detail(
            "mullion-center",
            [0.055, panelHeight, frameDepth],
            0,
            0,
            "frame",
          ),
        );
      if (opening.width > 2.4)
        result.push(
          detail(
            "mullion-left",
            [0.05, panelHeight, frameDepth],
            -panelWidth / 4,
            0,
            "frame",
          ),
          detail(
            "mullion-right",
            [0.05, panelHeight, frameDepth],
            panelWidth / 4,
            0,
            "frame",
          ),
        );
    } else {
      result.push(
        detail(
          "leaf",
          [panelWidth, panelHeight, Math.max(0.055, wall.thickness * 0.34)],
          0,
          0,
          "timber",
        ),
      );
    }
    cursor = right;
  });
  add(cursor, length, 0, wall.height, "end");
  return result;
};

const stairPrimitives = (project: Project, stair: Stair): RenderBox[] => {
  const dx = stair.end[0] - stair.start[0],
    dz = stair.end[2] - stair.start[2],
    length = Math.hypot(dx, dz);
  if (length < 0.01) return [];
  const ux = dx / length,
    uz = dz / length,
    count = Math.max(3, Math.round(stair.riserCount));
  const run = Math.min(stair.treadDepth, length / count),
    rise = stair.height / count,
    elevation = elevationFor(project, stair.levelId);
  return Array.from({ length: count }, (_, index) => {
    const distance = Math.min(
        length - run / 2,
        index * (length / count) + run / 2,
      ),
      height = rise * (index + 1);
    return box(
      `${stair.id}-${index}`,
      [run, height, stair.width],
      [
        stair.start[0] + ux * distance,
        elevation + height / 2,
        stair.start[2] + uz * distance,
      ],
      -Math.atan2(dz, dx),
      stair.material,
    );
  });
};

const roofPrimitive = (project: Project, roof: Roof): RenderMesh => {
  const x0 = Math.min(roof.start[0], roof.end[0]),
    x1 = Math.max(roof.start[0], roof.end[0]);
  const z0 = Math.min(roof.start[2], roof.end[2]),
    z1 = Math.max(roof.start[2], roof.end[2]);
  const base = elevationFor(project, roof.levelId) + roof.baseElevation,
    peak = base + roof.rise;
  const vertices: Vec3[] =
    roof.gableAxis === "x"
      ? [
          [x0, base, z0],
          [x0, peak, (z0 + z1) / 2],
          [x0, base, z1],
          [x1, base, z0],
          [x1, peak, (z0 + z1) / 2],
          [x1, base, z1],
        ]
      : [
          [x0, base, z0],
          [(x0 + x1) / 2, peak, z0],
          [x1, base, z0],
          [x0, base, z1],
          [(x0 + x1) / 2, peak, z1],
          [x1, base, z1],
        ];
  return {
    id: roof.id,
    kind: "mesh",
    vertices,
    indices: [
      0, 2, 1, 3, 4, 5, 0, 1, 4, 0, 4, 3, 1, 2, 5, 1, 5, 4, 0, 3, 5, 0, 5, 2,
    ],
    uvs: projectedUvs(
      vertices,
      [0, 2, 1, 3, 4, 5, 0, 1, 4, 0, 4, 3, 1, 2, 5, 1, 5, 4, 0, 3, 5, 0, 5, 2],
    ),
    material: roof.material,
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
  project: Project,
  quality: RenderQuality = "preview",
  geometry: Pick<EvaluatedGeometryCache, "resolve"> = evaluatedGeometryCache,
  sessionId = `${project.id}-${project.updatedAt}-${quality}`,
): Promise<RenderScene> {
  const presentation = createPresentationContext(project).map((primitive) =>
    primitive.kind === "box"
      ? box(
          primitive.id,
          primitive.size,
          primitive.position,
          primitive.rotationY,
          primitive.material,
        )
      : ellipsoidMesh(primitive),
  );
  const primitives: RenderPrimitive[] = [
    box("presentation-ground", [100, 0.12, 100], [0, -0.28, 0], 0, "landscape"),
    ...presentation,
    ...project.walls.flatMap((wall) => wallPrimitives(project, wall)),
  ];
  for (const slab of project.slabs) {
    const width = Math.abs(slab.end[0] - slab.start[0]),
      depth = Math.abs(slab.end[2] - slab.start[2]);
    if (width >= 0.01 && depth >= 0.01)
      primitives.push(
        box(
          slab.id,
          [width, slab.thickness, depth],
          [
            (slab.start[0] + slab.end[0]) / 2,
            elevationFor(project, slab.levelId) - slab.thickness / 2,
            (slab.start[2] + slab.end[2]) / 2,
          ],
          0,
          slab.material,
        ),
      );
  }
  primitives.push(...project.roofs.map((roof) => roofPrimitive(project, roof)));
  primitives.push(
    ...project.stairs.flatMap((stair) => stairPrimitives(project, stair)),
  );
  for (const column of project.columns)
    primitives.push(
      box(
        column.id,
        [column.width, column.height, column.depth],
        [
          column.position[0],
          elevationFor(project, column.levelId) + column.height / 2,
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
    for (const solid of definition.solids) {
      try {
        const mesh = await geometry.resolve(solid.geometry);
        primitives.push(
          evaluatedMesh(
            `${instance.id}-${solid.id}`,
            solid.geometry,
            mesh,
            elevationFor(project, instance.levelId),
            solid.material,
            instance,
          ),
        );
      } catch (error) {
        throw new Error(
          `Unable to evaluate authoritative geometry for ${instance.name}/${solid.name} (${instance.id}/${solid.id}): ${String(error)}`,
        );
      }
    }
  }
  return {
    schemaVersion: 4,
    session: { id: sessionId },
    projectId: project.id,
    projectRevision: project.updatedAt,
    quality,
    units: { length: "meter", angle: "radian" },
    colorManagement: {
      workingSpace: "linear-srgb",
      display: "srgb",
      toneMapping: "reinhard",
      exposure: 0,
    },
    preset: { ...RENDER_PRESETS[quality] },
    aovs: ["beauty", "albedo", "normal", "depth"],
    assetProvenance: { policy: "packaged-trusted", catalogVersion: 1 },
    width: quality === "preview" ? 960 : 1920,
    height: quality === "preview" ? 540 : 1080,
    camera: {
      position: [12.5, 7.4, 14.5],
      target: [0, 2.45, 0.15],
      fieldOfView: 44,
    },
    environment: {
      sunDirection: [-0.52, -0.78, -0.34],
      sunIntensity: 2.2,
      skyIntensity: 0.85,
      image: {
        id: "farm-field-puresky",
        rotation: Math.PI * 0.34,
        intensity: 0.85,
      },
    },
    materials: VISUAL_MATERIALS,
    primitives,
  };
}
