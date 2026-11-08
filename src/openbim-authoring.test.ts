import { describe, expect, it } from "vitest";
import { createEmptyProject } from "./model";
import {
  applyOpenBimChangeSet,
  compareOpenBimProjects,
  diagnoseOpenBimProfile,
  validateOpenBimAuthoring,
} from "./openbim-authoring";

const fixture = () => {
  const project = createEmptyProject("openBIM authoring");
  const productId = project.walls[0]?.id ?? "wall-1";
  if (!project.walls.length)
    project.walls.push({
      id: productId,
      name: "Wall",
      start: [0, 0, 0],
      end: [3, 0, 0],
      height: 3,
      thickness: 0.2,
      material: "plaster",
      levelId: project.activeLevelId,
    });
  project.propertyTemplates = [
    {
      id: "tpl-wall",
      name: "Wall template",
      applicableEntity: "IfcWall",
      properties: [{ name: "FireRating", valueType: "string", required: true }],
    },
  ];
  project.quantityMappings = [
    {
      id: "qto-wall",
      name: "Wall quantities",
      productKind: "wall",
      quantities: [{ name: "NetVolume", source: "volume" }],
    },
  ];
  project.materialAssociations = [
    {
      id: "mat-wall",
      productId,
      kind: "layer",
      materials: [{ name: "Concrete", thickness: 0.2 }],
    },
  ];
  project.distributionSystems = [
    {
      id: "system-1",
      name: "Supply",
      ports: [
        {
          id: "port-a",
          name: "A",
          productId,
          flowDirection: "SOURCE",
          connectedPortIds: ["port-b"],
        },
        {
          id: "port-b",
          name: "B",
          productId,
          flowDirection: "SINK",
          connectedPortIds: ["port-a"],
        },
      ],
    },
  ];
  project.zones = [{ id: "zone-1", name: "Zone", productIds: [productId] }];
  project.schedules = [
    {
      id: "schedule-1",
      name: "Schedule",
      tasks: [
        { id: "task-1", name: "Build", productIds: [productId] },
        { id: "task-2", name: "Inspect", predecessorIds: ["task-1"] },
      ],
    },
  ];
  project.documents = [
    {
      id: "document-1",
      name: "Method",
      location: "docs/method.pdf",
      productIds: [productId],
      taskIds: ["task-1"],
    },
  ];
  project.spatialHierarchy = {
    projectId: project.id,
    site: { id: "site", name: "Site" },
    building: { id: "building", name: "Building" },
  };
  return project;
};

describe("openBIM authoring boundary", () => {
  it("validates templates, quantities, material sets, connectivity, zones, documents, and tasks", () => {
    expect(validateOpenBimAuthoring(fixture())).toEqual([]);
  });

  it("returns deterministic unsupported diagnostics for adversarial relationships", () => {
    const project = fixture();
    project.distributionSystems![0].ports[0].connectedPortIds = ["missing"];
    project.schedules![0].tasks[0].predecessorIds = ["task-2"];
    const diagnostics = validateOpenBimAuthoring(project);
    expect(diagnostics.map(({ code }) => code)).toEqual(
      expect.arrayContaining(["UNKNOWN_CONNECTED_PORT", "TASK_CYCLE"]),
    );
    expect(diagnostics).toEqual(
      [...diagnostics].sort(
        (a, b) => a.path.localeCompare(b.path) || a.code.localeCompare(b.code),
      ),
    );
  });

  it("creates deterministic reviewable deltas and rejects stale/conflicting merges", () => {
    const base = fixture();
    const target = structuredClone(base);
    target.updatedAt = new Date(Date.parse(base.updatedAt) + 1).toISOString();
    target.propertyTemplates![0].name = "Reviewed wall template";
    target.documents!.push({ id: "document-2", name: "Inspection" });
    const first = compareOpenBimProjects(base, target);
    const second = compareOpenBimProjects(base, target);
    expect(first).toEqual(second);
    expect(first.changes.map(({ path }) => path)).toEqual([
      "/propertyTemplates/tpl-wall",
      "/documents/document-2",
    ]);
    expect(applyOpenBimChangeSet(base, first).propertyTemplates![0].name).toBe(
      "Reviewed wall template",
    );
    expect(() =>
      applyOpenBimChangeSet({ ...base, updatedAt: target.updatedAt }, first),
    ).toThrow(/stale/i);
  });

  it("reports bounded profile compatibility without claiming MVD certification", () => {
    const diagnostics = diagnoseOpenBimProfile(fixture(), "reference-view");
    expect(diagnostics.map(({ code }) => code)).toContain(
      "PROFILE_UNSUPPORTED_SCHEDULE_AUTHORING",
    );
  });
});
