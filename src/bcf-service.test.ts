import { describe, expect, it } from "vitest";
import {
  BcfOfflineMutationQueue,
  BcfServiceError,
  InMemoryBcfRepository,
  createBcfArchiveFallbackAdapter,
  type BcfEvent,
  type BcfMutationTransport,
  type BcfProject,
} from "./bcf-service";

const context = { accessToken: "editor-token" };
const fixed = "2026-01-01T00:00:00.000Z";

function repository() {
  const service = new InMemoryBcfRepository({ now: () => fixed });
  service.registerToken("editor-token", {
    userId: "editor",
    scopes: ["bcf:read", "bcf:write"],
    projectIds: "*",
  });
  service.registerToken("reader-token", {
    userId: "reader",
    scopes: ["bcf:read"],
    projectIds: ["project-a"],
  });
  service.create("project", { id: "project-a", name: "Project A" }, context);
  return service;
}

const topic = (id: string) => ({
  id,
  projectId: "project-a",
  title: `Topic ${id}`,
  description: "Coordinate",
  status: "open" as const,
});

describe("BCF repository reference service", () => {
  it("covers resources with deterministic pagination and scoped authorization", () => {
    const service = repository();
    service.create("user", { id: "user-a", displayName: "Ada" }, context);
    service.create("topic", topic("topic-b"), context);
    service.create("topic", topic("topic-a"), context);
    service.create(
      "comment",
      {
        id: "comment-a",
        projectId: "project-a",
        topicId: "topic-a",
        authorId: "user-a",
        text: "Review",
      },
      context,
    );
    service.create(
      "viewpoint",
      {
        id: "view-a",
        projectId: "project-a",
        topicId: "topic-a",
        data: { camera: "perspective" },
      },
      context,
    );
    service.create(
      "document",
      {
        id: "doc-a",
        projectId: "project-a",
        topicId: "topic-a",
        name: "snapshot.png",
        mediaType: "image/png",
        content: new Uint8Array([1, 2, 3]),
      },
      context,
    );
    service.create(
      "extension",
      {
        id: "status-values",
        projectId: "project-a",
        name: "Statuses",
        values: ["Open"],
      },
      context,
    );

    const first = service.list(
      "topic",
      { accessToken: "reader-token" },
      { projectId: "project-a" },
      { limit: 1 },
    );
    const second = service.list(
      "topic",
      { accessToken: "reader-token" },
      { projectId: "project-a" },
      { limit: 1, cursor: first.nextCursor },
    );
    expect(first.items[0].value.id).toBe("topic-a");
    expect(second.items[0].value.id).toBe("topic-b");
    expect(second.nextCursor).toBeUndefined();
    expect(service.list("comment", context).items).toHaveLength(1);
    expect(service.list("viewpoint", context).items).toHaveLength(1);
    expect(
      service.list("document", context).items[0].value.contentHash,
    ).toMatch(/^fnv-/);
    expect(service.list("extension", context).items).toHaveLength(1);
    expect(service.list("user", context).items).toHaveLength(1);
    expect(() =>
      service.create("topic", topic("denied"), { accessToken: "reader-token" }),
    ).toThrowError(BcfServiceError);
    expect(() => service.list("topic", { accessToken: "bad" })).toThrow(
      /Access token/,
    );
  });

  it("enforces ETags and never silently overwrites stale changes", () => {
    const service = repository();
    const created = service.create("topic", topic("topic-a"), context);
    expect(() =>
      service.update(
        "topic",
        "topic-a",
        { title: "No condition" },
        undefined,
        context,
      ),
    ).toThrow(/If-Match/);
    const updated = service.update(
      "topic",
      "topic-a",
      { title: "Remote change" },
      created.etag,
      context,
    );
    expect(updated.etag).not.toBe(created.etag);
    try {
      service.update(
        "topic",
        "topic-a",
        { title: "Stale change" },
        created.etag,
        context,
      );
      throw new Error("Expected stale update failure");
    } catch (error) {
      expect(error).toMatchObject({
        code: "precondition-failed",
        status: 412,
        current: { etag: updated.etag },
      });
    }
    service.delete("topic", "topic-a", updated.etag, context);
    expect(() => service.get("topic", "topic-a", context)).toThrow(/not found/);
  });

  it("deduplicates attachments and emits typed resource and assignment events", () => {
    const service = repository();
    const events: BcfEvent[] = [];
    service.subscribe((event) => events.push(event));
    service.addAssignmentRule((value) =>
      value.title.includes("Structure") ? "engineer" : undefined,
    );
    const assigned = service.create(
      "topic",
      { ...topic("structure"), title: "Structure review" },
      context,
    );
    const bytes = new Uint8Array([7, 8, 9]);
    const first = service.create(
      "document",
      {
        id: "doc-a",
        projectId: "project-a",
        name: "a.bin",
        mediaType: "application/octet-stream",
        content: bytes,
      },
      context,
    );
    const second = service.create(
      "document",
      {
        id: "doc-b",
        projectId: "project-a",
        name: "b.bin",
        mediaType: "application/octet-stream",
        content: bytes,
      },
      context,
    );
    expect(
      service.get("topic", assigned.value.id, context).value.assignedTo,
    ).toBe("engineer");
    expect(first.value.contentHash).toBe(second.value.contentHash);
    expect(events.map((event) => event.type)).toContain("topic.assigned");
    expect(
      events.filter((event) => event.type === "resource.created").length,
    ).toBe(3);
  });

  it("queues offline mutations with retry budgets, dedupe, and reviewable conflicts", async () => {
    const service = repository();
    const created = service.create("topic", topic("topic-a"), context);
    let calls = 0;
    const flaky: BcfMutationTransport = {
      execute: async (mutation, request) => {
        calls += 1;
        if (calls < 3)
          throw new BcfServiceError("transient", "Try again", 503, true);
        return service.execute(mutation, request);
      },
    };
    const queue = new BcfOfflineMutationQueue(flaky, context, {
      retryBudget: 2,
    });
    queue.setOnline(false);
    queue.enqueue({
      id: "mutation-a",
      operation: "update",
      kind: "topic",
      resourceId: "topic-a",
      patch: { title: "Queued" },
      ifMatch: created.etag,
    });
    expect(await queue.flush()).toEqual([]);
    queue.setOnline(true);
    expect(await queue.flush()).toMatchObject([
      { state: "applied", resource: { value: { title: "Queued" } } },
    ]);
    expect(calls).toBe(3);
    expect(
      queue.enqueue({
        id: "mutation-a",
        operation: "delete",
        kind: "topic",
        resourceId: "topic-a",
        ifMatch: "bad",
      }),
    ).toMatchObject({ state: "deduplicated" });

    queue.enqueue({
      id: "mutation-conflict",
      operation: "update",
      kind: "topic",
      resourceId: "topic-a",
      patch: { title: "Stale" },
      ifMatch: created.etag,
    });
    expect(await queue.flush()).toMatchObject([
      { state: "conflict", error: { code: "precondition-failed" } },
    ]);
    expect(queue.conflicts).toHaveLength(1);
    expect(service.get("topic", "topic-a", context).value.title).toBe("Queued");
  });

  it("uses provider-neutral archive fallback hooks", async () => {
    const calls: string[] = [];
    const project: BcfProject = {
      id: "imported",
      name: "Imported",
      createdAt: fixed,
      updatedAt: fixed,
    };
    const adapter = createBcfArchiveFallbackAdapter(
      (value) => {
        calls.push(`export:${value.id}`);
        return new Uint8Array([4, 2]);
      },
      () => ({
        id: project.id,
        name: project.name,
        topics: [],
        comments: [],
        viewpoints: [],
        documents: [],
        extensions: [],
      }),
    );
    const service = new InMemoryBcfRepository({
      now: () => fixed,
      archive: adapter,
      archiveHooks: {
        beforeExport: (id) => calls.push(`before-export:${id}`),
        afterExport: (id) => calls.push(`after-export:${id}`),
        beforeImport: () => calls.push("before-import"),
        afterImport: (id) => calls.push(`after-import:${id}`),
      },
    });
    service.registerToken("editor-token", {
      userId: "editor",
      scopes: ["bcf:read", "bcf:write"],
      projectIds: "*",
    });
    service.create("project", { id: "project-a", name: "Project A" }, context);
    expect(await service.exportArchive("project-a", context)).toEqual(
      new Uint8Array([4, 2]),
    );
    expect((await service.importArchive(new Uint8Array([1]), context)).id).toBe(
      "imported",
    );
    expect(calls).toEqual([
      "before-export:project-a",
      "export:project-a",
      "after-export:project-a",
      "before-import",
      "after-import:imported",
    ]);
  });

  it("returns deterministic validation failures", () => {
    const service = repository();
    expect(() =>
      service.list("topic", context, {}, { limit: 101 }),
    ).toThrowError(/Page limit/);
    expect(() =>
      service.create("topic", { ...topic("bad id"), id: "bad id" }, context),
    ).toThrowError(/Invalid id/);
    expect(() =>
      service.list("topic", context, {}, { cursor: "not-a-cursor" }),
    ).toThrowError(/cursor/);
    expect(() =>
      service.create(
        "comment",
        {
          id: "orphan",
          projectId: "project-a",
          topicId: "missing",
          authorId: "user",
          text: "x",
        },
        context,
      ),
    ).toThrowError(/not found in project/);
  });
});
