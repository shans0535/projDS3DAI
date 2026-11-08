import type { ClimateSummary, Project, Roof, Wall } from "./model";

export type EnergyComponentBreakdown = {
  opaqueWalls: number;
  windows: number;
  roofs: number;
  groundFloors: number;
  exposedFloors: number;
  infiltrationVentilation: number;
  solarGlazing: number;
  internalGains: number;
};

export type OrientedGlazing = {
  openingId: string;
  hostWallId: string;
  area: number;
  azimuthDegrees: number;
  orientation: "north" | "east" | "south" | "west";
  orientationFactor: number;
  shadingFactor: number;
  solarGain: number;
};

export type EarlyEnergyAnalysis = {
  floorArea: number;
  wallArea: number;
  windowArea: number;
  opaqueWallArea: number;
  roofArea: number;
  groundFloorArea: number;
  exposedFloorArea: number;
  conditionedVolume: number;
  windowToWallRatio: number;
  heatingDemand: number;
  coolingDemand: number;
  totalDemand: number;
  units: { area: "m²"; volume: "m³"; demand: "kWh"; conductance: "W/K" };
  breakdown: {
    heating: EnergyComponentBreakdown;
    cooling: EnergyComponentBreakdown;
    envelopeConductance: Omit<
      EnergyComponentBreakdown,
      "infiltrationVentilation" | "solarGlazing" | "internalGains"
    >;
    ventilationConductance: number;
  };
  orientedGlazing: OrientedGlazing[];
  assumptions: string[];
  provenance: {
    method: string;
    version: string;
    climateSource: string;
    geometrySource: string;
    generatedDeterministically: true;
    limitations: string[];
  };
  warnings: string[];
};

const U_VALUES = {
  opaqueWalls: 0.35,
  windows: 1.8,
  roofs: 0.25,
  groundFloors: 0.3,
  exposedFloors: 0.4,
} as const;
const AIR_CHANGES_PER_HOUR = 0.5;
const INTERNAL_GAIN_W_M2 = 8;
const SHGC = 0.35;
const SHADING_FACTOR = 0.85;
const ORIENTATION_FACTORS = {
  north: 0.55,
  east: 0.8,
  south: 1,
  west: 0.75,
} as const;

const positive = (value: number): number =>
  Number.isFinite(value) && value > 0 ? value : 0;
const nonNegative = (value: number): number =>
  Number.isFinite(value) && value >= 0 ? value : 0;
const planArea = (
  start: [number, number, number],
  end: [number, number, number],
): number =>
  positive(Math.abs(end[0] - start[0]) * Math.abs(end[2] - start[2]));

const roofArea = (roof: Roof): number => {
  const width = positive(Math.abs(roof.end[0] - roof.start[0]));
  const depth = positive(Math.abs(roof.end[2] - roof.start[2]));
  const rise = nonNegative(roof.rise);
  if (!width || !depth) return 0;
  const span = roof.gableAxis === "x" ? depth : width;
  const ridge = roof.gableAxis === "x" ? width : depth;
  return ridge * 2 * Math.hypot(span / 2, rise);
};

const wallOrientation = (wall: Wall) => {
  const dx = wall.end[0] - wall.start[0];
  const dz = wall.end[2] - wall.start[2];
  if (!Number.isFinite(dx) || !Number.isFinite(dz) || Math.hypot(dx, dz) === 0)
    return null;
  const azimuthDegrees = ((Math.atan2(-dz, dx) * 180) / Math.PI + 360) % 360;
  const orientation: OrientedGlazing["orientation"] =
    azimuthDegrees < 45 || azimuthDegrees >= 315
      ? "north"
      : azimuthDegrees < 135
        ? "east"
        : azimuthDegrees < 225
          ? "south"
          : "west";
  return {
    azimuthDegrees,
    orientation,
    orientationFactor: ORIENTATION_FACTORS[orientation],
  };
};

const emptyComponents = (): EnergyComponentBreakdown => ({
  opaqueWalls: 0,
  windows: 0,
  roofs: 0,
  groundFloors: 0,
  exposedFloors: 0,
  infiltrationVentilation: 0,
  solarGlazing: 0,
  internalGains: 0,
});

export const analyzeEarlyEnergy = (
  project: Project,
  climate: ClimateSummary,
): EarlyEnergyAnalysis => {
  const warnings: string[] = [];
  const floorArea = project.rooms.reduce(
    (sum, room) => sum + positive(room.area),
    0,
  );
  const validWalls = project.walls.filter((wall) => {
    const valid =
      positive(
        Math.hypot(wall.end[0] - wall.start[0], wall.end[2] - wall.start[2]),
      ) > 0 && positive(wall.height) > 0;
    if (!valid)
      warnings.push(
        `Wall ${wall.id} was excluded because its geometry is invalid or zero-sized.`,
      );
    return valid;
  });
  const wallArea = validWalls.reduce(
    (sum, wall) =>
      sum +
      Math.hypot(wall.end[0] - wall.start[0], wall.end[2] - wall.start[2]) *
        wall.height,
    0,
  );
  const wallsById = new Map(validWalls.map((wall) => [wall.id, wall]));
  const orientedGlazing: OrientedGlazing[] = [];
  let windowArea = 0;
  for (const opening of project.openings.filter(
    ({ type }) => type === "window",
  )) {
    const area = positive(opening.width) * positive(opening.height);
    const wall = wallsById.get(opening.hostWallId);
    const orientation = wall && wallOrientation(wall);
    if (!area || !orientation) {
      warnings.push(
        `Window ${opening.id} was excluded because its geometry or host wall is invalid.`,
      );
      continue;
    }
    const usableArea = Math.min(
      area,
      positive(wall.height) *
        positive(
          Math.hypot(wall.end[0] - wall.start[0], wall.end[2] - wall.start[2]),
        ),
    );
    if (usableArea < area)
      warnings.push(
        `Window ${opening.id} area was capped to its host wall area.`,
      );
    windowArea += usableArea;
    orientedGlazing.push({
      openingId: opening.id,
      hostWallId: wall.id,
      area: usableArea,
      ...orientation,
      shadingFactor: SHADING_FACTOR,
      solarGain:
        (usableArea *
          nonNegative(climate.globalHorizontalRadiation) *
          SHGC *
          orientation.orientationFactor *
          SHADING_FACTOR) /
        1000,
    });
  }
  const opaqueWallArea = Math.max(0, wallArea - Math.min(windowArea, wallArea));
  if (windowArea > wallArea)
    warnings.push(
      "Total window area exceeded wall area; opaque wall area was clamped to zero.",
    );

  const roofSurfaceArea = project.roofs.reduce(
    (sum, roof) => sum + roofArea(roof),
    0,
  );
  const validSlabs = project.slabs
    .map((slab) => ({
      slab,
      area: planArea(slab.start, slab.end),
      elevation: slab.start[1],
    }))
    .filter(({ slab, area, elevation }) => {
      const valid = area > 0 && Number.isFinite(elevation);
      if (!valid)
        warnings.push(
          `Slab ${slab.id} was excluded because its geometry is invalid or zero-sized.`,
        );
      return valid;
    });
  const minimumSlabElevation = validSlabs.length
    ? Math.min(...validSlabs.map(({ elevation }) => elevation))
    : 0;
  const groundFloorArea = validSlabs
    .filter(
      ({ elevation }) => Math.abs(elevation - minimumSlabElevation) < 0.001,
    )
    .reduce((sum, item) => sum + item.area, 0);
  const exposedFloorArea = validSlabs
    .filter(({ elevation }) => elevation > minimumSlabElevation + 0.001)
    .reduce((sum, item) => sum + item.area, 0);
  const averageHeight = validWalls.length
    ? validWalls.reduce((sum, wall) => sum + wall.height, 0) / validWalls.length
    : 0;
  const conditionedVolume = floorArea * positive(averageHeight);

  const conductance = {
    opaqueWalls: opaqueWallArea * U_VALUES.opaqueWalls,
    windows: windowArea * U_VALUES.windows,
    roofs: roofSurfaceArea * U_VALUES.roofs,
    groundFloors: groundFloorArea * U_VALUES.groundFloors,
    exposedFloors: exposedFloorArea * U_VALUES.exposedFloors,
  };
  const ventilationConductance =
    conditionedVolume * 0.33 * AIR_CHANGES_PER_HOUR;
  const heatingDegreeHours = nonNegative(climate.heatingDegreeHours);
  const coolingDegreeHours = nonNegative(climate.coolingDegreeHours);
  const heating = emptyComponents();
  const cooling = emptyComponents();
  for (const key of Object.keys(conductance) as Array<
    keyof typeof conductance
  >) {
    heating[key] = (conductance[key] * heatingDegreeHours) / 1000;
    cooling[key] = (conductance[key] * coolingDegreeHours) / 1000;
  }
  heating.infiltrationVentilation =
    (ventilationConductance * heatingDegreeHours) / 1000;
  cooling.infiltrationVentilation =
    (ventilationConductance * coolingDegreeHours) / 1000;
  cooling.solarGlazing = orientedGlazing.reduce(
    (sum, glazing) => sum + glazing.solarGain,
    0,
  );
  const totalDegreeHours = heatingDegreeHours + coolingDegreeHours;
  const annualInternalGains = (floorArea * INTERNAL_GAIN_W_M2 * 8760) / 1000;
  heating.internalGains = -(totalDegreeHours
    ? (annualInternalGains * heatingDegreeHours) / totalDegreeHours
    : 0);
  cooling.internalGains = totalDegreeHours
    ? (annualInternalGains * coolingDegreeHours) / totalDegreeHours
    : 0;
  const sumComponents = (components: EnergyComponentBreakdown) =>
    Object.values(components).reduce((sum, value) => sum + value, 0);
  const heatingDemand = Math.max(0, sumComponents(heating));
  const coolingDemand = Math.max(0, sumComponents(cooling));

  return {
    floorArea,
    wallArea,
    windowArea,
    opaqueWallArea,
    roofArea: roofSurfaceArea,
    groundFloorArea,
    exposedFloorArea,
    conditionedVolume,
    windowToWallRatio: wallArea > 0 ? Math.min(1, windowArea / wallArea) : 0,
    heatingDemand,
    coolingDemand,
    totalDemand: heatingDemand + coolingDemand,
    units: { area: "m²", volume: "m³", demand: "kWh", conductance: "W/K" },
    breakdown: {
      heating,
      cooling,
      envelopeConductance: conductance,
      ventilationConductance,
    },
    orientedGlazing,
    assumptions: [
      "Geometry units are metres; demand components are annual kWh of idealized sensible load.",
      "U-values (W/m²K): walls 0.35, windows 1.8, roofs 0.25, ground floors 0.30, exposed floors 0.40.",
      "Ventilation and infiltration use 0.5 air changes/hour and 0.33 W·h/(m³·K); volume is room area times mean valid wall height.",
      "Internal sensible gains use 8 W/m² continuously and are partitioned by heating/cooling degree hours.",
      "Window azimuth uses the deterministic left normal of host-wall start→end (+Z is north); factors N 0.55, E 0.80, S 1.00, W 0.75 with fixed shading 0.85 and SHGC 0.35.",
      "Lowest-elevation slabs are ground floors; higher slabs are conservatively treated as exposed floors. Roof area follows gable slope.",
      "This bounded early-design comparison is not a compliance calculation, dynamic simulation, HVAC/utility prediction, or simulation-engine equivalent.",
    ],
    provenance: {
      method: "deterministic degree-hour component model",
      version: "2.0",
      climateSource: climate.sourceName || "unspecified summarized climate",
      geometrySource: "project rooms, walls, hosted windows, slabs, and roofs",
      generatedDeterministically: true,
      limitations: [
        "No thermal mass or hourly heat balance",
        "No HVAC efficiency or latent loads",
        "No geometric ray-traced shading",
      ],
    },
    warnings,
  };
};
