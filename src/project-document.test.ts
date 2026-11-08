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
  it("validates geolocation and terrain coordinates", () => {
    const project = createEmptyProject("Terrain validation");
    project.site!.location.latitude = 91;
    project.site!.location.trueNorth = 360;
    project.site!.analysisInstant = "not-a-date";
    project.site!.terrainPoints = [
      { id: "point-1", position: [0, Number.NaN, 0] },
    ];

    expect(validateProjectDocument(project)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: "/site/location/latitude" }),
        expect.objectContaining({ path: "/site/location/trueNorth" }),
        expect.objectContaining({ path: "/site/analysisInstant" }),
        expect.objectContaining({ path: "/site/terrainPoints/0/position" }),
      ]),
    );
  });

  it("rejects blank terrain IDs and out-of-range coordinates", () => {
    const project = createEmptyProject("Bounded terrain");
    project.site!.terrainPoints = [{ id: " ", position: [1_000_001, 0, 0] }];

    expect(validateProjectDocument(project)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: "/site/terrainPoints/0/id" }),
        expect.objectContaining({ path: "/site/terrainPoints/0/position" }),
      ]),
    );
  });

  it("persists and validates bounded georeference and point-cloud registration", () => {
    const project = createEmptyProject("Registered survey");
    project.site!.georeference = {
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
    project.pointCloudDatasets.push({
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
      JSON.parse(JSON.stringify(project)),
    );
    expect(persisted.site?.georeference).toEqual(project.site!.georeference);
    expect(persisted.pointCloudDatasets[0].registration).toEqual(
      project.pointCloudDatasets[0].registration,
    );
    expect(validateProjectDocument(persisted)).toEqual([]);
  });

  it("rejects malformed georeference and registration bounds", () => {
    const project = createEmptyProject("Bad survey");
    project.site!.georeference = {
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
    expect(validateProjectDocument(project)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: "/site/georeference" }),
      ]),
    );
  });

  it("normalizes legacy point-cloud translation to the origin", () => {
    const project = createEmptyProject(
      "Legacy point cloud",
    ) as unknown as Record<string, unknown>;
    project.pointCloudDatasets = [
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

    expect(
      prepareProjectDocument(project).pointCloudDatasets[0].translation,
    ).toEqual([0, 0, 0]);
  });

  it("strictly validates persisted point-cloud integrity", () => {
    const project = createEmptyProject("Point clouds");
    project.pointCloudDatasets.push({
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
    expect(validateProjectDocument(project)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: "/pointCloudDatasets/0/positions" }),
        expect.objectContaining({ path: "/pointCloudDatasets/0/translation" }),
      ]),
    );
  });

  it("migrates schema-v1 documents before validating them", () => {
    const current = createEmptyProject("Legacy");
    const legacy = {
      ...current,
      schemaVersion: 1,
      levels: undefined,
      activeLevelId: undefined,
      directSolids: undefined,
      componentDefinitions: undefined,
      componentInstances: undefined,
    };

    const migrated = prepareProjectDocument(legacy);

    expect(migrated.schemaVersion).toBe(3);
    expect(migrated.levels).toEqual([current.level]);
    expect(migrated.activeLevelId).toBe(current.level.id);
    expect(validateProjectDocument(migrated)).toEqual([]);
  });

  it("migrates schema-v2 documents with deterministic visualization defaults", () => {
    const current = createEmptyProject("Visualization migration");
    const legacy = structuredClone(current) as unknown as Record<
      string,
      unknown
    >;
    legacy.schemaVersion = 2;
    delete legacy.visualization;
    delete legacy.aiAuditRecords;
    delete legacy.idsValidationRuns;
    delete legacy.pointCloudDatasets;

    const migrated = prepareProjectDocument(legacy);

    expect(migrated.schemaVersion).toBe(3);
    expect(migrated.aiAuditRecords).toEqual([]);
    expect(migrated.idsValidationRuns).toEqual([]);
    expect(migrated.pointCloudDatasets).toEqual([]);
    expect(migrated.visualization.activeCameraId).toBe("camera-default");
    expect(
      migrated.visualization.renderProfiles.map((profile) => profile.id),
    ).toEqual(["preview", "final"]);
    expect(validateProjectDocument(migrated)).toEqual([]);
  });

  it("normalizes legacy light intensity into deterministic physical defaults", () => {
    const project = createEmptyProject("Legacy lighting");
    (project.visualization.lights as unknown[]).push({
      id: "legacy-light",
      name: "Legacy point",
      kind: "point",
      position: [1, 2, 3],
      colorTemperature: 3200,
      intensity: 850,
      enabled: true,
    });

    const migrated = prepareProjectDocument(project);

    expect(migrated.visualization.lights[0]).toMatchObject({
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
    expect(validateProjectDocument(migrated)).toEqual([]);
  });

  it("rejects unknown or oversized packaged entourage instances", () => {
    const project = createEmptyProject("Invalid entourage");
    project.visualization.assetInstances.push({
      id: "asset-1",
      name: "Untrusted asset",
      assetId: "unknown-asset",
      position: [0, 0, 0],
      rotation: [0, 0, 0],
      scale: [21, 1, 1],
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
      ]),
    );
  });

  it("validates durable AI audit records", () => {
    const project = createEmptyProject("AI audit integrity");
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

    expect(validateProjectDocument(project)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: "/aiAuditRecords/0" }),
        expect.objectContaining({ path: "/aiAuditRecords/0/commandTypes" }),
        expect.objectContaining({ path: "/aiAuditRecords/0/affectedIds" }),
      ]),
    );
  });

  it("rejects malformed schema-v3 visualization settings", () => {
    const invalid = createEmptyProject(
      "Invalid visualization",
    ) as unknown as Record<string, unknown>;
    invalid.visualization = { cameras: "not-an-array" };

    expect(() => prepareProjectDocument(invalid)).toThrow(ProjectDocumentError);
  });

  it("rejects missing schema-v3 visualization settings", () => {
    const invalid = createEmptyProject(
      "Invalid visualization",
    ) as unknown as Record<string, unknown>;
    delete invalid.visualization;

    expect(() => prepareProjectDocument(invalid)).toThrow(ProjectDocumentError);
  });

  it("rejects missing schema-v3 collections instead of silently repairing them", () => {
    const invalid = createEmptyProject("Invalid") as unknown as Record<
      string,
      unknown
    >;
    delete invalid.walls;

    expect(() => prepareProjectDocument(invalid)).toThrow(ProjectDocumentError);
    try {
      prepareProjectDocument(invalid);
    } catch (error) {
      expect((error as ProjectDocumentError).issues).toContainEqual({
        path: "/walls",
        message: "Project collection walls is missing",
      });
    }
  });

  it("rejects missing current-schema solid geometry instead of migrating it", () => {
    const invalid = createEmptyProject("Invalid geometry");
    invalid.directSolids.push({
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
      levelId: invalid.activeLevelId,
    } as unknown as (typeof invalid.directSolids)[number]);

    expect(() => prepareProjectDocument(invalid)).toThrow(ProjectDocumentError);
    try {
      prepareProjectDocument(invalid);
    } catch (error) {
      expect((error as ProjectDocumentError).issues).toContainEqual({
        path: "/directSolids/0/geometry",
        message: "Current-schema direct solid geometry is required",
      });
    }
  });

  it("reports broken host, component, room-tag, and sheet references", () => {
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

  it("normalizes legacy schedule views with a deterministic project scope", () => {
    const project = createEmptyProject("Schedule migration");
    project.sheets[0].views[0] = {
      ...project.sheets[0].views[0],
      kind: "schedule",
      scheduleScope: undefined,
    };

    const normalized = prepareProjectDocument(project);

    expect(normalized.sheets[0].views[0].scheduleScope).toBe("project");
    expect(validateProjectDocument(normalized)).toEqual([]);
  });

  it("validates reusable BIM type and property-set references", () => {
    const project = createEmptyProject("BIM semantics");
    project.propertySets.push({
      id: "pset-fire",
      name: "Pset_WallCommon",
      properties: { FireRating: "REI60", LoadBearing: true },
    });
    project.bimTypes.push({
      id: "wall-type",
      name: "Layered wall",
      ifcClass: "IfcWallType",
      layers: [{ name: "Core", thickness: 0.2, material: "Concrete" }],
      propertySetIds: ["pset-fire"],
    });
    project.walls.push({
      id: "wall",
      name: "Typed wall",
      start: [0, 0, 0],
      end: [3, 0, 0],
      height: 3,
      thickness: 0.2,
      material: "concrete",
      levelId: project.activeLevelId,
      typeId: "wall-type",
      propertySetIds: ["pset-fire"],
    });

    expect(validateProjectDocument(project)).toEqual([]);
    project.walls[0].typeId = "missing-type";
    project.bimTypes[0].propertySetIds = ["missing-pset"];
    expect(validateProjectDocument(project)).toEqual(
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

  it("advances revisions monotonically even when the clock does not", () => {
    const project = createEmptyProject("Revision");
    project.updatedAt = "2026-01-01T00:00:00.000Z";
    const candidate = structuredClone(project);
    candidate.name = "Changed";

    const changed = finalizeProjectChange(
      project,
      candidate,
      () => Date.parse(project.updatedAt) - 1_000,
    );

    expect(changed.updatedAt).toBe("2026-01-01T00:00:00.001Z");
    expect(nextProjectRevision(changed.updatedAt, () => 0)).toBe(
      "2026-01-01T00:00:00.002Z",
    );
  });

  it("rejects tampered or stale direct-solid geometry identities", () => {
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

  it("rejects duplicate entity ids across authoritative collections", () => {
    const project = createEmptyProject("Duplicates");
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

    expect(validateProjectDocument(project)).toContainEqual({
      path: "/slabs/0/id",
      message: "Entity id is already used at /walls/0",
    });
  });
});
