import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";

const assets = join(process.cwd(), "dist", "assets");
const files = await readdir(assets);
const scripts = await Promise.all(
  files
    .filter((file) => file.endsWith(".js"))
    .map(async (file) => ({
      file,
      bytes: (await stat(join(assets, file))).size,
    })),
);
const entry = scripts.find(({ file }) => file.startsWith("index-"));
if (!entry) throw new Error("Production entry bundle was not found");
const budget = 650 * 1024;
if (entry.bytes > budget)
  throw new Error(
    `Entry bundle ${entry.file} is ${entry.bytes} bytes; budget is ${budget} bytes`,
  );
const html = await readFile(join(process.cwd(), "dist", "index.html"), "utf8");
if (!html.includes(entry.file))
  throw new Error(`${entry.file} is not referenced by the production document`);
console.log(
  `Verified entry bundle ${entry.file} at ${entry.bytes} bytes (budget ${budget}).`,
);
