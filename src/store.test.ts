import { beforeEach, describe, expect, it } from "vitest";
import { createBooleanSolid, createEmptyProject } from "./model";
import { createInitialProject } from "./initial-project";
import { useEditorStore } from "./store";
import { projectSiteOrigin } from "./crs-reprojection";
import { previewBundledPointCloudReprojection } from "./point-cloud-crs";

const baseline = (() => {
  const project = createEmptyProject("Store test");
  project.level.id = "level-ground";
  project.levels = [project.level];
  project.activeLevelId = project.level.id;
  project.sheets = project.sheets.map((sheet) => ({
    ...sheet,
    views: sheet.views.map((view) => ({ ...view, levelId: project.level.id })),
  }));
  project.walls = [
    {
      id: "wall-north",
      name: "North wall",
      start: [-4, 0, -3],
      end: [4, 0, -3],
      height: 3,
      thickness: 0.22,
      material: "plaster",
      levelId: project.level.id,
    },
    {
      id: "wall-east",
      name: "East wall",
      start: [4, 0, -3],
      end: [4, 0, 3],
      height: 3,
      thickness: 0.22,
      material: "plaster",
      levelId: project.level.id,
    },
    {
      id: "wall-west",
      name: "West wall",
      start: [-4, 0, 3],
      end: [-4, 0, -3],
      height: 3,
      thickness: 0.22,
      material: "concrete",
      levelId: project.level.id,
    },
  ];
  project.slabs = [
    {
      id: "slab-ground",
      name: "Ground slab",
      start: [-4, 0, -3],
      end: [4, 0, 3],
      thickness: 0.18,
      material: "concrete",
      levelId: project.level.id,
    },
  ];
  return project;
})();

describe("editor command history", () => {
  const reset = () => useEditorStore.getState().replaceProject(baseline);
  beforeEach(reset);

  it("persists site, climate, georeference, sun-study, publishing, and IDS updates with undo", () => {
    // persists and clears climate summaries through undoable project state
    {
      const climate = {
        sourceName: "weather.epw",
        locationName: "Test",
        recordCount: 8760,
        dryBulbMean: 12,
        dryBulbMinimum: -5,
        dryBulbMaximum: 30,
        relativeHumidityMean: 60,
        globalHorizontalRadiation: 1000,
        directNormalRadiation: 800,
        diffuseHorizontalRadiation: 400,
        heatingDegreeHours: 40000,
        coolingDegreeHours: 5000,
      };
      useEditorStore.getState().updateClimateSummary(climate);
      expect(useEditorStore.getState().project.site?.climateSummary).toEqual(
        climate,
      );
      useEditorStore.getState().updateClimateSummary(undefined);
      expect(
        useEditorStore.getState().project.site?.climateSummary,
      ).toBeUndefined();
    }
    reset();
    // persists georeference assignment atomically and undoes it
    {
      const georeference = {
        localOrigin: [0, 0, 0] as [number, number, number],
        easting: 500000,
        northing: 4500000,
        elevation: 100,
        rotationToTrueNorth: 12,
        crs: { authority: "EPSG", code: "32631" },
        units: "metres" as const,
        provenance: { source: "Store test controls" },
        confidence: 0.9,
        horizontalAccuracy: 0.03,
      };
      useEditorStore.getState().updateGeoreference(georeference);
      expect(useEditorStore.getState().project.site?.georeference).toEqual(
        georeference,
      );
      expect(useEditorStore.getState().history).toHaveLength(1);
      useEditorStore.getState().undo();
      expect(
        useEditorStore.getState().project.site?.georeference,
      ).toBeUndefined();
    }
    reset();
    // persists reprojection operation provenance and undoes the site-origin preset
    {
      const georeference = projectSiteOrigin(12, 55, 100, 12);
      useEditorStore.getState().updateGeoreference(georeference);
      expect(
        useEditorStore.getState().project.site?.georeference?.provenance
          .operation,
      ).toMatchObject({
        sourceCrs: "EPSG:4326",
        targetCrs: "EPSG:3857",
      });
      useEditorStore.getState().undo();
      expect(
        useEditorStore.getState().project.site?.georeference,
      ).toBeUndefined();
    }
    reset();
    // persists the sun-study instant through undoable project state
    {
      const instant = "2026-06-21T14:30:00.000Z";
      useEditorStore.getState().updateSiteAnalysisInstant(instant);

      expect(useEditorStore.getState().project.site?.analysisInstant).toBe(
        instant,
      );
      expect(useEditorStore.getState().history).toHaveLength(1);
      useEditorStore.getState().undo();
      expect(
        useEditorStore.getState().project.site?.analysisInstant,
      ).toBeUndefined();
    }
    reset();
    // updates durable site geolocation through undoable project state
    {
      useEditorStore
        .getState()
        .updateSite({ latitude: 51.5074, longitude: -0.1278, trueNorth: 12 });

      expect(useEditorStore.getState().project.site?.location).toMatchObject({
        latitude: 51.5074,
        longitude: -0.1278,
        trueNorth: 12,
      });
      expect(useEditorStore.getState().history).toHaveLength(1);
    }
    reset();
    // updates publishing standards atomically and undoes them
    {
      const original = structuredClone(
        useEditorStore.getState().project.publishing,
      );
      const updated = structuredClone(original);
      updated.profiles[0].metadata.author = "Publishing team";

      useEditorStore.getState().updatePublishing(updated);

      expect(
        useEditorStore.getState().project.publishing.profiles[0].metadata
          .author,
      ).toBe("Publishing team");
      expect(useEditorStore.getState().history).toHaveLength(1);
      useEditorStore.getState().undo();
      expect(useEditorStore.getState().project.publishing).toEqual(original);
    }
    reset();
    // persists imported IDS results as one undoable project change
    {
      const revision = useEditorStore.getState().project.updatedAt;
      useEditorStore.getState().addIdsValidationRun({
        id: "ids-run-1",
        schemaVersion: 1,
        format: "ids-validation-results",
        projectId: useEditorStore.getState().project.id,
        modelRevision: revision,
        idsTitle: "Project IDS",
        validator: "IfcTester",
        sourceName: "results.json",
        importedAt: "2026-01-01T00:00:00.000Z",
        passed: 1,
        failed: 0,
        notEvaluated: 0,
        specifications: [
          {
            id: "walls",
            name: "Walls",
            status: "passed",
            message: "",
            entityIds: [],
          },
        ],
      });

      expect(useEditorStore.getState().project.idsValidationRuns).toHaveLength(
        1,
      );
      useEditorStore.getState().undo();
      expect(useEditorStore.getState().project.idsValidationRuns).toEqual([]);
    }
  });

  it("manages point-cloud datasets and revision/hash-bound CRS and ICP previews", async () => {
    // imports, toggles, removes, and undoes point-cloud datasets atomically
    {
      const dataset = {
        id: "cloud-1",
        name: "survey.xyz",
        sourceName: "survey.xyz",
        format: "xyz" as const,
        importedAt: "2026-01-01T00:00:00.000Z",
        visible: true,
        translation: [0, 0, 0] as [number, number, number],
        pointCount: 2,
        positions: [0, 0, 0, 1, 2, 3],
        bounds: {
          minimum: [0, 0, 0] as [number, number, number],
          maximum: [1, 2, 3] as [number, number, number],
        },
      };
      useEditorStore.getState().addPointCloudDataset(dataset);
      expect(useEditorStore.getState().project.pointCloudDatasets).toEqual([
        dataset,
      ]);
      expect(useEditorStore.getState().history).toHaveLength(1);
      useEditorStore.getState().updatePointCloudDataset(dataset.id, {
        visible: false,
        translation: [4, 5, 6],
      });
      expect(
        useEditorStore.getState().project.pointCloudDatasets[0],
      ).toMatchObject({
        visible: false,
        translation: [4, 5, 6],
      });
      useEditorStore.getState().removePointCloudDataset(dataset.id);
      expect(useEditorStore.getState().project.pointCloudDatasets).toEqual([]);
      useEditorStore.getState().undo();
      expect(
        useEditorStore.getState().project.pointCloudDatasets[0].visible,
      ).toBe(false);
    }
    reset();
    // applies a hash-bound CRS preview atomically, rejects stale input, and undoes it
    {
      const dataset = {
        id: "crs-source",
        name: "source",
        sourceName: "source.xyz",
        format: "xyz" as const,
        importedAt: "2026-01-01T00:00:00.000Z",
        visible: true,
        translation: [0, 0, 0] as [number, number, number],
        coordinateReferenceSystem: "EPSG:4326",
        pointCount: 2,
        positions: [0, 4, 0, 1, 5, 1],
        bounds: {
          minimum: [0, 4, 0] as [number, number, number],
          maximum: [1, 5, 1] as [number, number, number],
        },
      };
      useEditorStore.getState().addPointCloudDataset(dataset);
      const preview = await previewBundledPointCloudReprojection(
        dataset,
        "EPSG:3857",
      );
      await useEditorStore.getState().applyPointCloudCrsPreview(preview);
      expect(
        useEditorStore.getState().project.pointCloudDatasets[0],
      ).toMatchObject({
        coordinateReferenceSystem: "EPSG:3857",
        crsAdapterProvenance: {
          provider: "bundled-formula",
          outputSha256: preview.outputSha256,
        },
      });
      useEditorStore.getState().undo();
      expect(useEditorStore.getState().project.pointCloudDatasets[0]).toEqual(
        dataset,
      );
      useEditorStore
        .getState()
        .updatePointCloudDataset(dataset.id, { translation: [1, 0, 0] });
      const historyLength = useEditorStore.getState().history.length;
      await expect(
        useEditorStore.getState().applyPointCloudCrsPreview(preview),
      ).rejects.toThrow(/stale/);
      expect(useEditorStore.getState().history).toHaveLength(historyLength);
    }
    reset();
    // applies a revision-bound ICP preview atomically and undoes it
    {
      const { previewPointCloudIcp } = await import("./point-cloud");
      const points = [0, 0, 0, 2, 1, 0, 0, 2, 3, 3, 1, 2, -1, 4, 1];
      const source = {
        id: "icp-source",
        name: "source",
        sourceName: "source.xyz",
        format: "xyz" as const,
        importedAt: "2026-01-01T00:00:00.000Z",
        visible: true,
        translation: [0, 0, 0] as [number, number, number],
        pointCount: 5,
        positions: points,
        bounds: {
          minimum: [-1, 0, 0] as [number, number, number],
          maximum: [3, 4, 3] as [number, number, number],
        },
      };
      const target = {
        ...structuredClone(source),
        id: "icp-target",
        name: "target",
        sourceName: "target.xyz",
        translation: [0.2, 0, -0.1] as [number, number, number],
      };
      useEditorStore.getState().addPointCloudDataset(source);
      useEditorStore.getState().addPointCloudDataset(target);
      const preview = previewPointCloudIcp(source, target, {
        trimFraction: 1,
        maxCorrespondenceDistance: 2,
      });
      const beforeApply = structuredClone(
        useEditorStore.getState().project.pointCloudDatasets[0],
      );
      useEditorStore.getState().applyPointCloudIcp(preview);
      expect(
        useEditorStore.getState().project.pointCloudDatasets[0].registration
          ?.method,
      ).toBe("automatic-icp-rigid");
      useEditorStore.getState().undo();
      expect(useEditorStore.getState().project.pointCloudDatasets[0]).toEqual(
        beforeApply,
      );
    }
    reset();
    // rejects a stale ICP preview without committing history
    {
      const { previewPointCloudIcp } = await import("./point-cloud");
      const base = {
        id: "stale-source",
        name: "source",
        sourceName: "source.xyz",
        format: "xyz" as const,
        importedAt: "2026-01-01T00:00:00.000Z",
        visible: true,
        translation: [0, 0, 0] as [number, number, number],
        pointCount: 4,
        positions: [0, 0, 0, 2, 1, 0, 0, 2, 3, 3, 1, 2],
        bounds: {
          minimum: [0, 0, 0] as [number, number, number],
          maximum: [3, 2, 3] as [number, number, number],
        },
      };
      const target = {
        ...structuredClone(base),
        id: "stale-target",
        name: "target",
        sourceName: "target.xyz",
        translation: [0.1, 0, 0.1] as [number, number, number],
      };
      useEditorStore.getState().addPointCloudDataset(base);
      useEditorStore.getState().addPointCloudDataset(target);
      const preview = previewPointCloudIcp(base, target, {
        trimFraction: 1,
        maxCorrespondenceDistance: 2,
      });
      useEditorStore
        .getState()
        .updatePointCloudDataset(base.id, { translation: [1, 0, 0] });
      const historyLength = useEditorStore.getState().history.length;
      expect(() =>
        useEditorStore.getState().applyPointCloudIcp(preview),
      ).toThrow(/stale/);
      expect(useEditorStore.getState().history).toHaveLength(historyLength);
    }
  });

  it("applies atomic terrain updates and rolls back failed terrain operations", () => {
    // replaces terrain as one atomic undoable change while preserving site metadata
    {
      useEditorStore.getState().updateSite({ latitude: 51.5, longitude: -0.1 });
      const previousSite = structuredClone(
        useEditorStore.getState().project.site,
      );
      const historyLength = useEditorStore.getState().history.length;
      const draft = [
        { id: "draft-1", position: [1, 2, 3] as [number, number, number] },
        { id: "draft-2", position: [4, 5, 6] as [number, number, number] },
      ];

      useEditorStore.getState().replaceTerrainPoints(draft);
      expect(useEditorStore.getState().project.site).toMatchObject({
        location: { latitude: 51.5, longitude: -0.1 },
        terrainPoints: draft,
      });
      expect(useEditorStore.getState().history).toHaveLength(historyLength + 1);
      useEditorStore.getState().undo();
      expect(useEditorStore.getState().project.site).toEqual(previousSite);
    }
    reset();
    // applies a terrain operation as one atomic undoable change
    {
      useEditorStore.getState().replaceTerrainPoints([
        { id: "a", position: [0, 4, 0] },
        { id: "b", position: [2, 6, 0] },
        { id: "c", position: [20, 8, 0] },
      ]);
      const before = structuredClone(
        useEditorStore.getState().project.site!.terrainPoints,
      );
      const historyLength = useEditorStore.getState().history.length;

      const result = useEditorStore
        .getState()
        .flattenTerrainRegion([0, 0], 5, 2, "none", 2);

      expect(result.affectedCount).toBe(2);
      expect(useEditorStore.getState().history).toHaveLength(historyLength + 1);
      expect(
        useEditorStore
          .getState()
          .project.site!.terrainPoints.map(({ position }) => position[1]),
      ).toEqual([2, 2, 8]);
      useEditorStore.getState().undo();
      expect(useEditorStore.getState().project.site!.terrainPoints).toEqual(
        before,
      );
    }
    reset();
    // does not commit a failed terrain operation
    {
      const historyLength = useEditorStore.getState().history.length;
      expect(() =>
        useEditorStore.getState().flattenTerrainRegion([0, 0], 1, 0, "none", 1),
      ).toThrow();
      expect(useEditorStore.getState().history).toHaveLength(historyLength);
    }
  });

  it("manages federated IFC references and visualization camera/environment/profile undo", () => {
    // adds, transforms, removes, and undoes federated IFC references
    {
      useEditorStore.getState().addFederatedModel({
        id: "federated-1",
        name: "Structure.ifc",
        sourcePath: "C:\\models\\Structure.ifc",
        format: "ifc",
        translation: [0, 0, 0],
        rotationY: 0,
        visible: true,
        linkedAt: "2026-01-01T00:00:00.000Z",
      });
      expect(useEditorStore.getState().project.federatedModels).toHaveLength(1);
      useEditorStore.getState().updateFederatedModel("federated-1", {
        translation: [2, 0, 3],
        rotationY: 15,
      });
      expect(
        useEditorStore.getState().project.federatedModels[0],
      ).toMatchObject({
        translation: [2, 0, 3],
        rotationY: 15,
      });
      useEditorStore.getState().updateFederatedModel("federated-1", {
        sourceChecksum: "a".repeat(64),
        reloadedAt: "2026-02-01T00:00:00.000Z",
      });
      expect(
        useEditorStore.getState().project.federatedModels[0],
      ).toMatchObject({
        sourceChecksum: "a".repeat(64),
        reloadedAt: "2026-02-01T00:00:00.000Z",
      });
      useEditorStore.getState().removeFederatedModel("federated-1");
      expect(useEditorStore.getState().project.federatedModels).toEqual([]);
      useEditorStore.getState().undo();
      expect(useEditorStore.getState().project.federatedModels[0].id).toBe(
        "federated-1",
      );
    }
    reset();
    // persists camera, environment, and render-profile changes with undo
    {
      const state = useEditorStore.getState();
      const camera = state.project.visualization.cameras[0];
      const historyLength = state.history.length;

      state.updateVisualizationCamera(camera.id, {
        position: [9, 6, 11],
        target: [1, 2, 0],
        fieldOfView: 52,
      });
      expect(
        useEditorStore.getState().project.visualization.cameras[0],
      ).toMatchObject({
        position: [9, 6, 11],
        target: [1, 2, 0],
        fieldOfView: 52,
      });
      expect(useEditorStore.getState().history).toHaveLength(historyLength + 1);

      state.updateVisualizationEnvironment({ exposure: 1.5, rotation: 0.75 });
      expect(
        useEditorStore.getState().project.visualization.environment,
      ).toMatchObject({ exposure: 1.5, rotation: 0.75 });

      state.updateRenderProfile("final", {
        width: 2560,
        height: 1440,
        sampleLimit: 256,
        maxPathDepth: 12,
        denoise: true,
        progressiveIntervalMs: 1000,
        backend: "cpu",
        name: "Final",
      });
      expect(
        useEditorStore
          .getState()
          .project.visualization.renderProfiles.find(
            ({ id }) => id === "final",
          ),
      ).toMatchObject({
        width: 2560,
        height: 1440,
        sampleLimit: 256,
        maxPathDepth: 12,
        backend: "cpu",
      });

      useEditorStore.getState().undo();
      expect(
        useEditorStore
          .getState()
          .project.visualization.renderProfiles.find(
            ({ id }) => id === "final",
          ),
      ).toMatchObject({ width: 3840, height: 2160, sampleLimit: 512 });
    }
    reset();
    // does not record an unchanged visualization camera
    {
      const state = useEditorStore.getState();
      const camera = state.project.visualization.cameras[0];
      state.updateVisualizationCamera(camera.id, {
        position: camera.position,
        target: camera.target,
        fieldOfView: camera.fieldOfView,
      });
      expect(useEditorStore.getState().history).toHaveLength(0);
    }
  });

  it("creates walls and audits only successful AI transactions", () => {
    // creates a wall as one undoable transaction
    {
      const initialCount = useEditorStore.getState().project.walls.length;
      useEditorStore.getState().createWall([0, 0, 5], [4, 0, 5]);
      expect(useEditorStore.getState().project.walls).toHaveLength(
        initialCount + 1,
      );
      expect(useEditorStore.getState().history).toHaveLength(1);

      useEditorStore.getState().undo();
      expect(useEditorStore.getState().project.walls).toHaveLength(
        initialCount,
      );

      useEditorStore.getState().redo();
      expect(useEditorStore.getState().project.walls).toHaveLength(
        initialCount + 1,
      );
    }
    reset();
    // records successful AI transactions atomically without logging other sources
    {
      const revision = useEditorStore.getState().project.updatedAt;
      const result = useEditorStore.getState().applyTransaction({
        schemaVersion: 1,
        source: "ai",
        label: "Add courtyard wall",
        expectedUpdatedAt: revision,
        commands: [
          {
            schemaVersion: 1,
            type: "create_wall",
            id: "wall-ai",
            start: [0, 0, 5],
            end: [4, 0, 5],
          },
        ],
      });

      expect(result.ok).toBe(true);
      const applied = useEditorStore.getState().project;
      expect(applied.aiAuditRecords).toHaveLength(1);
      expect(applied.aiAuditRecords[0]).toMatchObject({
        label: "Add courtyard wall",
        source: "ai",
        baseRevision: revision,
        resultingRevision: applied.updatedAt,
        commandTypes: ["create_wall"],
        affectedIds: ["wall-ai"],
      });
      expect(applied.aiAuditRecords[0].appliedAt).toBe(applied.updatedAt);

      useEditorStore.getState().undo();
      expect(
        useEditorStore
          .getState()
          .project.walls.some(({ id }) => id === "wall-ai"),
      ).toBe(false);
      expect(useEditorStore.getState().project.aiAuditRecords).toEqual([]);

      useEditorStore.getState().applyTransaction({
        schemaVersion: 1,
        source: "user",
        commands: [
          {
            schemaVersion: 1,
            type: "create_wall",
            id: "wall-user",
            start: [0, 0, 6],
            end: [4, 0, 6],
          },
        ],
      });
      expect(useEditorStore.getState().project.aiAuditRecords).toEqual([]);
    }
    reset();
    // does not audit rejected AI transactions
    {
      const result = useEditorStore.getState().applyTransaction({
        schemaVersion: 1,
        source: "ai",
        expectedUpdatedAt: "2000-01-01T00:00:00.000Z",
        commands: [
          {
            schemaVersion: 1,
            type: "delete_entity",
            entityId: "wall-north",
          },
        ],
      });

      expect(result.ok).toBe(false);
      expect(useEditorStore.getState().project.aiAuditRecords).toEqual([]);
      expect(useEditorStore.getState().history).toHaveLength(0);
    }
  });

  it("handles wall, slab, opening, roof, duplication, and batch selection workflows", () => {
    // rejects a zero-length wall
    {
      const initialCount = useEditorStore.getState().project.walls.length;
      useEditorStore.getState().createWall([1, 0, 1], [1, 0, 1]);
      expect(useEditorStore.getState().project.walls).toHaveLength(
        initialCount,
      );
      expect(useEditorStore.getState().history).toHaveLength(0);
    }
    reset();
    // deletes a wall and its hosted openings as one transaction
    {
      useEditorStore.getState().createOpening("door", "wall-north", 2);
      useEditorStore.getState().deleteEntity("wall-north");
      expect(
        useEditorStore
          .getState()
          .project.walls.some((item) => item.id === "wall-north"),
      ).toBe(false);
      expect(useEditorStore.getState().project.openings).toHaveLength(0);
      useEditorStore.getState().undo();
      expect(
        useEditorStore
          .getState()
          .project.walls.some((item) => item.id === "wall-north"),
      ).toBe(true);
    }
    reset();
    // duplicates and moves geometry with undo support
    {
      useEditorStore.getState().duplicateEntity("wall-north");
      let walls = useEditorStore.getState().project.walls;
      const copy = walls[walls.length - 1];
      expect(copy.start[0]).toBe(-3.5);
      useEditorStore.getState().moveEntity(copy.id, [1, 0, 2]);
      walls = useEditorStore.getState().project.walls;
      expect(walls[walls.length - 1].start).toEqual([-2.5, 0, -0.5]);
      useEditorStore.getState().undo();
      walls = useEditorStore.getState().project.walls;
      expect(walls[walls.length - 1].start).toEqual([-3.5, 0, -2.5]);
    }
    reset();
    // supports additive selection and batch movement as one transaction
    {
      const state = useEditorStore.getState();
      state.select("wall-north");
      state.select("wall-east", true);
      expect(useEditorStore.getState().selectedIds).toEqual([
        "wall-north",
        "wall-east",
      ]);
      const historyLength = useEditorStore.getState().history.length;
      useEditorStore.getState().moveSelection([1, 0, 0]);
      expect(useEditorStore.getState().history).toHaveLength(historyLength + 1);
      expect(
        useEditorStore
          .getState()
          .project.walls.find((item) => item.id === "wall-north")!.start[0],
      ).toBe(-3);
      expect(
        useEditorStore
          .getState()
          .project.walls.find((item) => item.id === "wall-east")!.start[0],
      ).toBe(5);
      useEditorStore.getState().undo();
      expect(
        useEditorStore
          .getState()
          .project.walls.find((item) => item.id === "wall-north")!.start[0],
      ).toBe(-4);
    }
    reset();
    // batch deletes selected walls and hosted openings
    {
      useEditorStore.getState().createOpening("door", "wall-north", 2);
      useEditorStore.getState().select("wall-north");
      useEditorStore.getState().select("wall-east", true);
      useEditorStore.getState().deleteSelection();
      expect(useEditorStore.getState().project.walls).toHaveLength(
        baseline.walls.length - 2,
      );
      expect(useEditorStore.getState().project.openings).toHaveLength(0);
    }
    reset();
    // creates slabs and hosted openings as undoable transactions
    {
      const state = useEditorStore.getState();
      state.createSlab([0, 0, 0], [5, 0, 4]);
      expect(useEditorStore.getState().project.slabs).toHaveLength(
        baseline.slabs.length + 1,
      );

      useEditorStore.getState().createOpening("door", "wall-north", 2);
      const opening = useEditorStore.getState().project.openings[0];
      expect(opening.type).toBe("door");
      expect(opening.hostWallId).toBe("wall-north");

      useEditorStore.getState().undo();
      expect(useEditorStore.getState().project.openings).toHaveLength(0);
    }
  });

  it("normalizes legacy projects and manages levels, stairs, and structural elements", () => {
    // creates, edits, duplicates, moves, and deletes roofs
    {
      useEditorStore.getState().createRoof([-4, 0, -3], [4, 0, 3]);
      let roof = useEditorStore.getState().project.roofs[0];
      expect(roof).toMatchObject({
        baseElevation: 3,
        rise: 1.5,
        gableAxis: "x",
      });

      useEditorStore.getState().updateEntity(roof.id, {
        rise: 2,
        gableAxis: "z",
      });
      roof = useEditorStore.getState().project.roofs[0];
      expect(roof.rise).toBe(2);
      expect(roof.gableAxis).toBe("z");

      useEditorStore.getState().duplicateEntity(roof.id);
      expect(useEditorStore.getState().project.roofs).toHaveLength(2);
      const copy = useEditorStore.getState().project.roofs[1];
      expect(copy.start).toEqual([-3.5, 0, -2.5]);

      useEditorStore.getState().moveEntity(copy.id, [1, 0, 1]);
      expect(useEditorStore.getState().project.roofs[1].start).toEqual([
        -2.5, 0, -1.5,
      ]);

      useEditorStore.getState().deleteEntity(copy.id);
      expect(useEditorStore.getState().project.roofs).toHaveLength(1);
      useEditorStore.getState().undo();
      expect(useEditorStore.getState().project.roofs).toHaveLength(2);
    }
    reset();
    // normalizes projects saved before roof and level support
    {
      const legacy = {
        ...baseline,
        schemaVersion: 1,
        roofs: undefined,
        levels: undefined,
        activeLevelId: undefined,
        stairs: undefined,
        grids: undefined,
        columns: undefined,
        beams: undefined,
        directSolids: undefined,
        componentDefinitions: undefined,
        componentInstances: undefined,
        walls: baseline.walls.map(({ levelId: _levelId, ...wall }) => wall),
      };
      useEditorStore
        .getState()
        .replaceProject(legacy as unknown as typeof baseline);
      const project = useEditorStore.getState().project;
      expect(project.roofs).toEqual([]);
      expect(project.grids).toEqual([]);
      expect(project.columns).toEqual([]);
      expect(project.beams).toEqual([]);
      expect(project.directSolids).toEqual([]);
      expect(project.componentDefinitions).toEqual([]);
      expect(project.componentInstances).toEqual([]);
      expect(project.dimensions).toEqual([]);
      expect(project.annotations).toEqual([]);
      expect(project.sectionCallouts).toEqual([]);
      expect(project.sheets).toHaveLength(1);
      expect(project.sheets[0].paper).toBe("A3");
      expect(project.levels).toEqual([baseline.level]);
      expect(
        project.walls.every((wall) => wall.levelId === baseline.level.id),
      ).toBe(true);
    }
    reset();
    // creates, duplicates, activates, updates, and deletes levels
    {
      useEditorStore.getState().createLevel();
      let project = useEditorStore.getState().project;
      expect(project.levels).toHaveLength(2);
      expect(project.activeLevelId).toBe(project.levels[1].id);
      expect(project.levels[1].elevation).toBe(3);

      useEditorStore.getState().setActiveLevel(baseline.level.id);
      useEditorStore.getState().duplicateLevel(baseline.level.id);
      project = useEditorStore.getState().project;
      expect(project.levels).toHaveLength(3);
      expect(
        project.walls.filter((wall) => wall.levelId === project.activeLevelId),
      ).toHaveLength(baseline.walls.length);

      const copyId = project.activeLevelId;
      useEditorStore.getState().updateLevel(copyId, { name: "Upper floor" });
      expect(
        useEditorStore
          .getState()
          .project.levels.find((item) => item.id === copyId)?.name,
      ).toBe("Upper floor");
      useEditorStore.getState().deleteLevel(copyId);
      expect(useEditorStore.getState().project.levels).toHaveLength(2);
      useEditorStore.getState().undo();
      expect(useEditorStore.getState().project.levels).toHaveLength(3);
    }
    reset();
    // creates a straight stair to the next level
    {
      useEditorStore.getState().createLevel();
      const upperId = useEditorStore.getState().project.activeLevelId;
      useEditorStore.getState().setActiveLevel(baseline.level.id);
      useEditorStore.getState().createStair([0, 0, 0], [4, 0, 0]);
      const stair = useEditorStore.getState().project.stairs[0];
      expect(stair.targetLevelId).toBe(upperId);
      expect(stair.height).toBe(3);
      expect(stair.riserCount).toBeGreaterThan(3);
      useEditorStore.getState().undo();
      expect(useEditorStore.getState().project.stairs).toHaveLength(0);
    }
    reset();
    // creates and manages level-aware structural elements
    {
      const state = useEditorStore.getState();
      state.createGrid([-5, 0, 0], [5, 0, 0]);
      state.createColumn([0, 0, 0]);
      state.createBeam([0, 0, 0], [4, 0, 0]);
      let project = useEditorStore.getState().project;
      expect(project.grids[0]).toMatchObject({
        name: "1",
        levelId: baseline.activeLevelId,
      });
      expect(project.columns[0]).toMatchObject({
        width: 0.4,
        depth: 0.4,
        height: 3,
      });
      expect(project.beams[0]).toMatchObject({
        width: 0.3,
        depth: 0.5,
        elevation: 3,
      });

      const columnId = project.columns[0].id;
      state.updateEntity(columnId, { width: 0.5, material: "steel" });
      state.duplicateEntity(columnId);
      project = useEditorStore.getState().project;
      expect(project.columns[0]).toMatchObject({
        width: 0.5,
        material: "steel",
      });
      expect(project.columns[1].position).toEqual([0.5, 0, 0.5]);
      state.moveEntity(project.columns[1].id, [1, 0, 0]);
      expect(useEditorStore.getState().project.columns[1].position).toEqual([
        1.5, 0, 0.5,
      ]);
      state.deleteEntity(project.beams[0].id);
      expect(useEditorStore.getState().project.beams).toHaveLength(0);
      state.undo();
      expect(useEditorStore.getState().project.beams).toHaveLength(1);
    }
  });

  it("creates direct profiles, solids, and linked components with transform and explode support", () => {
    // duplicates and removes structural elements with their level
    {
      const state = useEditorStore.getState();
      state.createGrid([-4, 0, 0], [4, 0, 0]);
      state.createColumn([0, 0, 0]);
      state.createBeam([0, 0, 0], [4, 0, 0]);
      state.duplicateLevel(baseline.activeLevelId);
      let project = useEditorStore.getState().project;
      const copiedLevel = project.activeLevelId;
      expect(
        project.grids.filter((item) => item.levelId === copiedLevel),
      ).toHaveLength(1);
      expect(
        project.columns.filter((item) => item.levelId === copiedLevel),
      ).toHaveLength(1);
      expect(
        project.beams.filter((item) => item.levelId === copiedLevel),
      ).toHaveLength(1);
      state.deleteLevel(copiedLevel);
      project = useEditorStore.getState().project;
      expect(project.grids.some((item) => item.levelId === copiedLevel)).toBe(
        false,
      );
      expect(project.columns.some((item) => item.levelId === copiedLevel)).toBe(
        false,
      );
      expect(project.beams.some((item) => item.levelId === copiedLevel)).toBe(
        false,
      );
    }
    reset();
    // creates arbitrary valid profiles and rejects invalid loops
    {
      const state = useEditorStore.getState();
      state.createProfile([
        [0, 0, 0],
        [4, 0, 0],
        [3, 0, 2],
        [0, 0, 3],
        [0, 0, 0],
      ]);
      expect(
        useEditorStore.getState().project.directSolids[0].profile,
      ).toHaveLength(4);
      const historyLength = useEditorStore.getState().history.length;
      state.createProfile([
        [0, 0, 0],
        [3, 0, 3],
        [0, 0, 3],
        [3, 0, 0],
      ]);
      expect(useEditorStore.getState().project.directSolids).toHaveLength(1);
      expect(useEditorStore.getState().history).toHaveLength(historyLength);
    }
    reset();
    // creates and manages an undoable direct-modeling solid
    {
      const state = useEditorStore.getState();
      state.createRectangle([-2, 0, -1], [3, 0, 2]);
      let solid = useEditorStore.getState().project.directSolids[0];
      expect(solid.profile).toEqual([
        [-2, 0, -1],
        [3, 0, -1],
        [3, 0, 2],
        [-2, 0, 2],
      ]);
      expect(solid.height).toBe(0.2);

      state.updateEntity(solid.id, { height: 2.5, material: "timber" });
      solid = useEditorStore.getState().project.directSolids[0];
      expect(solid).toMatchObject({ height: 2.5, material: "timber" });
      state.duplicateEntity(solid.id);
      expect(
        useEditorStore.getState().project.directSolids[1].profile[0],
      ).toEqual([-1.5, 0, -0.5]);
      state.moveEntity(solid.id, [1, 0, 2]);
      expect(
        useEditorStore.getState().project.directSolids[0].profile[0],
      ).toEqual([-1, 0, 1]);
      state.undo();
      expect(
        useEditorStore.getState().project.directSolids[0].profile[0],
      ).toEqual([-2, 0, -1]);
    }
    reset();
    // creates linked components, transforms instances, and explodes them
    {
      const state = useEditorStore.getState();
      state.createRectangle([0, 0, 0], [2, 0, 1]);
      state.createRectangle([2, 0, 0], [3, 0, 1]);
      const solidIds = useEditorStore
        .getState()
        .project.directSolids.map((item) => item.id);
      state.select(solidIds[0]);
      state.select(solidIds[1], true);
      state.createComponentFromSelection();

      let project = useEditorStore.getState().project;
      expect(project.directSolids).toHaveLength(0);
      expect(project.componentDefinitions[0].solids).toHaveLength(2);
      expect(project.componentInstances).toHaveLength(1);
      const first = project.componentInstances[0];
      expect(first.position).toEqual([1.5, 0, 0.5]);

      state.select(first.id);
      state.duplicateSelection();
      project = useEditorStore.getState().project;
      const copy = project.componentInstances[1];
      expect(copy.definitionId).toBe(first.definitionId);
      expect(copy.position).toEqual([2, 0, 1]);
      state.transformComponentInstances([copy.id], {
        rotation: Math.PI / 2,
        scale: [2, 1.5, 0.5],
      });
      project = useEditorStore.getState().project;
      expect(project.componentInstances[1]).toMatchObject({
        rotation: Math.PI / 2,
        scale: [2, 1.5, 0.5],
      });

      state.explodeComponentInstance(copy.id);
      project = useEditorStore.getState().project;
      expect(project.componentInstances).toHaveLength(1);
      expect(project.componentDefinitions).toHaveLength(1);
      expect(project.directSolids).toHaveLength(2);
      expect(project.directSolids[0].height).toBeCloseTo(0.3);
      state.undo();
      expect(useEditorStore.getState().project.componentInstances).toHaveLength(
        2,
      );
    }
    reset();
    // removes orphan definitions and carries instances through levels
    {
      const state = useEditorStore.getState();
      state.createRectangle([0, 0, 0], [2, 0, 2]);
      state.createComponentFromSelection();
      const original = useEditorStore.getState().project.componentInstances[0];
      state.duplicateLevel(baseline.activeLevelId);
      let project = useEditorStore.getState().project;
      const copiedLevel = project.activeLevelId;
      expect(
        project.componentInstances.filter(
          (item) => item.levelId === copiedLevel,
        ),
      ).toHaveLength(1);
      state.deleteLevel(copiedLevel);
      project = useEditorStore.getState().project;
      expect(project.componentInstances).toHaveLength(1);
      state.deleteEntity(original.id);
      project = useEditorStore.getState().project;
      expect(project.componentInstances).toHaveLength(0);
      expect(project.componentDefinitions).toHaveLength(0);
    }
  });

  it("manages cut openings, profile editing, level duplication, and direct-solid recipe revisions", () => {
    // creates no component from unsupported or mixed selection
    {
      const state = useEditorStore.getState();
      state.createRectangle([0, 0, 0], [2, 0, 2]);
      const solidId = useEditorStore.getState().project.directSolids[0].id;
      const historyLength = useEditorStore.getState().history.length;
      state.select(solidId);
      state.select("wall-north", true);
      state.createComponentFromSelection();
      expect(
        useEditorStore.getState().project.componentDefinitions,
      ).toHaveLength(0);
      expect(useEditorStore.getState().history).toHaveLength(historyLength);
    }
    reset();
    // creates only valid rectangular cut openings with undo support
    {
      const state = useEditorStore.getState();
      state.createRectangle([0, 0, 0], [6, 0, 5]);
      const solid = useEditorStore.getState().project.directSolids[0];
      const historyLength = useEditorStore.getState().history.length;
      state.createRectangularHole(solid.id, [1, 0, 1], [2, 0, 2]);
      expect(
        useEditorStore.getState().project.directSolids[0].holes,
      ).toHaveLength(1);
      expect(useEditorStore.getState().history).toHaveLength(historyLength + 1);
      state.createRectangularHole(solid.id, [1.5, 0, 1.5], [3, 0, 3]);
      expect(
        useEditorStore.getState().project.directSolids[0].holes,
      ).toHaveLength(1);
      expect(useEditorStore.getState().history).toHaveLength(historyLength + 1);
      state.createRectangularHole(solid.id, [-1, 0, 1], [1, 0, 2]);
      expect(
        useEditorStore.getState().project.directSolids[0].holes,
      ).toHaveLength(1);
      state.undo();
      expect(useEditorStore.getState().project.directSolids[0].holes).toEqual(
        [],
      );
    }
    reset();
    // creates, edits, deletes, and restores polygon openings
    {
      const state = useEditorStore.getState();
      state.createRectangle([0, 0, 0], [6, 0, 5]);
      const solid = useEditorStore.getState().project.directSolids[0];
      const historyLength = useEditorStore.getState().history.length;
      state.createPolygonHole(solid.id, [
        [1, 0, 1],
        [3, 0, 1],
        [2.5, 0, 3],
        [1.5, 0, 2.5],
      ]);
      let current = useEditorStore.getState().project.directSolids[0];
      expect(current.holes[0]).toHaveLength(4);
      expect(useEditorStore.getState().history).toHaveLength(historyLength + 1);
      const createdHistory = useEditorStore.getState().history.length;
      state.createPolygonHole(solid.id, [
        [-1, 0, 1],
        [1, 0, 1],
        [1, 0, 2],
      ]);
      state.createPolygonHole(solid.id, [
        [2, 0, 1.5],
        [4, 0, 1.5],
        [3, 0, 3],
      ]);
      expect(useEditorStore.getState().history).toHaveLength(createdHistory);
      expect(
        useEditorStore.getState().project.directSolids[0].holes,
      ).toHaveLength(1);

      const edited = current.holes[0].map((point, index) =>
        index === 0 ? ([0.5, 0, 1] as [number, number, number]) : point,
      );
      state.updateDirectSolidHole(solid.id, 0, edited);
      current = useEditorStore.getState().project.directSolids[0];
      expect(current.holes[0].some((point) => point[0] === 0.5)).toBe(true);

      const rejectedHistory = useEditorStore.getState().history.length;
      state.updateDirectSolidHole(solid.id, 0, [
        [-1, 0, 1],
        [3, 0, 1],
        [2.5, 0, 3],
      ]);
      expect(useEditorStore.getState().history).toHaveLength(rejectedHistory);

      state.deleteDirectSolidHole(solid.id, 0);
      expect(useEditorStore.getState().project.directSolids[0].holes).toEqual(
        [],
      );
      state.undo();
      expect(
        useEditorStore.getState().project.directSolids[0].holes,
      ).toHaveLength(1);
      state.redo();
      expect(useEditorStore.getState().project.directSolids[0].holes).toEqual(
        [],
      );
    }
    reset();
    // edits and deletes polygon openings in linked definitions
    {
      const state = useEditorStore.getState();
      state.createRectangle([0, 0, 0], [6, 0, 5]);
      let solid = useEditorStore.getState().project.directSolids[0];
      state.createPolygonHole(solid.id, [
        [1, 0, 1],
        [3, 0, 1],
        [2, 0, 3],
      ]);
      state.createComponentFromSelection();
      const project = useEditorStore.getState().project;
      const definition = project.componentDefinitions[0];
      solid = definition.solids[0] as typeof solid;
      state.duplicateComponentInstance(project.componentInstances[0].id);
      const edited = solid.holes[0].map((point, index) =>
        index === 0
          ? ([point[0] - 0.25, 0, point[2]] as [number, number, number])
          : point,
      );
      state.updateComponentSolidHole(definition.id, solid.id, 0, edited);
      expect(
        useEditorStore.getState().project.componentDefinitions[0].solids[0]
          .holes[0],
      ).toContainEqual(edited[0]);
      expect(useEditorStore.getState().project.componentInstances).toHaveLength(
        2,
      );
      state.deleteComponentSolidHole(definition.id, solid.id, 0);
      expect(
        useEditorStore.getState().project.componentDefinitions[0].solids[0]
          .holes,
      ).toEqual([]);
      state.undo();
      expect(
        useEditorStore.getState().project.componentDefinitions[0].solids[0]
          .holes,
      ).toHaveLength(1);
    }
    reset();
    // preserves cut openings through movement, components, and explosion
    {
      const state = useEditorStore.getState();
      state.createRectangle([0, 0, 0], [6, 0, 5]);
      let solid = useEditorStore.getState().project.directSolids[0];
      state.createRectangularHole(solid.id, [1, 0, 1], [2, 0, 2]);
      state.moveEntity(solid.id, [3, 0, 4]);
      solid = useEditorStore.getState().project.directSolids[0];
      expect(solid.holes[0][0]).toEqual([4, 0, 6]);
      state.createComponentFromSelection();
      let project = useEditorStore.getState().project;
      expect(project.componentDefinitions[0].solids[0].holes).toHaveLength(1);
      state.explodeComponentInstance(project.componentInstances[0].id);
      project = useEditorStore.getState().project;
      expect(project.directSolids[0].holes).toHaveLength(1);
    }
    reset();
    // updates direct profiles only when valid and undoes in one step
    {
      const state = useEditorStore.getState();
      state.createRectangle([0, 0, 0], [2, 0, 2]);
      const solid = useEditorStore.getState().project.directSolids[0];
      const historyLength = useEditorStore.getState().history.length;
      state.updateDirectSolidProfile(solid.id, [
        [0, 0, 0],
        [3, 0, 0],
        [2, 0, 2],
        [0, 0, 2],
      ]);
      expect(
        useEditorStore.getState().project.directSolids[0].profile[1],
      ).toEqual([3, 0, 0]);
      expect(useEditorStore.getState().history).toHaveLength(historyLength + 1);
      state.undo();
      expect(useEditorStore.getState().project.directSolids[0].profile).toEqual(
        solid.profile,
      );
      const rejectedHistory = useEditorStore.getState().history.length;
      state.updateDirectSolidProfile(solid.id, [
        [0, 0, 0],
        [2, 0, 2],
        [0, 0, 2],
        [2, 0, 0],
      ]);
      expect(useEditorStore.getState().history).toHaveLength(rejectedHistory);
    }
    reset();
    // updates a linked component definition for every instance
    {
      const state = useEditorStore.getState();
      state.createRectangle([0, 0, 0], [2, 0, 2]);
      state.createComponentFromSelection();
      const first = useEditorStore.getState().project.componentInstances[0];
      state.duplicateComponentInstance(first.id);
      const definition =
        useEditorStore.getState().project.componentDefinitions[0];
      const solid = definition.solids[0];
      const profile = solid.profile.map((point, index) =>
        index === 1
          ? ([point[0] + 1, 0, point[2]] as [number, number, number])
          : point,
      );
      const historyLength = useEditorStore.getState().history.length;
      state.updateComponentSolidProfile(definition.id, solid.id, profile);
      const project = useEditorStore.getState().project;
      expect(project.componentInstances).toHaveLength(2);
      expect(
        project.componentInstances.every(
          (item) => item.definitionId === definition.id,
        ),
      ).toBe(true);
      expect(project.componentDefinitions[0].solids[0].profile[1]).toEqual(
        profile[1],
      );
      expect(useEditorStore.getState().history).toHaveLength(historyLength + 1);
      state.undo();
      expect(
        useEditorStore.getState().project.componentDefinitions[0].solids[0]
          .profile,
      ).toEqual(solid.profile);
    }
    reset();
    // duplicates and removes direct solids with their level
    {
      const state = useEditorStore.getState();
      state.createRectangle([0, 0, 0], [2, 0, 2]);
      state.duplicateLevel(baseline.activeLevelId);
      const levelId = useEditorStore.getState().project.activeLevelId;
      expect(
        useEditorStore
          .getState()
          .project.directSolids.filter((item) => item.levelId === levelId),
      ).toHaveLength(1);
      state.deleteLevel(levelId);
      expect(
        useEditorStore
          .getState()
          .project.directSolids.some((item) => item.levelId === levelId),
      ).toBe(false);
    }
    reset();
    // migrates legacy direct solids to deterministic current-schema recipes
    {
      const state = useEditorStore.getState();
      state.createRectangle([0, 0, 0], [2, 0, 2]);
      const current = useEditorStore.getState().project;
      const legacySolid = current.directSolids[0];
      const { geometry: _geometry, ...withoutGeometry } = legacySolid;
      state.replaceProject({
        ...current,
        schemaVersion: 1,
        directSolids: [withoutGeometry],
      } as unknown as typeof current);

      const migrated = useEditorStore.getState().project;
      expect(migrated.schemaVersion).toBe(3);
      expect(migrated.directSolids[0].geometry).toMatchObject({
        bodyId: legacySolid.id,
        revision: 1,
        recipe: {
          kind: "extrusion",
          profile: legacySolid.profile,
          holes: legacySolid.holes,
          height: legacySolid.height,
        },
      });
      const firstHash = migrated.directSolids[0].geometry.recipeHash;
      state.replaceProject(JSON.parse(JSON.stringify(migrated)));
      expect(
        useEditorStore.getState().project.directSolids[0].geometry.recipeHash,
      ).toBe(firstHash);
    }
  });

  it("enforces boolean commit guards and manages dimensions, annotations, callouts, and sheets", () => {
    // advances recipe revisions and assigns duplicated solids new body IDs
    {
      const state = useEditorStore.getState();
      state.createRectangle([0, 0, 0], [2, 0, 2]);
      const original = useEditorStore.getState().project.directSolids[0];
      state.updateEntity(original.id, { height: 1.5 });
      const edited = useEditorStore.getState().project.directSolids[0];
      expect(edited.geometry.revision).toBe(original.geometry.revision + 1);
      expect(edited.geometry.recipeHash).not.toBe(original.geometry.recipeHash);
      expect(edited.geometry.recipe).toMatchObject({
        kind: "extrusion",
        height: 1.5,
      });

      state.duplicateEntity(edited.id);
      const duplicate = useEditorStore.getState().project.directSolids[1];
      expect(duplicate.geometry.bodyId).toBe(duplicate.id);
      expect(duplicate.geometry.bodyId).not.toBe(edited.geometry.bodyId);
    }
    reset();
    // commits a boolean result as one undoable and redoable transaction
    {
      const state = useEditorStore.getState();
      state.createRectangle([0, 0, 0], [3, 0, 3]);
      const left = useEditorStore.getState().project.directSolids[0];
      state.createRectangle([2, 0, 0], [5, 0, 3]);
      const right = useEditorStore.getState().project.directSolids[1];
      state.select(left.id);
      state.select(right.id, true);
      const historyLength = useEditorStore.getState().history.length;
      const result = createBooleanSolid("union", left, right);

      expect(
        state.commitBooleanResult(
          [left.geometry.recipeHash, right.geometry.recipeHash],
          result,
        ),
      ).toBe(true);
      expect(useEditorStore.getState().project.directSolids).toEqual([result]);
      expect(useEditorStore.getState().history).toHaveLength(historyLength + 1);
      expect(useEditorStore.getState().selectedIds).toEqual([result.id]);

      state.undo();
      expect(useEditorStore.getState().project.directSolids).toHaveLength(2);
      state.redo();
      expect(useEditorStore.getState().project.directSolids).toEqual([result]);
    }
    reset();
    // rejects stale boolean results without changing project history
    {
      const state = useEditorStore.getState();
      state.createRectangle([0, 0, 0], [3, 0, 3]);
      const left = useEditorStore.getState().project.directSolids[0];
      state.createRectangle([2, 0, 0], [5, 0, 3]);
      const right = useEditorStore.getState().project.directSolids[1];
      const result = createBooleanSolid("subtract", left, right);
      state.updateEntity(left.id, { height: left.height + 1 });
      state.select(left.id);
      state.select(right.id, true);
      const before = useEditorStore.getState();

      expect(
        state.commitBooleanResult(
          [left.geometry.recipeHash, right.geometry.recipeHash],
          result,
        ),
      ).toBe(false);
      expect(useEditorStore.getState().project).toBe(before.project);
      expect(useEditorStore.getState().history).toBe(before.history);
    }
    reset();
    // rejects boolean commits when the selected operands are invalid
    {
      const state = useEditorStore.getState();
      state.createRectangle([0, 0, 0], [3, 0, 3]);
      const left = useEditorStore.getState().project.directSolids[0];
      state.createRectangle([2, 0, 0], [5, 0, 3]);
      const right = useEditorStore.getState().project.directSolids[1];
      const result = createBooleanSolid("intersect", left, right);
      state.select(left.id);
      const before = useEditorStore.getState();

      expect(
        state.commitBooleanResult(
          [left.geometry.recipeHash, right.geometry.recipeHash],
          result,
        ),
      ).toBe(false);
      expect(useEditorStore.getState().project).toBe(before.project);
      expect(useEditorStore.getState().history).toBe(before.history);
    }
    reset();
    // creates and edits persistent dimensions and annotations
    {
      const state = useEditorStore.getState();
      state.createDimension([0, 0, 0], [3, 0, 4]);
      let dimension = useEditorStore.getState().project.dimensions[0];
      expect(
        Math.hypot(
          dimension.end[0] - dimension.start[0],
          dimension.end[2] - dimension.start[2],
        ),
      ).toBe(5);
      expect(dimension.levelId).toBe(baseline.activeLevelId);
      useEditorStore.getState().updateEntity(dimension.id, { offset: 1.2 });
      dimension = useEditorStore.getState().project.dimensions[0];
      expect(dimension.offset).toBe(1.2);

      useEditorStore.getState().createAnnotation([2, 0, 2]);
      const annotation = useEditorStore.getState().project.annotations[0];
      useEditorStore
        .getState()
        .updateEntity(annotation.id, { text: "Verify clearance" });
      expect(useEditorStore.getState().project.annotations[0].text).toBe(
        "Verify clearance",
      );
      useEditorStore.getState().undo();
      expect(useEditorStore.getState().project.annotations[0].text).toBe(
        "New annotation",
      );
    }
    reset();
    // creates section callouts and configures drawing sheet views
    {
      const state = useEditorStore.getState();
      state.createSectionCallout([-4, 0, 0], [4, 0, 0]);
      expect(useEditorStore.getState().project.sectionCallouts[0].name).toBe(
        "Section A",
      );
      const sheet = useEditorStore.getState().project.sheets[0];
      useEditorStore.getState().addSheetView(sheet.id, "section");
      expect(useEditorStore.getState().project.sheets[0].views).toHaveLength(
        sheet.views.length + 1,
      );
      const scheduleProject = structuredClone(
        useEditorStore.getState().project,
      );
      scheduleProject.sheets.push({
        id: "schedule-sheet",
        number: "A-301",
        name: "Schedules",
        paper: "A3",
        revision: "00",
        views: [],
      });
      useEditorStore.getState().replaceProject(scheduleProject);
      useEditorStore.getState().addSheetView("schedule-sheet", "schedule");
      const sheets = useEditorStore.getState().project.sheets;
      expect(sheets[sheets.length - 1]?.views[0]).toMatchObject({
        kind: "schedule",
        scheduleScope: "project",
        position: [18, 20],
        size: [365, 210],
      });
      const sectionView = useEditorStore
        .getState()
        .project.sheets[0].views.find((view) => view.kind === "section")!;
      useEditorStore.getState().updateSheetView(sheet.id, sectionView.id, {
        scale: 50,
        cropCenter: [2, 3],
        locked: true,
        displayStyle: "presentation",
      });
      expect(
        useEditorStore
          .getState()
          .project.sheets[0].views.find((view) => view.id === sectionView.id),
      ).toMatchObject({
        scale: 50,
        cropCenter: [2, 3],
        locked: true,
        displayStyle: "presentation",
      });
      useEditorStore.getState().updateSheet(sheet.id, {
        name: "General arrangement",
        revision: "01",
      });
      expect(useEditorStore.getState().project.sheets[0]).toMatchObject({
        name: "General arrangement",
        revision: "01",
      });
    }
  });

  it("keeps authored room names after the first model edit", () => {
    const project = createInitialProject();
    const names = project.rooms.map((room) => room.name);
    useEditorStore.getState().replaceProject(project);
    expect(
      useEditorStore.getState().project.rooms.map((room) => room.name),
    ).toEqual(names);
    const wall = useEditorStore
      .getState()
      .project.walls.find((item) => item.id === "wall-east")!;
    useEditorStore.getState().editWall(useEditorStore.getState().project, {
      source: wall.id,
      tool: "offset",
      distance: 1,
      reverse: false,
    });
    expect(
      useEditorStore.getState().project.rooms.map((room) => room.name),
    ).toEqual(names);
  });
});

it("marks every opened project as a new document", () => {
  const { documentId, project, replaceProject } = useEditorStore.getState();
  replaceProject(project);
  expect(useEditorStore.getState().documentId).toBe(documentId + 1);
});
