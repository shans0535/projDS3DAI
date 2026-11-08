import { describe, expect, it } from "vitest";
import {
  createEmptyProject,
  normalizeProject,
  type RoadCorridor,
  type TerrainPoint,
} from "./model";
import {
  applyRoadGradingPreview,
  interpolateProfile,
  previewRoadGrading,
  roadMesh,
  stationRoad,
  validateRoadCorridor,
} from "./road-corridor";
import {
  prepareProjectDocument,
  validateProjectDocument,
} from "./project-document";
import { useEditorStore } from "./store";

const road = (): RoadCorridor => ({
  id: "road-1",
  name: "Access",
  alignment: [
    [0, 0],
    [10, 0],
    [20, 10],
  ],
  profile: [
    { station: 0, elevation: 1 },
    { station: 10, elevation: 2 },
    { station: 24.1421356237, elevation: 3 },
  ],
  width: 6,
  crossfall: 0.02,
  sideSlopes: { cut: 2, fill: 3 },
  catchWidth: 15,
  material: "asphalt",
  provenance: { source: "Design brief", createdAt: "2026-01-01T00:00:00.000Z" },
});
const terrain: TerrainPoint[] = Array.from({ length: 9 }, (_, i) => ({
  id: `p-${i}`,
  position: [i * 2, i % 2 ? 2 : 0, (i % 3) - 1],
}));

describe("durable road corridors", () => {
  it("stations and meshes deterministically with offset edges", () => {
    const stations = stationRoad(road(), 5),
      mesh = roadMesh(road(), 5);
    expect(stations[0]).toMatchObject({ station: 0, center: [0, 1, 0] });
    expect(interpolateProfile(road().profile, 5)).toBeCloseTo(1.5);
    expect(stations[0].left[2]).toBeCloseTo(3);
    expect(stations[0].left[1]).toBeCloseTo(1.06);
    expect(stations[0].right[1]).toBeCloseTo(0.94);
    expect(mesh.positions).toHaveLength(stations.length * 6);
    expect(mesh.indices).toHaveLength((stations.length - 1) * 6);
    expect(roadMesh(road(), 5)).toEqual(mesh);
  });

  it("normalizes legacy documents and round-trips strict road data", () => {
    const legacy = createEmptyProject("Legacy") as unknown as Record<
      string,
      unknown
    >;
    delete legacy.roads;
    expect(normalizeProject(legacy as never).roads).toEqual([]);
    const project = createEmptyProject("Roads");
    project.roads = [road()];
    const loaded = prepareProjectDocument(JSON.parse(JSON.stringify(project)));
    expect(loaded.roads).toEqual(project.roads);
    expect(validateProjectDocument(loaded)).toEqual([]);
  });

  it("rejects malformed and unbounded corridor architecture", () => {
    const bad = {
      ...road(),
      width: 0,
      alignment: [
        [0, 0],
        [0, 0],
      ] as Array<[number, number]>,
      profile: [
        { station: 1, elevation: 0 },
        { station: 1, elevation: 2 },
      ],
    };
    expect(validateRoadCorridor(bad).length).toBeGreaterThanOrEqual(3);
    expect(
      validateRoadCorridor({
        ...road(),
        profile: [
          { station: 0, elevation: 0 },
          { station: 30, elevation: 2 },
        ],
      }),
    ).toContain(
      "Profile stations must be finite, within the alignment, and strictly increasing",
    );
    expect(() =>
      stationRoad(
        {
          ...road(),
          alignment: [
            [0, 0],
            [5000, 0],
          ],
          profile: [
            { station: 0, elevation: 0 },
            { station: 5000, elevation: 0 },
          ],
        },
        0.5,
      ),
    ).toThrow(/limited/);
    const project = createEmptyProject("Bad");
    project.roads = [bad];
    expect(
      validateProjectDocument(project).some(({ path }) => path === "/roads/0"),
    ).toBe(true);
    expect(validateRoadCorridor(null)).toContain(
      "Road corridor must be an object",
    );
    expect(
      validateRoadCorridor({ ...road(), crossfall: Number.NaN }),
    ).toContain("Crossfall must be within +/-25%");
    expect(
      validateRoadCorridor({
        ...road(),
        alignment: Array.from(
          { length: 2049 },
          (_, i) => [i, 0] as [number, number],
        ),
      }),
    ).toContain("Alignment requires 2..2048 bounded XZ points");
  });

  it("previews immutably and rejects stale revision, terrain, and road hashes", () => {
    const source = structuredClone(terrain),
      corridor = road(),
      preview = previewRoadGrading(corridor, source, "r1");
    expect(source).toEqual(terrain);
    expect(preview.points).not.toBe(source);
    expect(preview.affectedPointIds.length).toBeGreaterThan(0);
    expect(applyRoadGradingPreview("r1", corridor, source, preview)).toEqual(
      preview.points,
    );
    expect(() =>
      applyRoadGradingPreview("r2", corridor, source, preview),
    ).toThrow(/stale/);
    expect(() =>
      applyRoadGradingPreview(
        "r1",
        corridor,
        [...source, { id: "new", position: [1, 1, 1] }],
        preview,
      ),
    ).toThrow(/terrain changed/);
    expect(() =>
      applyRoadGradingPreview("r1", { ...corridor, width: 7 }, source, preview),
    ).toThrow(/road changed/);
    const tampered = structuredClone(preview);
    tampered.points[0].position[1] += 10;
    expect(() =>
      applyRoadGradingPreview("r1", corridor, source, tampered),
    ).toThrow(/output was modified/);
  });

  it("supports immutable store CRUD, atomic apply, and undo", () => {
    const project = createEmptyProject("Store roads");
    project.site!.terrainPoints = structuredClone(terrain);
    useEditorStore.getState().replaceProject(project);
    const input = road();
    useEditorStore.getState().createRoad(input);
    input.name = "mutated";
    expect(useEditorStore.getState().project.roads[0].name).toBe("Access");
    const preview = useEditorStore.getState().previewRoadGrading("road-1");
    useEditorStore.getState().applyRoadGrading(preview);
    expect(useEditorStore.getState().project.site!.terrainPoints).toEqual(
      preview.points,
    );
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().project.site!.terrainPoints).toEqual(
      terrain,
    );
    const stale = useEditorStore.getState().previewRoadGrading("road-1");
    useEditorStore.getState().updateSite({ elevation: 4 });
    expect(() => useEditorStore.getState().applyRoadGrading(stale)).toThrow(
      /stale/,
    );
  });
});
