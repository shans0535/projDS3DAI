import { describe, expect, it } from "vitest";
import { WORKSPACE_COMMANDS, workspaceCommand } from "./workspace-navigation";

describe("workspace navigation", () => {
  it("defines the six unique task-oriented enterprise workspaces", () => {
    expect(WORKSPACE_COMMANDS).toHaveLength(6);
    expect(new Set(WORKSPACE_COMMANDS.map(({ id }) => id)).size).toBe(6);
  });

  it("maps direct surfaces and production groups to intentional entry tabs", () => {
    expect(workspaceCommand("design").surface).toBe("design");
    expect(workspaceCommand("documentation").surface).toBe("sheet");
    expect(workspaceCommand("visualize").surface).toBe("explore");
    expect(workspaceCommand("bim").productionTab).toBe("openbim");
    expect(workspaceCommand("site").productionTab).toBe("terrain");
    expect(workspaceCommand("deliver").productionTab).toBe("documents");
  });
});
