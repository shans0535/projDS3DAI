import { describe, expect, it } from "vitest";
import {
  refreshedFederatedReference,
  sha256Text,
  sourceState,
  withoutNestedFederation,
} from "./federation-reference";
import { createEmptyProject, type FederatedModelReference } from "./model";

const reference = (): FederatedModelReference => ({
  id: "structure",
  name: "Structure.ifc",
  sourcePath: "C:\\models\\Structure.ifc",
  format: "ifc",
  translation: [2, 0, 3],
  rotationY: 15,
  visible: false,
  linkedAt: "2026-01-01T00:00:00.000Z",
  sourceChecksum: "a".repeat(64),
});

describe("federated IFC source tracking", () => {
  it("generates deterministic SHA-256 fingerprints", async () => {
    expect(await sha256Text("IFC source")).toBe(
      "027b4277eb42ba6ca6fbc7d5d819f6917e68a1a71f16822307e2bd029026892e",
    );
    expect(await sha256Text("IFC source")).not.toBe(
      await sha256Text("IFC changed"),
    );
  });

  it("detects source changes against the persisted checksum", () => {
    expect(sourceState(reference(), "a".repeat(64))).toBe("current");
    expect(sourceState(reference(), "b".repeat(64))).toBe("changed");
  });

  it("refreshes content without changing link identity or transform", () => {
    const linked = createEmptyProject("Updated structure");
    linked.federatedModels.push(reference());
    linked.columns.push({
      id: "column",
      name: "Updated column",
      position: [0, 0, 0],
      width: 0.4,
      depth: 0.4,
      height: 3,
      material: "concrete",
      levelId: linked.activeLevelId,
    });
    const refreshed = refreshedFederatedReference(
      reference(),
      linked,
      "b".repeat(64),
      "2026-02-01T00:00:00.000Z",
    );
    expect(refreshed).toMatchObject({
      id: "structure",
      translation: [2, 0, 3],
      rotationY: 15,
      visible: false,
      sourceChecksum: "b".repeat(64),
      reloadedAt: "2026-02-01T00:00:00.000Z",
    });
    expect(refreshed.content?.columns[0].name).toBe("Updated column");
    expect("federatedModels" in refreshed.content!).toBe(false);
    expect("federatedModels" in withoutNestedFederation(linked)).toBe(false);
  });
});
