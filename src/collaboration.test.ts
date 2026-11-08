import { describe, expect, it } from "vitest";
import {
  createProjectPackageManifest,
  exportProjectPackageManifest,
  importProjectPackageManifest,
  transitionIssue,
  validateProjectPackageManifest,
} from "./collaboration";
import { createEmptyProject, type CoordinationIssue } from "./model";
import { useEditorStore } from "./store";

const at = "2026-04-01T10:00:00.000Z";
const issue = (): CoordinationIssue => ({
  id: "issue-1",
  title: "Review opening",
  description: "Opening needs coordination",
  status: "open",
  priority: "high",
  assignedTo: "Architecture",
  comments: [],
  revision: 0,
  events: [],
  createdAt: at,
  updatedAt: at,
});

describe("local-first collaboration exchange", () => {
  it("enforces role transitions and leaves rejected inputs unchanged", () => {
    const original = issue();
    const rejected = transitionIssue(original, "closed", "author", "Alex", {
      at,
      eventId: "event-rejected",
    });
    expect(rejected.ok).toBe(false);
    expect(original).toEqual(issue());

    const accepted = transitionIssue(
      original,
      "in-progress",
      "author",
      "Alex",
      { at, eventId: "event-1" },
    );
    expect(accepted).toMatchObject({
      ok: true,
      issue: { status: "in-progress", revision: 1 },
      event: {
        id: "event-1",
        issueId: "issue-1",
        revision: 1,
        fromStatus: "open",
        toStatus: "in-progress",
      },
    });
  });

  it("creates immutable checksum manifests and binds imports to project and optional revision", async () => {
    const project = createEmptyProject("Exchange");
    project.updatedAt = at;
    project.coordinationIssues = [issue()];
    const manifest = await createProjectPackageManifest(
      project,
      { author: "Alex", organization: "Example Studio" },
      [
        {
          id: "model",
          name: "model.ifc",
          mediaType: "application/x-step",
          bytes: new TextEncoder().encode("ISO-10303-21;"),
        },
      ],
      { createdAt: at },
    );
    expect(manifest.documents[0]).toMatchObject({
      size: 13,
      sha256:
        "f173fe44447b57a79ca85a732c31c5fb5fca41fcef440054a099df01e02a037b",
    });
    expect(Object.isFrozen(manifest)).toBe(true);
    const json = exportProjectPackageManifest(manifest);
    expect(
      importProjectPackageManifest(json, {
        projectId: project.id,
        projectRevision: at,
      }),
    ).toEqual(manifest);
    expect(() =>
      importProjectPackageManifest(json, { projectId: "other" }),
    ).toThrow(/different project/);
    expect(() =>
      importProjectPackageManifest(json, {
        projectId: project.id,
        projectRevision: "2026-04-02T00:00:00.000Z",
      }),
    ).toThrow(/different project revision/);
  });

  it("rejects unsafe document metadata", async () => {
    const project = createEmptyProject("Unsafe");
    await expect(
      createProjectPackageManifest(
        project,
        { author: "Alex", organization: "Studio" },
        [
          {
            id: "bad",
            name: "../model.ifc",
            mediaType: "application/x-step",
            bytes: new Uint8Array(),
          },
        ],
      ),
    ).rejects.toThrow(/name is invalid/);
    expect(validateProjectPackageManifest({})).toContain(
      "Unsupported manifest schema version",
    );
  });

  it("persists accepted issue events atomically with undo and does not mutate on rejection", () => {
    const project = createEmptyProject("Workflow");
    project.coordinationIssues = [issue()];
    useEditorStore.getState().replaceProject(project);
    expect(
      useEditorStore
        .getState()
        .transitionCoordinationIssue("issue-1", "closed", "author", "Alex"),
    ).toBe(false);
    expect(useEditorStore.getState().history).toHaveLength(0);
    expect(useEditorStore.getState().project.coordinationIssues[0].status).toBe(
      "open",
    );

    expect(
      useEditorStore
        .getState()
        .transitionCoordinationIssue(
          "issue-1",
          "in-progress",
          "author",
          "Alex",
        ),
    ).toBe(true);
    expect(
      useEditorStore.getState().project.coordinationIssues[0],
    ).toMatchObject({ status: "in-progress", revision: 1 });
    expect(
      useEditorStore.getState().project.coordinationIssues[0].events,
    ).toHaveLength(1);
    useEditorStore.getState().undo();
    expect(
      useEditorStore.getState().project.coordinationIssues[0],
    ).toMatchObject({ status: "open", revision: 0, events: [] });
  });

  it("normalizes legacy issue history fields", () => {
    const project = createEmptyProject("Legacy");
    project.coordinationIssues = [
      { ...issue(), revision: undefined, events: undefined },
    ];
    useEditorStore.getState().replaceProject(project);
    expect(
      useEditorStore.getState().project.coordinationIssues[0],
    ).toMatchObject({ revision: 0, events: [] });
  });
});
