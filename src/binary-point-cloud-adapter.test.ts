import { describe, expect, it } from "vitest";
import type { Georeference } from "./model";
import { sha256Canonical } from "./crs-sidecar";
import {
  BINARY_POINT_CLOUD_PROTOCOL,
  BinaryPointCloudAdapter,
  type BinaryPointCloudCapabilities,
  type BinaryPointCloudRequest,
  type BinaryPointCloudResponse,
  type BinaryPointCloudTransport,
} from "./binary-point-cloud-adapter";

const sourceHash = "a".repeat(64);
const capabilities: BinaryPointCloudCapabilities = {
  protocol: BINARY_POINT_CLOUD_PROTOCOL,
  providerId: "licensed-decoder",
  version: "2.1.0",
  license: { state: "licensed", name: "Vendor Runtime License" },
  formats: ["LAS", "LAZ", "E57"],
  maxPoints: 10_000,
  maxSourceBytes: 20_000_000,
  supportsCrsMetadata: true,
};
const request: BinaryPointCloudRequest = {
  protocol: BINARY_POINT_CLOUD_PROTOCOL,
  jobId: "scan-job-1",
  source: {
    path: "survey.laz",
    name: "survey.laz",
    sha256: sourceHash,
    bytes: 4096,
    format: "LAZ",
  },
  coordinates: { space: "project-local" },
  selection: { maximumPoints: 1000 },
  limits: { timeoutMs: 1000, memoryBytes: 10_000_000 },
};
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
const positions: Array<[number, number, number]> = [
  [0, 0, 1],
  [10, 0, 2],
  [0, 10, 3],
];
const responseFor = async (
  input = request,
): Promise<BinaryPointCloudResponse> => ({
  protocol: BINARY_POINT_CLOUD_PROTOCOL,
  jobId: input.jobId,
  requestSha256: await sha256Canonical(input),
  sourceSha256: input.source.sha256,
  outputSha256: await sha256Canonical(positions),
  sourceCrs:
    input.coordinates.space === "crs" ? input.coordinates.sourceCrs : null,
  pointCount: positions.length,
  positions,
  bounds: { minimum: [0, 0, 1], maximum: [10, 10, 3] },
  provenance: {
    providerId: capabilities.providerId,
    version: capabilities.version,
    license: capabilities.license.name,
    completedAt: "2026-01-01T00:00:00Z",
    diagnostics: ["decoded under separately supplied license"],
  },
});
const transport = async (
  input = request,
  overrides: Partial<BinaryPointCloudTransport> = {},
): Promise<BinaryPointCloudTransport> => ({
  advertise: async () => capabilities,
  decode: async () => responseFor(input),
  ...overrides,
});

describe("licensed binary point-cloud adapter", () => {
  it("imports an exactly bound response with deterministic identity and provenance", async () => {
    const adapter = new BinaryPointCloudAdapter(await transport());
    const first = await adapter.import(request);
    const second = await adapter.import(request);
    expect(first).toEqual(second);
    expect(first).toMatchObject({
      id: `point-cloud-laz-${sourceHash}`,
      format: "laz",
      pointCount: 3,
      positions: [0, 0, 1, 10, 0, 2, 0, 10, 3],
      binaryAdapterProvenance: {
        providerId: "licensed-decoder",
        sourceSha256: sourceHash,
      },
    });
  });

  it("normalizes declared CRS coordinates into project-local XYZ", async () => {
    const crsRequest: BinaryPointCloudRequest = {
      ...request,
      coordinates: { space: "crs", sourceCrs: "EPSG:3857" },
    };
    const result = await new BinaryPointCloudAdapter(
      await transport(crsRequest),
    ).import(crsRequest, { georeference: geo });
    expect(result.positions).toEqual([0, 1, 0, 10, 2, 0, 0, 3, 10]);
    expect(result.coordinateReferenceSystem).toBe("EPSG:3857");
    await expect(
      new BinaryPointCloudAdapter(await transport(crsRequest)).import(
        crsRequest,
      ),
    ).rejects.toThrow(/georeferencing/);
  });

  it("rejects unlicensed, over-capability, and non-exact schemas", async () => {
    const unlicensed = {
      ...capabilities,
      license: { state: "unlicensed", name: "none" },
    };
    await expect(
      new BinaryPointCloudAdapter(
        await transport(request, { advertise: async () => unlicensed }),
      ).import(request),
    ).rejects.toThrow(/license/);
    await expect(
      new BinaryPointCloudAdapter(
        await transport(request, {
          advertise: async () => ({ ...capabilities, maxPoints: 2 }),
        }),
      ).import(request),
    ).rejects.toThrow(/advertised/);
    await expect(
      new BinaryPointCloudAdapter(
        await transport(request, {
          advertise: async () => ({ ...capabilities, surprise: true }),
        }),
      ).import(request),
    ).rejects.toThrow(/schema/);
    await expect(
      new BinaryPointCloudAdapter(await transport()).import({
        ...request,
        surprise: true,
      } as BinaryPointCloudRequest),
    ).rejects.toThrow(/schema/);
  });

  it("rejects stale jobs, request/source/output hash mismatches, false bounds, and excess output", async () => {
    const valid = await responseFor();
    for (const malformed of [
      { ...valid, jobId: "stale" },
      { ...valid, requestSha256: "b".repeat(64) },
      { ...valid, sourceSha256: "b".repeat(64) },
      { ...valid, outputSha256: "b".repeat(64) },
      { ...valid, bounds: { minimum: [0, 0, 1], maximum: [9, 10, 3] } },
      {
        ...valid,
        pointCount: 1001,
        positions: Array.from({ length: 1001 }, () => [0, 0, 0]),
      },
    ]) {
      const adapter = new BinaryPointCloudAdapter(
        await transport(request, { decode: async () => malformed }),
      );
      await expect(adapter.import(request)).rejects.toThrow(
        /binding|hash|bounds|malformed/,
      );
    }
  });

  it("supports pre-cancellation and enforces timeout", async () => {
    const blocked = await transport(request, {
      decode: async (_request, signal) =>
        new Promise((_resolve, reject) =>
          signal.addEventListener("abort", () => reject(signal.reason), {
            once: true,
          }),
        ),
    });
    const controller = new AbortController();
    controller.abort();
    await expect(
      new BinaryPointCloudAdapter(blocked).import(request, {
        signal: controller.signal,
      }),
    ).rejects.toThrow(/cancelled/);
    await expect(
      new BinaryPointCloudAdapter(blocked).import({
        ...request,
        limits: { ...request.limits, timeoutMs: 1 },
      }),
    ).rejects.toThrow(/timed out/);
  });
});
