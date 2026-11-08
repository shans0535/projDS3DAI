import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import {
  createConstructionQualification,
  evaluateConstructionQualification,
} from "./construction-qualification";
import {
  BCF_IMPORT_LIMITS,
  createBcfArchive,
  importBcfArchive,
} from "./bcf-archive";
import { createEmptyProject } from "./model";
import { useEditorStore } from "./store";

const timestamp = "2026-01-01T00:00:00.000Z";

describe("BCF archive exchange", () => {
  it("writes BCF 3 project, markup, comments, and viewpoints", () => {
    const project = createEmptyProject("Coordination & review");
    project.coordinationIssues.push({
      id: "issue/one",
      title: "Beam < wall",
      description: "Review & resolve",
      status: "open",
      priority: "high",
      assignedTo: "Structural lead",
      createdAt: timestamp,
      updatedAt: timestamp,
      comments: [
        {
          id: "comment-one",
          author: "Architect",
          text: "Please review",
          createdAt: timestamp,
        },
      ],
    });
    const qualification = createConstructionQualification(project);
    const archive = unzipSync(
      createBcfArchive(
        project,
        qualification,
        evaluateConstructionQualification(project, qualification),
      ),
    );

    expect(strFromU8(archive["bcf.version"])).toContain('VersionId="3.0"');
    expect(strFromU8(archive["project.bcfp"])).toContain(
      "Coordination &amp; review",
    );
    const markup = strFromU8(archive["issue_one/markup.bcf"]);
    expect(markup).toContain('Guid="issue/one"');
    expect(markup).toContain("Beam &lt; wall");
    expect(markup).toContain("Please review");
    expect(markup).toContain("viewpoint.bcfv");
    const viewpoint = strFromU8(archive["issue_one/viewpoint.bcfv"]);
    expect(viewpoint).toContain("<PerspectiveCamera>");
    expect(viewpoint).toContain(
      `<FieldOfView>${project.visualization.cameras[0].fieldOfView}</FieldOfView>`,
    );
  });

  it("round-trips managed topics, comments, clash metadata, and perspective camera", () => {
    const project = createEmptyProject("Round trip");
    project.coordinationIssues.push({
      id: "issue-roundtrip",
      title: "Round trip",
      description: "Imported",
      status: "in-progress",
      priority: "critical",
      assignedTo: "Coordinator",
      sourceClashId: "clash-42",
      comments: [
        {
          id: "comment-42",
          author: "Reviewer",
          text: "Check this",
          createdAt: timestamp,
        },
      ],
      createdAt: timestamp,
      updatedAt: timestamp,
    });
    const qualification = createConstructionQualification(project);
    const summary = importBcfArchive(
      createBcfArchive(
        project,
        qualification,
        evaluateConstructionQualification(project, qualification),
      ),
      {
        id: project.id,
        coordinationIssues: [],
      },
    );

    expect(summary.added).toBeGreaterThanOrEqual(1);
    expect(
      summary.issues.find(({ id }) => id === "issue-roundtrip"),
    ).toMatchObject({
      title: "Round trip",
      status: "in-progress",
      priority: "critical",
      assignedTo: "Coordinator",
      sourceClashId: "clash-42",
      comments: [{ id: "comment-42", author: "Reviewer", text: "Check this" }],
      viewpoint: {
        position: project.visualization.cameras[0].position,
        fieldOfView: project.visualization.cameras[0].fieldOfView,
      },
    });
  });

  it("round-trips orthogonal cameras, component state, and bounded PNG snapshots", () => {
    const project = createEmptyProject("Rich BCF");
    const png = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]);
    project.coordinationIssues.push({
      id: "rich",
      title: "Rich viewpoint",
      description: "State",
      status: "open",
      priority: "medium",
      assignedTo: "",
      viewpoint: {
        id: "ortho",
        name: "Plan",
        position: [1, 8, 2],
        target: [1, 0, 2],
        fieldOfView: 44,
        projection: "orthogonal",
        viewToWorldScale: 25,
        upVector: [0, 0, -1],
      },
      components: {
        selection: ["selected-a", "selected-b"],
        visibility: { defaultVisibility: false, exceptions: ["visible-a"] },
        coloring: [{ color: "FF000080", components: ["colored-a"] }],
      },
      snapshot: {
        mimeType: "image/png",
        data: btoa(String.fromCharCode(...png)),
      },
      comments: [],
      createdAt: timestamp,
      updatedAt: timestamp,
    });
    const qualification = createConstructionQualification(project);
    const bytes = createBcfArchive(
      project,
      qualification,
      evaluateConstructionQualification(project, qualification),
    );
    const archive = unzipSync(bytes);
    const viewpoint = strFromU8(archive["rich/viewpoint.bcfv"]);
    expect(viewpoint).toContain("<OrthogonalCamera>");
    expect(viewpoint).toContain("<ViewToWorldScale>25</ViewToWorldScale>");
    expect(viewpoint.indexOf("selected-a")).toBeLessThan(
      viewpoint.indexOf("selected-b"),
    );
    expect(viewpoint).toContain('DefaultVisibility="false"');
    expect(viewpoint).toContain('Color="FF000080"');
    expect(archive["rich/snapshot.png"]).toEqual(png);

    const imported = importBcfArchive(bytes, {
      id: project.id,
      coordinationIssues: [],
    }).issues.find(({ id }) => id === "rich")!;
    expect(imported.viewpoint).toMatchObject({
      projection: "orthogonal",
      viewToWorldScale: 25,
      upVector: [0, 0, -1],
    });
    expect(imported.components).toEqual(
      project.coordinationIssues[0].components,
    );
    expect(imported.snapshot).toEqual(project.coordinationIssues[0].snapshot);
  });

  it("rejects invalid and oversized snapshot assets", () => {
    const project = createEmptyProject("Snapshot safety");
    const archive = (name: string, bytes: Uint8Array) =>
      zipSync({
        "bcf.version": strToU8('<Version VersionId="3.0"/>'),
        "project.bcfp": strToU8(
          `<ProjectExtension><Project ProjectId="${project.id}"/></ProjectExtension>`,
        ),
        "topic/markup.bcf": strToU8(
          `<Markup><Topic Guid="asset"><Title>Asset</Title><CreationDate>${timestamp}</CreationDate></Topic><Viewpoints><ViewPoint><Snapshot>${name}</Snapshot></ViewPoint></Viewpoints></Markup>`,
        ),
        [`topic/${name}`]: bytes,
      });
    expect(() =>
      importBcfArchive(archive("snapshot.png", strToU8("not png")), project),
    ).toThrow(/invalid or mismatched/);
    const oversizedPng = new Uint8Array(BCF_IMPORT_LIMITS.snapshotBytes + 1);
    oversizedPng.set([137, 80, 78, 71, 13, 10, 26, 10]);
    expect(() =>
      importBcfArchive(archive("snapshot.png", oversizedPng), project),
    ).toThrow(/snapshot size limit/);
    const jpegNamedPng = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]);
    expect(() =>
      importBcfArchive(archive("snapshot.jpg", jpegNamedPng), project),
    ).toThrow(/invalid or mismatched/);
  });

  it("rejects malformed ZIP, unsafe paths, prohibited XML declarations, and oversized entries", () => {
    const project = createEmptyProject("Safety");
    expect(() => importBcfArchive(strToU8("not a zip"), project)).toThrow(
      /Invalid or unsafe BCF ZIP/,
    );
    expect(() =>
      importBcfArchive(zipSync({ "../bcf.version": strToU8("x") }), project),
    ).toThrow(/unsafe path/);
    expect(() =>
      importBcfArchive(
        zipSync({
          "bcf.version": strToU8(
            '<?xml version="1.0"?><!DOCTYPE Version [<!ENTITY x SYSTEM "file:///secret">]><Version VersionId="3.0"/>',
          ),
        }),
        project,
      ),
    ).toThrow(/prohibited/);
    expect(() =>
      importBcfArchive(
        zipSync({
          "bcf.version": strToU8('<Version VersionId="3.0"/>'),
          "topic/markup.bcf": new Uint8Array(
            BCF_IMPORT_LIMITS.uncompressedFileBytes + 1,
          ),
        }),
        project,
      ),
    ).toThrow(/too large/);
  });

  it("requires BCF 3 and matching project metadata", () => {
    const project = createEmptyProject("Binding");
    const archive = (version: string, id: string) =>
      zipSync({
        "bcf.version": strToU8(`<Version VersionId="${version}"/>`),
        "project.bcfp": strToU8(
          `<ProjectExtension><Project ProjectId="${id}"/></ProjectExtension>`,
        ),
      });
    expect(() => importBcfArchive(archive("2.1", project.id), project)).toThrow(
      /BCF 3.x/,
    );
    expect(() =>
      importBcfArchive(archive("3.0", "other-project"), project),
    ).toThrow(/project mismatch/);
    expect(() =>
      importBcfArchive(
        zipSync({ "bcf.version": strToU8('<Version VersionId="3.0"/>') }),
        project,
      ),
    ).toThrow(/project binding/);
  });

  it("updates only newer topics and atomically undoes store apply", () => {
    const project = createEmptyProject("Conflicts");
    project.coordinationIssues.push({
      id: "same",
      title: "Current",
      description: "Current",
      status: "open",
      priority: "low",
      assignedTo: "",
      comments: [],
      createdAt: timestamp,
      updatedAt: "2026-02-01T00:00:00.000Z",
    });
    const topicZip = (modified: string, title: string) =>
      zipSync({
        "bcf.version": strToU8('<Version VersionId="3.0"/>'),
        "project.bcfp": strToU8(
          `<ProjectExtension><Project ProjectId="${project.id}"/></ProjectExtension>`,
        ),
        "topic/markup.bcf": strToU8(
          `<Markup><Topic Guid="same" TopicStatus="Resolved"><Title>${title}</Title><Priority>High</Priority><CreationDate>${timestamp}</CreationDate><ModifiedDate>${modified}</ModifiedDate><Description>Changed</Description></Topic></Markup>`,
        ),
      });
    const skipped = importBcfArchive(topicZip(timestamp, "Older"), project);
    expect(skipped).toMatchObject({ updated: 0, skipped: 1 });
    const updated = importBcfArchive(
      topicZip("2026-03-01T00:00:00.000Z", "Newer"),
      project,
    );
    expect(updated).toMatchObject({ updated: 1, skipped: 0 });

    useEditorStore.getState().replaceProject(project);
    useEditorStore.getState().applyCoordinationIssueImport(updated.issues);
    expect(useEditorStore.getState().project.coordinationIssues[0].title).toBe(
      "Newer",
    );
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().project.coordinationIssues[0].title).toBe(
      "Current",
    );
  });
});
