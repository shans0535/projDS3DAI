import { describe, expect, it } from "vitest";
import {
  DictionaryClassificationService,
  DictionaryError,
  dictionaryHash,
  type DictionaryPage,
  type DictionaryProvider,
  type DictionarySnapshot,
} from "./dictionary-classification";

const provenance = {
  uri: "https://example.test/dictionaries/walls",
  version: "1",
  language: "en",
  retrievedAt: "2026-10-26T00:00:00.000Z",
  responseHash: "a".repeat(64),
};
const concepts = [
  {
    code: "OLD",
    name: "Old wall",
    status: "deprecated" as const,
    replacedBy: "WALL",
    properties: [],
  },
  {
    code: "WALL",
    name: "Wall",
    status: "active" as const,
    properties: [
      {
        code: "FIRE",
        name: "Fire rating",
        dataType: "string" as const,
        required: true,
      },
    ],
  },
];
class Pages implements DictionaryProvider {
  readonly id = "fixture";
  readonly hostedOperationsExternal = false;
  calls = 0;
  async fetchPage(query: { cursor?: string }): Promise<DictionaryPage> {
    this.calls++;
    return query.cursor
      ? { concepts: [concepts[1]], provenance }
      : { concepts: [concepts[0]], nextCursor: "2", provenance };
  }
}

describe("dictionary and classification service", () => {
  it("pins pagination provenance and reproduces a deterministic offline snapshot", async () => {
    const provider = new Pages();
    const service = new DictionaryClassificationService(provider);
    const query = {
      dictionaryUri: provenance.uri,
      version: "1",
      language: "en",
      pageSize: 1,
    };
    const online = await service.load(query);
    expect(online.concepts.map(({ code }) => code)).toEqual(["OLD", "WALL"]);
    await expect(service.load(query, { offline: true })).resolves.toEqual(
      online,
    );
    expect(provider.calls).toBe(2);
  });

  it("binds assignments to versions and reports explicit migration diagnostics", async () => {
    const service = new DictionaryClassificationService(new Pages());
    const from = await service.load({
      dictionaryUri: provenance.uri,
      version: "1",
      language: "en",
      pageSize: 10,
    });
    const nextPayload = {
      schemaVersion: 1 as const,
      query: {
        dictionaryUri: provenance.uri,
        version: "2",
        language: "en",
        pageSize: 10,
      },
      concepts: [concepts[1]],
      provenance: { ...provenance, version: "2" },
    };
    const to: DictionarySnapshot = {
      ...nextPayload,
      snapshotHash: await dictionaryHash(nextPayload),
    };
    const assignment = service.assign(
      "entity-1",
      "OLD",
      from,
      "2026-10-26T01:00:00.000Z",
    );
    const result = service.migrate([assignment], from, to);
    expect(result.migrated[0]).toMatchObject({
      code: "WALL",
      version: "2",
      snapshotHash: to.snapshotHash,
    });
    expect(result.diagnostics).toContainEqual(
      expect.objectContaining({ code: "deprecated", replacement: "WALL" }),
    );
  });

  it("maps pinned concepts to IFC templates and IDS requirements", async () => {
    const service = new DictionaryClassificationService(new Pages());
    const snapshot = await service.load({
      dictionaryUri: provenance.uri,
      version: "1",
      language: "en",
      pageSize: 10,
    });
    expect(
      service.mapToIfcTemplates(concepts[1], snapshot.provenance)[0],
    ).toMatchObject({
      templateId: `${provenance.uri}#WALL.FIRE`,
      dictionaryVersion: "1",
    });
    expect(service.mapToIds(concepts[1], snapshot.provenance)).toMatchObject({
      classification: { value: "WALL" },
      properties: [{ name: "Fire rating", required: true }],
    });
  });

  it("rejects tampered and unsupported offline snapshots", async () => {
    const service = new DictionaryClassificationService(new Pages());
    const snapshot = await service.load({
      dictionaryUri: provenance.uri,
      version: "1",
      language: "en",
      pageSize: 10,
    });
    await expect(
      service.importSnapshot({ ...snapshot, snapshotHash: "0".repeat(64) }),
    ).rejects.toBeInstanceOf(DictionaryError);
    await expect(
      service.load(
        {
          dictionaryUri: provenance.uri,
          version: "missing",
          language: "en",
          pageSize: 10,
        },
        { offline: true },
      ),
    ).rejects.toMatchObject({ code: "offline" });
  });
});
