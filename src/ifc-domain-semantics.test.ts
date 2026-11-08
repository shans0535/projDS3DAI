import { describe, expect, it } from "vitest";
import {
  IFC_DOMAINS,
  IfcDomainSemanticsError,
  migrateIfcDomainSemantics,
  parseIfcDomainSemantics,
} from "./ifc-domain-semantics";

const entity = (
  id: string,
  domain: (typeof IFC_DOMAINS)[number],
  role = "product",
) => ({
  id,
  domain,
  role,
  kind: "occurrence",
  ifcClass: `Ifc${domain}`,
  properties: [],
  quantities: [],
  classifications: [],
  documents: [],
  actors: [],
  approvals: [],
  constraints: [],
  calendars: [],
});

const model = () => ({
  schema: "formai.ifc-domain-semantics",
  version: 2,
  profile: {
    id: "coordination",
    version: "1.2.0",
    propertyTemplateVersion: "2026.1",
    mappingProfile: "ifc4.3",
  },
  entities: [],
  relationships: [],
});

describe("IFC domain semantics", () => {
  it("normalizes prioritized domains and semantic relationships canonically", () => {
    const input = model();
    input.entities = IFC_DOMAINS.map((domain, index) => ({
      ...entity(
        `entity-${String(index).padStart(2, "0")}`,
        domain,
        index === 4
          ? "facility"
          : index === 5
            ? "system"
            : index === 6
              ? "task"
              : index === 7
                ? "resource"
                : index === 8
                  ? "cost"
                  : "product",
      ),
      properties:
        index === 0
          ? [
              {
                id: "property-1",
                name: "Fire rating",
                value: { rating: "EI60" },
                unit: { symbol: "1" },
                templateId: "wall-v2",
              },
            ]
          : [],
      quantities:
        index === 1
          ? [
              {
                id: "quantity-1",
                name: "Mass",
                value: 25,
                unit: { symbol: "kg", dimension: "mass" },
              },
            ]
          : [],
      classifications:
        index === 2
          ? [{ id: "uniclass", name: "Uniclass", uri: "urn:uniclass" }]
          : [],
      documents: index === 3 ? [{ id: "manual", name: "Manual" }] : [],
      actors: index === 4 ? [{ id: "operator", role: "operator" }] : [],
      approvals: index === 5 ? [{ id: "approval", status: "approved" }] : [],
      constraints:
        index === 6 ? [{ id: "constraint", expression: "duration <= 5d" }] : [],
      calendars: index === 7 ? [{ id: "calendar", timeZone: "UTC" }] : [],
    })).reverse() as never[];
    input.entities.push({
      ...entity("port-a", "mep", "port"),
      name: "Port A",
    } as never);
    input.entities.push({
      ...entity("port-b", "mep", "port"),
      name: "Port B",
    } as never);
    input.relationships = [
      {
        id: "z-group",
        kind: "group-membership",
        relatingId: "entity-05",
        relatedIds: ["entity-01"],
        properties: [],
      },
      {
        id: "a-connect",
        kind: "port-connectivity",
        relatingId: "port-a",
        relatedIds: ["port-b"],
        properties: [],
      },
      {
        id: "b-zone",
        kind: "zone-membership",
        relatingId: "entity-04",
        relatedIds: ["entity-00"],
        properties: [],
      },
      {
        id: "c-task",
        kind: "task-assignment",
        relatingId: "entity-06",
        relatedIds: ["entity-00"],
        properties: [],
      },
      {
        id: "d-resource",
        kind: "resource-assignment",
        relatingId: "entity-07",
        relatedIds: ["entity-06"],
        properties: [],
      },
      {
        id: "e-cost",
        kind: "cost-assignment",
        relatingId: "entity-08",
        relatedIds: ["entity-06"],
        properties: [],
      },
      {
        id: "f-system",
        kind: "system-membership",
        relatingId: "entity-05",
        relatedIds: ["port-b", "port-a"],
        properties: [],
      },
      {
        id: "g-sequence",
        kind: "task-sequence",
        relatingId: "entity-06",
        relatedIds: ["entity-09"],
        properties: [],
      },
    ] as never[];

    const result = parseIfcDomainSemantics(input);
    expect(new Set(result.entities.map(({ domain }) => domain))).toEqual(
      new Set(IFC_DOMAINS),
    );
    expect(result.entities.map(({ id }) => id)).toEqual(
      [...result.entities.map(({ id }) => id)].sort(),
    );
    expect(result.relationships.map(({ id }) => id)).toEqual([
      "a-connect",
      "b-zone",
      "c-task",
      "d-resource",
      "e-cost",
      "f-system",
      "g-sequence",
      "z-group",
    ]);
    expect(
      result.relationships.find(({ id }) => id === "f-system")?.relatedIds,
    ).toEqual(["port-a", "port-b"]);
    expect(
      result.entities.find(({ id }) => id === "entity-00")?.properties[0].value,
    ).toEqual({ rating: "EI60" });
  });

  it("migrates version 1 aliases deterministically with type/occurrence inheritance", () => {
    const legacy = {
      ...model(),
      version: 1,
      entities: [
        {
          ...entity("wall-type", "architectural"),
          category: "architectural",
          domain: undefined,
          entityType: "type",
          kind: undefined,
          predefinedType: "STANDARD",
        },
        {
          ...entity("wall-1", "architectural"),
          category: "architectural",
          domain: undefined,
          entityType: "occurrence",
          kind: undefined,
          typeId: "wall-type",
        },
      ],
    };
    const first = migrateIfcDomainSemantics(legacy);
    const second = migrateIfcDomainSemantics(structuredClone(legacy));
    expect(first).toEqual(second);
    expect(first.version).toBe(2);
    expect(first.entities[1]).toMatchObject({
      id: "wall-type",
      kind: "type",
      predefinedType: "STANDARD",
    });
    expect(first.entities[0]).toMatchObject({
      id: "wall-1",
      kind: "occurrence",
      typeId: "wall-type",
    });
  });

  it("preserves source unknowns without allowing known-field overwrite", () => {
    const input = {
      ...model(),
      vendorRoot: { release: 7 },
      sourceUnknown: { legacyRoot: true },
      entities: [
        {
          ...entity("asset-1", "asset", "facility"),
          vendorCode: "A-42",
          sourceUnknown: { legacyEntity: ["x"] },
        },
      ],
    };
    const result = parseIfcDomainSemantics(input);
    expect(result.sourceUnknown).toEqual({
      legacyRoot: true,
      vendorRoot: { release: 7 },
    });
    expect(result.entities[0].sourceUnknown).toEqual({
      legacyEntity: ["x"],
      vendorCode: "A-42",
    });

    expect(() =>
      parseIfcDomainSemantics({ ...model(), sourceUnknown: { entities: [] } }),
    ).toThrowError(
      expect.objectContaining({
        code: "UNKNOWN_FIELD_COLLISION",
        path: "//sourceUnknown/entities",
      }),
    );
  });

  it("fails strictly and deterministically for invalid versions, bounds, and references", () => {
    const cases: Array<[unknown, string, string]> = [
      [{ ...model(), version: 99 }, "UNSUPPORTED_VERSION", "/version"],
      [
        {
          ...model(),
          entities: [
            { ...entity("bad", "architectural"), role: "unsupported" },
          ],
        },
        "INVALID_ENUM",
        "/entities/0/role",
      ],
      [
        {
          ...model(),
          entities: [entity("known", "architectural")],
          relationships: [
            {
              id: "rel",
              kind: "group-membership",
              relatingId: "known",
              relatedIds: ["missing"],
              properties: [],
            },
          ],
        },
        "UNKNOWN_ENTITY_REFERENCE",
        "/relationships/0",
      ],
      [
        { ...model(), profile: { id: "x".repeat(513), version: "1" } },
        "INVALID_TEXT",
        "/profile/id",
      ],
    ];
    for (const [input, code, path] of cases) {
      const capture = () => {
        try {
          parseIfcDomainSemantics(input);
        } catch (error) {
          return error;
        }
        throw new Error("Expected failure");
      };
      const first = capture();
      const second = capture();
      expect(first).toBeInstanceOf(IfcDomainSemanticsError);
      expect(first).toMatchObject({
        code,
        path,
        message: (second as Error).message,
      });
    }
  });
});
