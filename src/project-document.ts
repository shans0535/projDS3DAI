import {
  extrusionRecipe,
  hashGeometryRecipe,
  normalizeProject,
  type GeometryIdentity,
  type Project,
} from "./model";
import {
  resolveComponentBehavior,
  validateComponentBehavior,
} from "./component-behaviors";
import {
  COMPONENT_FORMULA_LIMITS,
  ComponentFormulaError,
  parseComponentFormula,
  resolveComponentInstance,
} from "./component-formulas";
import {
  MAX_POINT_CLOUD_COORDINATE,
  MAX_POINT_CLOUD_POINTS,
} from "./point-cloud";
import { MAX_TERRAIN_COORDINATE, MAX_TERRAIN_POINTS } from "./terrain";
import { ROAD_LIMITS, validateRoadCorridor } from "./road-corridor";
import { MAX_GEOREFERENCE_TEXT, validateGeoreference } from "./georeference";
import {
  ENTOURAGE_ASSET_IDS,
  MAX_ENTOURAGE_INSTANCES,
  MAX_ENTOURAGE_SCALE,
} from "./entourage-assets";

export type ProjectValidationIssue = {
  path: string;
  message: string;
};

export class ProjectDocumentError extends Error {
  readonly issues: ProjectValidationIssue[];

  constructor(issues: ProjectValidationIssue[]) {
    super(
      issues.length === 1
        ? issues[0].message
        : `Project document has ${issues.length} integrity errors`,
    );
    this.name = "ProjectDocumentError";
    this.issues = issues;
  }
}

const COLLECTIONS = [
  "levels",
  "walls",
  "slabs",
  "roofs",
  "openings",
  "rooms",
  "stairs",
  "grids",
  "columns",
  "beams",
  "directSolids",
  "componentDefinitions",
  "componentInstances",
  "dimensions",
  "annotations",
  "roomTags",
  "sectionCallouts",
  "sheets",
  "federatedModels",
  "coordinationIssues",
] as const;

const LEVEL_COLLECTIONS = [
  "walls",
  "slabs",
  "roofs",
  "openings",
  "rooms",
  "stairs",
  "grids",
  "columns",
  "beams",
  "directSolids",
  "componentInstances",
  "dimensions",
  "annotations",
  "roomTags",
  "sectionCallouts",
] as const;

const validRevision = (value: string) => {
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? timestamp : null;
};
const AI_AUDIT_COMMAND_TYPES = new Set([
  "create_wall",
  "place_opening",
  "create_slab",
  "create_roof",
  "create_direct_solid",
  "edit_direct_solid",
  "edit_component_solid",
  "set_material",
  "update_entity",
  "delete_entity",
  "move_entity",
]);

export function nextProjectRevision(
  previousRevision: string,
  clock: () => number = Date.now,
): string {
  const previous = validRevision(previousRevision) ?? 0;
  return new Date(Math.max(clock(), previous + 1)).toISOString();
}

export function validateProjectDocument(
  project: Project,
): ProjectValidationIssue[] {
  const issues: ProjectValidationIssue[] = [];
  const issue = (path: string, message: string) =>
    issues.push({ path, message });
  const uniqueIds = <T extends { id: string }>(
    items: T[],
    path: string,
  ): Set<string> => {
    const ids = new Set<string>();
    items.forEach((item, index) => {
      if (!item.id?.trim())
        issue(`${path}/${index}/id`, "Entity id is required");
      else if (ids.has(item.id))
        issue(`${path}/${index}/id`, `Duplicate id ${item.id}`);
      ids.add(item.id);
    });
    return ids;
  };

  if (project.schemaVersion !== 3)
    issue("/schemaVersion", "Unsupported project schema version");
  if (!project.id?.trim()) issue("/id", "Project id is required");
  if (!project.name?.trim()) issue("/name", "Project name is required");
  if (project.units !== "metric")
    issue("/units", "Project units must be metric");
  if (!validRevision(project.updatedAt))
    issue("/updatedAt", "Project revision must be an ISO date-time");
  if (!project.levels.length)
    issue("/levels", "Project must contain at least one level");

  if (project.site) {
    const location = project.site.location;
    if (
      !Number.isFinite(location.latitude) ||
      location.latitude < -90 ||
      location.latitude > 90
    )
      issue(
        "/site/location/latitude",
        "Site latitude must be between -90 and 90 degrees",
      );
    if (
      !Number.isFinite(location.longitude) ||
      location.longitude < -180 ||
      location.longitude > 180
    )
      issue(
        "/site/location/longitude",
        "Site longitude must be between -180 and 180 degrees",
      );
    if (!Number.isFinite(location.elevation))
      issue("/site/location/elevation", "Site elevation must be finite");
    if (
      !Number.isFinite(location.trueNorth) ||
      location.trueNorth < 0 ||
      location.trueNorth >= 360
    )
      issue(
        "/site/location/trueNorth",
        "True north must be in [0, 360) degrees",
      );
    if (!location.timeZone.trim())
      issue("/site/location/timeZone", "Site time zone is required");
    if (project.site.georeference) {
      validateGeoreference(project.site.georeference).forEach((message) =>
        issue("/site/georeference", message),
      );
      const importedAt = project.site.georeference.provenance.importedAt;
      if (importedAt !== undefined && !validRevision(importedAt))
        issue(
          "/site/georeference/provenance/importedAt",
          "Georeference import date must be an ISO date-time",
        );
      if (
        project.site.georeference.provenance.source.length >
        MAX_GEOREFERENCE_TEXT
      )
        issue(
          "/site/georeference/provenance/source",
          "Georeference source exceeds the string limit",
        );
    }
    if (
      project.site.analysisInstant !== undefined &&
      !validRevision(project.site.analysisInstant)
    )
      issue(
        "/site/analysisInstant",
        "Sun-study instant must be an ISO date-time",
      );
    if (project.site.climateSummary) {
      const climateValues = Object.entries(project.site.climateSummary)
        .filter(([, value]) => typeof value === "number")
        .map(([, value]) => value as number);
      if (
        !project.site.climateSummary.sourceName.trim() ||
        !project.site.climateSummary.locationName.trim()
      )
        issue("/site/climateSummary", "Climate summary provenance is required");
      if (climateValues.some((value) => !Number.isFinite(value)))
        issue("/site/climateSummary", "Climate summary values must be finite");
      if (project.site.climateSummary.recordCount <= 0)
        issue(
          "/site/climateSummary/recordCount",
          "Climate summary must contain weather records",
        );
    }
    uniqueIds(project.site.terrainPoints, "/site/terrainPoints");
    if (project.site.terrainPoints.length > MAX_TERRAIN_POINTS)
      issue(
        "/site/terrainPoints",
        `Terrain is limited to ${MAX_TERRAIN_POINTS} points`,
      );
    project.site.terrainPoints.forEach((point, index) => {
      if (!point.id.trim())
        issue(
          `/site/terrainPoints/${index}/id`,
          "Terrain point ID is required",
        );
      if (
        point.position.some(
          (value) =>
            !Number.isFinite(value) || Math.abs(value) > MAX_TERRAIN_COORDINATE,
        )
      )
        issue(
          `/site/terrainPoints/${index}/position`,
          `Terrain coordinates must be finite and within +/-${MAX_TERRAIN_COORDINATE}`,
        );
    });
  }

  const roads = project.roads ?? [];
  uniqueIds(roads, "/roads");
  if (roads.length > ROAD_LIMITS.alignments)
    issue("/roads", `Road corridors are limited to ${ROAD_LIMITS.alignments}`);
  roads.forEach((road, index) =>
    validateRoadCorridor(road).forEach((message) =>
      issue(`/roads/${index}`, message),
    ),
  );

  uniqueIds(project.federatedModels, "/federatedModels");
  project.federatedModels.forEach((reference, index) => {
    if (!reference.name.trim() || !reference.sourcePath.trim())
      issue(
        `/federatedModels/${index}`,
        "Federated model name and source path are required",
      );
    if (reference.format !== "ifc")
      issue(
        `/federatedModels/${index}/format`,
        "Only IFC federation references are supported",
      );
    if (
      [...reference.translation, reference.rotationY].some(
        (value) => !Number.isFinite(value),
      )
    )
      issue(
        `/federatedModels/${index}`,
        "Federated model transform must be finite",
      );
    if (!validRevision(reference.linkedAt))
      issue(
        `/federatedModels/${index}/linkedAt`,
        "Federated model link date must be an ISO date-time",
      );
    if (reference.reloadedAt && !validRevision(reference.reloadedAt))
      issue(
        `/federatedModels/${index}/reloadedAt`,
        "Federated model reload date must be an ISO date-time",
      );
    if (
      reference.sourceChecksum &&
      !/^[a-f0-9]{64}$/i.test(reference.sourceChecksum)
    )
      issue(
        `/federatedModels/${index}/sourceChecksum`,
        "Federated model checksum must be SHA-256",
      );
  });

  uniqueIds(project.aiAuditRecords, "/aiAuditRecords");
  uniqueIds(project.idsValidationRuns, "/idsValidationRuns");
  uniqueIds(project.pointCloudDatasets, "/pointCloudDatasets");
  project.pointCloudDatasets.forEach((dataset, index) => {
    const path = `/pointCloudDatasets/${index}`;
    if (!dataset.name.trim() || !dataset.sourceName.trim())
      issue(path, "Point-cloud name and source provenance are required");
    if (!["xyz", "csv", "ply", "las", "laz", "e57"].includes(dataset.format))
      issue(`${path}/format`, "Unsupported point-cloud format");
    if (typeof dataset.visible !== "boolean")
      issue(`${path}/visible`, "Point-cloud visibility must be boolean");
    if (
      dataset.coordinateReferenceSystem !== undefined &&
      !["EPSG:4326", "EPSG:3857"].includes(dataset.coordinateReferenceSystem)
    )
      issue(
        `${path}/coordinateReferenceSystem`,
        "Point-cloud CRS must be an explicitly supported EPSG:4326 or EPSG:3857 identifier",
      );
    if (
      dataset.reprojection &&
      (!dataset.coordinateReferenceSystem ||
        dataset.reprojection.targetCrs !== dataset.coordinateReferenceSystem ||
        !["EPSG:4326", "EPSG:3857"].includes(dataset.reprojection.sourceCrs) ||
        !["EPSG:4326", "EPSG:3857"].includes(dataset.reprojection.targetCrs) ||
        !dataset.reprojection.formula.trim())
    )
      issue(
        `${path}/reprojection`,
        "Point-cloud reprojection provenance is malformed or inconsistent with its CRS",
      );
    if (dataset.semanticClassification) {
      const semantic = dataset.semanticClassification;
      const indices = semantic.segments.flatMap(
        ({ pointIndices }) => pointIndices,
      );
      if (
        semantic.algorithm !== "deterministic-local-geometry-rules-v1" ||
        !/^pc-[a-f0-9]{8}$/.test(semantic.datasetRevision) ||
        !/^[a-f0-9]{64}$/.test(semantic.proposalHash) ||
        !validRevision(semantic.reviewedAt) ||
        !Number.isInteger(semantic.sampleCount) ||
        semantic.sampleCount < 1 ||
        semantic.sampleCount > 4096 ||
        semantic.segments.length < 1 ||
        semantic.segments.length > 256 ||
        new Set(semantic.segments.map(({ id }) => id)).size !==
          semantic.segments.length ||
        new Set(indices).size !== indices.length ||
        indices.length !== semantic.sampleCount ||
        semantic.segments.some(
          (segment) =>
            !/^pc-segment-[a-f0-9]{20}$/.test(segment.id) ||
            ![
              "ground-candidate",
              "vertical-candidate",
              "elevated-candidate",
            ].includes(segment.classification) ||
            !Number.isFinite(segment.confidence) ||
            segment.confidence < 0 ||
            segment.confidence > 1 ||
            segment.pointIndices.some(
              (pointIndex) =>
                !Number.isInteger(pointIndex) ||
                pointIndex < 0 ||
                pointIndex >= dataset.pointCount,
            ),
        ) ||
        semantic.qualification !== "reviewed-proposal-not-certified"
      )
        issue(
          `${path}/semanticClassification`,
          "Point-cloud semantic review provenance is malformed",
        );
    }
    if (dataset.binaryAdapterProvenance) {
      const provenance = dataset.binaryAdapterProvenance;
      if (
        provenance.protocol !== "formai.binary-point-cloud/1" ||
        !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(provenance.providerId) ||
        !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(
          provenance.providerVersion,
        ) ||
        !provenance.license.trim() ||
        !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(provenance.jobId) ||
        ![
          provenance.requestSha256,
          provenance.sourceSha256,
          provenance.outputSha256,
        ].every((value) => /^[a-f0-9]{64}$/.test(value)) ||
        !validRevision(provenance.completedAt) ||
        provenance.diagnostics.length > 32 ||
        provenance.diagnostics.some(
          (value) => typeof value !== "string" || value.length > 512,
        )
      )
        issue(
          `${path}/binaryAdapterProvenance`,
          "Binary point-cloud adapter provenance is malformed",
        );
    }
    if (
      !Array.isArray(dataset.translation) ||
      dataset.translation.length !== 3 ||
      dataset.translation.some(
        (value) =>
          !Number.isFinite(value) ||
          Math.abs(value) > MAX_POINT_CLOUD_COORDINATE,
      )
    )
      issue(
        `${path}/translation`,
        "Point-cloud translation must be a finite Vec3 within coordinate limits",
      );
    if (dataset.registration) {
      const registration = dataset.registration;
      if (
        ![
          "control-points-rigid",
          "control-points-uniform-scale",
          "automatic-icp-rigid",
        ].includes(registration.method)
      )
        issue(
          `${path}/registration/method`,
          "Unsupported point-cloud registration method",
        );
      const maxRegistrationPoints =
        registration.method === "automatic-icp-rigid" ? 4096 : 100;
      if (
        registration.translation.some(
          (value) =>
            !Number.isFinite(value) ||
            Math.abs(value) > MAX_POINT_CLOUD_COORDINATE,
        ) ||
        !Number.isFinite(registration.rotationY) ||
        registration.rotationY < -180 ||
        registration.rotationY > 180 ||
        !Number.isFinite(registration.scale) ||
        registration.scale <= 0 ||
        registration.scale > 100 ||
        !Number.isInteger(registration.controlPointCount) ||
        registration.controlPointCount < 2 ||
        registration.controlPointCount > maxRegistrationPoints ||
        !Number.isFinite(registration.rmsResidual) ||
        registration.rmsResidual < 0 ||
        !Number.isFinite(registration.confidence) ||
        registration.confidence < 0 ||
        registration.confidence > 1 ||
        !registration.source.trim() ||
        registration.source.length > MAX_GEOREFERENCE_TEXT
      )
        issue(
          `${path}/registration`,
          "Point-cloud registration is malformed or outside supported limits",
        );
      if (
        ["control-points-rigid", "automatic-icp-rigid"].includes(
          registration.method,
        ) &&
        registration.scale !== 1
      )
        issue(
          `${path}/registration/scale`,
          "Rigid point-cloud registration must use scale 1",
        );
      if (registration.method === "automatic-icp-rigid") {
        const provenance = registration.automaticProvenance;
        if (
          !provenance ||
          provenance.algorithm !== "deterministic-point-to-point-icp-v1" ||
          !provenance.sourceDatasetId.trim() ||
          !provenance.targetDatasetId.trim() ||
          !/^pc-[a-f0-9]{8}$/.test(provenance.sourceRevision) ||
          !/^pc-[a-f0-9]{8}$/.test(provenance.targetRevision) ||
          !Number.isInteger(provenance.sampledSourcePointCount) ||
          provenance.sampledSourcePointCount < 3 ||
          provenance.sampledSourcePointCount > 4096 ||
          !Number.isInteger(provenance.sampledTargetPointCount) ||
          provenance.sampledTargetPointCount < 3 ||
          provenance.sampledTargetPointCount > 4096 ||
          !Number.isFinite(provenance.inlierRatio) ||
          provenance.inlierRatio < 0 ||
          provenance.inlierRatio > 1 ||
          !Number.isInteger(provenance.iterations) ||
          provenance.iterations < 1 ||
          provenance.iterations > 100 ||
          !Array.isArray(provenance.rmsHistory) ||
          provenance.rmsHistory.length !== provenance.iterations ||
          provenance.rmsHistory.some(
            (value) => !Number.isFinite(value) || value < 0,
          )
        )
          issue(
            `${path}/registration/automaticProvenance`,
            "Automatic ICP provenance is malformed or outside supported limits",
          );
      }
      if (
        dataset.translation.some(
          (value, axis) => value !== registration.translation[axis],
        )
      )
        issue(
          `${path}/translation`,
          "Point-cloud translation must match its registration transform",
        );
    }
    if (!validRevision(dataset.importedAt))
      issue(
        `${path}/importedAt`,
        "Point-cloud import date must be an ISO date-time",
      );
    if (
      !Number.isInteger(dataset.pointCount) ||
      dataset.pointCount <= 0 ||
      dataset.pointCount > MAX_POINT_CLOUD_POINTS
    )
      issue(
        `${path}/pointCount`,
        `Point-cloud count must be between 1 and ${MAX_POINT_CLOUD_POINTS}`,
      );
    if (dataset.positions.length !== dataset.pointCount * 3)
      issue(
        `${path}/positions`,
        "Point-cloud coordinate count does not match point count",
      );
    if (
      dataset.positions.some(
        (value) =>
          !Number.isFinite(value) ||
          Math.abs(value) > MAX_POINT_CLOUD_COORDINATE,
      )
    )
      issue(
        `${path}/positions`,
        "Point-cloud coordinates must be finite and within bounds",
      );
    const bounds = [...dataset.bounds.minimum, ...dataset.bounds.maximum];
    if (
      bounds.some(
        (value) =>
          !Number.isFinite(value) ||
          Math.abs(value) > MAX_POINT_CLOUD_COORDINATE,
      )
    )
      issue(
        `${path}/bounds`,
        "Point-cloud bounds must be finite and within limits",
      );
    if (
      dataset.positions.length === dataset.pointCount * 3 &&
      dataset.positions.length > 0
    ) {
      for (let axis = 0; axis < 3; axis += 1) {
        let minimum = dataset.positions[axis];
        let maximum = dataset.positions[axis];
        for (
          let offset = axis + 3;
          offset < dataset.positions.length;
          offset += 3
        ) {
          minimum = Math.min(minimum, dataset.positions[offset]);
          maximum = Math.max(maximum, dataset.positions[offset]);
        }
        if (
          dataset.bounds.minimum[axis] !== minimum ||
          dataset.bounds.maximum[axis] !== maximum
        )
          issue(
            `${path}/bounds`,
            "Point-cloud bounds must exactly match its coordinates",
          );
      }
    }
  });
  project.idsValidationRuns.forEach((run, index) => {
    if (run.schemaVersion !== 1 || run.format !== "ids-validation-results")
      issue(
        `/idsValidationRuns/${index}`,
        "Unsupported IDS validation-result format",
      );
    if (run.projectId !== project.id)
      issue(
        `/idsValidationRuns/${index}/projectId`,
        "IDS validation result belongs to another project",
      );
    if (!validRevision(run.modelRevision) || !validRevision(run.importedAt))
      issue(
        `/idsValidationRuns/${index}`,
        "IDS validation-result dates must be ISO date-times",
      );
    if (!run.idsTitle.trim() || !run.validator.trim() || !run.sourceName.trim())
      issue(
        `/idsValidationRuns/${index}`,
        "IDS validation-result provenance is required",
      );
    uniqueIds(run.specifications, `/idsValidationRuns/${index}/specifications`);
    const counts = run.specifications.reduce(
      (value, result) => ({
        ...value,
        [result.status]: value[result.status] + 1,
      }),
      { passed: 0, failed: 0, "not-evaluated": 0 },
    );
    if (
      counts.passed !== run.passed ||
      counts.failed !== run.failed ||
      counts["not-evaluated"] !== run.notEvaluated
    )
      issue(
        `/idsValidationRuns/${index}`,
        "IDS validation-result totals are inconsistent",
      );
    run.specifications.forEach((result, resultIndex) => {
      if (
        !result.name.trim() ||
        !["passed", "failed", "not-evaluated"].includes(result.status)
      )
        issue(
          `/idsValidationRuns/${index}/specifications/${resultIndex}`,
          "IDS specification result is malformed",
        );
    });
  });

  project.aiAuditRecords.forEach((record, index) => {
    if (!record.label.trim())
      issue(`/aiAuditRecords/${index}/label`, "AI audit label is required");
    if (
      !validRevision(record.appliedAt) ||
      !validRevision(record.baseRevision) ||
      !validRevision(record.resultingRevision)
    )
      issue(
        `/aiAuditRecords/${index}`,
        "AI audit revisions and date must be ISO date-times",
      );
    if (record.source !== "ai")
      issue(`/aiAuditRecords/${index}/source`, "AI audit source must be ai");
    if (!record.commandTypes.length)
      issue(
        `/aiAuditRecords/${index}/commandTypes`,
        "AI audit record must contain commands",
      );
    else if (
      record.commandTypes.some((type) => !AI_AUDIT_COMMAND_TYPES.has(type))
    )
      issue(
        `/aiAuditRecords/${index}/commandTypes`,
        "AI audit record contains an unsupported command type",
      );
    if (record.affectedIds.some((id) => !id.trim()))
      issue(
        `/aiAuditRecords/${index}/affectedIds`,
        "AI audit affected ids must not be empty",
      );
    record.imageProvenance?.forEach((image, imageIndex) => {
      if (
        !["screenshot", "render", "reference"].includes(image.purpose) ||
        image.mediaType !== "image/png" ||
        !/^[a-f0-9]{64}$/.test(image.sha256) ||
        image.width < 1 ||
        image.width > 4096 ||
        image.height < 1 ||
        image.height > 4096 ||
        image.width * image.height > 12_000_000 ||
        image.bytes < 1 ||
        image.bytes > 6 * 1024 * 1024 ||
        image.projectRevision !== record.baseRevision
      )
        issue(
          `/aiAuditRecords/${index}/imageProvenance/${imageIndex}`,
          "AI image provenance is malformed or not bound to the base revision",
        );
    });
  });

  uniqueIds(project.coordinationIssues, "/coordinationIssues");
  project.coordinationIssues.forEach((coordinationIssue, index) => {
    if (
      !coordinationIssue.title.trim() ||
      !coordinationIssue.description.trim()
    )
      issue(
        `/coordinationIssues/${index}`,
        "Coordination issue title and description are required",
      );
    if (
      !validRevision(coordinationIssue.createdAt) ||
      !validRevision(coordinationIssue.updatedAt)
    )
      issue(
        `/coordinationIssues/${index}`,
        "Coordination issue dates must be ISO date-times",
      );
    if (
      !Number.isInteger(coordinationIssue.revision) ||
      (coordinationIssue.revision ?? -1) < 0
    )
      issue(
        `/coordinationIssues/${index}/revision`,
        "Coordination issue revision must be a non-negative integer",
      );
    uniqueIds(
      coordinationIssue.comments,
      `/coordinationIssues/${index}/comments`,
    );
    const viewpoint = coordinationIssue.viewpoint;
    if (viewpoint) {
      const values = [
        ...viewpoint.position,
        ...viewpoint.target,
        viewpoint.fieldOfView,
        ...(viewpoint.upVector ?? []),
      ];
      if (values.some((value) => !Number.isFinite(value)))
        issue(
          `/coordinationIssues/${index}/viewpoint`,
          "Issue viewpoint values must be finite",
        );
      if (
        viewpoint.projection === "orthogonal" &&
        (!Number.isFinite(viewpoint.viewToWorldScale) ||
          viewpoint.viewToWorldScale! <= 0)
      )
        issue(
          `/coordinationIssues/${index}/viewpoint/viewToWorldScale`,
          "Orthogonal issue viewpoint scale must be positive and finite",
        );
    }
    const components = coordinationIssue.components;
    if (
      components &&
      (components.selection.some((id) => !id.trim()) ||
        components.visibility?.exceptions.some((id) => !id.trim()) ||
        components.coloring.some(
          (group) =>
            !/^[0-9A-F]{6}([0-9A-F]{2})?$/i.test(group.color) ||
            group.components.some((id) => !id.trim()),
        ))
    )
      issue(
        `/coordinationIssues/${index}/components`,
        "Issue BCF component state is invalid",
      );
    const snapshot = coordinationIssue.snapshot;
    if (
      snapshot &&
      (!["image/png", "image/jpeg"].includes(snapshot.mimeType) ||
        !/^[A-Za-z0-9+/]*={0,2}$/.test(snapshot.data))
    )
      issue(
        `/coordinationIssues/${index}/snapshot`,
        "Issue snapshot must be a PNG/JPEG base64 payload",
      );
    const events = coordinationIssue.events ?? [];
    uniqueIds(events, `/coordinationIssues/${index}/events`);
    let previousRevision = 0;
    events.forEach((event, eventIndex) => {
      const path = `/coordinationIssues/${index}/events/${eventIndex}`;
      if (event.issueId !== coordinationIssue.id)
        issue(`${path}/issueId`, "Event must reference its owning issue");
      if (event.revision !== previousRevision + 1)
        issue(
          `${path}/revision`,
          "Event revisions must be contiguous and append-only",
        );
      if (!validRevision(event.createdAt))
        issue(`${path}/createdAt`, "Event date must be an ISO date-time");
      if (!event.actor.trim() || event.actor.length > 160)
        issue(`${path}/actor`, "Event actor is required and must be bounded");
      if (
        event.type !== "status-transition" ||
        !["open", "in-progress", "resolved", "closed"].includes(
          event.fromStatus,
        ) ||
        !["open", "in-progress", "resolved", "closed"].includes(event.toStatus)
      )
        issue(path, "Event transition metadata is invalid");
      if (!["author", "coordinator", "reviewer"].includes(event.role))
        issue(`${path}/role`, "Event role is invalid");
      previousRevision = event.revision;
    });
    if ((coordinationIssue.revision ?? -1) !== previousRevision)
      issue(
        `/coordinationIssues/${index}/revision`,
        "Issue revision must match its event history",
      );
  });

  const skpScene = project.skpScene;
  if (skpScene) {
    if (skpScene.version !== 1)
      issue("/skpScene/version", "Unsupported SKP scene semantics version");
    const tagIds = uniqueIds(skpScene.tags, "/skpScene/tags");
    const definitionIds = uniqueIds(
      skpScene.definitions,
      "/skpScene/definitions",
    );
    const styleIds = uniqueIds(skpScene.styles, "/skpScene/styles");
    const sectionIds = uniqueIds(
      skpScene.sectionPlanes,
      "/skpScene/sectionPlanes",
    );
    const mappingIds = uniqueIds(
      skpScene.materialMappings,
      "/skpScene/materialMappings",
    );
    uniqueIds(skpScene.pages, "/skpScene/pages");
    skpScene.pages.forEach((page, index) => {
      page.visibleTagIds.forEach((id) => {
        if (!tagIds.has(id))
          issue(
            `/skpScene/pages/${index}/visibleTagIds`,
            `Unknown SKP tag ${id}`,
          );
      });
      page.activeSectionPlaneIds.forEach((id) => {
        if (!sectionIds.has(id))
          issue(
            `/skpScene/pages/${index}/activeSectionPlaneIds`,
            `Unknown SKP section plane ${id}`,
          );
      });
      if (page.styleId && !styleIds.has(page.styleId))
        issue(
          `/skpScene/pages/${index}/styleId`,
          `Unknown SKP style ${page.styleId}`,
        );
    });
    skpScene.sectionPlanes.forEach((plane, index) => {
      if (
        ![...plane.normal, plane.offset].every(Number.isFinite) ||
        Math.hypot(...plane.normal) < 0.000001
      )
        issue(
          `/skpScene/sectionPlanes/${index}`,
          "SKP section plane must be finite and non-zero",
        );
    });
    const nodeIds = new Set<string>();
    const visit = (
      node: NonNullable<Project["skpScene"]>["roots"][number],
      path: string,
      depth: number,
    ) => {
      if (depth > 32) issue(path, "SKP node nesting exceeds 32 levels");
      if (!node.id?.trim() || nodeIds.has(node.id))
        issue(`${path}/id`, "SKP node id is missing or duplicate");
      nodeIds.add(node.id);
      if (node.tagId && !tagIds.has(node.tagId))
        issue(`${path}/tagId`, `Unknown SKP tag ${node.tagId}`);
      if (node.definitionId && !definitionIds.has(node.definitionId))
        issue(
          `${path}/definitionId`,
          `Unknown SKP definition ${node.definitionId}`,
        );
      if (node.materialMappingId && !mappingIds.has(node.materialMappingId))
        issue(
          `${path}/materialMappingId`,
          `Unknown SKP material mapping ${node.materialMappingId}`,
        );
      if (
        !Array.isArray(node.transform) ||
        node.transform.length !== 16 ||
        node.transform.some((value) => !Number.isFinite(value))
      )
        issue(
          `${path}/transform`,
          "SKP node transform must contain 16 finite values",
        );
      node.children.forEach((child, index) =>
        visit(child, `${path}/children/${index}`, depth + 1),
      );
    };
    skpScene.roots.forEach((node, index) =>
      visit(node, `/skpScene/roots/${index}`, 1),
    );
  }

  const visualization = project.visualization;
  const cameraIds = uniqueIds(visualization.cameras, "/visualization/cameras");
  if (!visualization.cameras.length)
    issue(
      "/visualization/cameras",
      "At least one visualization camera is required",
    );
  if (!cameraIds.has(visualization.activeCameraId))
    issue(
      "/visualization/activeCameraId",
      "Active visualization camera does not exist",
    );
  visualization.cameras.forEach((camera, index) => {
    const values = [...camera.position, ...camera.target, camera.fieldOfView];
    if (values.some((value) => !Number.isFinite(value)))
      issue(`/visualization/cameras/${index}`, "Camera values must be finite");
    if (camera.fieldOfView < 5 || camera.fieldOfView > 150)
      issue(
        `/visualization/cameras/${index}/fieldOfView`,
        "Camera field of view is outside the supported range",
      );
    if (
      Math.hypot(
        camera.position[0] - camera.target[0],
        camera.position[1] - camera.target[1],
        camera.position[2] - camera.target[2],
      ) < 0.001
    )
      issue(
        `/visualization/cameras/${index}`,
        "Camera position and target must differ",
      );
  });
  const environmentValues = [
    visualization.environment.rotation,
    visualization.environment.intensity,
    ...visualization.environment.sunDirection,
    visualization.environment.sunIntensity,
    visualization.environment.skyIntensity,
    visualization.environment.exposure,
  ];
  if (environmentValues.some((value) => !Number.isFinite(value)))
    issue("/visualization/environment", "Environment values must be finite");
  if (!visualization.environment.environmentAssetId?.trim())
    issue(
      "/visualization/environment/environmentAssetId",
      "Environment asset id is required",
    );
  if (
    visualization.environment.intensity < 0 ||
    visualization.environment.intensity > 100
  )
    issue(
      "/visualization/environment/intensity",
      "Environment intensity is outside the supported range",
    );
  if (
    visualization.environment.exposure < -20 ||
    visualization.environment.exposure > 20
  )
    issue(
      "/visualization/environment/exposure",
      "Exposure is outside the supported range",
    );
  if (Math.hypot(...visualization.environment.sunDirection) < 0.001)
    issue(
      "/visualization/environment/sunDirection",
      "Sun direction must be non-zero",
    );
  const profileIds = uniqueIds(
    visualization.renderProfiles,
    "/visualization/renderProfiles",
  );
  if (!profileIds.has(visualization.activeRenderProfileId))
    issue(
      "/visualization/activeRenderProfileId",
      "Active render profile does not exist",
    );
  visualization.renderProfiles.forEach((profile, index) => {
    if (
      !(profile.width >= 320 && profile.width <= 8192) ||
      !(profile.height >= 240 && profile.height <= 8192)
    )
      issue(
        `/visualization/renderProfiles/${index}`,
        "Render dimensions are outside the supported range",
      );
    if (
      !Number.isSafeInteger(profile.sampleLimit) ||
      profile.sampleLimit < 1 ||
      profile.sampleLimit > 8192
    )
      issue(
        `/visualization/renderProfiles/${index}/sampleLimit`,
        "Render sample limit is outside the supported range",
      );
    if (
      !Number.isSafeInteger(profile.maxPathDepth) ||
      profile.maxPathDepth < 1 ||
      profile.maxPathDepth > 64
    )
      issue(
        `/visualization/renderProfiles/${index}/maxPathDepth`,
        "Render path depth is outside the supported range",
      );
    if (
      !Number.isSafeInteger(profile.progressiveIntervalMs) ||
      profile.progressiveIntervalMs < 100 ||
      profile.progressiveIntervalMs > 60_000
    )
      issue(
        `/visualization/renderProfiles/${index}/progressiveIntervalMs`,
        "Progressive interval is outside the supported range",
      );
  });
  const materialSources = new Set<string>();
  visualization.materialBindings.forEach((binding, index) => {
    if (!binding.sourceMaterial?.trim() || !binding.visualMaterialId?.trim())
      issue(
        `/visualization/materialBindings/${index}`,
        "Material bindings require source and visual material ids",
      );
    if (materialSources.has(binding.sourceMaterial))
      issue(
        `/visualization/materialBindings/${index}/sourceMaterial`,
        `Duplicate source material ${binding.sourceMaterial}`,
      );
    materialSources.add(binding.sourceMaterial);
  });
  uniqueIds(visualization.lights, "/visualization/lights");
  visualization.lights.forEach((light, index) => {
    const path = `/visualization/lights/${index}`;
    if (!["point", "spot", "area"].includes(light.kind))
      issue(`${path}/kind`, "Unsupported physical-light kind");
    if (
      [
        ...light.position,
        ...light.target,
        light.colorTemperature,
        light.luminousPower,
        light.efficacy,
        light.coneAngle,
        light.coneBlend,
        light.width,
        light.height,
      ].some((value) => !Number.isFinite(value))
    )
      issue(path, "Light values must be finite");
    if (light.colorTemperature < 1_000 || light.colorTemperature > 20_000)
      issue(
        `${path}/colorTemperature`,
        "Light color temperature is outside the supported range",
      );
    if (light.luminousPower < 0 || light.luminousPower > 10_000_000)
      issue(
        `${path}/luminousPower`,
        "Light luminous power is outside the supported range",
      );
    if (light.efficacy < 1 || light.efficacy > 500)
      issue(
        `${path}/efficacy`,
        "Light efficacy is outside the supported range",
      );
    if (light.coneAngle <= 0 || light.coneAngle > Math.PI)
      issue(
        `${path}/coneAngle`,
        "Light cone angle is outside the supported range",
      );
    if (light.coneBlend < 0 || light.coneBlend > 1)
      issue(
        `${path}/coneBlend`,
        "Light cone blend is outside the supported range",
      );
    if (
      light.width <= 0 ||
      light.width > 100 ||
      light.height <= 0 ||
      light.height > 100
    )
      issue(
        `${path}/size`,
        "Light area dimensions are outside the supported range",
      );
    if (
      light.kind !== "point" &&
      Math.hypot(
        light.position[0] - light.target[0],
        light.position[1] - light.target[1],
        light.position[2] - light.target[2],
      ) < 0.001
    )
      issue(path, "Directed-light position and target must differ");
    if (light.fixtureId !== undefined && !light.fixtureId.trim())
      issue(`${path}/fixtureId`, "Light fixture id must not be empty");
    if (light.iesAssetId !== undefined && !light.iesAssetId.trim())
      issue(`${path}/iesAssetId`, "Light IES asset id must not be empty");
  });
  uniqueIds(visualization.assetInstances, "/visualization/assetInstances");
  if (visualization.assetInstances.length > MAX_ENTOURAGE_INSTANCES)
    issue(
      "/visualization/assetInstances",
      "Visualization asset instances exceed the supported limit",
    );
  visualization.assetInstances.forEach((asset, index) => {
    if (!asset.assetId?.trim())
      issue(
        `/visualization/assetInstances/${index}/assetId`,
        "Asset id is required",
      );
    else if (!ENTOURAGE_ASSET_IDS.has(asset.assetId))
      issue(
        `/visualization/assetInstances/${index}/assetId`,
        `Unknown packaged entourage asset ${asset.assetId}`,
      );
    if (
      [...asset.position, ...asset.rotation, ...asset.scale].some(
        (value) => !Number.isFinite(value),
      ) ||
      asset.scale.some((value) => value <= 0 || value > MAX_ENTOURAGE_SCALE) ||
      asset.position.some((value) => Math.abs(value) > 1_000_000) ||
      asset.rotation.some((value) => Math.abs(value) > Math.PI * 2)
    )
      issue(
        `/visualization/assetInstances/${index}`,
        "Asset transform must be finite with positive scale",
      );
  });

  const levelIds = uniqueIds(project.levels, "/levels");
  if (!levelIds.has(project.activeLevelId))
    issue("/activeLevelId", "Active level does not exist");
  if (project.level.id !== project.activeLevelId)
    issue("/level/id", "Legacy level alias must match the active level");

  const propertySetIds = uniqueIds(project.propertySets, "/propertySets");
  const typeIds = uniqueIds(project.bimTypes, "/bimTypes");
  project.propertySets.forEach((propertySet, index) => {
    if (!propertySet.name?.trim())
      issue(`/propertySets/${index}/name`, "Property-set name is required");
    if (
      !propertySet.properties ||
      typeof propertySet.properties !== "object" ||
      Array.isArray(propertySet.properties)
    )
      issue(
        `/propertySets/${index}/properties`,
        "Property-set properties must be an object",
      );
  });
  project.bimTypes.forEach((type, index) => {
    if (!type.name?.trim())
      issue(`/bimTypes/${index}/name`, "BIM type name is required");
    type.propertySetIds.forEach((propertySetId, propertyIndex) => {
      if (!propertySetIds.has(propertySetId))
        issue(
          `/bimTypes/${index}/propertySetIds/${propertyIndex}`,
          "Referenced property set does not exist",
        );
    });
    type.layers.forEach((layer, layerIndex) => {
      if (
        !layer.name?.trim() ||
        !layer.material?.trim() ||
        layer.thickness <= 0
      )
        issue(
          `/bimTypes/${index}/layers/${layerIndex}`,
          "BIM layers require a name, material, and positive thickness",
        );
    });
  });

  const globalIds = new Map<string, string>();
  for (const key of LEVEL_COLLECTIONS) {
    const items = project[key] as Array<{ id: string; levelId: string }>;
    uniqueIds(items, `/${key}`);
    items.forEach((item, index) => {
      if (!levelIds.has(item.levelId))
        issue(`/${key}/${index}/levelId`, "Referenced level does not exist");
      const previousPath = globalIds.get(item.id);
      if (previousPath)
        issue(
          `/${key}/${index}/id`,
          `Entity id is already used at ${previousPath}`,
        );
      else globalIds.set(item.id, `/${key}/${index}`);
    });
  }

  const validateGeometry = (
    geometry: GeometryIdentity,
    path: string,
    expectedBodyId: string,
    extrusion?: {
      profile: Project["directSolids"][number]["profile"];
      holes: Project["directSolids"][number]["holes"];
      height: number;
    },
  ) => {
    if (geometry.bodyId !== expectedBodyId)
      issue(`${path}/bodyId`, "Geometry body id must match its owning solid");
    if (!Number.isSafeInteger(geometry.revision) || geometry.revision < 1)
      issue(`${path}/revision`, "Geometry revision must be a positive integer");
    try {
      if (geometry.recipeHash !== hashGeometryRecipe(geometry.recipe))
        issue(
          `${path}/recipeHash`,
          "Geometry recipe hash does not match its recipe",
        );
    } catch (error) {
      issue(
        `${path}/recipe`,
        error instanceof Error ? error.message : "Geometry recipe is invalid",
      );
    }
    if (
      extrusion &&
      geometry.recipe.kind === "extrusion" &&
      geometry.recipeHash !==
        hashGeometryRecipe(
          extrusionRecipe(extrusion.profile, extrusion.holes, extrusion.height),
        )
    )
      issue(
        path,
        "Stored direct-solid dimensions do not match the extrusion recipe",
      );
  };

  project.directSolids.forEach((solid, index) =>
    validateGeometry(
      solid.geometry,
      `/directSolids/${index}/geometry`,
      solid.id,
      solid,
    ),
  );
  project.componentDefinitions.forEach((definition, definitionIndex) => {
    const definitionPath = `/componentDefinitions/${definitionIndex}`;
    uniqueIds(definition.solids, `${definitionPath}/solids`);
    try {
      validateComponentBehavior(definition.behavior);
    } catch (error) {
      issue(`${definitionPath}/behavior`, (error as Error).message);
    }
    const parameters = definition.parameters ?? {};
    if (
      !parameters ||
      typeof parameters !== "object" ||
      Array.isArray(parameters)
    )
      issue(
        `${definitionPath}/parameters`,
        "Component parameters must be an object",
      );
    else {
      const names = Object.keys(parameters);
      if (names.length > COMPONENT_FORMULA_LIMITS.parameters)
        issue(
          `${definitionPath}/parameters`,
          `Components are limited to ${COMPONENT_FORMULA_LIMITS.parameters} parameters`,
        );
      names.forEach((name) => {
        const parameter = parameters[name];
        const path = `${definitionPath}/parameters/${name}`;
        if (
          !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) ||
          ["min", "max", "clamp"].includes(name)
        )
          issue(path, "Parameter name must be a non-reserved identifier");
        if (
          !parameter ||
          typeof parameter !== "object" ||
          !Number.isFinite(parameter.default)
        ) {
          issue(path, "Parameter default must be finite");
          return;
        }
        if (parameter.min !== undefined && !Number.isFinite(parameter.min))
          issue(`${path}/min`, "Parameter minimum must be finite");
        if (parameter.max !== undefined && !Number.isFinite(parameter.max))
          issue(`${path}/max`, "Parameter maximum must be finite");
        if (
          Number.isFinite(parameter.min) &&
          Number.isFinite(parameter.max) &&
          parameter.min! > parameter.max!
        )
          issue(path, "Parameter minimum must not exceed maximum");
        if (
          parameter.unit !== undefined &&
          (typeof parameter.unit !== "string" ||
            !parameter.unit.trim() ||
            parameter.unit.length > 32)
        )
          issue(
            `${path}/unit`,
            "Parameter unit must be a non-empty string of at most 32 characters",
          );
        if (parameter.formula !== undefined)
          try {
            parseComponentFormula(parameter.formula);
          } catch (error) {
            issue(`${path}/formula`, (error as Error).message);
          }
      });
    }
    definition.solids.forEach((solid, solidIndex) => {
      validateGeometry(
        solid.geometry,
        `${definitionPath}/solids/${solidIndex}/geometry`,
        solid.id,
        solid,
      );
      if (solid.heightFormula !== undefined)
        try {
          parseComponentFormula(solid.heightFormula);
        } catch (error) {
          issue(
            `${definitionPath}/solids/${solidIndex}/heightFormula`,
            (error as Error).message,
          );
        }
    });
    try {
      resolveComponentInstance(definition, {
        id: "validation-instance",
        name: "Validation instance",
        definitionId: definition.id,
        position: [0, 0, 0],
        rotation: 0,
        scale: [1, 1, 1],
        levelId: "validation-level",
      });
    } catch (error) {
      issue(
        `${definitionPath}/parameters`,
        error instanceof ComponentFormulaError
          ? error.message
          : "Invalid component formula values",
      );
    }
  });

  const bimAssignable = [
    ...project.walls.map((entity) => ({ entity, expected: "IfcWallType" })),
    ...project.slabs.map((entity) => ({ entity, expected: "IfcSlabType" })),
    ...project.roofs.map((entity) => ({ entity, expected: "IfcRoofType" })),
    ...project.openings.map((entity) => ({
      entity,
      expected: entity.type === "door" ? "IfcDoorType" : "IfcWindowType",
    })),
    ...project.stairs.map((entity) => ({ entity, expected: "IfcStairType" })),
    ...project.columns.map((entity) => ({ entity, expected: "IfcColumnType" })),
    ...project.beams.map((entity) => ({ entity, expected: "IfcBeamType" })),
  ];
  bimAssignable.forEach(({ entity, expected }) => {
    const assignedType = project.bimTypes.find(
      (type) => type.id === entity.typeId,
    );
    if (entity.typeId && !typeIds.has(entity.typeId))
      issue(
        `/entities/${entity.id}/typeId`,
        "Referenced BIM type does not exist",
      );
    else if (assignedType && assignedType.ifcClass !== expected)
      issue(
        `/entities/${entity.id}/typeId`,
        `BIM type must use ${expected} for this entity`,
      );
    (entity.propertySetIds ?? []).forEach((propertySetId) => {
      if (!propertySetIds.has(propertySetId))
        issue(
          `/entities/${entity.id}/propertySetIds`,
          "Referenced property set does not exist",
        );
    });
  });

  const wallIds = new Set(project.walls.map((wall) => wall.id));
  project.openings.forEach((opening, index) => {
    const wall = project.walls.find(
      (candidate) => candidate.id === opening.hostWallId,
    );
    if (!wallIds.has(opening.hostWallId))
      issue(`/openings/${index}/hostWallId`, "Host wall does not exist");
    else if (wall?.levelId !== opening.levelId)
      issue(
        `/openings/${index}/levelId`,
        "Opening and host wall levels differ",
      );
  });

  project.stairs.forEach((stair, index) => {
    if (!levelIds.has(stair.targetLevelId))
      issue(`/stairs/${index}/targetLevelId`, "Target level does not exist");
  });

  const definitionIds = uniqueIds(
    project.componentDefinitions,
    "/componentDefinitions",
  );
  project.componentInstances.forEach((instance, index) => {
    const path = `/componentInstances/${index}`;
    const definition = project.componentDefinitions.find(
      (item) => item.id === instance.definitionId,
    );
    if (!definitionIds.has(instance.definitionId))
      issue(`${path}/definitionId`, "Component definition does not exist");
    if (
      instance.parameterOverrides !== undefined &&
      (!instance.parameterOverrides ||
        typeof instance.parameterOverrides !== "object" ||
        Array.isArray(instance.parameterOverrides))
    )
      issue(
        `${path}/parameterOverrides`,
        "Parameter overrides must be an object",
      );
    else
      Object.entries(instance.parameterOverrides ?? {}).forEach(
        ([name, value]) => {
          if (!Number.isFinite(value))
            issue(
              `${path}/parameterOverrides/${name}`,
              "Parameter override must be finite",
            );
        },
      );
    const formulas = instance.formulas;
    if (formulas !== undefined) {
      if (!formulas || typeof formulas !== "object" || Array.isArray(formulas))
        issue(`${path}/formulas`, "Component formulas must be an object");
      else {
        if (
          formulas.scale !== undefined &&
          (!formulas.scale ||
            typeof formulas.scale !== "object" ||
            Array.isArray(formulas.scale))
        )
          issue(`${path}/formulas/scale`, "Scale formulas must be an object");
        else
          Object.entries(formulas.scale ?? {}).forEach(([axis, formula]) => {
            if (!["x", "y", "z"].includes(axis) || typeof formula !== "string")
              issue(
                `${path}/formulas/scale/${axis}`,
                "Scale formula must be a string for x, y, or z",
              );
            else
              try {
                parseComponentFormula(formula);
              } catch (error) {
                issue(
                  `${path}/formulas/scale/${axis}`,
                  (error as Error).message,
                );
              }
          });
        if (formulas.rotation !== undefined) {
          if (typeof formulas.rotation !== "string")
            issue(
              `${path}/formulas/rotation`,
              "Rotation formula must be a string",
            );
          else
            try {
              parseComponentFormula(formulas.rotation);
            } catch (error) {
              issue(`${path}/formulas/rotation`, (error as Error).message);
            }
        }
      }
    }
    if (definition)
      try {
        const resolved = resolveComponentInstance(definition, instance);
        resolveComponentBehavior(definition, instance, resolved.parameters);
      } catch (error) {
        issue(
          path,
          error instanceof Error
            ? error.message
            : "Invalid component formula or behavior values",
        );
      }
  });

  const roomIds = new Set(project.rooms.map((room) => room.id));
  project.roomTags.forEach((tag, index) => {
    if (!roomIds.has(tag.roomId))
      issue(`/roomTags/${index}/roomId`, "Tagged room does not exist");
  });

  const boundedText = (
    value: string,
    path: string,
    label: string,
    maximum: number,
  ) => {
    if (!value?.trim()) issue(path, `${label} is required`);
    else if (value.length > maximum)
      issue(path, `${label} must not exceed ${maximum} characters`);
  };
  const sectionCallouts = new Map(
    project.sectionCallouts.map((callout) => [callout.id, callout]),
  );
  const documentationIds = new Map<string, string>();
  const publishing = project.publishing;
  if (!publishing || !Array.isArray(publishing.profiles))
    issue("/publishing", "Publishing settings are required");
  else {
    if (publishing.profiles.length < 1 || publishing.profiles.length > 8)
      issue(
        "/publishing/profiles",
        "Publishing profiles must contain between 1 and 8 entries",
      );
    const profileIds = uniqueIds(publishing.profiles, "/publishing/profiles");
    if (!profileIds.has(publishing.activeProfileId))
      issue(
        "/publishing/activeProfileId",
        "Active publishing profile does not exist",
      );
    publishing.profiles.forEach((profile, profileIndex) => {
      const profilePath = `/publishing/profiles/${profileIndex}`;
      boundedText(profile.id, `${profilePath}/id`, "Profile id", 80);
      boundedText(profile.name, `${profilePath}/name`, "Profile name", 80);
      boundedText(
        profile.titleBlockTemplateId,
        `${profilePath}/titleBlockTemplateId`,
        "Title-block template id",
        80,
      );
      boundedText(
        profile.titleBlockTemplateName,
        `${profilePath}/titleBlockTemplateName`,
        "Title-block template name",
        80,
      );
      const { widthMm, heightMm, marginsMm } = profile.paper;
      if (widthMm !== 420 || heightMm !== 297)
        issue(
          `${profilePath}/paper`,
          "Publishing paper must be A3 landscape (420 x 297 mm)",
        );
      if (
        [marginsMm.top, marginsMm.right, marginsMm.bottom, marginsMm.left].some(
          (value) => !Number.isFinite(value) || value < 5 || value > 50,
        )
      )
        issue(
          `${profilePath}/paper/marginsMm`,
          "Publishing margins must be finite and between 5 and 50 mm",
        );
      const allowedMetadata = new Set(["projectNumber", "client", "author"]);
      if (
        !Array.isArray(profile.requiredMetadata) ||
        new Set(profile.requiredMetadata).size !==
          profile.requiredMetadata.length ||
        profile.requiredMetadata.some((key) => !allowedMetadata.has(key))
      )
        issue(
          `${profilePath}/requiredMetadata`,
          "Required publishing metadata is invalid or duplicated",
        );
      (["projectNumber", "client", "author"] as const).forEach((key) =>
        boundedText(
          profile.metadata[key],
          `${profilePath}/metadata/${key}`,
          key,
          120,
        ),
      );
    });
  }
  if (!Array.isArray(project.drawingIssues))
    issue("/drawingIssues", "Drawing issue register is required");
  else {
    if (project.drawingIssues.length > 256)
      issue(
        "/drawingIssues",
        "Drawing issue register is limited to 256 entries",
      );
    uniqueIds(project.drawingIssues, "/drawingIssues");
    const issueCodes = new Set<string>();
    const sheetIds = new Set(project.sheets.map(({ id }) => id));
    project.drawingIssues.forEach((drawingIssue, issueIndex) => {
      const issuePath = `/drawingIssues/${issueIndex}`;
      boundedText(drawingIssue.code, `${issuePath}/code`, "Issue code", 32);
      boundedText(drawingIssue.title, `${issuePath}/title`, "Issue title", 128);
      boundedText(
        drawingIssue.issuedBy,
        `${issuePath}/issuedBy`,
        "Issue author",
        120,
      );
      if (
        drawingIssue.checkedBy !== undefined &&
        (!drawingIssue.checkedBy.trim() || drawingIssue.checkedBy.length > 120)
      )
        issue(
          `${issuePath}/checkedBy`,
          "Issue checker must contain 1 to 120 characters",
        );
      if (
        !["information", "review", "tender", "construction", "record"].includes(
          drawingIssue.purpose,
        )
      )
        issue(`${issuePath}/purpose`, "Unsupported issue purpose");
      if (!["draft", "issued", "superseded"].includes(drawingIssue.status))
        issue(`${issuePath}/status`, "Unsupported issue status");
      if (!Number.isFinite(Date.parse(drawingIssue.issuedAt)))
        issue(
          `${issuePath}/issuedAt`,
          "Issue date must be a valid ISO date-time",
        );
      const normalizedCode = drawingIssue.code.trim().toLocaleLowerCase();
      if (issueCodes.has(normalizedCode))
        issue(`${issuePath}/code`, "Issue code must be unique");
      issueCodes.add(normalizedCode);
      if (
        !Array.isArray(drawingIssue.sheetRevisions) ||
        drawingIssue.sheetRevisions.length < 1 ||
        drawingIssue.sheetRevisions.length > 100
      )
        issue(
          `${issuePath}/sheetRevisions`,
          "An issue must bind between 1 and 100 sheet revisions",
        );
      else {
        const bindings = new Set<string>();
        drawingIssue.sheetRevisions.forEach((binding, bindingIndex) => {
          const bindingPath = `${issuePath}/sheetRevisions/${bindingIndex}`;
          const key = `${binding.sheetId}\u0000${binding.revisionCode.toLocaleLowerCase()}`;
          if (bindings.has(key))
            issue(bindingPath, "Issue sheet-revision bindings must be unique");
          bindings.add(key);
          const sheet = project.sheets.find(({ id }) => id === binding.sheetId);
          if (!sheetIds.has(binding.sheetId) || !sheet)
            issue(`${bindingPath}/sheetId`, "Issue references a missing sheet");
          else if (
            !(sheet.revisions ?? []).some(
              ({ code }) => code === binding.revisionCode,
            )
          )
            issue(
              `${bindingPath}/revisionCode`,
              "Issue references a missing sheet revision",
            );
        });
      }
    });
  }
  uniqueIds(project.sheets, "/sheets");
  project.sheets.forEach((sheet, sheetIndex) => {
    const sheetPath = `/sheets/${sheetIndex}`;
    boundedText(sheet.number, `${sheetPath}/number`, "Sheet number", 32);
    boundedText(sheet.name, `${sheetPath}/name`, "Sheet name", 128);
    boundedText(sheet.revision, `${sheetPath}/revision`, "Sheet revision", 32);
    if (sheet.paper !== "A3")
      issue(`${sheetPath}/paper`, "Only A3 drawing sheets are supported");
    const previousSheet = documentationIds.get(sheet.id);
    if (previousSheet)
      issue(
        `${sheetPath}/id`,
        `Documentation id is already used at ${previousSheet}`,
      );
    else documentationIds.set(sheet.id, sheetPath);
    uniqueIds(sheet.views, `${sheetPath}/views`);
    const revisionIds = uniqueIds(
      sheet.revisions ?? [],
      `${sheetPath}/revisions`,
    );
    void revisionIds;
    (sheet.revisions ?? []).forEach((revision, revisionIndex) => {
      const revisionPath = `${sheetPath}/revisions/${revisionIndex}`;
      boundedText(revision.code, `${revisionPath}/code`, "Revision code", 16);
      boundedText(
        revision.description,
        `${revisionPath}/description`,
        "Revision description",
        256,
      );
      if (!Number.isFinite(Date.parse(revision.issuedAt)))
        issue(`${revisionPath}/issuedAt`, "Revision issue date must be valid");
    });
    sheet.views.forEach((view, viewIndex) => {
      const viewPath = `${sheetPath}/views/${viewIndex}`;
      boundedText(view.name, `${viewPath}/name`, "View name", 128);
      const previousView = documentationIds.get(view.id);
      if (previousView)
        issue(
          `${viewPath}/id`,
          `Documentation id is already used at ${previousView}`,
        );
      else documentationIds.set(view.id, viewPath);
      if (!levelIds.has(view.levelId))
        issue(`${viewPath}/levelId`, "Sheet view level does not exist");
      if (!["plan", "section", "schedule"].includes(view.kind))
        issue(`${viewPath}/kind`, "Unsupported sheet-view kind");
      if (![50, 100, 200].includes(view.scale))
        issue(
          `${viewPath}/scale`,
          "Sheet-view scale must be 1:50, 1:100, or 1:200",
        );
      const values = [
        ...view.position,
        ...view.size,
        ...(view.cropCenter ?? []),
      ];
      if (values.some((value) => !Number.isFinite(value)))
        issue(viewPath, "Sheet-view geometry must contain finite numbers");
      else {
        if (view.position.some((value) => value < 10))
          issue(
            `${viewPath}/position`,
            "Sheet view must remain inside the 10 mm page margin",
          );
        if (view.size.some((value) => value <= 0))
          issue(`${viewPath}/size`, "Sheet-view size must be positive");
        if (
          view.position[0] + view.size[0] > 410 ||
          view.position[1] + view.size[1] > 287
        )
          issue(viewPath, "Sheet view exceeds the A3 printable boundary");
        const intersectsTitleBlock =
          view.position[0] < 410 &&
          view.position[0] + view.size[0] > 260 &&
          view.position[1] < 287 &&
          view.position[1] + view.size[1] > 252;
        if (intersectsTitleBlock)
          issue(viewPath, "Sheet view overlaps the title block");
      }
      if (
        view.displayStyle !== undefined &&
        !["technical", "presentation"].includes(view.displayStyle)
      )
        issue(
          `${viewPath}/displayStyle`,
          "Unsupported sheet-view display style",
        );
      if (view.kind === "section") {
        const callout = view.sectionCalloutId
          ? sectionCallouts.get(view.sectionCalloutId)
          : undefined;
        if (!view.sectionCalloutId && !Number.isFinite(view.sectionX))
          issue(
            viewPath,
            "Section view requires a section callout or legacy sectionX cut",
          );
        if (view.sectionCalloutId && !callout)
          issue(
            `${viewPath}/sectionCalloutId`,
            "Section callout does not exist",
          );
        else if (callout && callout.levelId !== view.levelId)
          issue(
            `${viewPath}/sectionCalloutId`,
            "Section callout and sheet view levels differ",
          );
      }
      if (
        view.kind === "schedule" &&
        !["project", "level"].includes(view.scheduleScope ?? "project")
      )
        issue(
          `${viewPath}/scheduleScope`,
          "Unsupported quantity-schedule scope",
        );
      sheet.views.slice(0, viewIndex).forEach((other, otherIndex) => {
        if (
          view.position[0] < other.position[0] + other.size[0] &&
          view.position[0] + view.size[0] > other.position[0] &&
          view.position[1] < other.position[1] + other.size[1] &&
          view.position[1] + view.size[1] > other.position[1]
        )
          issue(
            viewPath,
            `Sheet view overlaps /sheets/${sheetIndex}/views/${otherIndex}`,
          );
      });
    });
  });

  return issues;
}

function assertCurrentSchemaStructure(input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw new ProjectDocumentError([
      { path: "/", message: "Project document must be an object" },
    ]);
  const value = input as Record<string, unknown>;
  if (![1, 2, 3].includes(value.schemaVersion as number))
    throw new ProjectDocumentError([
      { path: "/schemaVersion", message: "Unsupported project schema version" },
    ]);
  if (value.schemaVersion === 1) return;
  const issues: ProjectValidationIssue[] = COLLECTIONS.filter(
    (key) => !Array.isArray(value[key]),
  ).map((key) => ({
    path: `/${key}`,
    message: `Project collection ${key} is missing`,
  }));
  if (value.schemaVersion === 3) {
    for (const key of ["aiAuditRecords", "idsValidationRuns"])
      if (!Array.isArray(value[key]))
        issues.push({
          path: `/${key}`,
          message: `Project collection ${key} is missing`,
        });
    if (
      value.pointCloudDatasets !== undefined &&
      !Array.isArray(value.pointCloudDatasets)
    )
      issues.push({
        path: "/pointCloudDatasets",
        message: "Project collection pointCloudDatasets must be an array",
      });
    const site = value.site as Record<string, unknown> | undefined;
    if (
      site !== undefined &&
      (typeof site !== "object" ||
        Array.isArray(site) ||
        !Array.isArray(site.terrainPoints))
    )
      issues.push({
        path: "/site",
        message: "Site must contain a terrain-point collection",
      });
    const visualization = value.visualization as
      Record<string, unknown> | undefined;
    if (
      !visualization ||
      typeof visualization !== "object" ||
      Array.isArray(visualization)
    )
      issues.push({
        path: "/visualization",
        message: "Schema-v3 visualization settings are required",
      });
    else {
      for (const key of [
        "cameras",
        "renderProfiles",
        "materialBindings",
        "lights",
        "assetInstances",
      ])
        if (!Array.isArray(visualization[key]))
          issues.push({
            path: `/visualization/${key}`,
            message: `Visualization collection ${key} is missing`,
          });
      if (
        !visualization.environment ||
        typeof visualization.environment !== "object" ||
        Array.isArray(visualization.environment)
      )
        issues.push({
          path: "/visualization/environment",
          message: "Visualization environment is required",
        });
    }
  }
  if (Array.isArray(value.directSolids))
    value.directSolids.forEach((solid, index) => {
      if (
        !solid ||
        typeof solid !== "object" ||
        !("geometry" in solid) ||
        !solid.geometry ||
        typeof solid.geometry !== "object"
      )
        issues.push({
          path: `/directSolids/${index}/geometry`,
          message: "Current-schema direct solid geometry is required",
        });
    });
  if (Array.isArray(value.componentDefinitions))
    value.componentDefinitions.forEach((definition, definitionIndex) => {
      if (
        !definition ||
        typeof definition !== "object" ||
        !("solids" in definition) ||
        !Array.isArray(definition.solids)
      )
        return;
      definition.solids.forEach((solid: unknown, solidIndex: number) => {
        if (
          !solid ||
          typeof solid !== "object" ||
          !("geometry" in solid) ||
          !solid.geometry ||
          typeof solid.geometry !== "object"
        )
          issues.push({
            path: `/componentDefinitions/${definitionIndex}/solids/${solidIndex}/geometry`,
            message: "Current-schema component solid geometry is required",
          });
      });
    });
  if (issues.length) throw new ProjectDocumentError(issues);
}

export function prepareProjectDocument(input: unknown): Project {
  assertCurrentSchemaStructure(input);
  try {
    const project = normalizeProject(
      input as Parameters<typeof normalizeProject>[0],
    );
    const issues = validateProjectDocument(project);
    if (issues.length) throw new ProjectDocumentError(issues);
    return project;
  } catch (error) {
    if (error instanceof ProjectDocumentError) throw error;
    throw new ProjectDocumentError([
      {
        path: "/",
        message: `Project document has malformed values: ${String(error)}`,
      },
    ]);
  }
}

export function finalizeProjectChange(
  previous: Project,
  candidate: Project,
  clock: () => number = Date.now,
): Project {
  const project = normalizeProject({
    ...candidate,
    updatedAt: nextProjectRevision(previous.updatedAt, clock),
  });
  const issues = validateProjectDocument(project);
  if (issues.length) throw new ProjectDocumentError(issues);
  return project;
}
