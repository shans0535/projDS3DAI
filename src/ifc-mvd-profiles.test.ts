import { describe, expect, it } from "vitest";
import {
  IFC_MVD_PROFILES,
  preflightIfcMvdProfile,
  prepareIfcMvdExport,
  type IfcMvdExportRequest,
  type IfcMvdInventory,
  type IfcMvdProfileId,
  type IfcQualificationBinding,
  type IfcQualificationEvidence,
} from "./ifc-mvd-profiles";

const inventoryFor = (profileId: IfcMvdProfileId): IfcMvdInventory => {
  const profile = IFC_MVD_PROFILES[profileId];
  return {
    schema: profile.schema,
    entities: [...profile.entities.required],
    representations: [...profile.representations.required],
    propertySets: [...profile.propertySets.required],
    relationships: [...profile.relationships.required],
  };
};

const bindingFor = (profileId: IfcMvdProfileId): IfcQualificationBinding => {
  const profile = IFC_MVD_PROFILES[profileId];
  return {
    schema: profile.schema,
    profileId,
    mvd: profile.mvd,
    adapter: { name: "formai-ifc", version: "2.4.0" },
    runtime: { name: "web-ifc", version: "0.0.70" },
  };
};

const evidenceFor = (
  binding: IfcQualificationBinding,
): IfcQualificationEvidence => ({
  ...binding,
  adapter: { ...binding.adapter },
  runtime: { ...binding.runtime },
  validator: { name: "independent-validator", version: "1.2.3" },
  result: "pass",
  artifactSha256: "a".repeat(64),
});

describe("IFC MVD profiles", () => {
  it("defines four distinct schema and rule contracts", () => {
    expect(Object.keys(IFC_MVD_PROFILES)).toEqual([
      "ifc4-reference",
      "ifc4-design-transfer",
      "coordination-handover",
      "approved-ifc4x3",
    ]);
    expect(
      IFC_MVD_PROFILES["ifc4-reference"].representations.forbidden,
    ).toContain("MappedDesignParameters");
    expect(
      IFC_MVD_PROFILES["ifc4-design-transfer"].representations.required,
    ).toContain("MappedDesignParameters");
    expect(
      IFC_MVD_PROFILES["coordination-handover"].entities.required,
    ).toContain("IfcSystem");
    expect(IFC_MVD_PROFILES["approved-ifc4x3"]).toMatchObject({
      schema: "IFC4X3_ADD2",
      entities: { required: expect.arrayContaining(["IfcAlignment"]) },
    });
  });

  it("accepts complete deterministic inventories for all four MVD profiles", () => {
    for (const profileId of Object.keys(
      IFC_MVD_PROFILES,
    ) as IfcMvdProfileId[]) {
      expect(
        preflightIfcMvdProfile(profileId, inventoryFor(profileId)),
      ).toEqual({
        profileId,
        schema: IFC_MVD_PROFILES[profileId].schema,
        mvd: IFC_MVD_PROFILES[profileId].mvd,
        conforms: true,
        diagnostics: [],
      });
    }
  });

  it("reports required, forbidden, and schema rules deterministically", () => {
    const inventory = inventoryFor("ifc4-reference");
    const invalid = {
      ...inventory,
      schema: "IFC4X3_ADD2",
      entities: inventory.entities.filter((item) => item !== "IfcProject"),
      representations: ["MappedDesignParameters"],
      propertySets: [],
      relationships: [],
    };
    const first = preflightIfcMvdProfile("ifc4-reference", invalid);
    const second = preflightIfcMvdProfile("ifc4-reference", invalid);
    expect(first).toEqual(second);
    expect(first.conforms).toBe(false);
    expect(
      first.diagnostics.map(({ code, category, item }) => [
        code,
        category,
        item,
      ]),
    ).toEqual([
      ["REQUIRED_ITEM_MISSING", "entity", "IfcProject"],
      [
        "REQUIRED_ITEM_MISSING",
        "property-set",
        "Pset_ManufacturerTypeInformation",
      ],
      ["REQUIRED_ITEM_MISSING", "relationship", "IfcRelAggregates"],
      [
        "REQUIRED_ITEM_MISSING",
        "relationship",
        "IfcRelContainedInSpatialStructure",
      ],
      ["REQUIRED_ITEM_MISSING", "representation", "Body"],
      ["FORBIDDEN_ITEM_PRESENT", "representation", "MappedDesignParameters"],
      ["SCHEMA_MISMATCH", "schema", "IFC4X3_ADD2"],
    ]);
  });

  it("blocks nonconforming qualified export but unmistakably marks draft output", () => {
    const inventory = { ...inventoryFor("ifc4-reference"), entities: [] };
    const binding = bindingFor("ifc4-reference");
    const qualified = prepareIfcMvdExport({
      profileId: "ifc4-reference",
      inventory,
      mode: "qualified",
      outputName: "building.ifc",
      binding,
      evidence: evidenceFor(binding),
    });
    expect(qualified).toMatchObject({ allowed: false, status: "BLOCKED" });
    expect(qualified.outputName).toBeUndefined();

    const draft = prepareIfcMvdExport({
      profileId: "ifc4-reference",
      inventory,
      mode: "diagnostic-draft",
      outputName: "building.ifc",
      binding,
    });
    expect(draft).toMatchObject({
      allowed: true,
      status: "DIAGNOSTIC_DRAFT_NOT_QUALIFIED",
      outputName: "building.diagnostic-draft.ifc",
    });
    expect(draft.headerDescription).toContain(
      "DIAGNOSTIC DRAFT — NOT QUALIFIED",
    );
  });

  it("requires evidence bound to schema, profile, MVD, adapter, and runtime", () => {
    const profileId = "ifc4-design-transfer";
    const binding = bindingFor(profileId);
    const request: IfcMvdExportRequest = {
      profileId,
      inventory: inventoryFor(profileId),
      mode: "qualified",
      outputName: "transfer.ifc",
      binding,
    };
    expect(prepareIfcMvdExport(request)).toMatchObject({
      allowed: false,
      evidenceErrors: ["Qualification evidence is required"],
    });

    const evidence = evidenceFor(binding);
    evidence.schema = "IFC4X3_ADD2";
    evidence.mvd = "wrong";
    evidence.adapter.version = "old";
    evidence.runtime.version = "old";
    const mismatch = prepareIfcMvdExport({ ...request, evidence });
    expect(mismatch.allowed).toBe(false);
    expect(mismatch.evidenceErrors).toEqual([
      "Evidence adapter.version does not match binding",
      "Evidence mvd does not match binding",
      "Evidence runtime.version does not match binding",
      "Evidence schema does not match binding",
    ]);
  });

  it("permits qualified output only with conforming inventory and exact evidence", () => {
    const profileId = "approved-ifc4x3";
    const binding = bindingFor(profileId);
    expect(
      prepareIfcMvdExport({
        profileId,
        inventory: inventoryFor(profileId),
        mode: "qualified",
        outputName: "alignment.ifc",
        binding,
        evidence: evidenceFor(binding),
      }),
    ).toMatchObject({
      allowed: true,
      status: "QUALIFIED",
      outputName: "alignment.ifc",
      evidenceErrors: [],
    });
  });
});
