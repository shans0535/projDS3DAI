import type { Project, Vec3 } from "./model";

export type PresentationBox = {
  id: string;
  kind: "box";
  size: Vec3;
  position: Vec3;
  rotationY: number;
  material: string;
};

export type PresentationPrimitive = PresentationBox;

const box = (
  id: string,
  size: Vec3,
  position: Vec3,
  material: string,
  rotationY = 0,
): PresentationBox => ({
  id,
  kind: "box",
  size,
  position,
  rotationY,
  material,
});

const bounds = (points: Vec3[]) => {
  const xs = points.map((point) => point[0]);
  const zs = points.map((point) => point[2]);
  return {
    minX: Math.min(...xs),
    maxX: Math.max(...xs),
    minZ: Math.min(...zs),
    maxZ: Math.max(...zs),
  };
};

export const createPresentationContext = (
  project: Pick<Project, "directSolids">,
): PresentationPrimitive[] => {
  const result: PresentationPrimitive[] = [];
  const deck = project.directSolids.find(
    (solid) => solid.id === "solid-courtyard-deck",
  );
  const pool = deck?.holes[0];
  if (deck && pool && pool.length >= 3) {
    const poolBounds = bounds(pool);
    const width = poolBounds.maxX - poolBounds.minX;
    const depth = poolBounds.maxZ - poolBounds.minZ;
    const centerX = (poolBounds.minX + poolBounds.maxX) / 2;
    const centerZ = (poolBounds.minZ + poolBounds.maxZ) / 2;
    if (width > 0.3 && depth > 0.3) {
      result.push(
        box(
          "presentation-pool-water",
          [Math.max(0.1, width - 0.12), 0.035, Math.max(0.1, depth - 0.12)],
          [centerX, 0.055, centerZ],
          "water",
        ),
        box(
          "presentation-pool-shadow-gap-north",
          [width, 0.025, 0.035],
          [centerX, 0.145, poolBounds.minZ],
          "shadow-gap",
        ),
        box(
          "presentation-pool-shadow-gap-south",
          [width, 0.025, 0.035],
          [centerX, 0.145, poolBounds.maxZ],
          "shadow-gap",
        ),
      );
    }
  }

  const planters = project.directSolids.filter((solid) =>
    ["solid-planter-west", "solid-planter-east"].includes(solid.id),
  );
  for (const [planterIndex, planter] of planters.entries()) {
    const opening = planter.holes[0];
    if (!opening || opening.length < 3) continue;
    const planterBounds = bounds(opening);
    const width = planterBounds.maxX - planterBounds.minX;
    const depth = planterBounds.maxZ - planterBounds.minZ;
    const centerX = (planterBounds.minX + planterBounds.maxX) / 2;
    const centerZ = (planterBounds.minZ + planterBounds.maxZ) / 2;
    const soilY = Math.max(0.04, planter.height - 0.09);
    result.push(
      box(
        `presentation-planter-soil-${planterIndex + 1}`,
        [Math.max(0.08, width - 0.05), 0.06, Math.max(0.08, depth - 0.05)],
        [centerX, soilY, centerZ],
        "soil",
      ),
    );
  }

  const hospital = project.directSolids.some(
    (solid) => solid.id === "hospital-wing-1",
  );
  if (hospital) {
    result.push(
      box("hospital-arrival-road", [96, 0.08, 17], [0, 0.03, 39], "asphalt"),
      box(
        "hospital-dropoff-island",
        [30, 0.16, 3.5],
        [22, 0.1, 38],
        "concrete",
      ),
      box(
        "hospital-ambulance-bay",
        [30, 0.12, 12],
        [-25, 0.11, 31],
        "concrete",
      ),
      box("hospital-main-vestibule", [18, 5.8, 4.5], [23, 2.9, 26.3], "glass"),
      box(
        "hospital-emergency-vestibule",
        [18, 5.2, 4.5],
        [-24, 2.6, 26.3],
        "glass",
      ),
      box("hospital-main-sign-band", [18, 1.1, 0.35], [23, 7, 28.65], "frame"),
      box(
        "hospital-emergency-sign-band",
        [18, 1.25, 0.4],
        [-24, 6.65, 28.7],
        "hospital-accent",
      ),
      box("hospital-helipad-disc", [18, 0.24, 18], [0, 38.05, 0], "concrete"),
      box(
        "hospital-helipad-h-left",
        [2, 0.09, 10],
        [-4, 38.22, 0],
        "paint-exterior",
      ),
      box(
        "hospital-helipad-h-right",
        [2, 0.09, 10],
        [4, 38.22, 0],
        "paint-exterior",
      ),
      box(
        "hospital-helipad-h-crossbar",
        [8, 0.1, 2],
        [0, 38.24, 0],
        "paint-exterior",
      ),
    );

    for (let level = 0; level < 8; level += 1) {
      const y = 2.1 + level * 4.2;
      for (const wingX of [-24, 24]) {
        result.push(
          box(
            `hospital-glazing-${level}-${wingX}`,
            [29, 2.05, 0.24],
            [wingX, y, 24.17],
            "glass",
          ),
          box(
            `hospital-spandrel-${level}-${wingX}`,
            [31, 0.42, 0.36],
            [wingX, y + 1.35, 24.1],
            "frame",
          ),
        );
        for (let mullion = -3; mullion <= 3; mullion += 1) {
          result.push(
            box(
              `hospital-mullion-${level}-${wingX}-${mullion}`,
              [0.16, 2.2, 0.3],
              [wingX + mullion * 4, y, 24.03],
              "frame",
            ),
          );
        }
      }
    }

    for (let stripe = -5; stripe <= 5; stripe += 1) {
      result.push(
        box(
          `hospital-road-marking-${stripe}`,
          [4.5, 0.02, 0.22],
          [stripe * 8, 0.09, 39],
          "paint-exterior",
        ),
      );
    }
  }

  if (deck) {
    const steppingStones: [number, number, number][] = [
      [-1.65, 0.02, 5.78],
      [-0.55, 0.025, 6.15],
      [0.58, 0.02, 6.42],
      [1.68, 0.018, 6.72],
    ];
    steppingStones.forEach(([x, y, z], index) =>
      result.push(
        box(
          `presentation-entry-paver-${index + 1}`,
          [0.82, 0.055, 0.58],
          [x, y, z],
          "concrete",
          -0.08 + index * 0.035,
        ),
      ),
    );
    result.push(
      box(
        "presentation-slab-shadow-gap-south",
        [8.65, 0.045, 0.045],
        [0, 0.035, 3.42],
        "shadow-gap",
      ),
      box(
        "presentation-slab-shadow-gap-north",
        [8.65, 0.045, 0.045],
        [0, 0.035, -3.42],
        "shadow-gap",
      ),
    );
  }

  return result;
};
