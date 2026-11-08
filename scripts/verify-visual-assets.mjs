import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const manifestPath = resolve(root, "public/assets/visual/provenance.json");
if (!existsSync(manifestPath))
  throw new Error("Visual asset provenance is missing");
const manifest = JSON.parse(
  readFileSync(manifestPath, "utf8").replace(/^\uFEFF/, ""),
);
if (
  manifest.schemaVersion !== 1 ||
  manifest.provider !== "Poly Haven" ||
  manifest.license !== "CC0-1.0" ||
  !Array.isArray(manifest.assets) ||
  manifest.assets.length !== 5
) {
  throw new Error("Visual asset provenance header is invalid");
}
let count = 0;
for (const asset of manifest.assets) {
  if (
    !asset.id ||
    !asset.source ||
    !asset.authors ||
    !Array.isArray(asset.files)
  )
    throw new Error(
      `Visual asset provenance is incomplete for ${asset.id ?? "unknown"}`,
    );
  for (const file of asset.files) {
    const path = resolve(root, file.path);
    if (
      !path.startsWith(resolve(root, "public/assets/visual")) ||
      !existsSync(path)
    )
      throw new Error(
        `Visual asset file is missing or outside its root: ${file.path}`,
      );
    const bytes = statSync(path).size;
    const sha256 = createHash("sha256")
      .update(readFileSync(path))
      .digest("hex");
    if (bytes !== file.bytes || sha256 !== file.sha256)
      throw new Error(`Visual asset integrity mismatch: ${file.path}`);
    if (!/^[a-f0-9]{32}$/.test(file.upstreamMd5) || !file.source)
      throw new Error(
        `Visual asset upstream provenance is incomplete: ${file.path}`,
      );
    count += 1;
  }
}
if (count !== 13)
  throw new Error(`Expected 13 pinned visual files, found ${count}`);

const lightingCatalogPath = resolve(
  root,
  "public/assets/visual/lighting/catalog.json",
);
if (!existsSync(lightingCatalogPath))
  throw new Error("Photometric asset catalog is missing");
const lighting = JSON.parse(readFileSync(lightingCatalogPath, "utf8"));
if (
  lighting.schemaVersion !== 1 ||
  !Array.isArray(lighting.assets) ||
  lighting.assets.length !== 1
)
  throw new Error("Photometric asset catalog is invalid");
for (const asset of lighting.assets) {
  if (
    !asset.id ||
    asset.type !== "ies" ||
    asset.standard !== "IESNA:LM-63-2002" ||
    asset.license !== "LicenseRef-FORM-AI-First-Party" ||
    asset.redistribution !== "bundled"
  )
    throw new Error(
      `Photometric provenance is incomplete for ${asset.id ?? "unknown"}`,
    );
  const path = resolve(root, asset.path);
  if (
    !path.startsWith(resolve(root, "public/assets/visual/lighting")) ||
    !existsSync(path)
  )
    throw new Error(
      `Photometric asset is missing or outside its root: ${asset.path}`,
    );
  const bytes = statSync(path).size;
  const sha256 = createHash("sha256").update(readFileSync(path)).digest("hex");
  if (bytes !== asset.bytes || sha256 !== asset.sha256)
    throw new Error(`Photometric asset integrity mismatch: ${asset.path}`);
  const contents = readFileSync(path, "utf8");
  if (
    !contents.startsWith("IESNA:LM-63-2002") ||
    !contents.includes("TILT=NONE")
  )
    throw new Error(
      `Photometric asset is not a supported LM-63 fixture: ${asset.path}`,
    );
}
const entourageCatalogPath = resolve(
  root,
  "public/assets/visual/entourage/catalog.json",
);
if (!existsSync(entourageCatalogPath))
  throw new Error("Entourage asset catalog is missing");
const entourageCatalogContents = readFileSync(
  entourageCatalogPath,
  "utf8",
).replace(/^\uFEFF/, "");
const sourceEntourageCatalogPath = resolve(root, "src/entourage-catalog.json");
if (!existsSync(sourceEntourageCatalogPath))
  throw new Error("Source entourage asset catalog is missing");
const sourceEntourageCatalogContents = readFileSync(
  sourceEntourageCatalogPath,
  "utf8",
).replace(/^\uFEFF/, "");
const entourage = JSON.parse(entourageCatalogContents);
if (
  JSON.stringify(JSON.parse(sourceEntourageCatalogContents)) !==
  JSON.stringify(entourage)
)
  throw new Error("Source and packaged entourage catalogs do not match");
if (
  entourage.schemaVersion !== 1 ||
  entourage.generator !== "scripts/generate-entourage-assets.mjs" ||
  !Array.isArray(entourage.assets) ||
  entourage.assets.length !== 1
)
  throw new Error("Entourage asset catalog is invalid");
let entourageFiles = 0;
for (const asset of entourage.assets) {
  if (
    !asset.id ||
    asset.type !== "vegetation" ||
    asset.format !== "glb" ||
    asset.license !== "LicenseRef-FORM-AI-First-Party" ||
    asset.redistribution !== "bundled" ||
    asset.units !== "meter" ||
    asset.upAxis !== "Y" ||
    !Array.isArray(asset.lods) ||
    asset.lods.length !== 3
  )
    throw new Error(
      `Entourage provenance is incomplete for ${asset.id ?? "unknown"}`,
    );
  const lods = new Set();
  for (const lod of asset.lods) {
    if (
      !["low", "medium", "high"].includes(lod.lod) ||
      lods.has(lod.lod) ||
      !Number.isInteger(lod.vertices) ||
      lod.vertices < 3 ||
      lod.vertices > 100_000 ||
      !Number.isInteger(lod.triangles) ||
      lod.triangles < 1 ||
      lod.triangles > 200_000
    )
      throw new Error(
        `Entourage LOD metadata is invalid: ${asset.id}/${lod.lod}`,
      );
    lods.add(lod.lod);
    const path = resolve(root, lod.path);
    if (
      !path.startsWith(resolve(root, "public/assets/visual/entourage")) ||
      !existsSync(path)
    )
      throw new Error(
        `Entourage asset is missing or outside its root: ${lod.path}`,
      );
    const contents = readFileSync(path);
    if (
      contents.readUInt32LE(0) !== 0x46546c67 ||
      contents.readUInt32LE(4) !== 2
    )
      throw new Error(
        `Entourage asset is not a supported glTF 2 GLB: ${lod.path}`,
      );
    const sha256 = createHash("sha256").update(contents).digest("hex");
    if (contents.length !== lod.bytes || sha256 !== lod.sha256)
      throw new Error(`Entourage asset integrity mismatch: ${lod.path}`);
    entourageFiles += 1;
  }
}
console.log(
  `Verified ${count} pinned CC0 visual files, ${lighting.assets.length} photometric asset, and ${entourageFiles} first-party entourage LODs.`,
);
