import type { ProductionWorkspaceTab } from "./ProductionWorkspace";

export type PrimaryWorkspaceId =
  "design" | "documentation" | "bim" | "site" | "visualize" | "deliver";

export type WorkspaceCommand = {
  id: PrimaryWorkspaceId;
  label: string;
  description: string;
  shortcut: string;
  surface: "design" | "sheet" | "explore" | "production";
  productionTab?: ProductionWorkspaceTab;
};

export const WORKSPACE_COMMANDS: readonly WorkspaceCommand[] = [
  {
    id: "design",
    label: "Design",
    description: "Model, inspect, and author the central design",
    shortcut: "G D",
    surface: "design",
  },
  {
    id: "documentation",
    label: "Documentation",
    description: "Open sheets, annotations, and publishing",
    shortcut: "G S",
    surface: "sheet",
  },
  {
    id: "bim",
    label: "BIM & Coordination",
    description: "Coordinate OpenBIM models and project data",
    shortcut: "G B",
    surface: "production",
    productionTab: "openbim",
  },
  {
    id: "site",
    label: "Site & Reality",
    description: "Work with terrain, surveys, and point clouds",
    shortcut: "G T",
    surface: "production",
    productionTab: "terrain",
  },
  {
    id: "visualize",
    label: "Visualize",
    description: "Explore materials, scenes, and render output",
    shortcut: "G V",
    surface: "explore",
  },
  {
    id: "deliver",
    label: "Deliver",
    description: "Review production documents and readiness",
    shortcut: "G R",
    surface: "production",
    productionTab: "documents",
  },
] as const;

export const workspaceCommand = (id: PrimaryWorkspaceId) => {
  const command = WORKSPACE_COMMANDS.find((item) => item.id === id);
  if (!command) throw new Error(`Unknown workspace: ${id}`);
  return command;
};
