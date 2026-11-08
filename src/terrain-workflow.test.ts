import { describe, expect, it } from "vitest";
import type { Georeference, RoadCorridor, TerrainPoint } from "./model";
import {
  TerrainWorkflowController,
  TerrainWorkflowError,
} from "./terrain-workflow";

const terrain: TerrainPoint[] = [
  { id: "p-1", position: [0, 0, 0] },
  { id: "p-2", position: [5, 1, 0] },
  { id: "p-3", position: [0, 2, 5] },
];
const road: RoadCorridor = {
  id: "road-1",
  name: "Access",
  alignment: [
    [0, 0],
    [10, 0],
  ],
  profile: [
    { station: 0, elevation: 0 },
    { station: 10, elevation: 1 },
  ],
  width: 6,
  crossfall: 0.02,
  sideSlopes: { cut: 2, fill: 3 },
  catchWidth: 15,
  material: "asphalt",
  provenance: { source: "brief", createdAt: "2026-01-01T00:00:00.000Z" },
};
const document = () => ({
  revision: "r1",
  terrain: structuredClone(terrain),
  roads: [structuredClone(road)],
});
const georeference: Georeference = {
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
  provenance: { source: "test" },
};

describe("terrain workflow controller", () => {
  it("previews deterministic sculpt IDs and commits atomically with undo", () => {
    const controller = new TerrainWorkflowController();
    const operation = {
      kind: "raise-lower" as const,
      center: [0, 0] as [number, number],
      radius: 8,
      strength: 2,
    };
    const first = controller.preview(document(), operation);
    const second = controller.preview(document(), operation);
    expect(second).toEqual(first);
    expect(first.id).toMatch(/^terrain-preview-/);
    expect(first.diagnostics[0].id).toMatch(/^terrain-diagnostic-/);
    expect(first.affectedPointIds).toEqual(["p-1", "p-2", "p-3"]);
    const committed = controller.apply(document(), first, "r2");
    expect(committed.document.terrain).toEqual(first.terrain);
    expect(document().terrain).toEqual(terrain);
    expect(controller.undo(committed.document, committed.undo)).toEqual(
      document(),
    );
  });

  it("binds apply to the exact preview and current revision and supports cancel", () => {
    const controller = new TerrainWorkflowController();
    const preview = controller.preview(document(), {
      kind: "smooth",
      center: [0, 0],
      radius: 8,
      strength: 0.5,
    });
    expect(() =>
      controller.apply({ ...document(), revision: "r9" }, preview, "r10"),
    ).toThrow(/stale: revision/);
    const tampered = structuredClone(preview);
    tampered.terrain[0].position[1] += 1;
    expect(() => controller.apply(document(), tampered, "r2")).toThrow(
      /modified/,
    );
    expect(controller.cancel(preview.id)).toBe(true);
    expect(() => controller.apply(document(), preview, "r2")).toThrow(
      /missing or cancelled/,
    );
  });

  it("imports with deterministic IDs and rejects append collisions", () => {
    const controller = new TerrainWorkflowController();
    const text = JSON.stringify({
      type: "LineString",
      coordinates: [
        [0, 0, 1],
        [1, 0, 2],
        [0, 1, 3],
      ],
    });
    const operation = {
      kind: "import" as const,
      format: "geojson" as const,
      text,
      sourceCrs: "EPSG:3857",
      georeference,
      idPrefix: "local",
      mode: "replace" as const,
    };
    const preview = controller.preview(document(), operation);
    expect(preview.terrain.map(({ id }) => id)).toEqual([
      "local-000001",
      "local-000002",
      "local-000003",
    ]);
    const existing = {
      ...document(),
      terrain: [
        { id: "local-000001", position: [0, 0, 0] as [number, number, number] },
      ],
    };
    expect(() =>
      controller.preview(existing, { ...operation, mode: "append" }),
    ).toThrow(/collide/);
  });

  it("validates bounded complete road vertical profiles and grade", () => {
    const controller = new TerrainWorkflowController();
    const valid = controller.preview(document(), {
      kind: "road-profile",
      roadId: "road-1",
      profile: [
        { station: 0, elevation: 1 },
        { station: 5, elevation: 2 },
        { station: 10, elevation: 2 },
      ],
    });
    expect(valid.roads[0].profile).toHaveLength(3);
    expect(() =>
      controller.preview(document(), {
        kind: "road-profile",
        roadId: "road-1",
        profile: [
          { station: 0, elevation: 0 },
          { station: 5, elevation: 4 },
          { station: 10, elevation: 1 },
        ],
      }),
    ).toThrow(/grade/);
    expect(() =>
      controller.preview(document(), {
        kind: "road-profile",
        roadId: "road-1",
        profile: [
          { station: 1, elevation: 0 },
          { station: 10, elevation: 1 },
        ],
      }),
    ).toThrow(/station 0/);
    expect(() => controller.apply(document(), valid, "r1")).toThrow(
      TerrainWorkflowError,
    );
  });
});
