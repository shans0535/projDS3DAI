import { describe, expect, it, vi } from "vitest";
import { analyzeEarlyEnergy } from "./energy-analysis";
import {
  compareEnergySimulationToReference,
  createEnergyCalibrationIteration,
  createEnergySimulationJob,
  createNormalizedEnergyModel,
  ENERGY_SIMULATION_LIMITS,
  ENERGY_SIMULATION_PROTOCOL,
  fakeEnergySimulationAdapter,
  runEnergySimulation,
  stringifyNormalizedEnergyModel,
  validateEnergyReferenceInput,
  verifyEnergyCalibrationChain,
  type EnergySimulationAdapter,
  type EnergySimulationOutput,
  type EnergyWeatherProvenance,
} from "./energy-simulation";
import { createEmptyProject, type ClimateSummary } from "./model";

const climate: ClimateSummary = {
  sourceName: "test.epw",
  locationName: "Test",
  recordCount: 8760,
  dryBulbMean: 12,
  dryBulbMinimum: -5,
  dryBulbMaximum: 32,
  relativeHumidityMean: 60,
  globalHorizontalRadiation: 1_000_000,
  directNormalRadiation: 800_000,
  diffuseHorizontalRadiation: 400_000,
  heatingDegreeHours: 40_000,
  coolingDegreeHours: 5_000,
};
const weather: EnergyWeatherProvenance = {
  fileName: "test.epw",
  sha256: "a".repeat(64),
  byteLength: 1234,
  location: "Test",
  recordCount: 8760,
};

const fixture = async () => {
  const project = createEmptyProject("Simulation");
  project.updatedAt = "revision-1";
  const levelId = project.activeLevelId;
  project.walls = [
    {
      id: "wall-b",
      name: "Wall B",
      start: [10, 0, 0],
      end: [0, 0, 0],
      height: 3,
      thickness: 0.2,
      material: "concrete",
      levelId,
    },
    {
      id: "wall-a",
      name: "Wall A",
      start: [0, 0, 0],
      end: [10, 0, 0],
      height: 3,
      thickness: 0.2,
      material: "concrete",
      levelId,
    },
  ];
  project.rooms = [
    {
      id: "room",
      signature: "room",
      name: "Room",
      boundary: [],
      area: 100,
      perimeter: 40,
      finish: "plaster",
      levelId,
    },
  ];
  project.openings = [
    {
      id: "window",
      name: "Window",
      type: "window",
      hostWallId: "wall-a",
      offset: 4,
      width: 2,
      height: 1.5,
      sillHeight: 0.8,
      levelId,
    },
  ];
  return {
    project,
    job: await createEnergySimulationJob(project, weather, "job-1"),
    early: analyzeEarlyEnergy(project, climate),
  };
};

const intercept = (
  base: EnergySimulationAdapter,
  mutate: (output: EnergySimulationOutput) => unknown,
): EnergySimulationAdapter => ({
  advertise: (signal) => base.advertise(signal),
  async simulate(job, signal) {
    return mutate((await base.simulate(job, signal)) as EnergySimulationOutput);
  },
});

describe("external energy simulation foundation", () => {
  it("exports normalized JSON, runs valid fake simulations, and converts energy/power units", async () => {
    // exports deterministic normalized JSON with assumptions and stable ordering
    {
      const { project } = await fixture();
      const first = createNormalizedEnergyModel(project, weather);
      project.walls.reverse();
      const second = createNormalizedEnergyModel(project, weather);
      expect(stringifyNormalizedEnergyModel(second)).toBe(
        stringifyNormalizedEnergyModel(first),
      );
      expect(first.project.revision).toBe("revision-1");
      expect(first.certificationClaimed).toBe(false);
      expect(first.warnings.join(" ")).toMatch(/defaults|assumptions/);
    }
    // warns for missing properties and omits invalid geometry
    {
      const project = createEmptyProject();
      project.updatedAt = "r";
      project.rooms = [
        {
          id: "bad",
          signature: "bad",
          name: "Bad",
          boundary: [],
          area: 0,
          perimeter: 0,
          finish: "plaster",
          levelId: project.activeLevelId,
        },
      ];
      const model = createNormalizedEnergyModel(project, weather);
      expect(model.zones).toHaveLength(0);
      expect(model.warnings.join(" ")).toMatch(/omitted|unavailable/);
    }
    // accepts a valid bound fake simulation and compares it without certification
    {
      const { project, job, early } = await fixture();
      const result = await runEnergySimulation(
        job,
        project,
        early,
        fakeEnergySimulationAdapter(12_000),
      );
      expect(result.status).toBe("validated-not-certified");
      expect(result.comparison.simulatedAnnualKWh).toBe(12_000);
      expect(result.certificationClaimed).toBe(false);
      expect(result.provenance.weatherHashSha256).toBe(weather.sha256);
    }
    // converts supported energy and power units
    {
      const { project, job, early } = await fixture();
      const adapter = intercept(fakeEnergySimulationAdapter(), (output) => ({
        ...output,
        annualEndUses: {
          gas: { value: 3.6, unit: "MJ" },
          district: { value: 1, unit: "GJ" },
        },
        peakLoads: {
          heating: { value: 1000, unit: "W" },
          cooling: { value: 2, unit: "kW" },
        },
      }));
      const result = await runEnergySimulation(job, project, early, adapter);
      expect(result.annualEndUsesKWh.gas).toBeCloseTo(1);
      expect(result.annualEndUsesKWh.district).toBeCloseTo(277.7777777778);
      expect(result.peakLoadsKW).toEqual({ heating: 1, cooling: 2 });
    }
  });

  it("rejects spoofed bindings, malformed/oversized/bad-unit results, and convergence/engine failures", async () => {
    // rejects spoofed or stale job, model, revision, and weather bindings
    {
      const { project, job, early } = await fixture();
      const cases = [
        ["jobId", "spoofed", /jobId binding/],
        ["modelHashSha256", "b".repeat(64), /modelHashSha256 binding/],
        ["projectRevision", "stale", /projectRevision binding/],
        ["weatherHashSha256", "c".repeat(64), /weatherHashSha256 binding/],
      ] as const;
      for (const [key, value, message] of cases) {
        const adapter = intercept(fakeEnergySimulationAdapter(), (output) => ({
          ...output,
          [key]: value,
        }));
        await expect(
          runEnergySimulation(job, project, early, adapter),
        ).rejects.toThrow(message);
      }
    }
    // rejects malformed, oversized and wrong-unit results
    {
      const { project, job, early } = await fixture();
      const malformed: EnergySimulationAdapter = {
        ...fakeEnergySimulationAdapter(),
        simulate: async () => ({ protocol: ENERGY_SIMULATION_PROTOCOL }),
      };
      await expect(
        runEnergySimulation(job, project, early, malformed),
      ).rejects.toThrow(/schema|binding/);
      const oversized = intercept(fakeEnergySimulationAdapter(), (output) => ({
        ...output,
        diagnostics: ["x".repeat(ENERGY_SIMULATION_LIMITS.outputBytes)],
      }));
      await expect(
        runEnergySimulation(job, project, early, oversized),
      ).rejects.toThrow(/size/);
      const badUnit = intercept(fakeEnergySimulationAdapter(), (output) => ({
        ...output,
        annualEndUses: { heating: { value: 1, unit: "BTU" } },
      }));
      await expect(
        runEnergySimulation(job, project, early, badUnit),
      ).rejects.toThrow(/unsupported energy unit/);
    }
    // rejects convergence failures and mismatched engine provenance
    {
      const { project, job, early } = await fixture();
      const failed = intercept(fakeEnergySimulationAdapter(), (output) => ({
        ...output,
        convergence: {
          ...output.convergence,
          converged: false,
          severeErrors: 1,
        },
      }));
      await expect(
        runEnergySimulation(job, project, early, failed),
      ).rejects.toThrow(/convergence/);
      const spoofed = intercept(fakeEnergySimulationAdapter(), (output) => ({
        ...output,
        engine: { ...output.engine, id: "other" },
      }));
      await expect(
        runEnergySimulation(job, project, early, spoofed),
      ).rejects.toThrow(/provenance/);
    }
  });

  it("computes monthly CVRMSE/NMBE evidence and rejects invalid benchmark references", async () => {
    // computes deterministic monthly CVRMSE/NMBE evidence with informational thresholds
    {
      const { project, job, early } = await fixture();
      const simulation = await runEnergySimulation(
        job,
        project,
        early,
        fakeEnergySimulationAdapter(12_000),
      );
      const reference = {
        schemaVersion: 1,
        id: "reference-1",
        title: "Locally supplied benchmark",
        kind: "benchmark",
        unit: "kWh",
        annual: { value: 10_800, unit: "kWh" },
        monthly: Array.from({ length: 12 }, (_, index) => ({
          month: index + 1,
          value: 900,
          unit: "kWh",
        })),
        provenance: {
          source: "User-controlled benchmark fixture",
          sourceRevision: "2026-10-26",
          sourceUri: "https://example.invalid/benchmark",
          license: "Test fixture permission",
          licenseUri: "https://example.invalid/license",
          notes: "No third-party dataset is bundled.",
        },
        binding: {
          projectId: project.id,
          projectRevision: job.projectRevision,
          weatherHashSha256: job.weatherHashSha256,
          engineId: simulation.engine.id,
          engineVersion: simulation.engine.version,
        },
      };
      const thresholds = {
        label: "informational-not-professional-validation" as const,
        maximumCvrmsePercent: 15,
        maximumAbsoluteNmbePercent: 5,
        source: "Project-selected illustrative screening thresholds",
      };
      const first = await compareEnergySimulationToReference(
        simulation,
        reference,
        thresholds,
      );
      const second = await compareEnergySimulationToReference(
        simulation,
        reference,
        thresholds,
      );
      expect(first.metrics.cvrmsePercent).toBeCloseTo(100 / 9);
      expect(first.metrics.nmbePercent).toBeCloseTo(100 / 9);
      expect(first.assessment.overall).toBe("outside-informational-thresholds");
      expect(first.evidenceHashSha256).toBe(second.evidenceHashSha256);
      expect(first.certificationClaimed).toBe(false);
    }
    // rejects malformed, inconsistent, stale, cross-weather, and cross-engine references
    {
      const { project, job, early } = await fixture();
      const simulation = await runEnergySimulation(
        job,
        project,
        early,
        fakeEnergySimulationAdapter(),
      );
      const reference = {
        schemaVersion: 1,
        id: "r",
        title: "Reference",
        kind: "measured",
        unit: "kWh",
        annual: { value: 12_000, unit: "kWh" },
        monthly: Array.from({ length: 12 }, (_, index) => ({
          month: index + 1,
          value: 1_000,
          unit: "kWh",
        })),
        provenance: {
          source: "Owner data",
          sourceRevision: "1",
          sourceUri: "https://example.invalid/source",
          license: "Owner supplied",
          licenseUri: "https://example.invalid/license",
          notes: "",
        },
        binding: {
          projectId: project.id,
          projectRevision: job.projectRevision,
          weatherHashSha256: job.weatherHashSha256,
          engineId: simulation.engine.id,
          engineVersion: simulation.engine.version,
        },
      };
      expect(() =>
        validateEnergyReferenceInput({ ...reference, extra: true }),
      ).toThrow(/unsupported fields/);
      expect(() =>
        validateEnergyReferenceInput({
          ...reference,
          annual: { value: 1, unit: "kWh" },
        }),
      ).toThrow(/monthly total/);
      expect(() =>
        validateEnergyReferenceInput({
          ...reference,
          monthly: reference.monthly.map((item, index) =>
            index === 1 ? { ...item, month: 1 } : item,
          ),
        }),
      ).toThrow(/duplicate/);
      expect(() =>
        validateEnergyReferenceInput({
          ...reference,
          provenance: {
            ...reference.provenance,
            licenseUri: "file:///license",
          },
        }),
      ).toThrow(/HTTPS/);
      const thresholds = {
        label: "informational-not-professional-validation" as const,
        maximumCvrmsePercent: 20,
        maximumAbsoluteNmbePercent: 10,
        source: "Illustrative",
      };
      for (const binding of [
        { projectRevision: "stale" },
        { weatherHashSha256: "b".repeat(64) },
        { engineId: "spoofed" },
      ])
        await expect(
          compareEnergySimulationToReference(
            simulation,
            { ...reference, binding: { ...reference.binding, ...binding } },
            thresholds,
          ),
        ).rejects.toThrow(/binding/);
      await expect(
        compareEnergySimulationToReference(simulation, reference, {
          ...thresholds,
          label: "professional" as never,
        }),
      ).rejects.toThrow(/informational/);
    }
  });

  it("maintains tamper-evident calibration audit chains and enforces timeout/cancellation/staleness", async () => {
    // creates hash-linked calibration iteration audit records and detects tampering
    {
      const { project, job, early } = await fixture();
      const simulation = await runEnergySimulation(
        job,
        project,
        early,
        fakeEnergySimulationAdapter(12_000),
      );
      const reference = {
        schemaVersion: 1,
        id: "r",
        title: "Reference",
        kind: "benchmark",
        unit: "kWh",
        annual: { value: 12_000, unit: "kWh" },
        monthly: Array.from({ length: 12 }, (_, index) => ({
          month: index + 1,
          value: 1_000,
          unit: "kWh",
        })),
        provenance: {
          source: "Local",
          sourceRevision: "1",
          sourceUri: "https://example.invalid/source",
          license: "Local permission",
          licenseUri: "https://example.invalid/license",
          notes: "",
        },
        binding: {
          projectId: project.id,
          projectRevision: job.projectRevision,
          weatherHashSha256: job.weatherHashSha256,
          engineId: simulation.engine.id,
          engineVersion: simulation.engine.version,
        },
      };
      const comparison = await compareEnergySimulationToReference(
        simulation,
        reference,
        {
          label: "informational-not-professional-validation",
          maximumCvrmsePercent: 15,
          maximumAbsoluteNmbePercent: 5,
          source: "Illustrative",
        },
      );
      const first = await createEnergyCalibrationIteration({
        iteration: 1,
        createdAt: "2026-10-26T00:00:00.000Z",
        actor: "local-user",
        note: "Baseline",
        comparison,
        parameterChanges: [],
      });
      const second = await createEnergyCalibrationIteration({
        iteration: 2,
        createdAt: "2026-10-26T01:00:00.000Z",
        actor: "local-user",
        note: "Adjusted assumption",
        comparison,
        previous: first,
        parameterChanges: [
          {
            name: "infiltration",
            previousValue: 0.5,
            newValue: 0.4,
            unit: "ACH",
            rationale: "Locally reviewed assumption",
          },
        ],
      });
      expect(await verifyEnergyCalibrationChain([first, second])).toBe(true);
      expect(second.previousIterationHashSha256).toBe(
        first.iterationHashSha256,
      );
      expect(
        await verifyEnergyCalibrationChain([
          first,
          { ...second, note: "tampered" },
        ]),
      ).toBe(false);
      await expect(
        createEnergyCalibrationIteration({
          iteration: 3,
          createdAt: "2026-10-26T02:00:00.000Z",
          actor: "local-user",
          note: "Skipped",
          comparison,
          previous: first,
          parameterChanges: [],
        }),
      ).rejects.toThrow(/sequence/);
    }
    // enforces timeout, cancellation, and stale current project
    {
      const { project, job, early } = await fixture();
      const pending: EnergySimulationAdapter = {
        advertise: fakeEnergySimulationAdapter().advertise,
        simulate: () => new Promise(() => {}),
      };
      await expect(
        runEnergySimulation(job, project, early, pending, { timeoutMs: 5 }),
      ).rejects.toMatchObject({ name: "TimeoutError" });
      const controller = new AbortController();
      const promise = runEnergySimulation(job, project, early, pending, {
        signal: controller.signal,
      });
      controller.abort(new DOMException("cancelled", "AbortError"));
      await expect(promise).rejects.toMatchObject({ name: "AbortError" });
      const spy = vi.fn();
      await expect(
        runEnergySimulation(
          job,
          { ...project, updatedAt: "revision-2" },
          early,
          {
            advertise: spy,
            simulate: spy,
          },
        ),
      ).rejects.toThrow(/stale/);
      expect(spy).not.toHaveBeenCalled();
    }
  });
});
