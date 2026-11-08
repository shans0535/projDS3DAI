import {
  assessCapabilities,
  PRODUCT_CAPABILITIES,
} from "../src/product-capabilities";

const ids = new Set(PRODUCT_CAPABILITIES.map(({ id }) => id));
const failures: string[] = [];
for (const capability of PRODUCT_CAPABILITIES) {
  if (!capability.evidence.length)
    failures.push(`${capability.id}: no implementation evidence`);
  if (!capability.requiredEvidence.length)
    failures.push(`${capability.id}: no required evidence IDs`);
  if (
    capability.qualificationStatus === "externally-qualified" &&
    capability.externalGates.length
  )
    failures.push(
      `${capability.id}: externally qualified while gates remain unresolved`,
    );
  for (const reference of [
    ...capability.dependencies,
    ...capability.subCapabilities,
  ])
    if (!ids.has(reference))
      failures.push(
        `${capability.id}: unknown capability reference ${reference}`,
      );
}
const assessed = assessCapabilities(PRODUCT_CAPABILITIES, []);
for (const capability of assessed)
  if (
    capability.effectiveStatus === "qualified" &&
    capability.effectiveQualificationStatus === "unqualified"
  )
    failures.push(
      `${capability.id}: qualified without effective qualification`,
    );
if (failures.length)
  throw new Error(
    `Capability evidence verification failed:\n- ${failures.join("\n- ")}`,
  );
console.log(
  `Verified ${PRODUCT_CAPABILITIES.length} capability records use fail-closed evidence and qualification semantics.`,
);
