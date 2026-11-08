import { describe, expect, it, vi } from "vitest";
import {
  compileSafeIdsPattern,
  evaluateIdsSpecification,
  IdsSpecificationError,
  parseIdsSpecification,
  serializeIdsSpecification,
  type IdsDocument,
  type IdsEntity,
} from "./ids-specification";

const document: IdsDocument = {
  schemaVersion: 2,
  format: "ids-reference-specification",
  title: "Handover requirements",
  specifications: [
    {
      id: "wall-data",
      name: "Wall data",
      applicability: [{ kind: "entity", name: "IfcWall" }],
      requirements: [
        {
          kind: "property",
          propertySet: "Pset_WallCommon",
          name: "FireRating",
          value: { kind: "pattern", pattern: "[0-9]{2,3}min" },
        },
        {
          kind: "property",
          propertySet: "Dimensions",
          name: "Height",
          value: { kind: "range", min: 2.4, max: 4 },
          unit: "m",
          dataType: "number",
        },
        {
          kind: "classification",
          system: "Uniclass",
          value: { kind: "oneOf", values: ["Ss_25", "Ss_30"] },
          cardinality: { min: 1, max: 1 },
        },
      ],
    },
  ],
};

const entities: IdsEntity[] = [
  {
    id: "wall-b",
    type: "IfcWall",
    properties: {
      Pset_WallCommon: { FireRating: { value: "bad" } },
      Dimensions: { Height: { value: 3000, unit: "mm" } },
    },
    classifications: [{ system: "Uniclass", value: "Ss_25" }],
  },
  {
    id: "wall-a",
    type: "IfcWall",
    properties: {
      Pset_WallCommon: { FireRating: { value: "60min" } },
      Dimensions: { Height: { value: 2.8, unit: "m" } },
    },
    classifications: [{ system: "Uniclass", value: "Ss_30" }],
  },
  { id: "door-a", type: "IfcDoor" },
];

describe("IDS repository reference specification", () => {
  it("authors, validates, migrates, and serializes canonically", () => {
    const first = serializeIdsSpecification(document);
    const reordered = {
      ...document,
      specifications: [...document.specifications].reverse(),
    };
    expect(serializeIdsSpecification(reordered)).toBe(first);
    expect(parseIdsSpecification(first)).toEqual(parseIdsSpecification(first));

    const legacy = JSON.stringify({
      ...document,
      schemaVersion: 1,
      format: "ids-reference-specification-v1",
    });
    expect(parseIdsSpecification(legacy).schemaVersion).toBe(2);
  });

  it("evaluates supported facets, cardinality, values, and unit conversion deterministically", () => {
    const report = evaluateIdsSpecification(document, entities, "model-r7");
    expect(report.summary).toEqual({
      passed: 0,
      failed: 1,
      notApplicable: 0,
      waived: 0,
    });
    expect(
      report.specifications[0].entities.map((result) => result.entityId),
    ).toEqual(["wall-a", "wall-b"]);
    expect(report.specifications[0].entities[0].status).toBe("passed");
    expect(report.specifications[0].entities[1]).toMatchObject({
      status: "failed",
      failures: [{ facet: "property", facetIndex: 2 }],
    });
    expect(JSON.stringify(report)).toBe(
      JSON.stringify(
        evaluateIdsSpecification(document, [...entities].reverse(), "model-r7"),
      ),
    );
  });

  it("supports deterministic waiver and issue hooks", () => {
    const findWaiver = vi.fn((failure: { entityId: string }) =>
      failure.entityId === "wall-b" ? { id: "waiver-1" } : undefined,
    );
    const createIssue = vi.fn(() => ({ id: "issue-1" }));
    const waived = evaluateIdsSpecification(document, entities, "model-r7", {
      findWaiver,
      createIssue,
    });
    expect(waived.specifications[0]).toMatchObject({
      status: "passed",
      waived: 1,
    });
    expect(waived.specifications[0].entities[1]).toMatchObject({
      status: "waived",
      waiverId: "waiver-1",
    });
    expect(createIssue).not.toHaveBeenCalled();

    const issued = evaluateIdsSpecification(document, entities, "model-r7", {
      createIssue,
    });
    expect(issued.specifications[0].entities[1].issueId).toBe("issue-1");
  });

  it("fails closed for unsupported versions, facets, units, extensions, and unsafe regex", () => {
    const reject = (
      mutation: (value: Record<string, unknown>) => void,
      code: string,
    ) => {
      const value = JSON.parse(JSON.stringify(document)) as Record<
        string,
        unknown
      >;
      mutation(value);
      try {
        parseIdsSpecification(JSON.stringify(value));
        throw new Error("expected parse failure");
      } catch (error) {
        expect(error).toBeInstanceOf(IdsSpecificationError);
        expect((error as IdsSpecificationError).diagnostics[0].code).toBe(code);
      }
    };
    reject((value) => {
      value.schemaVersion = 99;
    }, "unsupported-version");
    reject((value) => {
      value.extensions = { vendor: true };
    }, "unsupported-extension");
    reject((value) => {
      const specification = (
        value.specifications as Array<Record<string, unknown>>
      )[0];
      specification.requirements = [{ kind: "document", name: "x" }];
    }, "invalid-document");
    reject((value) => {
      const facet = (
        (value.specifications as Array<Record<string, unknown>>)[0]
          .requirements as Array<Record<string, unknown>>
      )[1];
      facet.unit = "furlong";
    }, "unsupported-unit");
    expect(() => compileSafeIdsPattern("(a+)+$")).toThrow(
      IdsSpecificationError,
    );
  });
});
