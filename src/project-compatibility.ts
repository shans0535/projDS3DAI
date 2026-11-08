import type { Project } from "./model";
import { prepareProjectDocument } from "./project-document";

export const CURRENT_PROJECT_SCHEMA_VERSION = 3 as const;
export const RETAINED_PROJECT_SCHEMA_VERSIONS = [1, 2, 3] as const;
export type RetainedProjectSchemaVersion =
  (typeof RETAINED_PROJECT_SCHEMA_VERSIONS)[number];

export const PERSISTED_PROJECT_DOMAINS = [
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
] as const;

export type MigrationDiagnostic = {
  severity: "info" | "warning";
  code: string;
  message: string;
  path?: string;
};

export type ProjectMigrationResult = {
  project: Project;
  sourceVersion: RetainedProjectSchemaVersion;
  targetVersion: typeof CURRENT_PROJECT_SCHEMA_VERSION;
  migrated: boolean;
  diagnostics: MigrationDiagnostic[];
};

const sourceVersionOf = (input: unknown): RetainedProjectSchemaVersion => {
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw new Error("Project document must be an object");
  const version = (input as Record<string, unknown>).schemaVersion;
  if (
    !RETAINED_PROJECT_SCHEMA_VERSIONS.includes(
      version as RetainedProjectSchemaVersion,
    )
  )
    throw new Error(
      `Project schema ${String(version)} is not retained; supported versions are ${RETAINED_PROJECT_SCHEMA_VERSIONS.join(", ")}`,
    );
  return version as RetainedProjectSchemaVersion;
};

export function migrateProjectDocument(input: unknown): ProjectMigrationResult {
  const sourceVersion = sourceVersionOf(input);
  const project = prepareProjectDocument(structuredClone(input));
  return {
    project,
    sourceVersion,
    targetVersion: CURRENT_PROJECT_SCHEMA_VERSION,
    migrated: sourceVersion !== CURRENT_PROJECT_SCHEMA_VERSION,
    diagnostics:
      sourceVersion === CURRENT_PROJECT_SCHEMA_VERSION
        ? []
        : [
            {
              severity: "info",
              code: "PROJECT_SCHEMA_MIGRATED",
              message: `Project schema ${sourceVersion} was read and converted in memory to schema ${CURRENT_PROJECT_SCHEMA_VERSION}; writes use only the current schema.`,
              path: "/schemaVersion",
            },
          ],
  };
}

export type IntermediateProjectExport = {
  document: Record<string, unknown>;
  targetVersion: 2;
  diagnostics: MigrationDiagnostic[];
};

export function exportProjectToIntermediateVersion(
  project: Project,
  targetVersion: 2 = 2,
): IntermediateProjectExport {
  const current = prepareProjectDocument(structuredClone(project));
  const document = structuredClone(current) as unknown as Record<
    string,
    unknown
  >;
  document.schemaVersion = targetVersion;
  for (const key of [
    "visualization",
    "aiAuditRecords",
    "idsValidationRuns",
    "pointCloudDatasets",
    "authoring",
    "skpScene",
    "roads",
  ])
    delete document[key];
  const site = document.site as Record<string, unknown> | undefined;
  if (site) {
    delete site.georeference;
    delete site.climateSummary;
  }
  return {
    document,
    targetVersion,
    diagnostics: [
      {
        severity: "warning",
        code: "DOWNGRADE_LOSSY",
        message:
          "Schema 2 export omits visualization, AI/IDS evidence, point clouds, authoring/SKP semantics, roads, and newer site metadata. Keep the schema 3 source as the authoritative project.",
      },
    ],
  };
}

export type MigrationStorage = {
  read(): string;
  write(contents: string): void;
  writeRecoveryCopy(contents: string): void;
};

export function migrateStoredProject(
  storage: MigrationStorage,
): ProjectMigrationResult {
  const source = storage.read();
  const parsed: unknown = JSON.parse(source);
  const version = sourceVersionOf(parsed);
  if (version === CURRENT_PROJECT_SCHEMA_VERSION)
    return migrateProjectDocument(parsed);

  storage.writeRecoveryCopy(source);
  const result = migrateProjectDocument(parsed);
  storage.write(JSON.stringify(result.project, null, 2));
  return result;
}
