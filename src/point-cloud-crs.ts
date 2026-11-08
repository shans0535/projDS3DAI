import type { CrsTransformResponseV1 } from "./crs-sidecar";
import { sha256Canonical } from "./crs-sidecar";
import { reprojectPointCloud } from "./crs-reprojection";
import type { PointCloudDataset } from "./model";

export type PointCloudCrsPreview = {
  schemaVersion: 1;
  datasetId: string;
  sourceCrs: string;
  targetCrs: string;
  sourceSha256: string;
  outputSha256: string;
  pointCount: number;
  positions: number[];
  bounds: PointCloudDataset["bounds"];
  provenance: NonNullable<PointCloudDataset["crsAdapterProvenance"]>;
};

const sourceBinding = (dataset: PointCloudDataset) => ({
  id: dataset.id,
  coordinateReferenceSystem: dataset.coordinateReferenceSystem,
  translation: dataset.translation,
  pointCount: dataset.pointCount,
  positions: dataset.positions,
  bounds: dataset.bounds,
});

export const pointCloudSourceSha256 = (dataset: PointCloudDataset) =>
  sha256Canonical(sourceBinding(dataset));

export async function previewBundledPointCloudReprojection(
  dataset: PointCloudDataset,
  targetCrs: "EPSG:4326" | "EPSG:3857",
): Promise<PointCloudCrsPreview> {
  const sourceCrs = dataset.coordinateReferenceSystem;
  if (!sourceCrs)
    throw new Error("Point cloud source CRS must be explicitly declared");
  const transformed = reprojectPointCloud(dataset, targetCrs);
  const sourceSha256 = await pointCloudSourceSha256(dataset);
  const outputSha256 = await sha256Canonical(transformed.positions);
  return {
    schemaVersion: 1,
    datasetId: dataset.id,
    sourceCrs,
    targetCrs,
    sourceSha256,
    outputSha256,
    pointCount: transformed.pointCount,
    positions: transformed.positions,
    bounds: transformed.bounds,
    provenance: {
      protocolVersion: 1,
      provider: "bundled-formula",
      engine: "FormAI explicit formula",
      engineVersion: "1",
      engineLicense: "project license",
      operationId: transformed.reprojection?.operation ?? "identity",
      requestSha256: sourceSha256,
      inputSha256: sourceSha256,
      outputSha256,
      accuracyMetres: null,
      ballpark: false,
      diagnostics: ["Bundled fallback is limited to EPSG:4326 ↔ EPSG:3857"],
    },
  };
}

export async function previewSidecarPointCloudReprojection(
  dataset: PointCloudDataset,
  targetCrs: string,
  response: CrsTransformResponseV1,
): Promise<PointCloudCrsPreview> {
  const sourceCrs = dataset.coordinateReferenceSystem;
  if (!sourceCrs)
    throw new Error("Point cloud source CRS must be explicitly declared");
  if (
    response.output.kind !== "points" ||
    response.output.coordinates.length !== dataset.pointCount
  )
    throw new Error(
      "CRS sidecar output does not match the point-cloud dataset",
    );
  if (
    response.provenance.source !== sourceCrs ||
    response.provenance.target !== targetCrs
  )
    throw new Error(
      "CRS sidecar provenance does not match the requested dataset operation",
    );
  const sidecarInput = {
    kind: "points" as const,
    coordinates: Array.from({ length: dataset.pointCount }, (_, index) => [
      dataset.positions[index * 3],
      dataset.positions[index * 3 + 2],
      dataset.positions[index * 3 + 1],
    ]),
  };
  if (response.inputSha256 !== (await sha256Canonical(sidecarInput)))
    throw new Error(
      "CRS sidecar response is not bound to this point-cloud dataset",
    );
  const positions = response.output.coordinates.flatMap((point) => [
    point[0],
    point[2] ?? 0,
    point[1],
  ]);
  const minimum = positions.slice(0, 3) as [number, number, number];
  const maximum = [...minimum] as [number, number, number];
  for (let index = 3; index < positions.length; index += 3)
    for (let axis = 0; axis < 3; axis += 1) {
      minimum[axis] = Math.min(minimum[axis], positions[index + axis]);
      maximum[axis] = Math.max(maximum[axis], positions[index + axis]);
    }
  return {
    schemaVersion: 1,
    datasetId: dataset.id,
    sourceCrs,
    targetCrs,
    sourceSha256: await pointCloudSourceSha256(dataset),
    outputSha256: await sha256Canonical(positions),
    pointCount: dataset.pointCount,
    positions,
    bounds: { minimum, maximum },
    provenance: {
      protocolVersion: 1,
      provider: "external-proj-sidecar",
      engine: response.provenance.engine,
      engineVersion: response.provenance.engineVersion,
      engineLicense: response.provenance.engineLicense,
      operationId: response.operation.id,
      requestSha256: response.requestSha256,
      inputSha256: response.inputSha256,
      outputSha256: response.outputSha256,
      accuracyMetres: response.operation.accuracyMetres,
      ballpark: response.operation.ballpark,
      diagnostics: response.diagnostics.map(
        ({ code, message }) => `${code}: ${message}`,
      ),
    },
  };
}
