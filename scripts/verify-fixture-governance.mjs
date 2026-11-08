import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { resolve, sep } from "node:path";

const root = resolve(
  new URL("..", import.meta.url).pathname.replace(/^\/([A-Z]:)/, "$1"),
);
const manifest = JSON.parse(
  await readFile(resolve(root, "fixtures", "manifest.v2.json"), "utf8"),
);
if (
  manifest.schemaVersion !== 2 ||
  !Array.isArray(manifest.fixtures) ||
  !manifest.fixtures.length
)
  throw new Error("Fixture governance manifest v2 is malformed");
const required = [
  "id",
  "path",
  "source",
  "license",
  "redistribution",
  "expectedResult",
  "sha256",
  "schema",
  "mvd",
  "vendorRuntime",
  "confidentiality",
];
const ids = new Set();
for (const fixture of manifest.fixtures) {
  if (Object.keys(fixture).sort().join("|") !== [...required].sort().join("|"))
    throw new Error(
      `Fixture ${fixture.id ?? "unknown"} has unexpected or missing fields`,
    );
  if (!/^[a-z0-9-]+$/.test(fixture.id) || ids.has(fixture.id))
    throw new Error(`Fixture id ${fixture.id} is invalid or duplicated`);
  ids.add(fixture.id);
  if (fixture.path.startsWith("${")) {
    if (
      fixture.redistribution !== "prohibited" ||
      fixture.confidentiality !== "confidential-local-reference"
    )
      throw new Error(
        `External fixture ${fixture.id} must remain confidential and non-redistributable`,
      );
    continue;
  }
  if (fixture.redistribution !== "allowed")
    throw new Error(
      `Repository fixture ${fixture.id} must permit redistribution`,
    );
  const absolute = resolve(root, "fixtures", fixture.path);
  if (!absolute.startsWith(resolve(root, "fixtures") + sep))
    throw new Error(`Fixture ${fixture.id} escapes fixtures root`);
  const metadata = await stat(absolute);
  if (!metadata.isFile())
    throw new Error(`Fixture ${fixture.id} is not a file`);
  if (!/^[a-f0-9]{64}$/.test(fixture.sha256))
    throw new Error(`Fixture ${fixture.id} has an invalid SHA-256`);
  const digest = createHash("sha256")
    .update(await readFile(absolute))
    .digest("hex");
  if (digest !== fixture.sha256)
    throw new Error(`Fixture ${fixture.id} SHA-256 does not match`);
}
for (const [name, expected] of Object.entries({
  modelEntities: [10000, 100000, 1000000],
  pointCloudPoints: [1000000, 50000000, 500000000],
  archives: ["small", "medium", "large"],
})) {
  if (JSON.stringify(manifest.benchmarks?.[name]) !== JSON.stringify(expected))
    throw new Error(`Benchmark profile ${name} is incomplete`);
}
console.log(
  `Verified ${ids.size} governed fixture entries and all benchmark profiles.`,
);
