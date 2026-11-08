import { describe, expect, it } from "vitest";
import {
  composeIfcPlacement,
  migrateIfcGeometryDocument,
  parseIfcGeometryDocument,
  selectIfcGeometryFallback,
  type IfcGeometryRepresentationV1,
  type Matrix4,
} from "./ifc-advanced-geometry";

const identity = [
  1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1,
] as const satisfies Matrix4;
const geometry = (
  overrides: Partial<IfcGeometryRepresentationV1> = {},
): IfcGeometryRepresentationV1 => ({
  id: "g1",
  kind: "advanced-brep",
  units: "mm",
  placementChain: [identity],
  tolerance: { linear: 0.01, angularRadians: 1e-6, chord: 0.02 },
  capabilities: {
    nativeEditable: false,
    exactSourceAvailable: true,
    proxyAvailable: true,
  },
  source: {
    encoding: "step-fragment",
    sha256: "a".repeat(64),
    data: "IFCADVANCEDBREP(...)",
  },
  ...overrides,
});

describe("IFC advanced geometry", () => {
  it("accepts every advanced representation and rejects non-deterministic tolerances", () => {
    const kinds = [
      "mapped-item",
      "tessellated",
      "faceted-brep",
      "advanced-brep",
      "csg",
      "swept-disk",
      "sectioned-solid",
      "surface-model",
      "curve",
      "representation-map",
    ] as const;
    expect(
      parseIfcGeometryDocument({
        schemaVersion: 1,
        representations: kinds.map((kind, index) =>
          geometry({ id: `g${index}`, kind }),
        ),
      }).representations,
    ).toHaveLength(10);
    expect(() =>
      parseIfcGeometryDocument({
        schemaVersion: 1,
        representations: [
          geometry({ tolerance: { linear: 0, angularRadians: 1, chord: 1 } }),
        ],
      }),
    ).toThrow("tolerance");
  });

  it("selects native, immutable, then proxy without inventing editability", () => {
    expect(
      selectIfcGeometryFallback(
        geometry({
          capabilities: {
            nativeEditable: true,
            exactSourceAvailable: true,
            proxyAvailable: true,
          },
        }),
        true,
      ).mode,
    ).toBe("editable-native");
    const exact = selectIfcGeometryFallback(geometry(), false);
    expect(exact.mode).toBe("immutable-exact");
    expect(exact.representation?.source?.data).toBe("IFCADVANCEDBREP(...)");
    expect(selectIfcGeometryFallback(geometry(), true).mode).toBe(
      "bounded-proxy",
    );
    expect(
      selectIfcGeometryFallback(
        geometry({
          source: undefined,
          capabilities: {
            nativeEditable: false,
            exactSourceAvailable: false,
            proxyAvailable: false,
          },
        }),
        true,
      ).diagnostics[0].code,
    ).toBe("EDITABILITY_UNAVAILABLE");
  });

  it("migrates v0 deterministically and fails closed on unknown versions", () => {
    const { tolerance: _ignored, ...legacy } = geometry();
    expect(
      migrateIfcGeometryDocument({
        schemaVersion: 0,
        tolerance: 0.5,
        items: [legacy],
      }).representations[0].tolerance,
    ).toEqual({ linear: 0.5, chord: 0.5, angularRadians: 1e-6 });
    expect(() => migrateIfcGeometryDocument({ schemaVersion: 2 })).toThrow(
      "No safe",
    );
  });

  it("handles unit-scaled georeferenced origins and placement chains deterministically", () => {
    const translated = [
      1, 0, 0, 10, 0, 1, 0, 20, 0, 0, 1, 30, 0, 0, 0, 1,
    ] as const satisfies Matrix4;
    const result = composeIfcPlacement(
      geometry({
        placementChain: [identity, translated],
        georeference: {
          crs: "EPSG:3857",
          eastings: 1_000_000,
          northings: 2_000_000,
          orthogonalHeight: 3000,
          originShift: [-1_000_000, -2_000_000, 0],
        },
      }),
    );
    expect(result.metresPerUnit).toBe(0.001);
    expect(result.worldOriginMetres).toEqual([0, 0, 3]);
    expect(result.matrix[3]).toBe(10);
  });
});
