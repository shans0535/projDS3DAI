import { readFile } from "node:fs/promises";

const source = await readFile(
  new URL("../src/product-capabilities.ts", import.meta.url),
  "utf8",
);
const qualifiedBlocks = [
  ...source.matchAll(
    /id: "([^"]+)"[\s\S]*?status: "qualified"[\s\S]*?evidence: \[([\s\S]*?)\n    \],/g,
  ),
];
const controlsMatch = source.match(
  /const CAPABILITY_CONTROLS:[\s\S]*?= \{([\s\S]*?)\n\};\n\nexport const PRODUCT_CAPABILITIES/,
);
if (!controlsMatch)
  throw new Error("Capability controls registry was not found");

const failures = [];
for (const [, id, evidence] of qualifiedBlocks) {
  if (!evidence.match(/"[^"\n]+"/))
    failures.push(`${id}: no implementation evidence`);
  const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const control = controlsMatch[1].match(
    new RegExp(`(?:"${escaped}"|${escaped}): \\{([\\s\\S]*?)\\n  \\},`),
  );
  const explicitRequired =
    control && /requiredEvidence: \["[^"\n]+"/.test(control[1]);
  const generatedRequired = /^[a-z0-9-]+$/.test(id);
  if (!explicitRequired && !generatedRequired)
    failures.push(`${id}: no required evidence IDs`);
}
if (failures.length) {
  console.error(
    `Capability evidence verification failed:\n- ${failures.join("\n- ")}`,
  );
  process.exitCode = 1;
} else {
  console.log(
    `Verified ${qualifiedBlocks.length} qualified capabilities have implementation and required evidence IDs.`,
  );
}
