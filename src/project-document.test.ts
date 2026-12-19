import { describe, expect, it } from "vitest";
import { createEmptyProject, synchronizeExtrusionGeometry } from "./model";
import {
  finalizeProjectChange,
  nextProjectRevision,
  prepareProjectDocument,
  ProjectDocumentError,
  validateProjectDocument,
} from "./project-document";

describe("project document core", () => {
  it("validates geolocation, terrain bounds, georeference, and point-cloud registration", () => {
    const badTerrain = createEmptyProject("Terrain validation");
    badTerrain.site!.location.latitude = 91;
    badTerrain.site!.location.trueNorth = 360;
    badTerrain.site!.analysisInstant = "not-a-date";
    badTerrain.site!.terrainPoints = [
      { id: "point-1", position: [0, Number.NaN, 0] },
      { id: " ", position: [1_000_001, 0, 0] },
    ];
    expect(validateProjectDocument(badTerrain)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: "/site/location/latitude" }),
        expect.objectContaining({ path: "/site/location/trueNorth" }),
        expect.objectContaining({ path: "/site/analysisInstant" }),
        expect.objectContaining({ path: "/site/terrainPoints/0/position" }),
        expect.objectContaining({ path: "/site/terrainPoints/1/id" }),
        expect.objectContaining({ path: "/site/terrainPoints/1/position" }),
      ]),
    );

    const registered = createEmptyProject("Registered survey");
    registered.site!.georeference = {
      localOrigin: [0, 0, 0],
      easting: 500000,
      northing: 4500000,
      elevation: 120,
      rotationToTrueNorth: 10,
      crs: { authority: "EPSG", code: "32631" },
      units: "metres",
      provenance: {
        source: "Survey report",
        importedAt: "2026-01-01T00:00:00.000Z",
      },
      confidence: 0.9,
    };
    registered.pointCloudDatasets.push({
      id: "registered",
      name: "Registered",
      sourceName: "scan.xyz",
      format: "xyz",
      importedAt: "2026-01-01T00:00:00.000Z",
      visible: true,
      translation: [10, 0, 20],
      registration: {
        method: "control-points-rigid",
        translation: [10, 0, 20],
        rotationY: -10,
        scale: 1,
        controlPointCount: 3,
        rmsResidual: 0.02,
        confidence: 0.98,
        source: "Control report",
      },
      pointCount: 2,
      positions: [0, 0, 0, 1, 2, 3],
      bounds: { minimum: [0, 0, 0], maximum: [1, 2, 3] },
    });
    const persisted = prepareProjectDocument(
      JSON.parse(JSON.stringify(registered)),
    );
    expect(persisted.site?.georeference).toEqual(registered.site!.georeference);
    expect(persisted.pointCloudDatasets[0].registration).toEqual(
      registered.pointCloudDatasets[0].registration,
    );
    expect(validateProjectDocument(persisted)).toEqual([]);

    const badSurvey = createEmptyProject("Bad survey");
    badSurvey.site!.georeference = {
      localOrigin: [0, 0, 0],
      easting: 0,
      northing: 0,
      elevation: 0,
      rotationToTrueNorth: 200,
      crs: {},
      units: "metres",
      provenance: { source: "" },
      confidence: 2,
    };
    badSurvey.pointCloudDatasets.push({
      id: "cloud-1",
      name: "Survey",
      sourceName: "survey.xyz",
      format: "xyz",
      importedAt: "2026-01-01T00:00:00.000Z",
      visible: true,
      translation: [Number.POSITIVE_INFINITY, 0, 0],
      pointCount: 2,
      positions: [0, 0, 0, Number.NaN, 2, 3],
      bounds: { minimum: [0, 0, 0], maximum: [1, 2, 3] },
    });
    expect(validateProjectDocument(badSurvey)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: "/site/georeference" }),
        expect.objectContaining({ path: "/pointCloudDatasets/0/positions" }),
        expect.objectContaining({ path: "/pointCloudDatasets/0/translation" }),
      ]),
    );
  });

  it("migrates legacy schema-v1, schema-v2, lighting, point-cloud, and schedule defaults deterministically", () => {
    const current = createEmptyProject("Legacy");
    const v1 = prepareProjectDocument({
      ...current,
      schemaVersion: 1,
      levels: undefined,
      activeLevelId: undefined,
      directSolids: undefined,
      componentDefinitions: undefined,
      componentInstances: undefined,
    });
    expect(v1.schemaVersion).toBe(3);
    expect(v1.levels).toEqual([current.level]);
    expect(v1.activeLevelId).toBe(current.level.id);
    expect(validateProjectDocument(v1)).toEqual([]);

    const v2Raw = structuredClone(current) as unknown as Record<
      string,
      unknown
    >;
    v2Raw.schemaVersion = 2;
    delete v2Raw.visualization;
    delete v2Raw.aiAuditRecords;
    delete v2Raw.idsValidationRuns;
    delete v2Raw.pointCloudDatasets;
    const v2 = prepareProjectDocument(v2Raw);
    expect(v2.schemaVersion).toBe(3);
    expect(v2.aiAuditRecords).toEqual([]);
    expect(v2.idsValidationRuns).toEqual([]);
    expect(v2.pointCloudDatasets).toEqual([]);
    expect(v2.visualization.activeCameraId).toBe("camera-default");
    expect(
      v2.visualization.renderProfiles.map((profile) => profile.id),
    ).toEqual(["preview", "final"]);
    expect(validateProjectDocument(v2)).toEqual([]);

    const legacyDefaults = createEmptyProject(
      "Legacy defaults",
    ) as unknown as Record<string, unknown>;
    legacyDefaults.pointCloudDatasets = [
      {
        id: "legacy-cloud",
        name: "Legacy survey",
        sourceName: "survey.xyz",
        format: "xyz",
        importedAt: "2026-01-01T00:00:00.000Z",
        visible: true,
        pointCount: 1,
        positions: [1, 2, 3],
        bounds: { minimum: [1, 2, 3], maximum: [1, 2, 3] },
      },
    ];
    const withLight = createEmptyProject("Legacy lighting");
    (withLight.visualization.lights as unknown[]).push({
      id: "legacy-light",
      name: "Legacy point",
      kind: "point",
      position: [1, 2, 3],
      colorTemperature: 3200,
      intensity: 850,
      enabled: true,
    });
    withLight.sheets[0].views[0] = {
      ...withLight.sheets[0].views[0],
      kind: "schedule",
      scheduleScope: undefined,
    };
    expect(
      prepareProjectDocument(legacyDefaults).pointCloudDatasets[0].translation,
    ).toEqual([0, 0, 0]);
    const normalized = prepareProjectDocument(withLight);
    expect(normalized.visualization.lights[0]).toMatchObject({
      id: "legacy-light",
      target: [1, 1, 3],
      luminousPower: 850,
      efficacy: 100,
      coneAngle: Math.PI / 3,
      coneBlend: 0.15,
      width: 0.6,
      height: 0.6,
      castShadow: true,
    });
    expect(normalized.sheets[0].views[0].scheduleScope).toBe("project");
    expect(validateProjectDocument(normalized)).toEqual([]);
  });

  it("rejects malformed or missing schema-v3 visualization, collections, and solid geometry", () => {
    const badViz = createEmptyProject(
      "Invalid visualization",
    ) as unknown as Record<string, unknown>;
    badViz.visualization = { cameras: "not-an-array" };
    expect(() => prepareProjectDocument(badViz)).toThrow(ProjectDocumentError);

    const missingViz = createEmptyProject(
      "Missing visualization",
    ) as unknown as Record<string, unknown>;
    delete missingViz.visualization;
    expect(() => prepareProjectDocument(missingViz)).toThrow(
      ProjectDocumentError,
    );

    const missingWalls = createEmptyProject("Invalid") as unknown as Record<
      string,
      unknown
    >;
    delete missingWalls.walls;
    expect(() => prepareProjectDocument(missingWalls)).toThrow(
      ProjectDocumentError,
    );
    try {
      prepareProjectDocument(missingWalls);
    } catch (error) {
      expect((error as ProjectDocumentError).issues).toContainEqual({
        path: "/walls",
        message: "Project collection walls is missing",
      });
    }

    const missingGeometry = createEmptyProject("Invalid geometry");
    missingGeometry.directSolids.push({
      id: "solid-1",
      name: "Solid",
      profile: [
        [0, 0, 0],
        [2, 0, 0],
        [2, 0, 2],
        [0, 0, 2],
      ],
      holes: [],
      height: 2,
      material: "concrete",
      levelId: missingGeometry.activeLevelId,
    } as unknown as (typeof missingGeometry.directSolids)[number]);
    expect(() => prepareProjectDocument(missingGeometry)).toThrow(
      ProjectDocumentError,
    );
    try {
      prepareProjectDocument(missingGeometry);
    } catch (error) {
      expect((error as ProjectDocumentError).issues).toContainEqual({
        path: "/directSolids/0/geometry",
        message: "Current-schema direct solid geometry is required",
      });
    }
  });

  it("validates entourage assets, durable AI audit records, and duplicate entity IDs", () => {
    const project = createEmptyProject("Integrity checks");
    project.visualization.assetInstances.push({
      id: "asset-1",
      name: "Untrusted asset",
      assetId: "unknown-asset",
      position: [0, 0, 0],
      rotation: [0, 0, 0],
      scale: [21, 1, 1],
    });
    project.aiAuditRecords.push({
      id: "audit-1",
      label: "Bad audit",
      source: "ai",
      appliedAt: "not-a-date",
      baseRevision: project.updatedAt,
      resultingRevision: project.updatedAt,
      commandTypes: ["unsupported" as "create_wall"],
      affectedIds: [""],
    });
    project.walls.push({
      id: "duplicate",
      name: "Wall",
      start: [0, 0, 0],
      end: [3, 0, 0],
      height: 3,
      thickness: 0.2,
      material: "plaster",
      levelId: project.activeLevelId,
    });
    project.slabs.push({
      id: "duplicate",
      name: "Slab",
      start: [0, 0, 0],
      end: [3, 0, 3],
      thickness: 0.18,
      material: "concrete",
      levelId: project.activeLevelId,
    });

    expect(validateProjectDocument(project)).toEqual(
      expect.arrayContaining([
        {
          path: "/visualization/assetInstances/0/assetId",
          message: "Unknown packaged entourage asset unknown-asset",
        },
        {
          path: "/visualization/assetInstances/0",
          message: "Asset transform must be finite with positive scale",
        },
        expect.objectContaining({ path: "/aiAuditRecords/0" }),
        expect.objectContaining({ path: "/aiAuditRecords/0/commandTypes" }),
        expect.objectContaining({ path: "/aiAuditRecords/0/affectedIds" }),
        {
          path: "/slabs/0/id",
          message: "Entity id is already used at /walls/0",
        },
      ]),
    );
  });

  it("reports broken host, component, room-tag, sheet, and BIM type/property-set references", () => {
    const project = createEmptyProject("References");
    project.openings.push({
      id: "opening",
      name: "Orphan",
      type: "door",
      hostWallId: "missing-wall",
      offset: 1,
      width: 0.9,
      height: 2.1,
      sillHeight: 0,
      levelId: project.activeLevelId,
    });
    project.componentInstances.push({
      id: "instance",
      name: "Orphan instance",
      definitionId: "missing-definition",
      position: [0, 0, 0],
      rotation: 0,
      scale: [1, 1, 1],
      levelId: project.activeLevelId,
    });
    project.roomTags.push({
      id: "tag",
      name: "Orphan tag",
      roomId: "missing-room",
      position: [0, 0, 0],
      levelId: project.activeLevelId,
    });
    project.sheets[0].views[0].levelId = "missing-level";
    expect(validateProjectDocument(project).map((issue) => issue.path)).toEqual(
      expect.arrayContaining([
        "/openings/0/hostWallId",
        "/componentInstances/0/definitionId",
        "/roomTags/0/roomId",
        "/sheets/0/views/0/levelId",
      ]),
    );

    const bim = createEmptyProject("BIM semantics");
    bim.propertySets.push({
      id: "pset-fire",
      name: "Pset_WallCommon",
      properties: { FireRating: "REI60", LoadBearing: true },
    });
    bim.bimTypes.push({
      id: "wall-type",
      name: "Layered wall",
      ifcClass: "IfcWallType",
      layers: [{ name: "Core", thickness: 0.2, material: "Concrete" }],
      propertySetIds: ["pset-fire"],
    });
    bim.walls.push({
      id: "wall",
      name: "Typed wall",
      start: [0, 0, 0],
      end: [3, 0, 0],
      height: 3,
      thickness: 0.2,
      material: "concrete",
      levelId: bim.activeLevelId,
      typeId: "wall-type",
      propertySetIds: ["pset-fire"],
    });
    expect(validateProjectDocument(bim)).toEqual([]);
    bim.walls[0].typeId = "missing-type";
    bim.bimTypes[0].propertySetIds = ["missing-pset"];
    expect(validateProjectDocument(bim)).toEqual(
      expect.arrayContaining([
        {
          path: "/bimTypes/0/propertySetIds/0",
          message: "Referenced property set does not exist",
        },
        {
          path: "/entities/wall/typeId",
          message: "Referenced BIM type does not exist",
        },
      ]),
    );
  });

  it("validates bounded sheet layouts, section references, and schedule scope", () => {
    const project = createEmptyProject("Documentation validation");
    const sheet = project.sheets[0];
    project.sectionCallouts.push({
      id: "section-a",
      name: "Section A-A",
      start: [0, 0, -5],
      end: [0, 0, 5],
      levelId: project.activeLevelId,
    });
    sheet.views = [
      {
        id: "section-view",
        name: "Section A-A",
        kind: "section",
        levelId: project.activeLevelId,
        scale: 100,
        position: [15, 18],
        size: [180, 170],
        sectionCalloutId: "section-a",
      },
      {
        id: "schedule-view",
        name: "Quantity takeoff",
        kind: "schedule",
        levelId: project.activeLevelId,
        scale: 100,
        position: [210, 18],
        size: [185, 170],
        scheduleScope: "project",
      },
    ];
    expect(validateProjectDocument(project)).toEqual([]);

    sheet.views[0].sectionCalloutId = "missing";
    sheet.views[1].position = [150, 18];
    sheet.views[1].size = [270, 250];
    expect(validateProjectDocument(project)).toEqual(
      expect.arrayContaining([
        {
          path: "/sheets/0/views/0/sectionCalloutId",
          message: "Section callout does not exist",
        },
        {
          path: "/sheets/0/views/1",
          message: "Sheet view exceeds the A3 printable boundary",
        },
        {
          path: "/sheets/0/views/1",
          message: "Sheet view overlaps the title block",
        },
        {
          path: "/sheets/0/views/1",
          message: "Sheet view overlaps /sheets/0/views/0",
        },
      ]),
    );
  });

  it("advances revisions monotonically and rejects tampered direct-solid geometry identities", () => {
    const rev = createEmptyProject("Revision");
    rev.updatedAt = "2026-01-01T00:00:00.000Z";
    const candidate = structuredClone(rev);
    candidate.name = "Changed";
    const changed = finalizeProjectChange(
      rev,
      candidate,
      () => Date.parse(rev.updatedAt) - 1_000,
    );
    expect(changed.updatedAt).toBe("2026-01-01T00:00:00.001Z");
    expect(nextProjectRevision(changed.updatedAt, () => 0)).toBe(
      "2026-01-01T00:00:00.002Z",
    );

    const project = createEmptyProject("Geometry integrity");
    project.directSolids.push(
      synchronizeExtrusionGeometry({
        id: "solid-1",
        name: "Solid",
        profile: [
          [0, 0, 0],
          [2, 0, 0],
          [2, 0, 2],
          [0, 0, 2],
        ],
        holes: [],
        height: 2,
        material: "concrete",
        levelId: project.activeLevelId,
      }),
    );
    project.directSolids[0].height = 4;
    project.directSolids[0].geometry.recipeHash = "fnv1a64-tampered";
    expect(validateProjectDocument(project)).toEqual(
      expect.arrayContaining([
        {
          path: "/directSolids/0/geometry/recipeHash",
          message: "Geometry recipe hash does not match its recipe",
        },
        {
          path: "/directSolids/0/geometry",
          message:
            "Stored direct-solid dimensions do not match the extrusion recipe",
        },
      ]),
    );
  });
});
