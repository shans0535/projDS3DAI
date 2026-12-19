import { describe, expect, it } from "vitest";
import {
  CDE_LIMITS,
  CDE_PROTOCOL_VERSION,
  CdeSyncClient,
  InMemoryCdeServer,
  InMemoryCdeTransport,
  encodeCdeMessage,
  validateCdeMessage,
  verifyAuditChain,
  type CdeMessage,
} from "./cde-sync";

const message = (
  id: string,
  projectId: string,
  action: CdeMessage["action"],
  payload: Record<string, unknown>,
): CdeMessage => ({
  version: CDE_PROTOCOL_VERSION,
  id,
  projectId,
  action,
  payload,
});

async function fixture() {
  let now = 1_000;
  const server = new InMemoryCdeServer({ now: () => now });
  server.createProject("project-1", {
    viewer: "viewer",
    editor: "editor",
    manager: "manager",
    other: "editor",
  });
  const tokens = {
    viewer: await server.openSession("viewer", () => true),
    editor: await server.openSession("editor", () => true),
    manager: await server.openSession("manager", () => true),
    other: await server.openSession("other", () => true),
    outsider: await server.openSession("outsider", () => true),
  };
  const transport = new InMemoryCdeTransport(server);
  transport.connect();
  const send = (token: string, value: CdeMessage) =>
    transport.send(token, encodeCdeMessage(value));
  return {
    server,
    tokens,
    send,
    advance: (milliseconds: number) => {
      now += milliseconds;
    },
  };
}

describe("secure bounded CDE synchronization", () => {
  it("handles connected sync, RBAC, conflict resolution, and resource locks", async () => {
    // runs the connected happy path with revisions, presence, locks and status
    {
      const { server, tokens } = await fixture();
      const transport = new InMemoryCdeTransport(server);
      const client = new CdeSyncClient("project-1", transport);
      expect(client.status).toBe("disconnected");
      client.connect(tokens.editor);
      expect(client.status).toBe("online");
      expect(
        await client.submit(
          client.message(
            "presence.set",
            { text: "Editing level 2" },
            "presence-1",
          ),
        ),
      ).toMatchObject({ ok: true, code: "present" });
      expect(
        await client.submit(
          client.message(
            "lock.acquire",
            { resourceId: "model", leaseMs: 5_000 },
            "lock-1",
          ),
        ),
      ).toMatchObject({ ok: true, code: "locked" });
      const applied = await client.submit(
        client.message(
          "resource.put",
          { resourceId: "model", content: "v1", expectedRevision: "r0" },
          "put-1",
        ),
      );
      expect(applied).toMatchObject({ ok: true, code: "applied" });
      if (!applied?.ok) throw new Error("Expected applied response");
      expect(server.resource("project-1", "model")).toMatchObject({
        content: "v1",
        revision: applied.revision,
      });
      expect(server.presence("project-1")).toHaveLength(1);
      expect(server.activity("project-1").map((item) => item.kind)).toEqual([
        "presence.set",
        "lock.acquire",
        "resource.put",
      ]);
      client.disconnect();
      expect(client.status).toBe("disconnected");
      expect(await verifyAuditChain(server.audit("project-1"))).toBe(true);
    }
    // enforces server-authoritative membership and role permissions
    {
      const { server, tokens, send } = await fixture();
      expect(
        await send(
          tokens.viewer,
          message("viewer-put", "project-1", "resource.put", {
            resourceId: "model",
            content: "x",
            expectedRevision: "r0",
          }),
        ),
      ).toMatchObject({ ok: false, code: "forbidden" });
      expect(
        await send(
          tokens.outsider,
          message("outsider-put", "project-1", "resource.put", {
            resourceId: "model",
            content: "x",
            expectedRevision: "r0",
          }),
        ),
      ).toMatchObject({ ok: false, code: "forbidden" });
      server.setMemberRole("project-1", "editor", "viewer");
      expect(
        await send(
          tokens.editor,
          message("demoted-put", "project-1", "resource.put", {
            resourceId: "model",
            content: "x",
            expectedRevision: "r0",
          }),
        ),
      ).toMatchObject({ ok: false, code: "forbidden" });
    }
    // creates explicit stale-revision conflicts and requires manager resolution
    {
      const { server, tokens, send } = await fixture();
      const first = await send(
        tokens.editor,
        message("put-a", "project-1", "resource.put", {
          resourceId: "model",
          content: "A",
          expectedRevision: "r0",
        }),
      );
      expect(first.ok).toBe(true);
      if (!first.ok) throw new Error("Expected initial write");
      const stale = await send(
        tokens.other,
        message("put-b", "project-1", "resource.put", {
          resourceId: "model",
          content: "B",
          expectedRevision: "r0",
        }),
      );
      expect(stale).toMatchObject({
        ok: false,
        code: "stale-revision",
        conflict: { proposedContent: "B", resolved: false },
      });
      expect(server.resource("project-1", "model")?.content).toBe("A");
      const conflictId = stale.ok ? "" : (stale.conflict?.id ?? "");
      expect(
        await send(
          tokens.editor,
          message("resolve-editor", "project-1", "conflict.resolve", {
            conflictId,
            content: "merged",
            expectedRevision: first.revision,
          }),
        ),
      ).toMatchObject({ ok: false, code: "forbidden" });
      const resolved = await send(
        tokens.manager,
        message("resolve-manager", "project-1", "conflict.resolve", {
          conflictId,
          content: "merged",
          expectedRevision: first.revision,
        }),
      );
      expect(resolved).toMatchObject({ ok: true, code: "resolved" });
      expect(server.resource("project-1", "model")?.content).toBe("merged");
      expect(server.conflicts("project-1")[0]?.resolved).toBe(true);
    }
    // prevents lock theft, checks owners, and permits work after expiry
    {
      const { server, tokens, send, advance } = await fixture();
      await send(
        tokens.editor,
        message("lock-a", "project-1", "lock.acquire", {
          resourceId: "model",
          leaseMs: 100,
        }),
      );
      expect(
        await send(
          tokens.other,
          message("lock-theft", "project-1", "lock.acquire", {
            resourceId: "model",
            leaseMs: 100,
          }),
        ),
      ).toMatchObject({ ok: false, code: "locked" });
      expect(
        await send(
          tokens.other,
          message("release-theft", "project-1", "lock.release", {
            resourceId: "model",
          }),
        ),
      ).toMatchObject({ ok: false, code: "not-lock-owner" });
      expect(
        await send(
          tokens.other,
          message("locked-put", "project-1", "resource.put", {
            resourceId: "model",
            content: "stolen",
            expectedRevision: "r0",
          }),
        ),
      ).toMatchObject({ ok: false, code: "locked" });
      advance(101);
      expect(server.locks("project-1")).toHaveLength(0);
      expect(
        await send(
          tokens.other,
          message("expired-put", "project-1", "resource.put", {
            resourceId: "model",
            content: "valid",
            expectedRevision: "r0",
          }),
        ),
      ).toMatchObject({ ok: true, code: "applied" });
    }
  });

  it("replays duplicate/offline queues deterministically and rejects malformed/oversized messages", async () => {
    // replays duplicate message ids deterministically without duplicate effects
    {
      const { server, tokens, send } = await fixture();
      const value = message("duplicate", "project-1", "resource.put", {
        resourceId: "model",
        content: "once",
        expectedRevision: "r0",
      });
      const first = await send(tokens.editor, value);
      const second = await send(tokens.editor, value);
      expect(second).toEqual({ ...first, replayed: true });
      expect(server.activity("project-1")).toHaveLength(1);
      expect(server.audit("project-1")).toHaveLength(1);
    }
    // strictly rejects malformed, unknown, versioned, and oversized messages
    {
      expect(validateCdeMessage(new TextEncoder().encode("{"))).toMatchObject({
        ok: false,
      });
      expect(
        validateCdeMessage({
          version: 2,
          id: "x",
          projectId: "project-1",
          action: "presence.set",
          payload: { text: "x" },
        }),
      ).toMatchObject({ ok: false, error: "Unsupported protocol version" });
      expect(
        validateCdeMessage({
          ...message("x", "project-1", "presence.set", { text: "x" }),
          extra: true,
        }),
      ).toMatchObject({ ok: false });
      expect(
        validateCdeMessage(
          message("x", "project-1", "presence.set", {
            text: "x".repeat(CDE_LIMITS.presenceTextLength + 1),
          }),
        ),
      ).toMatchObject({ ok: false });
      expect(
        validateCdeMessage(new Uint8Array(CDE_LIMITS.messageBytes + 1)),
      ).toEqual({ ok: false, error: "Message exceeds byte limit" });
      const tooManyItems = Array.from(
        { length: CDE_LIMITS.maxArrayItems + 1 },
        () => 1,
      );
      expect(
        validateCdeMessage({
          ...message("x", "project-1", "presence.set", { text: "x" }),
          ignored: tooManyItems,
        }),
      ).toMatchObject({ ok: false });
    }
    // bounds the offline queue and replays it in deterministic order
    {
      const { server, tokens } = await fixture();
      const transport = new InMemoryCdeTransport(server);
      const client = new CdeSyncClient("project-1", transport, { maxQueue: 2 });
      await client.submit(
        client.message(
          "resource.put",
          { resourceId: "a", content: "A", expectedRevision: "r0" },
          "offline-a",
        ),
      );
      await client.submit(
        client.message(
          "resource.put",
          { resourceId: "b", content: "B", expectedRevision: "r0" },
          "offline-b",
        ),
      );
      expect(client.queuedCount).toBe(2);
      await expect(
        client.submit(
          client.message("presence.set", { text: "overflow" }, "offline-c"),
        ),
      ).rejects.toThrow(/queue limit/);
      client.connect(tokens.editor);
      await expect(client.sync()).resolves.toMatchObject([
        { ok: true },
        { ok: true },
      ]);
      expect(client.queuedCount).toBe(0);
      expect(
        server.activity("project-1").map((item) => item.resourceId),
      ).toEqual(["a", "b"]);
    }
  });

  it("verifies audit-chain integrity and enforces opaque closed sessions", async () => {
    // detects audit-chain content and link tampering
    {
      const { server, tokens, send } = await fixture();
      await send(
        tokens.editor,
        message("audit-1", "project-1", "presence.set", { text: "online" }),
      );
      await send(
        tokens.editor,
        message("audit-2", "project-1", "resource.put", {
          resourceId: "model",
          content: "v1",
          expectedRevision: "r0",
        }),
      );
      const entries = server.audit("project-1");
      expect(await verifyAuditChain(entries)).toBe(true);
      entries[0]!.outcome = "forged";
      expect(await verifyAuditChain(entries)).toBe(false);
      const links = server.audit("project-1");
      links[1]!.previousHash = "f".repeat(64);
      expect(await verifyAuditChain(links)).toBe(false);
    }
    // stores only opaque session handles and rejects closed sessions
    {
      const { server } = await fixture();
      let supplied = "temporary-secret";
      const token = await server.openSession(
        "editor",
        () => supplied === "temporary-secret",
      );
      supplied = "discarded";
      await server.closeSession(token);
      const result = await server.receive(
        token,
        encodeCdeMessage(
          message("closed", "project-1", "presence.set", { text: "x" }),
        ),
      );
      expect(result).toMatchObject({ ok: false, code: "unauthenticated" });
    }
  });
});
