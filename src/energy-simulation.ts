import type { EarlyEnergyAnalysis } from "./energy-analysis";
import type { Project } from "./model";

export const ENERGY_SIMULATION_PROTOCOL = "formai.energy-simulation/1" as const;
export const ENERGY_SIMULATION_LIMITS = {
  inputBytes: 4 * 1024 * 1024,
  outputBytes: 2 * 1024 * 1024,
  timeoutMs: 300_000,
  zones: 10_000,
  surfaces: 100_000,
  openings: 100_000,
} as const;

export type EnergyEngineAdvertisement = {
  protocol: typeof ENERGY_SIMULATION_PROTOCOL;
  engine: {
    id: string;
    name: string;
    version: string;
    license: string;
    licenseAccepted: boolean;
  };
  capabilities: Array<
    | "annual"
    | "monthly"
    | "peak-loads"
    | "unmet-hours"
    | "energyplus-compatible"
    | "openstudio-compatible"
  >;
  supportedInput: "normalized-json";
  resultSchemaVersion: 1;
  maxInputBytes: number;
};

export type EnergyWeatherProvenance = {
  fileName: string;
  sha256: string;
  byteLength: number;
  location: string;
  latitude?: number;
  longitude?: number;
  timeZone?: number;
  elevationM?: number;
  recordCount: number;
};

export type EnergySimulationModel = {
  schemaVersion: 1;
  coordinateSystem: {
    lengthUnit: "m";
    northAxisDegrees: number;
    convention: string;
  };
  project: { id: string; revision: string; name: string };
  weather: EnergyWeatherProvenance;
  zones: Array<{
    id: string;
    name: string;
    levelId: string;
    floorAreaM2: number;
    volumeM3: number | null;
    sourceRoomId: string;
  }>;
  constructions: Array<{
    id: string;
    name: string;
    category: "wall" | "roof" | "floor" | "window";
    uValueWPerM2K: number;
    source: "explicit" | "adapter-default";
  }>;
  envelope: {
    walls: Array<{
      id: string;
      levelId: string;
      startM: [number, number, number];
      endM: [number, number, number];
      heightM: number;
      azimuthDegrees: number;
      constructionId: string;
    }>;
    roofs: Array<{
      id: string;
      levelId: string;
      planAreaM2: number;
      riseM: number;
      constructionId: string;
    }>;
    floors: Array<{
      id: string;
      levelId: string;
      areaM2: number;
      boundary: "ground" | "outdoors";
      constructionId: string;
    }>;
    openings: Array<{
      id: string;
      hostSurfaceId: string;
      type: "window" | "door";
      widthM: number;
      heightM: number;
      sillHeightM: number;
      offsetM: number;
      constructionId: string;
    }>;
  };
  schedules: {
    occupancy: { kind: "constant"; fraction: number };
    lighting: { kind: "constant"; fraction: number };
    equipment: { kind: "constant"; fraction: number };
  };
  internalGains: {
    peopleWPerM2: number;
    lightingWPerM2: number;
    equipmentWPerM2: number;
  };
  air: {
    infiltrationAirChangesPerHour: number;
    outdoorAirLPerSPerPerson: number | null;
  };
  hvac: {
    kind: "ideal-loads";
    heatingSetpointC: number;
    coolingSetpointC: number;
    efficienciesModeled: false;
  };
  warnings: string[];
  certificationClaimed: false;
};

export type EnergySimulationJob = {
  schemaVersion: 1;
  protocol: typeof ENERGY_SIMULATION_PROTOCOL;
  jobId: string;
  modelHashSha256: string;
  projectRevision: string;
  weatherHashSha256: string;
  model: EnergySimulationModel;
  limits: {
    timeoutMs: number;
    maxResultBytes: number;
    maxMemoryMb: number;
    maxCpuSeconds: number;
  };
};

type EnergyValue<U extends string> = { value: number; unit: U };
export type EnergySimulationOutput = {
  schemaVersion: 1;
  protocol: typeof ENERGY_SIMULATION_PROTOCOL;
  jobId: string;
  modelHashSha256: string;
  projectRevision: string;
  weatherHashSha256: string;
  engine: { id: string; name: string; version: string; license: string };
  status: "completed" | "failed";
  convergence: {
    converged: boolean;
    severeErrors: number;
    warnings: number;
    message: string;
  };
  annualEndUses: Record<string, EnergyValue<"kWh" | "MJ" | "GJ">>;
  monthlyEndUses: Array<{
    month: number;
    endUses: Record<string, EnergyValue<"kWh" | "MJ" | "GJ">>;
  }>;
  peakLoads: {
    heating: EnergyValue<"W" | "kW">;
    cooling: EnergyValue<"W" | "kW">;
  };
  unmetHours: { heating: EnergyValue<"h">; cooling: EnergyValue<"h"> };
  diagnostics: string[];
};

export interface EnergySimulationAdapter {
  advertise(signal: AbortSignal): Promise<EnergyEngineAdvertisement>;
  simulate(job: EnergySimulationJob, signal: AbortSignal): Promise<unknown>;
}

export type ValidatedEnergySimulation = {
  status: "validated-not-certified";
  engine: EnergySimulationOutput["engine"];
  annualEndUsesKWh: Record<string, number>;
  monthlyEndUsesKWh: EnergySimulationOutput["monthlyEndUses"] extends Array<
    infer T
  >
    ? Array<Omit<T, "endUses"> & { endUses: Record<string, number> }>
    : never;
  peakLoadsKW: { heating: number; cooling: number };
  unmetHours: { heating: number; cooling: number };
  comparison: {
    simulatedAnnualKWh: number;
    earlyEstimateKWh: number;
    differenceKWh: number;
    differencePercent: number | null;
    interpretation: string;
  };
  provenance: {
    protocol: string;
    jobId: string;
    modelHashSha256: string;
    weatherHashSha256: string;
    projectId: string;
    projectRevision: string;
    engine: EnergySimulationOutput["engine"];
  };
  diagnostics: string[];
  certificationClaimed: false;
};

const encoder = new TextEncoder();
const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const finite = (value: number, label: string, minimum = 0, maximum = 1e12) => {
  if (!Number.isFinite(value) || value < minimum || value > maximum)
    throw new Error(`${label} is outside the supported range`);
  return value;
};
const stable = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(stable)
    : isRecord(value)
      ? Object.fromEntries(
          Object.keys(value)
            .sort()
            .map((key) => [key, stable(value[key])]),
        )
      : value;
export const stringifyNormalizedEnergyModel = (
  model: EnergySimulationModel,
): string => `${JSON.stringify(stable(model), null, 2)}\n`;
const sha256 = async (value: string | Uint8Array) => {
  const bytes = typeof value === "string" ? encoder.encode(value) : value;
  return [
    ...new Uint8Array(
      await crypto.subtle.digest("SHA-256", bytes as BufferSource),
    ),
  ]
    .map((item) => item.toString(16).padStart(2, "0"))
    .join("");
};
export const hashEnergyWeatherFile = (content: string) => sha256(content);

export function createNormalizedEnergyModel(
  project: Project,
  weather: EnergyWeatherProvenance,
): EnergySimulationModel {
  if (!/^[a-f0-9]{64}$/.test(weather.sha256))
    throw new Error("Weather SHA-256 is invalid");
  if (
    !weather.fileName ||
    !weather.location ||
    weather.byteLength < 1 ||
    weather.recordCount < 1
  )
    throw new Error("Weather provenance is incomplete");
  const warnings = [
    "Room boundary topology is not mapped to thermal surfaces; rooms are exported as independent ideal-load zones.",
    "Construction thermal properties are not present in the project; transparent adapter defaults are used.",
    "Schedules, gains, infiltration, ventilation, and HVAC are explicit assumptions rather than authored project data.",
  ];
  const validRooms = [...project.rooms]
    .filter((room) => Number.isFinite(room.area) && room.area > 0)
    .sort((a, b) => a.id.localeCompare(b.id));
  if (validRooms.length !== project.rooms.length)
    warnings.push("Rooms with missing or non-positive area were omitted.");
  const meanHeight = project.walls.length
    ? project.walls.reduce(
        (sum, wall) =>
          sum +
          (Number.isFinite(wall.height) && wall.height > 0 ? wall.height : 0),
        0,
      ) / project.walls.length
    : null;
  if (!meanHeight)
    warnings.push(
      "Zone volume is unavailable because no valid representative wall height exists.",
    );
  const constructions: EnergySimulationModel["constructions"] = [
    {
      id: "default-floor",
      name: "Assumed floor",
      category: "floor",
      uValueWPerM2K: 0.3,
      source: "adapter-default",
    },
    {
      id: "default-roof",
      name: "Assumed roof",
      category: "roof",
      uValueWPerM2K: 0.25,
      source: "adapter-default",
    },
    {
      id: "default-wall",
      name: "Assumed wall",
      category: "wall",
      uValueWPerM2K: 0.35,
      source: "adapter-default",
    },
    {
      id: "default-window",
      name: "Assumed opening",
      category: "window",
      uValueWPerM2K: 1.8,
      source: "adapter-default",
    },
  ];
  const walls = [...project.walls]
    .filter(
      (wall) =>
        Number.isFinite(wall.height) &&
        wall.height > 0 &&
        Math.hypot(wall.end[0] - wall.start[0], wall.end[2] - wall.start[2]) >
          0,
    )
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((wall) => ({
      id: wall.id,
      levelId: wall.levelId ?? project.activeLevelId,
      startM: wall.start,
      endM: wall.end,
      heightM: wall.height,
      azimuthDegrees:
        ((Math.atan2(
          -(wall.end[2] - wall.start[2]),
          wall.end[0] - wall.start[0],
        ) *
          180) /
          Math.PI +
          360) %
        360,
      constructionId: "default-wall",
    }));
  if (walls.length !== project.walls.length)
    warnings.push("Invalid or zero-sized walls were omitted.");
  const slabElevations = project.slabs
    .map((slab) => slab.start[1])
    .filter(Number.isFinite);
  const ground = slabElevations.length ? Math.min(...slabElevations) : 0;
  const floors = [...project.slabs]
    .map((slab) => ({
      slab,
      area: Math.abs(
        (slab.end[0] - slab.start[0]) * (slab.end[2] - slab.start[2]),
      ),
    }))
    .filter(({ area }) => Number.isFinite(area) && area > 0)
    .sort((a, b) => a.slab.id.localeCompare(b.slab.id))
    .map(({ slab, area }) => ({
      id: slab.id,
      levelId: slab.levelId ?? project.activeLevelId,
      areaM2: area,
      boundary: (Math.abs(slab.start[1] - ground) < 0.001
        ? "ground"
        : "outdoors") as "ground" | "outdoors",
      constructionId: "default-floor",
    }));
  const roofs = [...project.roofs]
    .map((roof) => ({
      id: roof.id,
      levelId: roof.levelId ?? project.activeLevelId,
      planAreaM2: Math.abs(
        (roof.end[0] - roof.start[0]) * (roof.end[2] - roof.start[2]),
      ),
      riseM: roof.rise,
      constructionId: "default-roof",
    }))
    .filter(
      (roof) =>
        Number.isFinite(roof.planAreaM2) &&
        roof.planAreaM2 > 0 &&
        Number.isFinite(roof.riseM),
    )
    .sort((a, b) => a.id.localeCompare(b.id));
  const wallIds = new Set(walls.map(({ id }) => id));
  const openings = [...project.openings]
    .filter(
      (opening) =>
        wallIds.has(opening.hostWallId) &&
        [
          opening.width,
          opening.height,
          opening.sillHeight,
          opening.offset,
        ].every(Number.isFinite) &&
        opening.width > 0 &&
        opening.height > 0,
    )
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((opening) => ({
      id: opening.id,
      hostSurfaceId: opening.hostWallId,
      type: opening.type,
      widthM: opening.width,
      heightM: opening.height,
      sillHeightM: opening.sillHeight,
      offsetM: opening.offset,
      constructionId: "default-window",
    }));
  if (openings.length !== project.openings.length)
    warnings.push(
      "Openings with invalid dimensions or missing valid host walls were omitted.",
    );
  if (
    validRooms.length > ENERGY_SIMULATION_LIMITS.zones ||
    walls.length + floors.length + roofs.length >
      ENERGY_SIMULATION_LIMITS.surfaces ||
    openings.length > ENERGY_SIMULATION_LIMITS.openings
  )
    throw new Error("Energy model exceeds entity limits");
  return {
    schemaVersion: 1,
    coordinateSystem: {
      lengthUnit: "m",
      northAxisDegrees: 0,
      convention: "+Z north; wall azimuth uses host start-to-end left normal",
    },
    project: {
      id: project.id,
      revision: project.updatedAt,
      name: project.name,
    },
    weather,
    zones: validRooms.map((room) => ({
      id: `zone-${room.id}`,
      name: room.name,
      levelId: room.levelId ?? project.activeLevelId,
      floorAreaM2: room.area,
      volumeM3: meanHeight ? room.area * meanHeight : null,
      sourceRoomId: room.id,
    })),
    constructions,
    envelope: { walls, roofs, floors, openings },
    schedules: {
      occupancy: { kind: "constant", fraction: 1 },
      lighting: { kind: "constant", fraction: 1 },
      equipment: { kind: "constant", fraction: 1 },
    },
    internalGains: { peopleWPerM2: 4, lightingWPerM2: 4, equipmentWPerM2: 4 },
    air: { infiltrationAirChangesPerHour: 0.5, outdoorAirLPerSPerPerson: null },
    hvac: {
      kind: "ideal-loads",
      heatingSetpointC: 20,
      coolingSetpointC: 26,
      efficienciesModeled: false,
    },
    warnings,
    certificationClaimed: false,
  };
}

export async function createEnergySimulationJob(
  project: Project,
  weather: EnergyWeatherProvenance,
  jobId: string = crypto.randomUUID(),
): Promise<EnergySimulationJob> {
  const model = createNormalizedEnergyModel(project, weather);
  const json = stringifyNormalizedEnergyModel(model);
  const size = encoder.encode(json).byteLength;
  if (size > ENERGY_SIMULATION_LIMITS.inputBytes)
    throw new Error("Energy model export exceeds input limit");
  return {
    schemaVersion: 1,
    protocol: ENERGY_SIMULATION_PROTOCOL,
    jobId,
    modelHashSha256: await sha256(json),
    projectRevision: project.updatedAt,
    weatherHashSha256: weather.sha256,
    model,
    limits: {
      timeoutMs: ENERGY_SIMULATION_LIMITS.timeoutMs,
      maxResultBytes: ENERGY_SIMULATION_LIMITS.outputBytes,
      maxMemoryMb: 2048,
      maxCpuSeconds: 300,
    },
  };
}

const energyKWh = (input: unknown, label: string): number => {
  if (
    !isRecord(input) ||
    typeof input.value !== "number" ||
    typeof input.unit !== "string"
  )
    throw new Error(`${label} has an invalid value or unit`);
  const value = finite(input.value, label);
  if (input.unit === "kWh") return value;
  if (input.unit === "MJ") return value / 3.6;
  if (input.unit === "GJ") return value * 277.7777777778;
  throw new Error(`${label} has an unsupported energy unit`);
};
const powerKW = (input: unknown, label: string): number => {
  if (!isRecord(input) || typeof input.value !== "number")
    throw new Error(`${label} is invalid`);
  const value = finite(input.value, label, 0, 1e9);
  if (input.unit === "kW") return value;
  if (input.unit === "W") return value / 1000;
  throw new Error(`${label} has an unsupported power unit`);
};
const hours = (input: unknown, label: string): number => {
  if (!isRecord(input) || input.unit !== "h" || typeof input.value !== "number")
    throw new Error(`${label} is invalid`);
  return finite(input.value, label, 0, 8784);
};
const convertEndUses = (input: unknown, label: string) => {
  if (!isRecord(input) || Object.keys(input).length > 100)
    throw new Error(`${label} is invalid`);
  return Object.fromEntries(
    Object.keys(input)
      .sort()
      .map((key) => [key, energyKWh(input[key], `${label}.${key}`)]),
  );
};

export function validateEnergySimulationOutput(
  raw: unknown,
  job: EnergySimulationJob,
  advertisement: EnergyEngineAdvertisement,
  early: EarlyEnergyAnalysis,
): ValidatedEnergySimulation {
  let encoded: Uint8Array;
  try {
    encoded = encoder.encode(JSON.stringify(raw));
  } catch {
    throw new Error("Energy result is not serializable");
  }
  if (encoded.byteLength > ENERGY_SIMULATION_LIMITS.outputBytes)
    throw new Error("Energy result exceeds output size limit");
  if (
    !isRecord(raw) ||
    raw.schemaVersion !== 1 ||
    raw.protocol !== ENERGY_SIMULATION_PROTOCOL
  )
    throw new Error("Energy result schema or protocol is incompatible");
  for (const [key, expected] of [
    ["jobId", job.jobId],
    ["modelHashSha256", job.modelHashSha256],
    ["projectRevision", job.projectRevision],
    ["weatherHashSha256", job.weatherHashSha256],
  ] as const)
    if (raw[key] !== expected)
      throw new Error(`Energy result ${key} binding does not match the job`);
  if (
    !isRecord(raw.engine) ||
    raw.engine.id !== advertisement.engine.id ||
    raw.engine.version !== advertisement.engine.version ||
    typeof raw.engine.name !== "string" ||
    typeof raw.engine.license !== "string"
  )
    throw new Error(
      "Energy result engine provenance does not match its advertisement",
    );
  if (raw.status !== "completed")
    throw new Error("Energy simulation did not complete successfully");
  if (
    !isRecord(raw.convergence) ||
    raw.convergence.converged !== true ||
    raw.convergence.severeErrors !== 0 ||
    typeof raw.convergence.warnings !== "number" ||
    typeof raw.convergence.message !== "string"
  )
    throw new Error(
      "Energy simulation failed convergence or reported severe errors",
    );
  const annual = convertEndUses(raw.annualEndUses, "annualEndUses");
  if (!Array.isArray(raw.monthlyEndUses) || raw.monthlyEndUses.length !== 12)
    throw new Error("Energy result must contain 12 monthly end-use records");
  const seen = new Set<number>();
  const monthly = raw.monthlyEndUses
    .map((value, index) => {
      if (
        !isRecord(value) ||
        typeof value.month !== "number" ||
        !Number.isInteger(value.month) ||
        value.month < 1 ||
        value.month > 12 ||
        seen.has(value.month)
      )
        throw new Error(
          `Monthly end-use record ${index + 1} has an invalid month`,
        );
      seen.add(value.month);
      return {
        month: value.month,
        endUses: convertEndUses(value.endUses, `monthlyEndUses.${value.month}`),
      };
    })
    .sort((a, b) => a.month - b.month);
  if (
    !isRecord(raw.peakLoads) ||
    !isRecord(raw.unmetHours) ||
    !Array.isArray(raw.diagnostics) ||
    !raw.diagnostics.every((item) => typeof item === "string") ||
    raw.diagnostics.length > 100
  )
    throw new Error("Energy result metrics or diagnostics are invalid");
  const total = Object.values(annual).reduce((sum, value) => sum + value, 0);
  return {
    status: "validated-not-certified",
    engine: raw.engine as EnergySimulationOutput["engine"],
    annualEndUsesKWh: annual,
    monthlyEndUsesKWh: monthly,
    peakLoadsKW: {
      heating: powerKW(raw.peakLoads.heating, "peak heating load"),
      cooling: powerKW(raw.peakLoads.cooling, "peak cooling load"),
    },
    unmetHours: {
      heating: hours(raw.unmetHours.heating, "heating unmet hours"),
      cooling: hours(raw.unmetHours.cooling, "cooling unmet hours"),
    },
    comparison: {
      simulatedAnnualKWh: total,
      earlyEstimateKWh: early.totalDemand,
      differenceKWh: total - early.totalDemand,
      differencePercent:
        early.totalDemand > 0
          ? ((total - early.totalDemand) / early.totalDemand) * 100
          : null,
      interpretation:
        "Informational comparison only; neither value constitutes certification or regulatory compliance evidence.",
    },
    provenance: {
      protocol: ENERGY_SIMULATION_PROTOCOL,
      jobId: job.jobId,
      modelHashSha256: job.modelHashSha256,
      weatherHashSha256: job.weatherHashSha256,
      projectId: job.model.project.id,
      projectRevision: job.projectRevision,
      engine: raw.engine as EnergySimulationOutput["engine"],
    },
    diagnostics: raw.diagnostics as string[],
    certificationClaimed: false,
  };
}

const compatibleAdvertisement = (value: EnergyEngineAdvertisement) => {
  if (
    value.protocol !== ENERGY_SIMULATION_PROTOCOL ||
    value.supportedInput !== "normalized-json" ||
    value.resultSchemaVersion !== 1 ||
    !isRecord(value.engine) ||
    !value.engine.id ||
    !value.engine.version ||
    !value.engine.license ||
    value.engine.licenseAccepted !== true ||
    !Array.isArray(value.capabilities) ||
    !value.capabilities.includes("annual") ||
    !value.capabilities.includes("monthly") ||
    value.maxInputBytes < 1
  )
    throw new Error(
      "Energy engine advertisement is incompatible or its license is not accepted",
    );
};

export async function runEnergySimulation(
  job: EnergySimulationJob,
  currentProject: Pick<Project, "id" | "updatedAt">,
  early: EarlyEnergyAnalysis,
  adapter: EnergySimulationAdapter,
  options: { timeoutMs?: number; signal?: AbortSignal } = {},
): Promise<ValidatedEnergySimulation> {
  if (
    currentProject.id !== job.model.project.id ||
    currentProject.updatedAt !== job.projectRevision
  )
    throw new Error("Energy simulation rejected a stale project revision");
  const controller = new AbortController();
  const abort = () =>
    controller.abort(
      options.signal?.reason ??
        new DOMException("Energy simulation cancelled", "AbortError"),
    );
  options.signal?.addEventListener("abort", abort, { once: true });
  const timeout = Math.min(
    Math.max(options.timeoutMs ?? ENERGY_SIMULATION_LIMITS.timeoutMs, 1),
    ENERGY_SIMULATION_LIMITS.timeoutMs,
  );
  const timer = setTimeout(
    () =>
      controller.abort(
        new DOMException("Energy simulation timed out", "TimeoutError"),
      ),
    timeout,
  );
  const cancelled = new Promise<never>((_, reject) =>
    controller.signal.addEventListener(
      "abort",
      () => reject(controller.signal.reason),
      { once: true },
    ),
  );
  try {
    const advertisement = await Promise.race([
      adapter.advertise(controller.signal),
      cancelled,
    ]);
    compatibleAdvertisement(advertisement);
    if (
      encoder.encode(stringifyNormalizedEnergyModel(job.model)).byteLength >
      Math.min(advertisement.maxInputBytes, ENERGY_SIMULATION_LIMITS.inputBytes)
    )
      throw new Error("Energy engine input limit is too small for this model");
    const raw = await Promise.race([
      adapter.simulate(job, controller.signal),
      cancelled,
    ]);
    if (
      currentProject.id !== job.model.project.id ||
      currentProject.updatedAt !== job.projectRevision
    )
      throw new Error("Energy simulation rejected a stale project revision");
    return validateEnergySimulationOutput(raw, job, advertisement, early);
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", abort);
  }
}

export const ENERGY_COMPARISON_LIMITS = {
  referenceBytes: 128 * 1024,
  titleLength: 200,
  provenanceLength: 2_000,
  auditNoteLength: 2_000,
  parameterChanges: 100,
  iterations: 1_000,
  maximumEnergyKWh: 1e12,
} as const;

export type EnergyReferenceInput = {
  schemaVersion: 1;
  id: string;
  title: string;
  kind: "benchmark" | "measured";
  unit: "kWh";
  annual: { value: number; unit: "kWh" };
  monthly: Array<{ month: number; value: number; unit: "kWh" }>;
  provenance: {
    source: string;
    sourceRevision: string;
    sourceUri: string;
    license: string;
    licenseUri: string;
    notes: string;
  };
  binding: {
    projectId: string;
    projectRevision: string;
    weatherHashSha256: string;
    engineId: string;
    engineVersion: string;
  };
};

export type InformationalEnergyThresholds = {
  label: "informational-not-professional-validation";
  maximumCvrmsePercent: number;
  maximumAbsoluteNmbePercent: number;
  source: string;
};

export type EnergyComparisonEvidence = {
  schemaVersion: 1;
  reference: EnergyReferenceInput;
  simulationBinding: EnergyReferenceInput["binding"];
  metrics: {
    sampleCount: 12;
    annualReferenceKWh: number;
    annualSimulatedKWh: number;
    annualErrorKWh: number;
    annualErrorPercent: number;
    meanMonthlyReferenceKWh: number;
    cvrmsePercent: number;
    nmbePercent: number;
    formulas: {
      residual: "simulated - reference";
      cvrmse: "100 * sqrt(sum(residual^2) / n) / mean(reference)";
      nmbe: "100 * sum(residual) / (n * mean(reference))";
    };
  };
  thresholds: InformationalEnergyThresholds;
  assessment: {
    cvrmseWithinThreshold: boolean;
    nmbeWithinThreshold: boolean;
    overall:
      "within-informational-thresholds" | "outside-informational-thresholds";
    interpretation: string;
  };
  evidenceHashSha256: string;
  certificationClaimed: false;
};

export type EnergyCalibrationParameterChange = {
  name: string;
  previousValue: number;
  newValue: number;
  unit: string;
  rationale: string;
};

export type EnergyCalibrationIteration = {
  schemaVersion: 1;
  iteration: number;
  createdAt: string;
  actor: string;
  note: string;
  comparisonEvidenceHashSha256: string;
  previousIterationHashSha256: string | null;
  parameterChanges: EnergyCalibrationParameterChange[];
  binding: EnergyReferenceInput["binding"];
  iterationHashSha256: string;
  certificationClaimed: false;
};

const exactKeys = (
  input: Record<string, unknown>,
  keys: string[],
  label: string,
) => {
  const actual = Object.keys(input).sort();
  const expected = [...keys].sort();
  if (
    actual.length !== expected.length ||
    actual.some((key, i) => key !== expected[i])
  )
    throw new Error(`${label} contains missing or unsupported fields`);
};
const boundedText = (value: unknown, label: string, maximum: number) => {
  if (typeof value !== "string" || !value.trim() || value.length > maximum)
    throw new Error(`${label} is invalid or exceeds its limit`);
  return value;
};
const hash64 = (value: unknown, label: string) => {
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/.test(value))
    throw new Error(`${label} must be a lowercase SHA-256 hash`);
  return value;
};
const httpsUrl = (value: unknown, label: string) => {
  const text = boundedText(value, label, 2_000);
  let parsed: URL;
  try {
    parsed = new URL(text);
  } catch {
    throw new Error(`${label} must be a valid HTTPS URL`);
  }
  if (parsed.protocol !== "https:") throw new Error(`${label} must use HTTPS`);
  return text;
};

export function validateEnergyReferenceInput(
  raw: unknown,
): EnergyReferenceInput {
  let bytes: number;
  try {
    bytes = encoder.encode(JSON.stringify(raw)).byteLength;
  } catch {
    throw new Error("Energy reference is not serializable");
  }
  if (bytes > ENERGY_COMPARISON_LIMITS.referenceBytes)
    throw new Error("Energy reference exceeds its byte limit");
  if (!isRecord(raw)) throw new Error("Energy reference must be an object");
  exactKeys(
    raw,
    [
      "schemaVersion",
      "id",
      "title",
      "kind",
      "unit",
      "annual",
      "monthly",
      "provenance",
      "binding",
    ],
    "Energy reference",
  );
  if (
    raw.schemaVersion !== 1 ||
    (raw.kind !== "benchmark" && raw.kind !== "measured") ||
    raw.unit !== "kWh"
  )
    throw new Error("Energy reference schema, kind, or unit is unsupported");
  const annual = raw.annual;
  if (!isRecord(annual))
    throw new Error("Energy reference annual value is invalid");
  exactKeys(annual, ["value", "unit"], "Energy reference annual value");
  if (annual.unit !== "kWh" || typeof annual.value !== "number")
    throw new Error("Energy reference annual value must use kWh");
  finite(
    annual.value,
    "Energy reference annual value",
    0,
    ENERGY_COMPARISON_LIMITS.maximumEnergyKWh,
  );
  if (!Array.isArray(raw.monthly) || raw.monthly.length !== 12)
    throw new Error("Energy reference requires exactly 12 monthly values");
  const seen = new Set<number>();
  const monthly = raw.monthly
    .map((entry, index) => {
      if (!isRecord(entry))
        throw new Error(`Energy reference month ${index + 1} is invalid`);
      exactKeys(
        entry,
        ["month", "value", "unit"],
        `Energy reference month ${index + 1}`,
      );
      if (
        !Number.isInteger(entry.month) ||
        (entry.month as number) < 1 ||
        (entry.month as number) > 12 ||
        seen.has(entry.month as number)
      )
        throw new Error(
          `Energy reference month ${index + 1} is duplicate or outside 1-12`,
        );
      if (entry.unit !== "kWh" || typeof entry.value !== "number")
        throw new Error(`Energy reference month ${index + 1} must use kWh`);
      seen.add(entry.month as number);
      return {
        month: entry.month as number,
        value: finite(
          entry.value,
          `Energy reference month ${index + 1}`,
          0,
          ENERGY_COMPARISON_LIMITS.maximumEnergyKWh,
        ),
        unit: "kWh" as const,
      };
    })
    .sort((a, b) => a.month - b.month);
  const monthlyTotal = monthly.reduce((sum, entry) => sum + entry.value, 0);
  if (
    Math.abs(monthlyTotal - annual.value) > Math.max(0.01, annual.value * 1e-9)
  )
    throw new Error(
      "Energy reference annual value does not equal its monthly total",
    );
  if (monthlyTotal <= 0)
    throw new Error("Energy reference total must be greater than zero");
  if (!isRecord(raw.provenance))
    throw new Error("Energy reference provenance is invalid");
  exactKeys(
    raw.provenance,
    ["source", "sourceRevision", "sourceUri", "license", "licenseUri", "notes"],
    "Energy reference provenance",
  );
  if (!isRecord(raw.binding))
    throw new Error("Energy reference binding is invalid");
  exactKeys(
    raw.binding,
    [
      "projectId",
      "projectRevision",
      "weatherHashSha256",
      "engineId",
      "engineVersion",
    ],
    "Energy reference binding",
  );
  return {
    schemaVersion: 1,
    id: boundedText(raw.id, "Energy reference id", 200),
    title: boundedText(
      raw.title,
      "Energy reference title",
      ENERGY_COMPARISON_LIMITS.titleLength,
    ),
    kind: raw.kind,
    unit: "kWh",
    annual: { value: annual.value, unit: "kWh" },
    monthly,
    provenance: {
      source: boundedText(
        raw.provenance.source,
        "Energy reference source",
        ENERGY_COMPARISON_LIMITS.provenanceLength,
      ),
      sourceRevision: boundedText(
        raw.provenance.sourceRevision,
        "Energy reference source revision",
        200,
      ),
      sourceUri: httpsUrl(
        raw.provenance.sourceUri,
        "Energy reference source URI",
      ),
      license: boundedText(
        raw.provenance.license,
        "Energy reference license",
        500,
      ),
      licenseUri: httpsUrl(
        raw.provenance.licenseUri,
        "Energy reference license URI",
      ),
      notes:
        typeof raw.provenance.notes === "string" &&
        raw.provenance.notes.length <= ENERGY_COMPARISON_LIMITS.provenanceLength
          ? raw.provenance.notes
          : (() => {
              throw new Error(
                "Energy reference provenance notes exceed their limit",
              );
            })(),
    },
    binding: {
      projectId: boundedText(
        raw.binding.projectId,
        "Energy reference project ID",
        200,
      ),
      projectRevision: boundedText(
        raw.binding.projectRevision,
        "Energy reference project revision",
        200,
      ),
      weatherHashSha256: hash64(
        raw.binding.weatherHashSha256,
        "Energy reference weather binding",
      ),
      engineId: boundedText(
        raw.binding.engineId,
        "Energy reference engine ID",
        200,
      ),
      engineVersion: boundedText(
        raw.binding.engineVersion,
        "Energy reference engine version",
        200,
      ),
    },
  };
}

const validateThresholds = (value: InformationalEnergyThresholds) => {
  if (value.label !== "informational-not-professional-validation")
    throw new Error("Energy thresholds must be labeled informational");
  finite(value.maximumCvrmsePercent, "CVRMSE threshold", 0, 1_000);
  finite(value.maximumAbsoluteNmbePercent, "NMBE threshold", 0, 1_000);
  boundedText(value.source, "Energy threshold source", 2_000);
};

export async function compareEnergySimulationToReference(
  simulation: ValidatedEnergySimulation,
  rawReference: unknown,
  thresholds: InformationalEnergyThresholds,
): Promise<EnergyComparisonEvidence> {
  const reference = validateEnergyReferenceInput(rawReference);
  validateThresholds(thresholds);
  const binding = {
    projectId: simulation.provenance.projectId,
    projectRevision: simulation.provenance.projectRevision,
    weatherHashSha256: simulation.provenance.weatherHashSha256,
    engineId: simulation.engine.id,
    engineVersion: simulation.engine.version,
  };
  for (const key of Object.keys(binding) as Array<keyof typeof binding>)
    if (binding[key] !== reference.binding[key])
      throw new Error(
        `Energy reference ${key} binding does not match the simulation`,
      );
  const simulated = simulation.monthlyEndUsesKWh.map(({ endUses }) =>
    Object.values(endUses).reduce((sum, value) => sum + value, 0),
  );
  if (simulated.length !== 12)
    throw new Error("Simulation comparison requires 12 months");
  const residuals = simulated.map(
    (value, index) => value - reference.monthly[index].value,
  );
  const mean = reference.annual.value / 12;
  const cvrmsePercent =
    (100 *
      Math.sqrt(
        residuals.reduce((sum, value) => sum + value * value, 0) / 12,
      )) /
    mean;
  const nmbePercent =
    (100 * residuals.reduce((sum, value) => sum + value, 0)) / (12 * mean);
  const simulatedAnnual = simulated.reduce((sum, value) => sum + value, 0);
  const base = {
    schemaVersion: 1 as const,
    reference,
    simulationBinding: binding,
    metrics: {
      sampleCount: 12 as const,
      annualReferenceKWh: reference.annual.value,
      annualSimulatedKWh: simulatedAnnual,
      annualErrorKWh: simulatedAnnual - reference.annual.value,
      annualErrorPercent:
        (100 * (simulatedAnnual - reference.annual.value)) /
        reference.annual.value,
      meanMonthlyReferenceKWh: mean,
      cvrmsePercent,
      nmbePercent,
      formulas: {
        residual: "simulated - reference" as const,
        cvrmse: "100 * sqrt(sum(residual^2) / n) / mean(reference)" as const,
        nmbe: "100 * sum(residual) / (n * mean(reference))" as const,
      },
    },
    thresholds: { ...thresholds },
    assessment: {
      cvrmseWithinThreshold: cvrmsePercent <= thresholds.maximumCvrmsePercent,
      nmbeWithinThreshold:
        Math.abs(nmbePercent) <= thresholds.maximumAbsoluteNmbePercent,
      overall: (cvrmsePercent <= thresholds.maximumCvrmsePercent &&
      Math.abs(nmbePercent) <= thresholds.maximumAbsoluteNmbePercent
        ? "within-informational-thresholds"
        : "outside-informational-thresholds") as EnergyComparisonEvidence["assessment"]["overall"],
      interpretation:
        "Informational screening only. Threshold status is not engine qualification, calibration certification, regulatory compliance, or professional validation.",
    },
    certificationClaimed: false as const,
  };
  return {
    ...base,
    evidenceHashSha256: await sha256(JSON.stringify(stable(base))),
  };
}

export async function createEnergyCalibrationIteration(input: {
  iteration: number;
  createdAt: string;
  actor: string;
  note: string;
  comparison: EnergyComparisonEvidence;
  previous?: EnergyCalibrationIteration;
  parameterChanges: EnergyCalibrationParameterChange[];
}): Promise<EnergyCalibrationIteration> {
  if (
    !Number.isInteger(input.iteration) ||
    input.iteration < 1 ||
    input.iteration > ENERGY_COMPARISON_LIMITS.iterations
  )
    throw new Error("Calibration iteration is outside its limit");
  if ((input.previous?.iteration ?? 0) + 1 !== input.iteration)
    throw new Error(
      "Calibration iteration sequence or previous record is invalid",
    );
  if (
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(
      input.createdAt,
    ) ||
    !Number.isFinite(Date.parse(input.createdAt))
  )
    throw new Error("Calibration timestamp must be an ISO UTC instant");
  boundedText(input.actor, "Calibration actor", 200);
  if (
    typeof input.note !== "string" ||
    input.note.length > ENERGY_COMPARISON_LIMITS.auditNoteLength
  )
    throw new Error("Calibration note exceeds its limit");
  hash64(input.comparison.evidenceHashSha256, "Comparison evidence hash");
  const { evidenceHashSha256, ...comparisonBase } = input.comparison;
  if (
    (await sha256(JSON.stringify(stable(comparisonBase)))) !==
    evidenceHashSha256
  )
    throw new Error("Comparison evidence hash does not match its content");
  if (
    input.previous &&
    input.previous.binding.projectRevision !==
      input.comparison.simulationBinding.projectRevision
  )
    throw new Error("Calibration chain cannot cross project revisions");
  if (
    !Array.isArray(input.parameterChanges) ||
    input.parameterChanges.length > ENERGY_COMPARISON_LIMITS.parameterChanges
  )
    throw new Error("Calibration parameter changes exceed their limit");
  const parameterChanges = input.parameterChanges.map((change, index) => ({
    name: boundedText(
      change.name,
      `Calibration parameter ${index + 1} name`,
      200,
    ),
    previousValue: finite(
      change.previousValue,
      `Calibration parameter ${index + 1} previous value`,
      -1e12,
      1e12,
    ),
    newValue: finite(
      change.newValue,
      `Calibration parameter ${index + 1} new value`,
      -1e12,
      1e12,
    ),
    unit: boundedText(
      change.unit,
      `Calibration parameter ${index + 1} unit`,
      50,
    ),
    rationale: boundedText(
      change.rationale,
      `Calibration parameter ${index + 1} rationale`,
      1_000,
    ),
  }));
  const base = {
    schemaVersion: 1 as const,
    iteration: input.iteration,
    createdAt: input.createdAt,
    actor: input.actor,
    note: input.note,
    comparisonEvidenceHashSha256: input.comparison.evidenceHashSha256,
    previousIterationHashSha256: input.previous?.iterationHashSha256 ?? null,
    parameterChanges,
    binding: { ...input.comparison.simulationBinding },
    certificationClaimed: false as const,
  };
  return {
    ...base,
    iterationHashSha256: await sha256(JSON.stringify(stable(base))),
  };
}

export async function verifyEnergyCalibrationChain(
  records: EnergyCalibrationIteration[],
): Promise<boolean> {
  if (
    !Array.isArray(records) ||
    records.length > ENERGY_COMPARISON_LIMITS.iterations
  )
    return false;
  for (let index = 0; index < records.length; index++) {
    const { iterationHashSha256, ...base } = records[index];
    if (
      records[index].certificationClaimed !== false ||
      !/^[a-f0-9]{64}$/.test(iterationHashSha256) ||
      !/^[a-f0-9]{64}$/.test(records[index].comparisonEvidenceHashSha256) ||
      (typeof records[index].previousIterationHashSha256 === "string" &&
        !/^[a-f0-9]{64}$/.test(
          records[index].previousIterationHashSha256 as string,
        ))
    )
      return false;
    if (
      records[index].iteration !== index + 1 ||
      records[index].previousIterationHashSha256 !==
        (records[index - 1]?.iterationHashSha256 ?? null)
    )
      return false;
    if ((await sha256(JSON.stringify(stable(base)))) !== iterationHashSha256)
      return false;
  }
  return true;
}

export const fakeEnergySimulationAdapter = (
  annualKWh = 10_000,
): EnergySimulationAdapter => ({
  async advertise(signal) {
    if (signal.aborted) throw signal.reason;
    return {
      protocol: ENERGY_SIMULATION_PROTOCOL,
      engine: {
        id: "formai.fake-energy",
        name: "Test-only fake energy engine",
        version: "1.0.0",
        license: "Internal test fixture only",
        licenseAccepted: true,
      },
      capabilities: ["annual", "monthly", "peak-loads", "unmet-hours"],
      supportedInput: "normalized-json",
      resultSchemaVersion: 1,
      maxInputBytes: ENERGY_SIMULATION_LIMITS.inputBytes,
    };
  },
  async simulate(job, signal) {
    if (signal.aborted) throw signal.reason;
    return {
      schemaVersion: 1,
      protocol: ENERGY_SIMULATION_PROTOCOL,
      jobId: job.jobId,
      modelHashSha256: job.modelHashSha256,
      projectRevision: job.projectRevision,
      weatherHashSha256: job.weatherHashSha256,
      engine: {
        id: "formai.fake-energy",
        name: "Test-only fake energy engine",
        version: "1.0.0",
        license: "Internal test fixture only",
      },
      status: "completed",
      convergence: {
        converged: true,
        severeErrors: 0,
        warnings: 0,
        message: "Fake deterministic result",
      },
      annualEndUses: {
        heating: { value: annualKWh * 0.6, unit: "kWh" },
        cooling: { value: annualKWh * 0.4, unit: "kWh" },
      },
      monthlyEndUses: Array.from({ length: 12 }, (_, index) => ({
        month: index + 1,
        endUses: { total: { value: annualKWh / 12, unit: "kWh" } },
      })),
      peakLoads: {
        heating: { value: 7500, unit: "W" },
        cooling: { value: 5, unit: "kW" },
      },
      unmetHours: {
        heating: { value: 0, unit: "h" },
        cooling: { value: 0, unit: "h" },
      },
      diagnostics: [
        "Synthetic fake-adapter output; not a physical simulation.",
      ],
    } satisfies EnergySimulationOutput;
  },
});
