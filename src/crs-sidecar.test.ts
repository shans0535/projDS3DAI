import { describe, expect, it } from "vitest";
import {
  CrsSidecarError,
  MAX_CRS_POINTS,
  sha256Canonical,
  transformWithCrsSidecar,
  type CrsInput,
  type CrsReference,
  type CrsSidecarTransport,
  type CrsTransformRequestV1,
} from "./crs-sidecar";

const source: CrsReference = {
  authority: "EPSG",
  code: "4326",
  axisOrder: "xy",
  horizontalUnit: "degree",
  areaOfUse: { west: -180, south: -90, east: 180, north: 90 },
  epoch: 2020,
  verticalDatum: "EGM96",
};
const target: CrsReference = {
  authority: "EPSG",
  code: "3857",
  axisOrder: "xy",
  horizontalUnit: "metre",
  areaOfUse: {
    west: -20_037_508,
    south: -20_037_508,
    east: 20_037_508,
    north: 20_037_508,
  },
};
const input: CrsInput = { kind: "points", coordinates: [[1, 2, 3]] };
const advertisement = {
  protocolVersion: 1,
  engine: "PROJ",
  version: "9.7.0",
  license: "MIT",
  supportedAuthorities: ["EPSG"],
  maxPoints: MAX_CRS_POINTS,
  maxMemoryBytes: 128 * 1024 * 1024,
  grids: {
    schemaVersion: 1,
    grids: [
      {
        name: "egm96.gtx",
        license: "Public-Domain",
        sha256: "a".repeat(64),
        available: true,
      },
    ],
  },
};

async function validResponse(
  request: CrsTransformRequestV1,
  output: CrsInput = request.input,
) {
  return {
    protocolVersion: 1,
    requestId: request.requestId,
    requestSha256: request.requestSha256,
    inputSha256: request.inputSha256,
    outputSha256: await sha256Canonical(output),
    ok: true,
    output,
    operation: {
      id: "proj-op-1",
      description: "Deterministic test transform",
      accuracyMetres: 0.1,
      ballpark: false,
      areaOfUse: source.areaOfUse,
      grids: request.grids ?? [],
    },
    diagnostics: [
      { severity: "info", code: "OK", message: "Transformation completed" },
    ],
    provenance: {
      engine: "PROJ",
      engineVersion: "9.7.0",
      engineLicense: "MIT",
      operationId: "proj-op-1",
      source: "EPSG:4326",
      target: "EPSG:3857",
    },
  };
}
class FakeTransport implements CrsSidecarTransport {
  constructor(
    private readonly mutate?: (
      response: Record<string, unknown>,
      request: CrsTransformRequestV1,
    ) => void,
    private readonly ad: unknown = advertisement,
  ) {}
  async advertise() {
    return this.ad;
  }
  async transform(request: CrsTransformRequestV1) {
    const response = (await validResponse(request)) as unknown as Record<
      string,
      unknown
    >;
    this.mutate?.(response, request);
    return response;
  }
}
const codeOf = async (promise: Promise<unknown>) => {
  try {
    await promise;
    return "NO_ERROR";
  } catch (error) {
    return (error as CrsSidecarError).code;
  }
};

describe("provider-neutral CRS sidecar boundary", () => {
  it("hashes canonically and accepts a strict response with diagnostics and provenance", async () => {
    expect(await sha256Canonical({ b: 2, a: 1 })).toBe(
      await sha256Canonical({ a: 1, b: 2 }),
    );
    const result = await transformWithCrsSidecar(
      new FakeTransport(),
      source,
      target,
      input,
    );
    expect(result).toMatchObject({
      ok: true,
      operation: { accuracyMetres: 0.1, ballpark: false },
      provenance: {
        engine: "PROJ",
        engineVersion: "9.7.0",
        engineLicense: "MIT",
      },
    });
    expect(result.requestSha256).toMatch(/^[a-f0-9]{64}$/);
  });

  it("supports bounded GeoJSON coordinates and required licensed grid manifests", async () => {
    const geojson: CrsInput = {
      kind: "geojson",
      geometry: {
        type: "Polygon",
        coordinates: [
          [
            [0, 0],
            [1, 0],
            [0, 0],
          ],
        ],
      },
    };
    const grid = {
      name: "egm96.gtx",
      license: "Public-Domain",
      sha256: "a".repeat(64),
    };
    const result = await transformWithCrsSidecar(
      new FakeTransport(),
      source,
      target,
      geojson,
      { grids: [grid] },
    );
    expect(result.output).toEqual(geojson);
    const omitted = new FakeTransport((response) => {
      (response.operation as Record<string, unknown>).grids = [];
    });
    expect(
      await codeOf(
        transformWithCrsSidecar(omitted, source, target, geojson, {
          grids: [grid],
        }),
      ),
    ).toBe("GRID_MISSING");
  });

  it("fails closed on malformed, mismatched, non-finite, or unsupported sidecar responses", async () => {
    const cases: Array<[string, CrsSidecarTransport, string]> = [
      [
        "malformed",
        new FakeTransport((response) => {
          response.extra = true;
        }),
        "MALFORMED",
      ],
      [
        "wrong revision",
        new FakeTransport((response) => {
          response.protocolVersion = 2;
        }),
        "WRONG_REVISION",
      ],
      [
        "wrong ID",
        new FakeTransport((response) => {
          response.requestId = "wrong";
        }),
        "ID_MISMATCH",
      ],
      [
        "request hash mismatch",
        new FakeTransport((response) => {
          response.requestSha256 = "0".repeat(64);
        }),
        "HASH_MISMATCH",
      ],
      [
        "input hash mismatch",
        new FakeTransport((response) => {
          response.inputSha256 = "0".repeat(64);
        }),
        "HASH_MISMATCH",
      ],
      [
        "output hash mismatch",
        new FakeTransport((response) => {
          response.outputSha256 = "0".repeat(64);
        }),
        "HASH_MISMATCH",
      ],
      [
        "non-finite output",
        new FakeTransport((response) => {
          (response.output as { coordinates: number[][] }).coordinates[0][0] =
            Number.NaN;
        }),
        "NONFINITE",
      ],
      [
        "provenance mismatch",
        new FakeTransport((response) => {
          (response.provenance as Record<string, unknown>).engineVersion =
            "hostile";
        }),
        "PROVENANCE_MISMATCH",
      ],
      [
        "error diagnostic",
        new FakeTransport((response) => {
          response.diagnostics = [
            { severity: "error", code: "FAILED", message: "failed" },
          ];
        }),
        "SIDECAR_DIAGNOSTIC",
      ],
      [
        "unsupported authority",
        new FakeTransport(undefined, {
          ...advertisement,
          supportedAuthorities: ["IGNF"],
        }),
        "UNSUPPORTED",
      ],
    ];
    for (const [_name, transport, expected] of cases) {
      expect(
        await codeOf(transformWithCrsSidecar(transport, source, target, input)),
      ).toBe(expected);
    }
  });

  it("rejects malformed, non-finite, out-of-area, oversized, unsupported GeoJSON and absent grids before execution", async () => {
    expect(
      await codeOf(
        transformWithCrsSidecar(new FakeTransport(), source, target, {
          kind: "points",
          coordinates: [[Number.NaN, 0]],
        }),
      ),
    ).toBe("NONFINITE");
    expect(
      await codeOf(
        transformWithCrsSidecar(new FakeTransport(), source, target, {
          kind: "points",
          coordinates: [[181, 0]],
        }),
      ),
    ).toBe("OUT_OF_AREA");
    expect(
      await codeOf(
        transformWithCrsSidecar(
          new FakeTransport(),
          source,
          target,
          {
            kind: "points",
            coordinates: [
              [0, 0],
              [1, 1],
            ],
          },
          { maxPoints: 1 },
        ),
      ),
    ).toBe("RESOURCE_LIMIT");
    expect(
      await codeOf(
        transformWithCrsSidecar(new FakeTransport(), source, target, {
          kind: "geojson",
          geometry: { type: "GeometryCollection", coordinates: [] },
        } as unknown as CrsInput),
      ),
    ).toBe("UNSUPPORTED");
    expect(
      await codeOf(
        transformWithCrsSidecar(
          new FakeTransport(undefined, {
            ...advertisement,
            grids: { schemaVersion: 1, grids: [] },
          }),
          source,
          target,
          input,
          {
            grids: [
              {
                name: "missing.gsb",
                license: "restricted",
                sha256: "b".repeat(64),
              },
            ],
          },
        ),
      ),
    ).toBe("GRID_MISSING");
  });

  it("enforces advertisement resources, timeout, and caller cancellation", async () => {
    const tiny = new FakeTransport(undefined, {
      ...advertisement,
      maxPoints: 1,
      maxMemoryBytes: 16,
    });
    expect(
      await codeOf(transformWithCrsSidecar(tiny, source, target, input)),
    ).toBe("RESOURCE_LIMIT");
    const hanging: CrsSidecarTransport = {
      advertise: () => new Promise(() => undefined),
      transform: () => new Promise(() => undefined),
    };
    expect(
      await codeOf(
        transformWithCrsSidecar(hanging, source, target, input, {
          timeoutMs: 5,
        }),
      ),
    ).toBe("TIMEOUT");
    const controller = new AbortController();
    controller.abort();
    expect(
      await codeOf(
        transformWithCrsSidecar(new FakeTransport(), source, target, input, {
          signal: controller.signal,
        }),
      ),
    ).toBe("CANCELLED");
  });
});
