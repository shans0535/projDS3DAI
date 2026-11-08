import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runQualificationMatrix } from "../src/qualification-matrix";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const value = (name: string) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};
const manifestArgument = value("--manifest");
if (!manifestArgument)
  throw new Error(
    "Usage: npm run qualification:matrix -- --manifest <local-manifest.json> [--output <report.json>]",
  );
const manifestPath = resolve(root, manifestArgument);
const base = dirname(manifestPath);
const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
const report = await runQualificationMatrix(manifest, {
  readFile: (path) => readFile(resolve(base, path)),
  sha256: async (bytes) => createHash("sha256").update(bytes).digest("hex"),
});
const serialized = `${JSON.stringify(report, null, 2)}\n`;
const output = value("--output");
if (output) await writeFile(resolve(root, output), serialized);
else process.stdout.write(serialized);
process.exitCode = report.summary.fail ? 1 : 0;
