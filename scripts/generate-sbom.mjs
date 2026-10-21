import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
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
  execFileSync("cargo", ["metadata", "--format-version", "1", "--locked", "--manifest-path", join(root, "src-tauri", "Cargo.toml")], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  }),
);
const cargoComponents = cargo.packages.map((pkg) => ({
  type: "library",
  name: pkg.name,
  version: pkg.version,
  licenses: pkg.license ? [{ expression: pkg.license }] : [],
  purl: `pkg:cargo/${pkg.name}@${pkg.version}`,
}));

const runtimeManifest = join(root, "src-tauri", "resources", "runtime-manifest.json");
const runtimeComponents = existsSync(runtimeManifest)
  ? JSON.parse(readFileSync(runtimeManifest, "utf8").replace(/^\uFEFF/, "")).map((file) => ({
      type: "file",
      name: file.path,
      hashes: [{ alg: "SHA-256", content: file.sha256 }],
    }))
  : [];
const components = [...npmComponents, ...cargoComponents, ...runtimeComponents].sort((a, b) =>
  `${a.type}:${a.name}:${a.version ?? ""}`.localeCompare(`${b.type}:${b.name}:${b.version ?? ""}`),
);
const sbom = {
  bomFormat: "CycloneDX",
  specVersion: "1.5",
  version: 1,
  metadata: { component: { type: "application", name: "FORM AI Studio", version: lock.version } },
  components,
};
writeFileSync(join(output, "sbom.cdx.json"), `${JSON.stringify(sbom, null, 2)}\n`);
copyFileSync(join(root, "THIRD_PARTY_NOTICES.txt"), join(output, "THIRD_PARTY_NOTICES.txt"));
console.log(`Generated CycloneDX SBOM with ${components.length} components.`);
