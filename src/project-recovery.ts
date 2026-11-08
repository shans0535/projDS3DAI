import type { Project } from "./model";
import { migrateProjectDocument } from "./project-compatibility";

export type StartupProjectState = {
  saved: Project | null;
  recovery: Project | null;
  errors: string[];
};

const parseSnapshot = (
  label: string,
  contents: string | null,
  errors: string[],
): Project | null => {
  if (!contents) return null;
  try {
    return migrateProjectDocument(JSON.parse(contents)).project;
  } catch (error) {
    errors.push(
      `${label}: ${error instanceof Error ? error.message : String(error)}`,
    );
    return null;
  }
};

export const resolveStartupProjects = (
  savedContents: string | null,
  recoveryContents: string | null,
): StartupProjectState => {
  const errors: string[] = [];
  return {
    saved: parseSnapshot("Saved project", savedContents, errors),
    recovery: parseSnapshot("Recovery project", recoveryContents, errors),
    errors,
  };
};
