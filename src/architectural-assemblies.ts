import type {
  BimLayer,
  HostedOpening,
  Project,
  Roof,
  Slab,
  Stair,
  Vec3,
  Wall,
} from "./model";
import type { Vec2 } from "./render-uvs";
import { projectedUvs } from "./render-uvs";

export type ArchitecturalLod = "interactive" | "render";
export type ArchitecturalPartRole =
  | "wall-layer"
  | "wall-reveal"
  | "wall-sill"
  | "wall-lintel"
  | "wall-skirting"
  | "wall-shadow-gap"
  | "window-frame"
  | "window-glass"
  | "window-mullion"
  | "door-frame"
  | "door-leaf"
  | "door-hardware"
  | "slab-structure"
  | "slab-finish"
  | "slab-edge"
  | "roof-structure"
  | "roof-finish"
  | "roof-fascia"
  | "roof-soffit"
  | "roof-gutter"
  | "roof-downpipe"
  | "stair-tread"
  | "stair-stringer"
  | "stair-post"
  | "stair-guard";

type ArchitecturalPartBase = {
  id: string;
  ownerId: string;
  levelId: string;
  role: ArchitecturalPartRole;
  material: string;
  instanceKey?: string;
  edgeRadius: number;
};

export type ArchitecturalBox = ArchitecturalPartBase & {
  kind: "box";
  size: Vec3;
  position: Vec3;
  rotationY: number;
};

export type ArchitecturalMesh = ArchitecturalPartBase & {
  kind: "mesh";
  vertices: Vec3[];
  indices: number[];
  uvs: Vec2[];
};

export type ArchitecturalPart = ArchitecturalBox | ArchitecturalMesh;

const MIN_SIZE = 0.01;
const edgeRadius = (size: Vec3) =>
  Math.min(0.012, Math.max(0.0015, Math.min(...size) * 0.08));

const box = (
  id: string,
  ownerId: string,
  levelId: string,
  role: ArchitecturalPartRole,
  size: Vec3,
  position: Vec3,
  rotationY: number,
  material: string,
  instanceKey?: string,
): ArchitecturalBox => ({
  id,
  ownerId,
  levelId,
  role,
  kind: "box",
  size,
  position,
  rotationY,
  material,
  instanceKey,
  edgeRadius: edgeRadius(size),
});

const elevationFor = (project: Pick<Project, "levels">, levelId: string) =>
  project.levels.find((level) => level.id === levelId)?.elevation ?? 0;

const safeMaterial = (candidate: string, fallback: string) => {
  const normalized = candidate.toLowerCase();
  if (normalized.includes("glass")) return "glass";
  if (normalized.includes("alum")) return "aluminum";
  if (normalized.includes("steel") || normalized.includes("metal"))
    return "steel";
  if (normalized.includes("brick")) return "brick";
  if (normalized.includes("stone") || normalized.includes("lime"))
    return "limestone";
  if (normalized.includes("tile")) return "stone-tile";
  if (normalized.includes("roof")) return "roofing";
  if (normalized.includes("timber") || normalized.includes("wood"))
    return "timber";
  if (normalized.includes("concrete")) return "concrete";
  if (normalized.includes("paint")) return "paint-interior";
  if (normalized.includes("plaster") || normalized.includes("gypsum"))
    return "plaster";
  return fallback;
};

const typeLayers = (
  project: Pick<Project, "bimTypes">,
  typeId: string | undefined,
  fallback: BimLayer[],
) => {
  const layers = project.bimTypes.find((type) => type.id === typeId)?.layers;
  return layers?.length
    ? layers.filter((layer) => layer.thickness > 0)
    : fallback;
};

const normalizedLayers = (
  layers: BimLayer[],
  totalThickness: number,
  fallbackMaterial: string,
) => {
  const total = layers.reduce((sum, layer) => sum + layer.thickness, 0);
  if (total <= 0)
    return [{ thickness: totalThickness, material: fallbackMaterial }];
  const scale = totalThickness / total;
  return layers.map((layer) => ({
    thickness: layer.thickness * scale,
    material: safeMaterial(layer.material, fallbackMaterial),
  }));
};

const validOpenings = (wall: Wall, openings: HostedOpening[]) => {
  const length = Math.hypot(
    wall.end[0] - wall.start[0],
    wall.end[2] - wall.start[2],
  );
  return openings
    .filter(
      (opening) =>
        opening.hostWallId === wall.id &&
        opening.width > MIN_SIZE &&
        opening.height > MIN_SIZE &&
        opening.offset + opening.width / 2 > 0 &&
        opening.offset - opening.width / 2 < length &&
        opening.sillHeight < wall.height,
    )
    .sort((left, right) => left.offset - right.offset);
};

/**
 * How much longer to draw each end of a wall so that walls meeting at a
 * gentle bend, such as the pieces of a curved wall, leave no gap outside.
 */
const wallBends = (walls: Wall[]) => {
  const ends = new Map<
    string,
    { wall: Wall; at: 0 | 1; x: number; z: number }[]
  >();
  for (const wall of walls) {
    const x = wall.end[0] - wall.start[0];
    const z = wall.end[2] - wall.start[2];
    const length = Math.hypot(x, z) || 1;
    ([0, 1] as const).forEach((at) => {
      const point = at ? wall.end : wall.start;
      const key = `${wall.levelId}/${point[0].toFixed(4)}/${point[2].toFixed(4)}`;
      const out = at ? 1 : -1;
      ends.set(key, [
        ...(ends.get(key) ?? []),
        { wall, at, x: (x / length) * out, z: (z / length) * out },
      ]);
    });
  }
  const bends = new Map<string, [number, number]>();
  for (const meeting of ends.values()) {
    if (meeting.length !== 2) continue;
    const [a, b] = meeting;
    const angle = Math.acos(Math.min(1, Math.max(-1, -a.x * b.x - a.z * b.z)));
    if (angle < 0.001 || angle > 0.6) continue;
    for (const { wall, at } of meeting) {
      const extra = bends.get(wall.id) ?? [0, 0];
      extra[at] = (wall.thickness / 2) * Math.tan(angle / 2);
      bends.set(wall.id, extra);
    }
  }
  return bends;
};

const wallAssembly = (
  project: Pick<Project, "levels" | "bimTypes" | "openings">,
  wall: Wall,
  lod: ArchitecturalLod,
  [before, after]: [number, number] = [0, 0],
): ArchitecturalPart[] => {
  const dx = wall.end[0] - wall.start[0];
  const dz = wall.end[2] - wall.start[2];
  const length = Math.hypot(dx, dz);
  if (length < MIN_SIZE || wall.height < MIN_SIZE || wall.thickness < MIN_SIZE)
    return [];
  const ux = dx / length;
  const uz = dz / length;
  const nx = -uz;
  const nz = ux;
  const rotationY = -Math.atan2(dz, dx);
  const elevation = elevationFor(project, wall.levelId);
  const openings = validOpenings(wall, project.openings);
  const layers = normalizedLayers(
    typeLayers(project, wall.typeId, [
      {
        name: "Exterior finish",
        thickness: wall.thickness * 0.14,
        material: wall.material,
      },
      {
        name: "Core",
        thickness: wall.thickness * 0.72,
        material: wall.material,
      },
      {
        name: "Interior finish",
        thickness: wall.thickness * 0.14,
        material: wall.interiorMaterial ?? "plaster",
      },
    ]),
    wall.thickness,
    wall.material,
  );
  const result: ArchitecturalPart[] = [];
  let layerCursor = -wall.thickness / 2;
  for (const [layerIndex, layer] of layers.entries()) {
    const layerOffset = layerCursor + layer.thickness / 2;
    layerCursor += layer.thickness;
    let cursor = -before;
    const addSegment = (
      from: number,
      to: number,
      bottom: number,
      height: number,
      suffix: string,
    ) => {
      if (to - from <= MIN_SIZE || height <= MIN_SIZE) return;
      const center = (from + to) / 2;
      result.push(
        box(
          `${wall.id}-layer-${layerIndex}-${suffix}`,
          wall.id,
          wall.levelId,
          "wall-layer",
          [to - from, height, layer.thickness],
          [
            wall.start[0] + ux * center + nx * layerOffset,
            elevation + bottom + height / 2,
            wall.start[2] + uz * center + nz * layerOffset,
          ],
          rotationY,
          layer.material,
        ),
      );
    };
    openings.forEach((opening, openingIndex) => {
      const left = Math.max(cursor, opening.offset - opening.width / 2);
      const right = Math.min(length, opening.offset + opening.width / 2);
      addSegment(cursor, left, 0, wall.height, `${openingIndex}-left`);
      addSegment(left, right, 0, opening.sillHeight, `${openingIndex}-sill`);
      addSegment(
        left,
        right,
        opening.sillHeight + opening.height,
        wall.height - opening.sillHeight - opening.height,
        `${openingIndex}-head`,
      );
      cursor = Math.max(cursor, right);
    });
    addSegment(cursor, length + after, 0, wall.height, "end");
  }

  for (const opening of openings) {
    const openingX = wall.start[0] + ux * opening.offset;
    const openingZ = wall.start[2] + uz * opening.offset;
    const openingY = elevation + opening.sillHeight + opening.height / 2;
    const frameWidth = Math.min(0.11, opening.width * 0.09);
    const frameDepth = wall.thickness + 0.055;
    const panelWidth = Math.max(0.08, opening.width - frameWidth * 2);
    const panelHeight = Math.max(0.08, opening.height - frameWidth * 2);
    const frameMaterial = opening.type === "window" ? "frame" : "timber";
    const detail = (
      suffix: string,
      role: ArchitecturalPartRole,
      size: Vec3,
      along: number,
      vertical: number,
      normal: number,
      material: string,
      instanceKey?: string,
    ) =>
      box(
        `${opening.id}-${suffix}`,
        opening.id,
        opening.levelId,
        role,
        size,
        [
          openingX + ux * along + nx * normal,
          openingY + vertical,
          openingZ + uz * along + nz * normal,
        ],
        rotationY,
        material,
        instanceKey,
      );
    const frameRole = opening.type === "window" ? "window-frame" : "door-frame";
    result.push(
      detail(
        "frame-left",
        frameRole,
        [frameWidth, opening.height, frameDepth],
        -opening.width / 2 + frameWidth / 2,
        0,
        0,
        frameMaterial,
        `${opening.type}-frame-side`,
      ),
      detail(
        "frame-right",
        frameRole,
        [frameWidth, opening.height, frameDepth],
        opening.width / 2 - frameWidth / 2,
        0,
        0,
        frameMaterial,
        `${opening.type}-frame-side`,
      ),
      detail(
        "frame-head",
        frameRole,
        [panelWidth, frameWidth, frameDepth],
        0,
        opening.height / 2 - frameWidth / 2,
        0,
        frameMaterial,
        `${opening.type}-frame-rail`,
      ),
      detail(
        "frame-sill",
        frameRole,
        [panelWidth, frameWidth, frameDepth],
        0,
        -opening.height / 2 + frameWidth / 2,
        0,
        frameMaterial,
        `${opening.type}-frame-rail`,
      ),
    );
    if (opening.type === "window") {
      result.push(
        detail(
          "glass",
          "window-glass",
          [panelWidth, panelHeight, 0.022],
          0,
          0,
          0,
          "glass",
        ),
        detail(
          "mullion-center",
          "window-mullion",
          [0.055, panelHeight, frameDepth],
          0,
          0,
          0,
          "frame",
          "window-mullion",
        ),
      );
      if (opening.width > 2.4)
        result.push(
          detail(
            "mullion-left",
            "window-mullion",
            [0.05, panelHeight, frameDepth],
            -panelWidth / 4,
            0,
            0,
            "frame",
            "window-mullion",
          ),
          detail(
            "mullion-right",
            "window-mullion",
            [0.05, panelHeight, frameDepth],
            panelWidth / 4,
            0,
            0,
            "frame",
            "window-mullion",
          ),
        );
    } else {
      const leafDepth = Math.max(0.055, wall.thickness * 0.34);
      result.push(
        detail(
          "leaf",
          "door-leaf",
          [panelWidth, panelHeight, leafDepth],
          0,
          0,
          0,
          "timber",
        ),
      );
      if (lod === "render")
        result.push(
          detail(
            "handle",
            "door-hardware",
            [0.16, 0.035, 0.035],
            panelWidth * 0.32,
            0,
            frameDepth / 2 + 0.025,
            "aluminum",
            "door-handle",
          ),
        );
    }
    if (lod === "render") {
      const revealDepth = Math.max(0.04, wall.thickness - frameDepth * 0.3);
      result.push(
        detail(
          "reveal-left",
          "wall-reveal",
          [0.025, opening.height, revealDepth],
          -opening.width / 2 - 0.0125,
          0,
          0,
          "plaster",
          "opening-reveal-side",
        ),
        detail(
          "reveal-right",
          "wall-reveal",
          [0.025, opening.height, revealDepth],
          opening.width / 2 + 0.0125,
          0,
          0,
          "plaster",
          "opening-reveal-side",
        ),
        detail(
          "lintel-trim",
          "wall-lintel",
          [opening.width + 0.08, 0.045, wall.thickness + 0.035],
          0,
          opening.height / 2 + 0.0225,
          0,
          "plaster",
          "opening-horizontal-trim",
        ),
      );
      if (opening.type === "window")
        result.push(
          detail(
            "projecting-sill",
            "wall-sill",
            [opening.width + 0.14, 0.045, wall.thickness + 0.12],
            0,
            -opening.height / 2 - 0.0225,
            0.025,
            "limestone",
            "window-sill",
          ),
        );
    }
  }

  if (lod === "render") {
    const trimDepth = 0.018;
    const trimHeight = 0.085;
    for (const [side, normal] of [
      ["inside", -1],
      ["outside", 1],
    ] as const) {
      result.push(
        box(
          `${wall.id}-skirting-${side}`,
          wall.id,
          wall.levelId,
          "wall-skirting",
          [length, trimHeight, trimDepth],
          [
            (wall.start[0] + wall.end[0]) / 2 +
              nx * normal * (wall.thickness / 2 + trimDepth / 2),
            elevation + trimHeight / 2,
            (wall.start[2] + wall.end[2]) / 2 +
              nz * normal * (wall.thickness / 2 + trimDepth / 2),
          ],
          rotationY,
          "timber",
          "wall-skirting",
        ),
        box(
          `${wall.id}-shadow-gap-${side}`,
          wall.id,
          wall.levelId,
          "wall-shadow-gap",
          [length, 0.012, 0.012],
          [
            (wall.start[0] + wall.end[0]) / 2 +
              nx * normal * (wall.thickness / 2 + 0.007),
            elevation + trimHeight + 0.008,
            (wall.start[2] + wall.end[2]) / 2 +
              nz * normal * (wall.thickness / 2 + 0.007),
          ],
          rotationY,
          "shadow-gap",
          "wall-shadow-gap",
        ),
      );
    }
  }
  return result;
};

const slabAssembly = (
  project: Pick<Project, "levels" | "bimTypes">,
  slab: Slab,
  lod: ArchitecturalLod,
): ArchitecturalPart[] => {
  const width = Math.abs(slab.end[0] - slab.start[0]);
  const depth = Math.abs(slab.end[2] - slab.start[2]);
  if (width < MIN_SIZE || depth < MIN_SIZE || slab.thickness < MIN_SIZE)
    return [];
  const elevation = elevationFor(project, slab.levelId);
  const centerX = (slab.start[0] + slab.end[0]) / 2;
  const centerZ = (slab.start[2] + slab.end[2]) / 2;
  const finish = Math.min(0.03, slab.thickness * 0.16);
  const structure = slab.thickness - finish;
  const result: ArchitecturalPart[] = [
    box(
      `${slab.id}-structure`,
      slab.id,
      slab.levelId,
      "slab-structure",
      [width, structure, depth],
      [centerX, elevation - finish - structure / 2, centerZ],
      0,
      slab.material,
    ),
    box(
      `${slab.id}-finish`,
      slab.id,
      slab.levelId,
      "slab-finish",
      [width, finish, depth],
      [centerX, elevation - finish / 2, centerZ],
      0,
      slab.finishMaterial ??
        (slab.material === "timber" ? "timber" : "stone-tile"),
    ),
  ];
  if (lod === "render") {
    const gap = 0.018;
    result.push(
      box(
        `${slab.id}-edge-north`,
        slab.id,
        slab.levelId,
        "slab-edge",
        [width, Math.min(0.09, slab.thickness), gap],
        [
          centerX,
          elevation - Math.min(0.09, slab.thickness) / 2,
          Math.min(slab.start[2], slab.end[2]) - gap / 2,
        ],
        0,
        "shadow-gap",
        "slab-edge-gap",
      ),
      box(
        `${slab.id}-edge-south`,
        slab.id,
        slab.levelId,
        "slab-edge",
        [width, Math.min(0.09, slab.thickness), gap],
        [
          centerX,
          elevation - Math.min(0.09, slab.thickness) / 2,
          Math.max(slab.start[2], slab.end[2]) + gap / 2,
        ],
        0,
        "shadow-gap",
        "slab-edge-gap",
      ),
    );
  }
  return result;
};

const roofPlane = (
  roof: Roof,
  id: string,
  role: ArchitecturalPartRole,
  corners: [Vec3, Vec3, Vec3, Vec3],
  thickness: number,
  material: string,
): ArchitecturalMesh => {
  const vertices: Vec3[] = [
    ...corners,
    ...corners.map(([x, y, z]) => [x, y - thickness, z] as Vec3),
  ];
  const indices = [
    0, 1, 2, 0, 2, 3, 7, 6, 5, 7, 5, 4, 0, 4, 5, 0, 5, 1, 1, 5, 6, 1, 6, 2, 2,
    6, 7, 2, 7, 3, 3, 7, 4, 3, 4, 0,
  ];
  return {
    id,
    ownerId: roof.id,
    levelId: roof.levelId,
    role,
    kind: "mesh",
    vertices,
    indices,
    uvs: projectedUvs(vertices, indices),
    material,
    edgeRadius: 0.006,
  };
};

const roofAssembly = (
  project: Pick<Project, "levels">,
  roof: Roof,
  lod: ArchitecturalLod,
): ArchitecturalPart[] => {
  const x0 = Math.min(roof.start[0], roof.end[0]);
  const x1 = Math.max(roof.start[0], roof.end[0]);
  const z0 = Math.min(roof.start[2], roof.end[2]);
  const z1 = Math.max(roof.start[2], roof.end[2]);
  if (x1 - x0 < MIN_SIZE || z1 - z0 < MIN_SIZE || roof.thickness < MIN_SIZE)
    return [];
  const base = elevationFor(project, roof.levelId) + roof.baseElevation;
  const ridge = roof.gableAxis === "x" ? (z0 + z1) / 2 : (x0 + x1) / 2;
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
  const result: ArchitecturalPart[] = planes.map((corners, index) =>
    roofPlane(
      roof,
      `${roof.id}-plane-${index + 1}`,
      "roof-structure",
      corners,
      roof.thickness,
      roof.material,
    ),
  );
  if (lod === "render") {
    const finishThickness = 0.018;
    result.push(
      ...planes.map((corners, index) =>
        roofPlane(
          roof,
          `${roof.id}-finish-${index + 1}`,
          "roof-finish",
          corners.map(([x, y, z]) => [x, y + finishThickness, z] as Vec3) as [
            Vec3,
            Vec3,
            Vec3,
            Vec3,
          ],
          finishThickness,
          "roofing",
        ),
      ),
      ...planes.map((corners, index) =>
        roofPlane(
          roof,
          `${roof.id}-soffit-${index + 1}`,
          "roof-soffit",
          corners.map(([x, y, z]) => [x, y - roof.thickness, z] as Vec3) as [
            Vec3,
            Vec3,
            Vec3,
            Vec3,
          ],
          0.012,
          "timber",
        ),
      ),
    );
    const fasciaHeight = 0.18;
    const gutterSize = 0.11;
    if (roof.gableAxis === "x") {
      for (const [side, z] of [
        ["north", z0],
        ["south", z1],
      ] as const) {
        result.push(
          box(
            `${roof.id}-fascia-${side}`,
            roof.id,
            roof.levelId,
            "roof-fascia",
            [x1 - x0, fasciaHeight, 0.035],
            [(x0 + x1) / 2, base - fasciaHeight / 2, z],
            0,
            "timber",
            "roof-fascia",
          ),
          box(
            `${roof.id}-gutter-${side}`,
            roof.id,
            roof.levelId,
            "roof-gutter",
            [x1 - x0, gutterSize, gutterSize],
            [
              (x0 + x1) / 2,
              base - 0.055,
              z + (side === "north" ? -0.075 : 0.075),
            ],
            0,
            "aluminum",
            "roof-gutter",
          ),
        );
      }
      for (const [corner, x, z] of [
        ["nw", x0, z0 - 0.075],
        ["se", x1, z1 + 0.075],
      ] as const)
        result.push(
          box(
            `${roof.id}-downpipe-${corner}`,
            roof.id,
            roof.levelId,
            "roof-downpipe",
            [0.09, Math.max(0.2, base), 0.09],
            [x, base / 2, z],
            0,
            "aluminum",
            "roof-downpipe",
          ),
        );
    } else {
      for (const [side, x] of [
        ["west", x0],
        ["east", x1],
      ] as const) {
        result.push(
          box(
            `${roof.id}-fascia-${side}`,
            roof.id,
            roof.levelId,
            "roof-fascia",
            [0.035, fasciaHeight, z1 - z0],
            [x, base - fasciaHeight / 2, (z0 + z1) / 2],
            Math.PI / 2,
            "timber",
            "roof-fascia",
          ),
          box(
            `${roof.id}-gutter-${side}`,
            roof.id,
            roof.levelId,
            "roof-gutter",
            [z1 - z0, gutterSize, gutterSize],
            [
              x + (side === "west" ? -0.075 : 0.075),
              base - 0.055,
              (z0 + z1) / 2,
            ],
            Math.PI / 2,
            "aluminum",
            "roof-gutter",
          ),
        );
      }
    }
  }
  return result;
};

const stairAssembly = (
  project: Pick<Project, "levels">,
  stair: Stair,
  lod: ArchitecturalLod,
): ArchitecturalPart[] => {
  const dx = stair.end[0] - stair.start[0];
  const dz = stair.end[2] - stair.start[2];
  const length = Math.hypot(dx, dz);
  if (length < MIN_SIZE || stair.width < MIN_SIZE || stair.height < MIN_SIZE)
    return [];
  const ux = dx / length;
  const uz = dz / length;
  const nx = -uz;
  const nz = ux;
  const angle = -Math.atan2(dz, dx);
  const count = Math.max(3, Math.round(stair.riserCount));
  const run = Math.min(stair.treadDepth, length / count);
  const rise = stair.height / count;
  const elevation = elevationFor(project, stair.levelId);
  const result: ArchitecturalPart[] = Array.from(
    { length: count },
    (_, index) => {
      const distance = Math.min(
        length - run / 2,
        index * (length / count) + run / 2,
      );
      const height = rise * (index + 1);
      return box(
        `${stair.id}-${index}`,
        stair.id,
        stair.levelId,
        "stair-tread",
        [run, height, stair.width],
        [
          stair.start[0] + ux * distance,
          elevation + height / 2,
          stair.start[2] + uz * distance,
        ],
        angle,
        stair.material,
        "stair-tread",
      );
    },
  );
  if (lod === "render") {
    const stringerHeight = 0.16;
    const slopeAngle = Math.atan2(stair.height, length);
    const slopeLength = Math.hypot(length, stair.height);
    for (const side of [-1, 1])
      result.push(
        box(
          `${stair.id}-stringer-${side < 0 ? "left" : "right"}`,
          stair.id,
          stair.levelId,
          "stair-stringer",
          [slopeLength, stringerHeight, 0.075],
          [
            (stair.start[0] + stair.end[0]) / 2 +
              nx * side * (stair.width / 2 - 0.07),
            elevation + stair.height / 2 - 0.08 + Math.sin(slopeAngle) * 0.04,
            (stair.start[2] + stair.end[2]) / 2 +
              nz * side * (stair.width / 2 - 0.07),
          ],
          angle,
          "steel",
          "stair-stringer",
        ),
      );
    const postEvery = Math.max(2, Math.ceil(count / 5));
    for (const side of [-1, 1]) {
      for (let index = 0; index <= count; index += postEvery) {
        const fraction = Math.min(1, index / count);
        const position: Vec3 = [
          stair.start[0] + dx * fraction + (nx * side * stair.width) / 2,
          elevation + stair.height * fraction + 0.52,
          stair.start[2] + dz * fraction + (nz * side * stair.width) / 2,
        ];
        result.push(
          box(
            `${stair.id}-post-${side < 0 ? "left" : "right"}-${index}`,
            stair.id,
            stair.levelId,
            "stair-post",
            [0.04, 1.04, 0.04],
            position,
            angle,
            "steel",
            "stair-post",
          ),
        );
      }
      result.push(
        box(
          `${stair.id}-guard-${side < 0 ? "left" : "right"}`,
          stair.id,
          stair.levelId,
          "stair-guard",
          [slopeLength, 0.055, 0.055],
          [
            (stair.start[0] + stair.end[0]) / 2 + (nx * side * stair.width) / 2,
            elevation + stair.height / 2 + 1.04,
            (stair.start[2] + stair.end[2]) / 2 + (nz * side * stair.width) / 2,
          ],
          angle,
          "steel",
          "stair-guard",
        ),
      );
    }
  }
  return result;
};

export const createArchitecturalAssemblies = (
  project: Pick<
    Project,
    "levels" | "bimTypes" | "openings" | "walls" | "slabs" | "roofs" | "stairs"
  >,
  lod: ArchitecturalLod,
): ArchitecturalPart[] => {
  const bends = wallBends(project.walls);
  return [
    ...project.walls.flatMap((wall) =>
      wallAssembly(project, wall, lod, bends.get(wall.id)),
    ),
    ...project.slabs.flatMap((slab) => slabAssembly(project, slab, lod)),
    ...project.roofs.flatMap((roof) => roofAssembly(project, roof, lod)),
    ...project.stairs.flatMap((stair) => stairAssembly(project, stair, lod)),
  ];
};
