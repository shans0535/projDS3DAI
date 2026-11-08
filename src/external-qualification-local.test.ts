/// <reference types="node" />
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LocalExternalQualificationStore } from "./external-qualification-local";
import {
  qualificationSha256,
  type QualificationBinding,
} from "./external-qualification";

const roots: string[] = [];
const binding: QualificationBinding = {
  projectId: "project-a",
  productId: "formai-studio",
  releaseId: "release-a",
  version: "1.0.0",
};
const at = "2026-10-26T00:00:00.000Z";

afterEach(async () =>
  Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  ),
);

async function input(evidenceId: string) {
  const bytes = new TextEncoder().encode(evidenceId);
  return {
    evidenceId,
    kind: "hosted-operations" as const,
    binding,
    issuer: "Operations Auditor",
    reviewer: "Independent Reviewer",
    issuedAt: "2026-10-01T00:00:00.000Z",
    expiresAt: "2027-10-01T00:00:00.000Z",
    artifact: {
      name: `${evidenceId}.json`,
      mediaType: "application/json",
      byteLength: bytes.byteLength,
      sha256: await qualificationSha256(bytes),
    },
    provenance: [
      {
        sourceUri: `urn:operations:${evidenceId}`,
        collectedBy: "Auditor",
        collectedAt: "2026-10-01T00:00:00.000Z",
        method: "audit",
      },
    ],
    gateIds: ["gate:hosted-operations"],
    lifecycle: "active" as const,
    integrity: { method: "sha256" as const },
  };
}

async function store() {
  const root = await mkdtemp(join(tmpdir(), "formai-evidence-"));
  roots.push(root);
  return {
    root,
    value: await LocalExternalQualificationStore.open(
      join(root, "evidence.json"),
      binding,
    ),
  };
}

describe("local external qualification store", () => {
  it("persists, exports, reopens, revokes, and supersedes with append-only audit", async () => {
    const { root, value } = await store();
    await value.add(await input("old"), "auditor", at);
    await value.add(await input("replacement"), "auditor", at);
    await value.supersede(
      "old",
      "replacement",
      "reviewer",
      "2026-10-27T00:00:00.000Z",
    );
    const reopened = await LocalExternalQualificationStore.open(
      join(root, "evidence.json"),
      binding,
    );
    const persisted = await reopened.read();
    expect(
      persisted.records.find(({ evidenceId }) => evidenceId === "old"),
    ).toMatchObject({ lifecycle: "superseded", supersededBy: "replacement" });
    expect(persisted.audit.map(({ action }) => action)).toEqual([
      "imported",
      "imported",
      "superseded",
    ]);
    expect([...(await reopened.export())]).toEqual([
      ...(await readFile(join(root, "evidence.json"))),
    ]);

    await reopened.revoke(
      "replacement",
      "reviewer",
      "2026-10-28T00:00:00.000Z",
      "Service withdrawn",
    );
    await expect(
      reopened.revoke(
        "replacement",
        "reviewer",
        "2026-10-29T00:00:00.000Z",
        "Again",
      ),
    ).rejects.toThrow("already terminated");
  });

  it("rejects immutable-ID replacement, wrong binding, and disk tampering", async () => {
    const { root, value } = await store();
    await value.add(await input("evidence-1"), "auditor", at);
    const changed = await input("evidence-1");
    changed.reviewer = "Different reviewer";
    await expect(value.add(changed, "auditor", at)).rejects.toThrow(
      "immutable",
    );

    const wrong = await input("wrong");
    wrong.binding = { ...binding, releaseId: "other" };
    await expect(value.add(wrong, "auditor", at)).rejects.toThrow("binding");

    const path = join(root, "evidence.json");
    const raw = JSON.parse(await readFile(path, "utf8"));
    raw.audit[0].actor = "attacker";
    await writeFile(path, JSON.stringify(raw));
    await expect(value.read()).rejects.toThrow("append-only audit chain");
  });
});
