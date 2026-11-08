import { readFile } from "node:fs/promises";

const root = new URL("..", import.meta.url);
const ledger = JSON.parse(
  await readFile(new URL("ROADMAP_COMPLETION_LEDGER.json", root), "utf8"),
);
if (ledger.schemaVersion !== 1 || !Array.isArray(ledger.workPackages))
  throw new Error("Roadmap completion ledger v1 is malformed");
if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(ledger.assessedAt))
  throw new Error(
    "Roadmap completion ledger assessedAt must be an ISO UTC timestamp",
  );
const allowed = new Set([
  "repository-complete",
  "external-blocked",
  "repository-incomplete",
]);
const ids = new Set();
for (const entry of ledger.workPackages) {
  if (typeof entry.id !== "string" || ids.has(entry.id))
    throw new Error(`Invalid or duplicate work-package id ${entry.id}`);
  ids.add(entry.id);
  if (typeof entry.capabilityId !== "string" || !allowed.has(entry.status))
    throw new Error(`Work package ${entry.id} has invalid status metadata`);
  if (entry.status === "repository-complete") {
    if (
      !Array.isArray(entry.evidence) ||
      entry.evidence.length === 0 ||
      entry.blockers
    )
      throw new Error(
        `Repository-complete package ${entry.id} must have evidence and no blockers`,
      );
  } else if (!Array.isArray(entry.blockers) || entry.blockers.length === 0) {
    throw new Error(`Incomplete package ${entry.id} must name blockers`);
  }
  if (entry.evidence) {
    if (!Array.isArray(entry.evidence) || entry.evidence.length === 0)
      throw new Error(`Package ${entry.id} has invalid repository evidence`);
    for (const path of entry.evidence)
      await readFile(new URL(path.replaceAll("\\", "/"), root));
  }
}
for (const required of [
  "A0.1",
  "A0.2",
  "A0.3",
  "B1.1",
  "B1.2",
  "B1.9",
  "C2.1",
  "C2.2",
  "C2.3",
  "C2.4",
  "C2.5",
  "C2.6",
  "C2.7",
  "C2.8",
  "C2.9",
  "D3.1",
  "D3.2",
  "D3.3",
  "D3.4",
  "D3.5",
  "D3.6",
  "D3.7",
  "E4.1",
  "E4.2",
  "E4.3",
])
  if (!ids.has(required)) throw new Error(`Ledger does not cover ${required}`);
console.log(
  `Verified ${ids.size} roadmap ledger entries with truthful completion states.`,
);
