import { describe, expect, it } from "vitest";
import {
  DWG_PROTOCOL,
  FakeDwgTransport,
  mapDwgInterchange,
  validateDwgCapabilities,
  validateDwgInterchange,
  type DwgCapabilities,
  type DwgInterchange,
} from "./dwg";

const hash = "a".repeat(64);
const capabilities: DwgCapabilities = {
  protocol: DWG_PROTOCOL,
  providerId: "fake.licensed",
  adapterVersion: "1.2.0",
  dwgVersions: ["AC1032"],
  operations: ["import", "export"],
  entities: ["line", "polyline", "circle", "arc", "block", "insert", "text"],
  license: { state: "licensed", message: "deterministic test license" },
};
const result: DwgInterchange = {
  protocol: DWG_PROTOCOL,
  jobId: "job-1",
  source: { path: "drawing.dwg", sha256: hash, dwgVersion: "AC1032" },
  units: "millimeters",
  layers: [{ name: "A-WALL", visible: true }],
  entities: [
    { type: "line", layer: "A-WALL", start: [0, 0, 0], end: [1000, 0, 0] },
    {
      type: "polyline",
      layer: "A-WALL",
      points: [
        [0, 0, 0],
        [0, 1000, 0],
        [1000, 1000, 0],
      ],
      closed: false,
    },
    {
      type: "block",
      layer: "0",
      name: "PART",
      entities: [
        { type: "line", layer: "PART", start: [0, 0, 0], end: [500, 0, 0] },
      ],
    },
    {
      type: "insert",
      layer: "A-WALL",
      block: "PART",
      position: [2000, 0, 0],
      scale: [1, 1, 1],
      rotationDegrees: 90,
    },
    {
      type: "text",
      layer: "NOTE",
      position: [0, 0, 0],
      value: "Review",
      height: 200,
    },
  ],
  diagnostics: [
    {
      severity: "warning",
      code: "UNSUPPORTED_HATCH",
      message: "One HATCH was omitted",
      entityIndex: 5,
    },
  ],
  provenance: {
    providerId: "fake.licensed",
    adapterVersion: "1.2.0",
    completedAt: "2026-01-01T00:00:00Z",
    durationMs: 12,
  },
  outputSha256: hash,
};

describe("licensed DWG adapter protocol", () => {
  it("maps normalized geometry, blocks and diagnostics deterministically", async () => {
    const transport = new FakeDwgTransport(capabilities, result);
    const advertised = validateDwgCapabilities(await transport.capabilities());
    const interchange = validateDwgInterchange(
      await transport.import("drawing.dwg", "job-1"),
      advertised,
      "job-1",
    );
    const imported = mapDwgInterchange(interchange, advertised);
    expect(imported.lines).toHaveLength(4);
    expect(imported.lines[0].end).toEqual([1, 0, 0]);
    expect(imported.lines[3].start[0]).toBeCloseTo(2);
    expect(imported.warnings).toEqual(
      expect.arrayContaining([expect.stringContaining("UNSUPPORTED_HATCH")]),
    );
    expect(imported.texts).toEqual([
      {
        layer: "NOTE",
        position: [0, 0, 0],
        text: "Review",
        height: 0.2,
        rotationDegrees: 0,
      },
    ]);
    expect(imported.provenance.sourceSha256).toBe(hash);
  });
  it("fails closed for unlicensed and incompatible adapters", () => {
    expect(() =>
      validateDwgCapabilities({
        ...capabilities,
        license: { state: "unlicensed", message: "missing" },
      }),
    ).toThrow(/not licensed/);
    expect(() =>
      validateDwgCapabilities({
        ...capabilities,
        protocol: "bad" as typeof DWG_PROTOCOL,
      }),
    ).toThrow(/incompatible/);
  });
  it("rejects stale results and spoofed capability provenance", () => {
    expect(() =>
      validateDwgInterchange(result, capabilities, "new-job"),
    ).toThrow(/stale/);
    expect(() =>
      validateDwgInterchange(
        {
          ...result,
          provenance: { ...result.provenance, providerId: "spoof" },
        },
        capabilities,
        "job-1",
      ),
    ).toThrow(/provenance/);
    expect(() =>
      validateDwgInterchange(
        { ...result, source: { ...result.source, dwgVersion: "AC9999" } },
        capabilities,
        "job-1",
      ),
    ).toThrow(/spoofed/);
  });
  it("rejects oversized normalized output", () => {
    expect(() =>
      validateDwgInterchange(
        {
          ...result,
          layers: Array.from({ length: 10_001 }, (_, index) => ({
            name: `L${index}`,
            visible: true,
          })),
        },
        capabilities,
        "job-1",
      ),
    ).toThrow(/bounds/);
  });
  it("normalizes ellipse, hatch boundaries, and polyline bulges", () => {
    const expanded = {
      ...capabilities,
      entities: [
        ...capabilities.entities,
        "ellipse",
        "hatch",
      ] as DwgCapabilities["entities"],
    };
    const mapped = mapDwgInterchange(
      {
        ...result,
        entities: [
          {
            type: "ellipse",
            layer: "OVAL",
            center: [0, 0, 0],
            majorAxis: [2, 0, 0],
            ratio: 0.5,
          },
          {
            type: "polyline",
            layer: "CURVE",
            points: [
              [0, 0, 0],
              [2, 0, 0],
            ],
            closed: false,
            bulges: [1],
          },
          {
            type: "hatch",
            layer: "FILL",
            boundaries: [
              {
                points: [
                  [0, 0, 0],
                  [1, 0, 0],
                  [1, 1, 0],
                ],
                closed: true,
              },
            ],
          },
        ],
      },
      expanded,
    );
    expect(mapped.lines).toHaveLength(24 + 12 + 3);
    expect(mapped.lines.filter(({ layer }) => layer === "FILL")).toHaveLength(
      3,
    );
  });
  it("fails closed for invalid normalized curves and hatch bounds", () => {
    const expanded = {
      ...capabilities,
      entities: [
        ...capabilities.entities,
        "ellipse",
        "hatch",
      ] as DwgCapabilities["entities"],
    };
    expect(() =>
      mapDwgInterchange(
        {
          ...result,
          entities: [
            {
              type: "polyline",
              layer: "0",
              points: [
                [0, 0, 0],
                [1, 0, 1],
              ],
              closed: false,
              bulges: [1],
            },
          ],
        },
        expanded,
      ),
    ).toThrow(/planar/);
    expect(() =>
      mapDwgInterchange(
        {
          ...result,
          entities: [{ type: "hatch", layer: "0", boundaries: [] }],
        },
        expanded,
      ),
    ).toThrow(/boundary count/);
    expect(() =>
      mapDwgInterchange(
        {
          ...result,
          entities: [
            {
              type: "ellipse",
              layer: "0",
              center: [0, 0, 0],
              majorAxis: [1, 0, 1],
              ratio: 0.5,
            },
          ],
        },
        expanded,
      ),
    ).toThrow(/ellipse parameters/);
  });
  it("normalizes bounded spline, mesh, face, and point entities", () => {
    const expanded = {
      ...capabilities,
      entities: [
        ...capabilities.entities,
        "spline",
        "mesh",
        "face",
        "point",
      ] as DwgCapabilities["entities"],
    };
    const mapped = mapDwgInterchange(
      {
        ...result,
        entities: [
          {
            type: "spline",
            layer: "CURVE",
            degree: 2,
            controlPoints: [
              [0, 0, 0],
              [1, 2, 0],
              [2, 0, 0],
            ],
            knots: [0, 0, 0, 1, 1, 1],
            weights: [1, 0.5, 1],
          },
          {
            type: "mesh",
            layer: "SURFACE",
            vertices: [
              [0, 0, 0],
              [1, 0, 0],
              [1, 1, 0],
              [0, 1, 0],
            ],
            faces: [[0, 1, 2, 3]],
          },
          {
            type: "face",
            layer: "FACE",
            points: [
              [0, 0, 0],
              [1, 0, 0],
              [0, 1, 0],
            ],
          },
          { type: "point", layer: "MARK", position: [2, 3, 4] },
        ],
      },
      expanded,
    );
    expect(mapped.lines).toHaveLength(12 + 4 + 3);
    expect(mapped.points).toEqual([
      { layer: "MARK", position: [0.002, 0.004, 0.003] },
    ]);
  });
  it("rejects adversarial normalized spline and mesh data", () => {
    const expanded = {
      ...capabilities,
      entities: [
        ...capabilities.entities,
        "spline",
        "mesh",
      ] as DwgCapabilities["entities"],
    };
    expect(() =>
      mapDwgInterchange(
        {
          ...result,
          entities: [
            {
              type: "spline",
              layer: "0",
              degree: 11,
              controlPoints: [
                [0, 0, 0],
                [1, 0, 0],
              ],
              knots: [],
            },
          ],
        },
        expanded,
      ),
    ).toThrow(/spline parameters/);
    expect(() =>
      mapDwgInterchange(
        {
          ...result,
          entities: [
            {
              type: "mesh",
              layer: "0",
              vertices: [
                [0, 0, 0],
                [1, 0, 0],
                [0, 1, 0],
              ],
              faces: [[0, 1, 9]],
            },
          ],
        },
        expanded,
      ),
    ).toThrow(/mesh face/);
  });
  it("supports cancellation in the deterministic transport", async () => {
    const controller = new AbortController();
    const pending = new FakeDwgTransport(capabilities, result, 1000).import(
      "drawing.dwg",
      "job-1",
      controller.signal,
    );
    controller.abort();
    await expect(pending).rejects.toThrow(/Cancelled/);
  });
  it("rejects entities not advertised by the adapter", () => {
    expect(() =>
      mapDwgInterchange(
        {
          ...result,
          entities: [
            { type: "line", layer: "0", start: [0, 0, 0], end: [1, 0, 0] },
          ],
        },
        { ...capabilities, entities: ["text"] },
      ),
    ).toThrow(/unadvertised/);
  });
});
