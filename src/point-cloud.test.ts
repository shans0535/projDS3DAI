import { describe, expect, it } from "vitest";
import {
  alignPointCloudMinimumToElevation,
  centerPointCloudXZ,
  extractTerrainPoints,
  MAX_POINT_CLOUD_FILE_BYTES,
  MAX_POINT_CLOUD_POINTS,
  parsePointCloud,
  resetPointCloudTranslation,
  PointCloudImportError,
  applyPointCloudIcpPreview,
  MAX_ICP_ITERATIONS,
  MAX_ICP_SAMPLE_POINTS,
  pointCloudDatasetRevision,
  previewPointCloudIcp,
  runRigidIcp,
} from "./point-cloud";

describe("bounded point-cloud ingestion", () => {
  it("parses ASCII XYZ, CSV, and PLY clouds with manual registration and terrain extraction", () => {
    // parses ASCII XYZ and CSV with deterministic bounds
    {
      const xyz = parsePointCloud("# survey\n1 2 3\n-4 5 6\n", "survey.xyz");
      expect(xyz).toMatchObject({
        format: "xyz",
        pointCount: 2,
        translation: [0, 0, 0],
        positions: [1, 2, 3, -4, 5, 6],
        bounds: { minimum: [-4, 2, 3], maximum: [1, 5, 6] },
      });

      const csv = parsePointCloud("z,x,y\n3,1,2\n6,-4,5\n", "survey.csv");
      expect(csv).toMatchObject({
        format: "csv",
        positions: [1, 2, 3, -4, 5, 6],
      });
    }
    // computes deterministic manual registration translations
    {
      const dataset = parsePointCloud("10 4 -2\n20 8 6", "survey.xyz");
      dataset.translation = [3, 7, 5];

      expect(resetPointCloudTranslation()).toEqual([0, 0, 0]);
      expect(centerPointCloudXZ(dataset)).toEqual([-15, 7, -2]);
      expect(alignPointCloudMinimumToElevation(dataset, 12)).toEqual([3, 8, 5]);
    }
    // extracts translated low-surface terrain in deterministic bin order
    {
      const dataset = parsePointCloud(
        "11 100 11\n1 5 1\n1 1 1\n1 2 1\n1 3 1\n1 4 1\n1 200 1\n21 7 1",
        "terrain.xyz",
      );
      dataset.translation = [1, 10, -1];

      const result = extractTerrainPoints(dataset, 10);
      expect(result.sampledPointCount).toBe(8);
      expect(result.occupiedBinCount).toBe(3);
      expect(result.points.map(({ position }) => position)).toEqual([
        [2, 12, 0],
        [12, 110, 10],
        [22, 17, 0],
      ]);
      expect(extractTerrainPoints(dataset, 10)).toEqual(result);
    }
    // parses only bounded ASCII PLY vertex clouds
    {
      const parsed = parsePointCloud(
        "ply\nformat ascii 1.0\ncomment controlled survey\nelement vertex 2\nproperty float x\nproperty float y\nproperty float z\nelement face 0\nend_header\n0 1 2\n3 4 5\n",
        "scan.ply",
      );
      expect(parsed).toMatchObject({
        format: "ply",
        pointCount: 2,
        positions: [0, 1, 2, 3, 4, 5],
      });
    }
  });

  it("fails closed for invalid extraction parameters, malformed clouds, and file/point bounds", () => {
    // fails closed for invalid terrain extraction parameters and insufficient bins
    {
      const dataset = parsePointCloud("0 0 0\n1 1 1\n2 2 2", "terrain.xyz");
      expect(() => extractTerrainPoints(dataset, 0)).toThrow(/Grid size/);
      expect(() => extractTerrainPoints(dataset, Number.NaN)).toThrow(
        /Grid size/,
      );
      expect(() => extractTerrainPoints(dataset, 100)).toThrow(
        /occupied terrain bins/,
      );
      dataset.translation = [10_000_000, 0, 0];
      expect(() => extractTerrainPoints(dataset, 1)).toThrow(
        /Translated coordinates/,
      );
    }
    // enforces file and point bounds
    {
      expect(() =>
        parsePointCloud("0 0 0", "large.xyz", MAX_POINT_CLOUD_FILE_BYTES + 1),
      ).toThrow(/File size/);
      const oversized = Array.from(
        { length: MAX_POINT_CLOUD_POINTS + 1 },
        () => "0 0 0",
      ).join("\n");
      expect(() =>
        parsePointCloud(oversized, "many.xyz", oversized.length),
      ).toThrow(/Point count/);
    }
    // malformed XYZ/CSV/PLY inputs
    for (const input of [
      "0 NaN 2",
      "0 1",
      "0 1 2\n3,4,5",
      "ply\nformat binary_little_endian 1.0\nelement vertex 1\nproperty float x\nproperty float y\nproperty float z\nend_header\n0 1 2",
      "ply\nformat ascii 1.0\nelement vertex 2\nproperty float x\nproperty float y\nproperty float z\nend_header\n0 1 2",
    ]) {
      expect(() => parsePointCloud(input, "bad.xyz")).toThrow(
        PointCloudImportError,
      );
    }
  });
});

const cloud = (id: string, points: number[][]) => ({
  id,
  name: id,
  sourceName: `${id}.xyz`,
  format: "xyz" as const,
  importedAt: "2026-01-01T00:00:00.000Z",
  visible: true,
  translation: [0, 0, 0] as [number, number, number],
  pointCount: points.length,
  positions: points.flat(),
  bounds: {
    minimum: [0, 0, 0] as [number, number, number],
    maximum: [10, 10, 10] as [number, number, number],
  },
});

const transform = (points: number[][], yaw: number, translation: number[]) => {
  const cosine = Math.cos(yaw),
    sine = Math.sin(yaw);
  return points.map(([x, y, z]) => [
    cosine * x - sine * z + translation[0],
    y + translation[1],
    sine * x + cosine * z + translation[2],
  ]);
};

describe("deterministic bounded rigid ICP", () => {
  const sourcePoints = [
    [0, 0, 0],
    [2, 1, 0],
    [0, 2, 3],
    [4, 0, 1],
    [1, 3, 5],
    [6, 2, 4],
    [3, 5, 2],
    [7, 4, 6],
  ];

  it("recovers XZ transforms, composes transforms, samples deterministically, and trims outliers", () => {
    // recovers an XZ yaw rigid transform and persists provenance
    {
      const source = cloud("source", sourcePoints);
      const target = cloud(
        "target",
        transform(sourcePoints, 0.08, [0.3, 1.2, -0.2]),
      );
      const preview = previewPointCloudIcp(source, target, {
        maxCorrespondenceDistance: 2,
        trimFraction: 1,
      });
      expect(preview.state).toBe("converged");
      expect(
        Math.atan2(
          preview.transform.rotation[2][0],
          preview.transform.rotation[0][0],
        ),
      ).toBeCloseTo(0.08, 5);
      expect(preview.transform.translation[0]).toBeCloseTo(0.3, 5);
      expect(preview.transform.translation[1]).toBeCloseTo(1.2, 5);
      expect(preview.transform.translation[2]).toBeCloseTo(-0.2, 5);
      expect(preview.rmsHistory[preview.rmsHistory.length - 1]).toBeLessThan(
        1e-6,
      );
      const applied = applyPointCloudIcpPreview(source, target, preview);
      expect(applied.registration).toMatchObject({
        method: "automatic-icp-rigid",
        scale: 1,
        automaticProvenance: {
          sourceDatasetId: "source",
          targetDatasetId: "target",
        },
      });
      expect(applied.translation).toEqual(applied.registration?.translation);
    }
    // composes the recovered increment with an existing source transform
    {
      const points = [
        [0, 0, 0],
        [2, 1, 0],
        [0, 2, 3],
        [3, 1, 2],
        [-1, 4, 1],
      ] as [number, number, number][];
      const source = cloud("source", points);
      source.translation = [0.5, 0, -0.25];
      const target = cloud("target", points);
      target.translation = [0.7, 0, -0.35];
      const preview = previewPointCloudIcp(source, target, {
        trimFraction: 1,
        maxCorrespondenceDistance: 2,
      });
      const applied = applyPointCloudIcpPreview(source, target, preview);
      expect(applied.translation[0]).toBeCloseTo(0.7, 6);
      expect(applied.translation[2]).toBeCloseTo(-0.35, 6);
    }
    // is deterministic and uses bounded deterministic sampling
    {
      const points = Array.from({ length: 100 }, (_, index) => [
        index % 10,
        Math.floor(index / 10) % 4,
        Math.floor(index / 10),
      ]);
      const options = {
        maxSamplePoints: 17,
        maxIterations: 8,
        maxCorrespondenceDistance: 5,
        trimFraction: 0.9,
      };
      const first = runRigidIcp(
        cloud("a", points),
        cloud("b", transform(points, 0.03, [0.1, 0.2, -0.1])),
        options,
      );
      expect(
        runRigidIcp(
          cloud("a", points),
          cloud("b", transform(points, 0.03, [0.1, 0.2, -0.1])),
          options,
        ),
      ).toEqual(first);
      expect(first.sampledSourcePointCount).toBe(17);
      expect(() =>
        runRigidIcp(cloud("a", points), cloud("b", points), {
          maxSamplePoints: MAX_ICP_SAMPLE_POINTS + 1,
        }),
      ).toThrow(/safety limits/);
      expect(() =>
        runRigidIcp(cloud("a", points), cloud("b", points), {
          maxIterations: MAX_ICP_ITERATIONS + 1,
        }),
      ).toThrow(/safety limits/);
    }
    // trims outliers while recovering the inlier transform
    {
      const source = cloud("source", [
        ...sourcePoints,
        [100, 0, 100],
        [-100, 2, 80],
      ]);
      const target = cloud("target", [
        ...transform(sourcePoints, 0.05, [0.2, 0.5, -0.1]),
        [-60, 0, -90],
        [90, 3, -100],
      ]);
      const result = runRigidIcp(source, target, {
        trimFraction: 0.8,
        maxCorrespondenceDistance: 10,
      });
      expect(result.converged).toBe(true);
      expect(result.inlierRatio).toBe(0.6);
      expect(result.rmsHistory[result.rmsHistory.length - 1]).toBeLessThan(
        1e-5,
      );
    }
  });

  it("reports degeneracy/non-convergence, guards 3D persistence, and rejects stale previews", () => {
    // reports degeneracy, insufficient inliers, and bounded non-convergence
    {
      const line = cloud("line", [
        [0, 0, 0],
        [1, 0, 0],
        [2, 0, 0],
        [3, 0, 0],
      ]);
      expect(runRigidIcp(line, line).state).toBe("degenerate");
      const source = cloud("source", sourcePoints),
        distant = cloud("distant", transform(sourcePoints, 0, [100, 0, 100]));
      expect(
        runRigidIcp(source, distant, { maxCorrespondenceDistance: 0.01 }).state,
      ).toBe("insufficient-inliers");
      const limited = runRigidIcp(
        source,
        cloud("target", transform(sourcePoints, 0.2, [1, 0, 1])),
        { maxIterations: 1, maxCorrespondenceDistance: 5 },
      );
      expect(limited).toMatchObject({
        state: "max-iterations",
        converged: false,
        iterations: 1,
      });
    }
    // supports full 3D recovery but rejects it for current persistence
    {
      const source = cloud("source", sourcePoints);
      const angle = 0.06,
        c = Math.cos(angle),
        s = Math.sin(angle);
      const target = cloud(
        "target",
        sourcePoints.map(([x, y, z]) => [
          x + 0.2,
          c * y - s * z - 0.1,
          s * y + c * z + 0.3,
        ]),
      );
      const preview = previewPointCloudIcp(source, target, {
        mode: "3d",
        trimFraction: 1,
        maxCorrespondenceDistance: 2,
      });
      expect(preview.converged).toBe(true);
      expect(preview.rmsHistory[preview.rmsHistory.length - 1]).toBeLessThan(
        1e-5,
      );
      expect(() => applyPointCloudIcpPreview(source, target, preview)).toThrow(
        /Only XZ yaw/,
      );
    }
    // rejects stale previews when either bound dataset changes
    {
      const source = cloud("source", sourcePoints),
        target = cloud("target", transform(sourcePoints, 0.03, [0.1, 0, -0.1]));
      const preview = previewPointCloudIcp(source, target, {
        trimFraction: 1,
        maxCorrespondenceDistance: 2,
      });
      source.positions[0] = 0.01;
      expect(pointCloudDatasetRevision(source)).not.toBe(
        preview.sourceRevision,
      );
      expect(() => applyPointCloudIcpPreview(source, target, preview)).toThrow(
        /stale/,
      );
    }
  });
});
