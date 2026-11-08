import { describe, expect, it } from "vitest";
import { createEmptyProject, DEFAULT_PUBLISHING_PROFILE } from "./model";
import {
  prepareProjectDocument,
  validateProjectDocument,
} from "./project-document";
import {
  createPrintableHtml,
  createPublicationPackage,
  preflightPublication,
  PublishingPreflightError,
} from "./publishing";

const publishableProject = () => {
  const project = createEmptyProject("Publishing test");
  project.updatedAt = "2026-10-25T00:00:00.000Z";
  project.publishing.profiles[0].metadata = {
    projectNumber: "P-100",
    client: "Example client",
    author: "Example studio",
  };
  const first = project.sheets[0];
  first.id = "sheet-b";
  first.number = "A-200";
  first.revision = "01";
  first.revisions = [
    {
      id: "rev-b",
      code: "01",
      description: "Issue",
      issuedAt: "2026-10-25T00:00:00.000Z",
    },
  ];
  first.views[0].id = "view-b";
  first.views[0].locked = true;
  const second = structuredClone(first);
  second.id = "sheet-a";
  second.number = "A-100";
  second.name = "Earlier sheet";
  second.views[0].id = "view-a";
  second.views[0].name = "Earlier view";
  second.revisions![0].id = "rev-a";
  project.sheets.push(second);
  return project;
};

describe("production publishing", () => {
  it("orders selected sheets and views deterministically with stable checksums", async () => {
    const project = publishableProject();
    const left = await createPublicationPackage(project, [
      "sheet-b",
      "sheet-a",
    ]);
    const right = await createPublicationPackage(project, [
      "sheet-a",
      "sheet-b",
    ]);
    expect(left).toEqual(right);
    expect(left.sheets.map(({ number }) => number)).toEqual(["A-100", "A-200"]);
    expect(
      left.sheets.every(({ checksumSha256 }) =>
        /^[a-f0-9]{64}$/.test(checksumSha256),
      ),
    ).toBe(true);
    expect(left.integrity.packageChecksumSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(left.sheets[0].revisionHistory.map(({ code }) => code)).toEqual([
      "01",
    ]);
  });

  it("fails closed when selected sheet metadata or documentation is invalid", async () => {
    const project = publishableProject();
    project.sheets[0].revisions = [];
    const preflight = preflightPublication(project, [project.sheets[0].id]);
    expect(preflight.errors).toEqual(
      expect.arrayContaining([
        expect.stringContaining("REVISION_CURRENT_MISSING"),
      ]),
    );
    await expect(
      createPublicationPackage(project, [project.sheets[0].id]),
    ).rejects.toBeInstanceOf(PublishingPreflightError);
  });

  it("strictly validates profile metadata, paper, margins, IDs, and bounds", () => {
    const project = publishableProject();
    project.publishing.profiles[0].metadata.client = "";
    project.publishing.profiles[0].paper.widthMm = 500;
    project.publishing.profiles[0].paper.marginsMm.left = 2;
    project.publishing.profiles[0].titleBlockTemplateId = "";
    project.publishing.profiles = Array.from({ length: 9 }, (_, index) => ({
      ...structuredClone(project.publishing.profiles[0]),
      id: `profile-${index}`,
    }));
    expect(validateProjectDocument(project).map(({ path }) => path)).toEqual(
      expect.arrayContaining([
        "/publishing/profiles",
        "/publishing/profiles/0/paper",
        "/publishing/profiles/0/paper/marginsMm",
        "/publishing/profiles/0/metadata/client",
        "/publishing/profiles/0/titleBlockTemplateId",
      ]),
    );
  });

  it("normalizes legacy documents and round-trips publishing settings", () => {
    const legacy = createEmptyProject("Legacy") as unknown as Record<
      string,
      unknown
    >;
    delete legacy.publishing;
    delete legacy.drawingIssues;
    const normalized = prepareProjectDocument(legacy);
    expect(normalized.drawingIssues).toEqual([]);
    expect(normalized.publishing).toEqual({
      activeProfileId: DEFAULT_PUBLISHING_PROFILE.id,
      profiles: [DEFAULT_PUBLISHING_PROFILE],
    });
    normalized.publishing.profiles[0].metadata.projectNumber = "ROUND-TRIP";
    expect(
      prepareProjectDocument(JSON.parse(JSON.stringify(normalized))).publishing,
    ).toEqual(normalized.publishing);
  });

  it("emits a deterministic bounded issue register and schedule rows", async () => {
    const project = publishableProject();
    project.drawingIssues = [
      {
        id: "issue-1",
        code: "P01",
        title: "Planning issue",
        purpose: "review",
        status: "issued",
        issuedAt: "2026-10-25T01:00:00.000Z",
        issuedBy: "Author",
        checkedBy: "Checker",
        sheetRevisions: [
          { sheetId: "sheet-b", revisionCode: "01" },
          { sheetId: "sheet-a", revisionCode: "01" },
        ],
      },
    ];
    project.sheets[1].views[0].kind = "schedule";
    project.sheets[1].views[0].scheduleScope = "project";
    const left = await createPublicationPackage(project, [
      "sheet-b",
      "sheet-a",
    ]);
    const right = await createPublicationPackage(project, [
      "sheet-a",
      "sheet-b",
    ]);
    expect(left).toEqual(right);
    expect(left.issueRegister[0]).toMatchObject({
      code: "P01",
      status: "issued",
    });
    expect(left.sheets[0].views[0].scheduleRows).toEqual([]);

    project.drawingIssues[0].sheetRevisions[0].revisionCode = "missing";
    expect(validateProjectDocument(project)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: "/drawingIssues/0/sheetRevisions/0/revisionCode",
        }),
      ]),
    );
    await expect(
      createPublicationPackage(project, ["sheet-a", "sheet-b"]),
    ).rejects.toBeInstanceOf(PublishingPreflightError);
  });

  it("rejects oversized, duplicate, and malformed issue-register metadata", () => {
    const project = publishableProject();
    const issue = {
      id: "issue",
      code: "P01",
      title: "Review",
      purpose: "review" as const,
      status: "issued" as const,
      issuedAt: "invalid",
      issuedBy: "Author",
      sheetRevisions: [{ sheetId: "sheet-a", revisionCode: "01" }],
    };
    project.drawingIssues = [
      issue,
      { ...structuredClone(issue), id: "issue-2", code: "p01" },
    ];
    const paths = validateProjectDocument(project).map(({ path }) => path);
    expect(paths).toEqual(
      expect.arrayContaining([
        "/drawingIssues/0/issuedAt",
        "/drawingIssues/1/code",
      ]),
    );
    project.drawingIssues = Array.from({ length: 257 }, (_, index) => ({
      ...structuredClone(issue),
      id: `issue-${index}`,
      code: `P${index}`,
      issuedAt: "2026-10-25T00:00:00.000Z",
    }));
    expect(validateProjectDocument(project)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: "/drawingIssues" }),
      ]),
    );
  });

  it("creates a truthful printable multi-sheet HTML artifact", async () => {
    const publication = await createPublicationPackage(publishableProject(), [
      "sheet-a",
      "sheet-b",
    ]);
    const html = createPrintableHtml(publication);
    expect(html.match(/<section class="sheet">/g)).toHaveLength(2);
    expect(publication.artifactKind).toBe("printable-html-not-certified-pdf");
    expect(html).toContain("@page{size:420mm 297mm");
  });
});
