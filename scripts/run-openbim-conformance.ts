import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { promisify } from "node:util";
import { createBcfArchive, importBcfArchive } from "../src/bcf-archive";
import {
  createConstructionQualification,
  evaluateConstructionQualification,
} from "../src/construction-qualification";
import { parseIdsValidationResults } from "../src/ids-results";
import {
  createIdsAdapter,
  runConformanceSuite,
  type ConformanceAdapter,
} from "../src/openbim-conformance";
import {
  normalizeProject,
  type CoordinationIssue,
  type Project,
} from "../src/model";
import packageJson from "../package.json" with { type: "json" };

const execFileAsync = promisify(execFile);
const root = resolve(
  dirname(new URL(import.meta.url).pathname.replace(/^\/(.:)/, "$1")),
  "..",
);
const fixtureRoot = join(root, "fixtures", "openbim");
const manifest = JSON.parse(
  await readFile(join(fixtureRoot, "suite.v1.json"), "utf8"),
);
const project = normalizeProject(
  JSON.parse(
    await readFile(
      join(fixtureRoot, "project", "minimal-project.json"),
      "utf8",
    ),
  ),
);
const python =
  process.platform === "win32"
    ? join(root, ".venv", "Scripts", "python.exe")
    : join(root, ".venv", "bin", "python");

const bcfAdapter: ConformanceAdapter = {
  available: true,
  implementation: "FORM AI BCF 3 archive importer/exporter",
  async execute(fixture, bytes) {
    const source = JSON.parse(new TextDecoder().decode(bytes)) as {
      projectId: string;
      issue: CoordinationIssue;
    };
    if (source.projectId !== project.id)
      throw new Error("BCF fixture belongs to a different project");
    const bcfProject: Project = {
      ...project,
      coordinationIssues: [source.issue],
    };
    const qualification = createConstructionQualification(bcfProject);
    const archive = createBcfArchive(
      bcfProject,
      qualification,
      evaluateConstructionQualification(bcfProject, qualification),
    );
    const imported = importBcfArchive(archive, {
      id: project.id,
      coordinationIssues: [],
    }).issues.find(({ id }) => id === source.issue.id)!;
    const expected = source.issue;
    const viewpointMatches =
      imported.viewpoint?.projection === expected.viewpoint?.projection &&
      imported.viewpoint?.viewToWorldScale ===
        expected.viewpoint?.viewToWorldScale &&
      JSON.stringify(imported.viewpoint?.position) ===
        JSON.stringify(expected.viewpoint?.position) &&
      JSON.stringify(imported.viewpoint?.target) ===
        JSON.stringify(expected.viewpoint?.target) &&
      JSON.stringify(imported.viewpoint?.upVector) ===
        JSON.stringify(expected.viewpoint?.upVector);
    const snapshotMatches =
      imported.snapshot?.mimeType === expected.snapshot?.mimeType &&
      imported.snapshot?.data === expected.snapshot?.data;
    const componentsMatch =
      JSON.stringify([...(imported.components?.selection ?? [])].sort()) ===
        JSON.stringify([...(expected.components?.selection ?? [])].sort()) &&
      JSON.stringify(imported.components?.visibility) ===
        JSON.stringify(expected.components?.visibility) &&
      JSON.stringify(imported.components?.coloring) ===
        JSON.stringify(expected.components?.coloring);
    return {
      outcome: "supported",
      diagnostics: [],
      invariants: {
        "bcf.perspective-or-orthogonal": viewpointMatches,
        "bcf.snapshot": snapshotMatches,
        "bcf.component-state": componentsMatch,
      },
      outputBytes: archive.byteLength,
      entityCount: 1,
      evidence: ["src/bcf-archive.test.ts", "src/bcf-archive.ts", fixture.path],
    };
  },
};

const ifcAdapter: ConformanceAdapter = {
  available: true,
  implementation: "IfcOpenShell export/import adapters",
  async execute(fixture, bytes) {
    const directory = join(root, ".openbim-conformance-work");
    await rm(directory, { recursive: true, force: true });
    await mkdir(directory, { recursive: true });
    try {
      const inputIfc = join(directory, "input.ifc");
      const importedJson = join(directory, "imported.json");
      const outputIfc = join(directory, "roundtrip.ifc");
      await writeFile(inputIfc, bytes);
      await execFileAsync(
        python,
        [
          join(root, "services", "bim", "import_ifc.py"),
          inputIfc,
          importedJson,
        ],
        { timeout: fixture.limits.maxDurationMs },
      );
      await execFileAsync(
        python,
        [
          join(root, "services", "bim", "export_ifc.py"),
          importedJson,
          outputIfc,
        ],
        { timeout: fixture.limits.maxDurationMs },
      );
      const imported = JSON.parse(
        await readFile(importedJson, "utf8"),
      ) as Project;
      const output = await readFile(outputIfc);
      const ids = (key: keyof Project) =>
        Array.isArray(imported[key])
          ? (imported[key] as Array<{ id?: string }>)
              .map((item) => item.id)
              .filter(Boolean)
              .sort()
          : [];
      const semanticIds = [
        "wall-1",
        "slab-1",
        "door-1",
        "room-1",
        "column-1",
        "beam-1",
      ];
      const importedIds = [
        "walls",
        "slabs",
        "openings",
        "rooms",
        "columns",
        "beams",
      ].flatMap((key) => ids(key as keyof Project));
      const wall = imported.walls.find(({ id }) => id === "wall-1");
      const pset = imported.propertySets.find(({ id }) => id === "pset-fire");
      const room = imported.rooms.find(({ id }) => id === "room-1");
      const semantics = imported as Project & Record<string, unknown>;
      const spatial = semantics.spatialHierarchy as
        | {
            site?: { id?: string };
            building?: { id?: string };
            storeyIds?: string[];
          }
        | undefined;
      const systems = semantics.distributionSystems as
        Array<{ id?: string; ports?: Array<{ id?: string }> }> | undefined;
      const schedules = semantics.schedules as
        Array<{ id?: string; tasks?: Array<{ id?: string }> }> | undefined;
      return {
        outcome: "supported",
        diagnostics: [],
        invariants: {
          "ifc.entity-identity": semanticIds.every((id) =>
            importedIds.includes(id),
          ),
          "ifc.properties":
            wall?.propertySetIds?.includes("pset-fire") === true &&
            pset?.properties.FireRating === "REI60",
          "ifc.quantities": room?.area === 20 && room.perimeter === 18,
          "ifc.spatial-hierarchy":
            spatial?.site?.id === "site-1" &&
            spatial.building?.id === "building-1" &&
            spatial.storeyIds?.[0] === "ground",
          "ifc.groups-systems-ports":
            (semantics.zones as Array<{ id?: string }>)?.[0]?.id === "zone-1" &&
            (semantics.groups as Array<{ id?: string }>)?.[0]?.id ===
              "group-1" &&
            systems?.[0]?.id === "system-1" &&
            systems[0].ports?.[0]?.id === "port-1",
          "ifc.materials-documents":
            (semantics.materialAssociations as Array<{ id?: string }>)?.[0]
              ?.id === "material-1" &&
            (semantics.documents as Array<{ id?: string }>)?.[0]?.id ===
              "document-1",
          "ifc.owner-schedule":
            (semantics.ownerMetadata as { application?: string })
              ?.application === "FORM AI Studio" &&
            schedules?.[0]?.id === "schedule-1" &&
            schedules[0].tasks?.[0]?.id === "task-1",
        },
        outputBytes: output.byteLength,
        entityCount: importedIds.length,
        evidence: [
          "services/bim/export_ifc.py",
          "services/bim/import_ifc.py",
          "services/bim/test_export_ifc.py",
          fixture.path,
        ],
      };
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  },
};

const report = await runConformanceSuite(manifest, {
  implementationVersion: packageJson.version,
  readFixture: (path) => readFile(join(fixtureRoot, path)),
  sha256: async (bytes) => createHash("sha256").update(bytes).digest("hex"),
  adapters: {
    ifc: ifcAdapter,
    bcf: bcfAdapter,
    ids: createIdsAdapter(project, parseIdsValidationResults),
  },
});
process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
process.exitCode = report.summary.fail ? 1 : 0;
