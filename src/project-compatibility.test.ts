import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  CURRENT_PROJECT_SCHEMA_VERSION,
  exportProjectToIntermediateVersion,
  migrateProjectDocument,
  migrateStoredProject,
  PERSISTED_PROJECT_DOMAINS,
  RETAINED_PROJECT_SCHEMA_VERSIONS,
} from "./project-compatibility";

const fixture = (version: 1 | 2 | 3) =>
  readFileSync(
    fileURLToPath(
      new URL(
        `../fixtures/projects/schema-v${version}.formai.json`,
        import.meta.url,
      ),
    ),
    "utf8",
  );

const canonical = (value: unknown) => JSON.stringify(value);

describe("project compatibility policy", () => {
  it("retains three schemas and records every persisted project domain", () => {
    expect(RETAINED_PROJECT_SCHEMA_VERSIONS).toEqual([1, 2, 3]);
    expect(CURRENT_PROJECT_SCHEMA_VERSION).toBe(3);
    expect(PERSISTED_PROJECT_DOMAINS).toEqual([
      "identity-and-levels",
      "bim-semantics",
      "architecture",
      "direct-modeling-and-components",
      "documentation-and-publishing",
      "federation-and-coordination",
      "ai-audit-and-ids-results",
      "point-clouds",
      "site-terrain-and-roads",
      "visualization",
      "authoring-and-skp-semantics",
    ]);
  });

  for (const version of RETAINED_PROJECT_SCHEMA_VERSIONS) {
    it(`reads golden schema v${version} and writes current deterministically`, () => {
      const source = fixture(version);
      const first = migrateProjectDocument(JSON.parse(source));
      const second = migrateProjectDocument(JSON.parse(source));

      expect(first.project.schemaVersion).toBe(CURRENT_PROJECT_SCHEMA_VERSION);
      expect(first.sourceVersion).toBe(version);
      expect(canonical(first.project)).toBe(canonical(second.project));
      expect(first.project.name).toBe("Compatibility Golden Project");
      expect(first.project.walls).toHaveLength(1);
      expect(first.project.sheets).toHaveLength(1);
      expect(first.project.visualization.cameras).toHaveLength(1);
      expect(first.project.authoring.version).toBe(1);
      expect(first.project.site?.terrainPoints).toHaveLength(1);
    });
  }

  it("creates an exact recovery copy before replacing an old project", () => {
    const original = fixture(1);
    const events: string[] = [];
    let stored = original;
    let recovery = "";
    const result = migrateStoredProject({
      read: () => stored,
      writeRecoveryCopy: (contents) => {
        events.push("recovery");
        recovery = contents;
      },
      write: (contents) => {
        events.push("write");
        stored = contents;
      },
    });

    expect(events).toEqual(["recovery", "write"]);
    expect(recovery).toBe(original);
    expect(JSON.parse(stored).schemaVersion).toBe(3);
    expect(result.migrated).toBe(true);
  });

  it("leaves source unchanged when migration fails", () => {
    const original = fixture(2);
    const broken = JSON.parse(original);
    delete broken.walls;
    let stored = JSON.stringify(broken);
    const before = stored;
    let recovery = "";
    let writes = 0;

    expect(() =>
      migrateStoredProject({
        read: () => stored,
        writeRecoveryCopy: (contents) => {
          recovery = contents;
        },
        write: (contents) => {
          writes += 1;
          stored = contents;
        },
      }),
    ).toThrow();
    expect(stored).toBe(before);
    expect(recovery).toBe(before);
    expect(writes).toBe(0);
  });

  it("exports a validated intermediate schema with explicit loss diagnostics", () => {
    const current = migrateProjectDocument(JSON.parse(fixture(3))).project;
    const exported = exportProjectToIntermediateVersion(current);

    expect(exported.document.schemaVersion).toBe(2);
    expect(exported.document.visualization).toBeUndefined();
    expect(exported.document.walls).toEqual(current.walls);
    expect(exported.diagnostics).toEqual([
      expect.objectContaining({ severity: "warning", code: "DOWNGRADE_LOSSY" }),
    ]);
    expect(
      migrateProjectDocument(exported.document).project.schemaVersion,
    ).toBe(3);
  });
});
