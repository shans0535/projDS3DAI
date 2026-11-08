import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  existsSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const output = join(root, "src-tauri", "resources", "compliance");
mkdirSync(output, { recursive: true });

const lock = JSON.parse(readFileSync(join(root, "package-lock.json"), "utf8"));
const npmComponents = Object.entries(lock.packages)
  .filter(([path]) => path.startsWith("node_modules/"))
  .map(([path, pkg]) => {
    const name = path.slice("node_modules/".length);
    return {
      type: "library",
      name,
      version: pkg.version,
      licenses: pkg.license ? [{ license: { id: pkg.license } }] : [],
      scope: pkg.dev ? "optional" : "required",
      purl: `pkg:npm/${encodeURIComponent(name)}@${pkg.version}`,
    };
  });

const cargo = JSON.parse(
  execFileSync(
    "cargo",
    [
      "metadata",
      "--format-version",
      "1",
      "--locked",
      "--manifest-path",
      join(root, "src-tauri", "Cargo.toml"),
    ],
    {
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    },
  ),
);
const cargoComponents = cargo.packages.map((pkg) => ({
  type: "library",
  name: pkg.name,
  version: pkg.version,
  licenses: pkg.license ? [{ expression: pkg.license }] : [],
  purl: `pkg:cargo/${pkg.name}@${pkg.version}`,
}));

const runtimeManifest = join(
  root,
  "src-tauri",
  "resources",
  "runtime-manifest.json",
);
const runtimeComponents = existsSync(runtimeManifest)
  ? JSON.parse(
      readFileSync(runtimeManifest, "utf8").replace(/^\uFEFF/, ""),
    ).map((file) => ({
      type: "file",
      name: file.path,
      hashes: [{ alg: "SHA-256", content: file.sha256 }],
    }))
  : [];
const modelProvenancePath = join(
  root,
  "src-tauri",
  "resources",
  "ai",
  "model",
  "provenance.json",
);
const optionalModelComponents = existsSync(modelProvenancePath)
  ? (() => {
      const model = JSON.parse(
        readFileSync(modelProvenancePath, "utf8").replace(/^\uFEFF/, ""),
      );
      return [
        {
          type: "machine-learning-model",
          name: "Qwen2.5 1.5B Instruct Q4_K_M",
          version: "dd26da440ef0330c47919d1ecae0966d24022222",
          scope: "optional",
          licenses: [{ license: { id: "Apache-2.0" } }],
          externalReferences: [{ type: "distribution", url: model.source }],
          hashes: [{ alg: "SHA-256", content: model.sha256 }],
          properties: [
            {
              name: "formai:distribution",
              value: "verified per-user download; not bundled",
            },
            { name: "formai:bytes", value: String(model.bytes) },
          ],
        },
      ];
    })()
  : [];
const firstPartyCatalogComponents = [
  ["lighting/catalog.json", "photometric"],
  ["entourage/catalog.json", "entourage"],
].flatMap(([relativePath, assetType]) => {
  const catalogPath = join(root, "public", "assets", "visual", relativePath);
  if (!existsSync(catalogPath)) return [];
  const catalog = JSON.parse(
    readFileSync(catalogPath, "utf8").replace(/^\uFEFF/, ""),
  );
  return catalog.assets.map((asset) => {
    const files = asset.lods ?? [asset];
    return {
      type: "data",
      name: asset.name,
      version: `catalog-v${catalog.schemaVersion}`,
      licenses: [{ license: { id: asset.license } }],
      hashes: files.map((file) => ({
        alg: "SHA-256",
        content: file.sha256,
      })),
      properties: [
        { name: "formai:assetType", value: assetType },
        { name: "formai:redistribution", value: asset.redistribution },
        {
          name: "formai:files",
          value: files.map((file) => file.path).join(","),
        },
      ],
    };
  });
});
const visualAssetProvenancePath = join(
  root,
  "public",
  "assets",
  "visual",
  "provenance.json",
);
const visualAssetComponents = existsSync(visualAssetProvenancePath)
  ? JSON.parse(
      readFileSync(visualAssetProvenancePath, "utf8").replace(/^\uFEFF/, ""),
    ).assets.map((asset) => ({
      type: "data",
      name: `Poly Haven ${asset.name}`,
      version: "1k-pinned",
      licenses: [{ license: { id: "CC0-1.0" } }],
      externalReferences: [{ type: "distribution", url: asset.source }],
      hashes: asset.files.map((file) => ({
        alg: "SHA-256",
        content: file.sha256,
      })),
      properties: [
        { name: "formai:assetType", value: asset.type },
        { name: "formai:target", value: asset.target },
        {
          name: "formai:files",
          value: asset.files.map((file) => file.path).join(","),
        },
      ],
    }))
  : [];
const components = [
  ...npmComponents,
  ...cargoComponents,
  ...runtimeComponents,
  ...optionalModelComponents,
  ...visualAssetComponents,
  ...firstPartyCatalogComponents,
].sort((a, b) =>
  `${a.type}:${a.name}:${a.version ?? ""}`.localeCompare(
    `${b.type}:${b.name}:${b.version ?? ""}`,
  ),
);
const sbom = {
  bomFormat: "CycloneDX",
  specVersion: "1.5",
  version: 1,
  metadata: {
    component: {
      type: "application",
      name: "FORM AI Studio",
      version: lock.version,
    },
  },
  components,
};
writeFileSync(
  join(output, "sbom.cdx.json"),
  `${JSON.stringify(sbom, null, 2)}\n`,
);
copyFileSync(
  join(root, "THIRD_PARTY_NOTICES.txt"),
  join(output, "THIRD_PARTY_NOTICES.txt"),
);
console.log(`Generated CycloneDX SBOM with ${components.length} components.`);
