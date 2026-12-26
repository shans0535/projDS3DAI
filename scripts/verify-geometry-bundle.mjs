// Runs before Tauri bundles an installer: without the geometry engine the
// installed app cannot cut, join or round solids.
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const directory = resolve(
  process.argv[2] ?? resolve(root, "src-tauri/resources/geometry-occt"),
);
const platform = process.env.TAURI_ENV_PLATFORM ?? process.platform;

const fail = (reason) => {
  console.error(
    `${reason}\nBuild and stage the geometry engine first:\n` +
      "  scripts/setup-geometry-occt.ps1\n" +
      "  scripts/build-geometry-occt.ps1\n" +
      "  scripts/stage-geometry-occt.ps1",
  );
  process.exit(1);
};

if (!process.argv[2] && !/^win/.test(platform)) {
  console.warn("The geometry engine is packaged on Windows only; not checked.");
  process.exit(0);
}
const manifestPath = resolve(directory, "manifest.json");
if (!existsSync(manifestPath))
  fail(`The geometry engine is not staged in ${directory}.`);
// Windows PowerShell writes a byte-order mark.
const manifest = JSON.parse(
  readFileSync(manifestPath, "utf8").replace(/^\uFEFF/, ""),
);
for (const name of ["formai-geometry-occt.exe", "TKernel.dll", "tbb12.dll"])
  if (!manifest.some((entry) => entry.name === name))
    fail(`The staged geometry engine does not list ${name}.`);
for (const { name, sha256 } of manifest) {
  const path = resolve(directory, name);
  if (!existsSync(path)) fail(`The staged geometry engine is missing ${name}.`);
  const actual = createHash("sha256").update(readFileSync(path)).digest("hex");
  if (actual !== sha256)
    fail(`The staged ${name} does not match its manifest.`);
}
console.log(`Verified ${manifest.length} staged geometry engine files.`);
