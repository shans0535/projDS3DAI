import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const configuration = JSON.parse(
  readFileSync(resolve(root, "src-tauri/tauri.conf.json"), "utf8"),
);
const resources = configuration.bundle?.resources ?? {};
const windows = configuration.app?.windows ?? [];
if (
  windows.length === 0 ||
  windows.some(
    (windowConfiguration) => windowConfiguration.zoomHotkeysEnabled !== true,
  )
)
  throw new Error(
    "Every desktop window must enable WebView2 zoom gestures for viewport touchpad input",
  );
// Models and the sky are fetched from the app itself.
const connectSources =
  configuration.app?.security?.csp?.["connect-src"]?.split(" ") ?? [];
if (!connectSources.includes("'self'"))
  throw new Error("The content security policy blocks packaged visual assets");
if (!configuration.build?.beforeBundleCommand?.includes("geometry-bundle"))
  throw new Error("Installers must be checked for the geometry engine");
const requiredMappings = {
  "resources/geometry-occt/": "geometry-occt/",
  "resources/render/": "render/",
  "resources/ai/": "ai/",
  "resources/compliance/": "compliance/",
  "../public/assets/visual/": "visual/",
};
for (const [source, destination] of Object.entries(requiredMappings)) {
  if (resources[source] !== destination)
    throw new Error(
      `Tauri resource mapping is missing: ${source} -> ${destination}`,
    );
}

for (const path of [
  "public/assets/visual/provenance.json",
  "public/assets/visual/lighting/catalog.json",
  "public/assets/visual/lighting/formai_symmetric_downlight.ies",
  "public/assets/visual/entourage/catalog.json",
  "public/assets/visual/entourage/formai_courtyard_shrub_low.glb",
  "public/assets/visual/entourage/formai_courtyard_shrub_medium.glb",
  "public/assets/visual/entourage/formai_courtyard_shrub_high.glb",
  "src-tauri/resources/compliance/sbom.cdx.json",
  "src-tauri/resources/compliance/THIRD_PARTY_NOTICES.txt",
  "src-tauri/resources/compliance/desktop-update-policy.json",
]) {
  if (!existsSync(resolve(root, path)))
    throw new Error(`Required packaged resource is missing: ${path}`);
}

const sbom = JSON.parse(
  readFileSync(
    resolve(root, "src-tauri/resources/compliance/sbom.cdx.json"),
    "utf8",
  ),
);
for (const name of ["FORM AI symmetric downlight", "FORM AI courtyard shrub"]) {
  if (!sbom.components?.some((component) => component.name === name))
    throw new Error(`SBOM is missing packaged visual asset: ${name}`);
}

const updatePolicy = JSON.parse(
  readFileSync(
    resolve(root, "src-tauri/resources/compliance/desktop-update-policy.json"),
    "utf8",
  ),
);
if (
  updatePolicy.version !== 1 ||
  updatePolicy.signatureRequired !== true ||
  updatePolicy.channel !== "offline" ||
  updatePolicy.endpoint !== null ||
  updatePolicy.rolloutPercent !== 0
)
  throw new Error(
    "Packaged builds require a signed fail-closed offline update policy until a qualified update service is configured",
  );
const security = configuration.app?.security;
if (
  !security?.csp ||
  security.assetProtocol?.enable !== true ||
  !Array.isArray(security.assetProtocol?.scope) ||
  security.assetProtocol.scope.some(
    (entry) => entry !== "$APPCACHE/renders/**/*",
  )
)
  throw new Error("Tauri security policy or asset scope is broader than approved");

const dist = resolve(root, "dist/assets");
if (existsSync(dist)) {
  const chunks = readdirSync(dist)
    .filter((file) => file.endsWith(".js"))
    .map((file) => resolve(dist, file));
  const maximumJavaScriptBytes = 800 * 1024;
  for (const chunk of chunks) {
    const bytes = statSync(chunk).size;
    if (bytes > maximumJavaScriptBytes)
      throw new Error(
        `Production JavaScript chunk exceeds ${maximumJavaScriptBytes} bytes: ${chunk} (${bytes})`,
      );
  }
}
console.log(
  "Release package resources, SBOM coverage, and bundle budgets verified.",
);
