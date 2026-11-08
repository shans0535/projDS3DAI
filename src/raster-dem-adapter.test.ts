import { describe, expect, it } from "vitest";
import type { Georeference } from "./model";
import {
  RasterDemAdapter,
  RASTER_DEM_PROTOCOL,
  type RasterDemCapabilities,
  type RasterDemRequest,
  type RasterDemResponse,
  type RasterDemTransport,
} from "./raster-dem-adapter";

const hash = "a".repeat(64);
const outputHash = "b".repeat(64);
const geo: Georeference = {
  localOrigin: [0, 0, 0],
  easting: 0,
  northing: 0,
  elevation: 0,
  rotationToTrueNorth: 0,
  crs: {
    authority: "EPSG",
    code: "3857",
    axisOrder: "easting-northing",
    horizontalUnit: "metres",
  },
  units: "metres",
  provenance: { source: "test", importedAt: "2026-01-01T00:00:00Z" },
};
const capability: RasterDemCapabilities = {
  protocol: RASTER_DEM_PROTOCOL,
  providerId: "gdal-sidecar",
  version: "1.0.0",
  license: { state: "licensed", name: "MIT" },
  formats: ["GeoTIFF", "COG"],
  maxPoints: 10_000,
  maxSourceBytes: 10_000_000,
};
const request: RasterDemRequest = {
  protocol: RASTER_DEM_PROTOCOL,
  jobId: "job-1",
  source: { path: "site.tif", sha256: hash, bytes: 1000, format: "GeoTIFF" },
  sourceCrs: "EPSG:3857",
  sampling: { maximumPoints: 1000, band: 1 },
  limits: { timeoutMs: 1000, memoryBytes: 1_000_000 },
};
const response: RasterDemResponse = {
  protocol: RASTER_DEM_PROTOCOL,
  jobId: "job-1",
  sourceSha256: hash,
  outputSha256: outputHash,
  points: [
    [0, 0, 1],
    [10, 0, 2],
    [0, 10, 3],
  ],
  skippedNoData: 2,
  provenance: {
    providerId: "gdal-sidecar",
    version: "1.0.0",
    license: "MIT",
    completedAt: "2026-01-01T00:00:00Z",
  },
};
const transport = (
  overrides: Partial<RasterDemTransport> = {},
): RasterDemTransport => ({
  advertise: async () => capability,
  sample: async () => response,
  ...overrides,
});

describe("raster DEM adapter", () => {
  it("imports bound, licensed, normalized raster samples", async () => {
    const result = await new RasterDemAdapter(transport()).import(
      request,
      geo,
      { idPrefix: "raster" },
    );
    expect(result.skippedNoData).toBe(2);
    expect(result.points).toEqual([
      { id: "raster-000001", position: [0, 1, 0] },
      { id: "raster-000002", position: [10, 2, 0] },
      { id: "raster-000003", position: [0, 3, 10] },
    ]);
  });

  it("rejects unlicensed, stale, malformed, and over-capability results", async () => {
    await expect(
      new RasterDemAdapter(
        transport({
          advertise: async () => ({
            ...capability,
            license: { state: "unlicensed", name: "none" },
          }),
        }),
      ).import(request, geo),
    ).rejects.toThrow(/license/);
    await expect(
      new RasterDemAdapter(
        transport({ sample: async () => ({ ...response, jobId: "stale" }) }),
      ).import(request, geo),
    ).rejects.toThrow(/binding/);
    await expect(
      new RasterDemAdapter(
        transport({
          sample: async () => ({ ...response, points: [[0, 0, 1]] }),
        }),
      ).import(request, geo),
    ).rejects.toThrow(/malformed/);
    await expect(
      new RasterDemAdapter(
        transport({
          advertise: async () => ({ ...capability, maxPoints: 10 }),
        }),
      ).import(
        { ...request, sampling: { ...request.sampling, maximumPoints: 11 } },
        geo,
      ),
    ).rejects.toThrow(/advertised/);
  });

  it("supports cancellation and enforces timeout", async () => {
    const blocked = transport({
      sample: async (_request, signal) =>
        new Promise((_resolve, reject) =>
          signal.addEventListener("abort", () => reject(signal.reason), {
            once: true,
          }),
        ),
    });
    const controller = new AbortController();
    controller.abort();
    const cancelled = new RasterDemAdapter(blocked).import(request, geo, {
      signal: controller.signal,
    });
    await expect(cancelled).rejects.toThrow(/cancelled/);
    await expect(
      new RasterDemAdapter(blocked).import(
        { ...request, limits: { ...request.limits, timeoutMs: 1 } },
        geo,
      ),
    ).rejects.toThrow(/timed out/);
  });

  it("rejects unsafe request bounds before invoking transport", async () => {
    const adapter = new RasterDemAdapter(transport());
    await expect(
      adapter.import(
        { ...request, source: { ...request.source, sha256: "bad" } },
        geo,
      ),
    ).rejects.toThrow(/request/);
    await expect(
      adapter.import(
        { ...request, sampling: { ...request.sampling, maximumPoints: 2 } },
        geo,
      ),
    ).rejects.toThrow(/limits/);
  });
});
