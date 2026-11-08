import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");
const loadJson = async (path) => JSON.parse(await read(path));
const fail = (message) => {
  throw new Error(`Contract audit failed: ${message}`);
};

const contract = await loadJson("src/ai-tool-contract.json");
const commandSource = await read("src/model-command.ts");
const frontendConsumer = await read("src/ai-tool-contract.ts");
const rustConsumer = await read("src-tauri/src/ai/protocol.rs");
const projectSource = await read("src/model.ts");
const renderSource = await read("src/render-scene.ts");
const renderCatalog = await loadJson("src/render-presets.json");
const renderBoundary = await read("src-tauri/src/render.rs");
const renderWorkerBuild = await read("native/render-worker/CMakeLists.txt");
const legacyModelSchema = await loadJson("schemas/model-command.schema.json");
const legacyRenderSchema = await loadJson(
  "schemas/render-manifest.schema.json",
);

if (contract.schemaVersion !== 1) fail("unsupported AI contract version");
const aiCommandTypes =
  contract.transactionSchema?.properties?.commands?.items?.oneOf?.map(
    (schema) => schema.properties?.type?.const,
  );
if (
  !Array.isArray(aiCommandTypes) ||
  aiCommandTypes.some((type) => typeof type !== "string")
)
  fail("AI command variants must each declare a string type const");
if (new Set(aiCommandTypes).size !== aiCommandTypes.length)
  fail("AI command variants contain duplicate type names");
for (const type of aiCommandTypes)
  if (!commandSource.includes(`type: "${type}"`))
    fail(
      `AI command ${type} is missing from the TypeScript ModelCommand union`,
    );
if (
  !frontendConsumer.includes(
    'import contractJson from "./ai-tool-contract.json"',
  )
)
  fail("frontend no longer consumes the shared AI contract");
if (
  !rustConsumer.includes('include_str!("../../../src/ai-tool-contract.json")')
)
  fail("Rust no longer consumes the shared AI contract");
if (!projectSource.includes("schemaVersion: 3"))
  fail("frontend project document is not schema v3");
if (!renderSource.includes("schemaVersion: 5"))
  fail("frontend render scene is not schema v5");
if (renderCatalog.schemaVersion !== 1)
  fail("unsupported render preset catalog version");
if (!renderBoundary.includes('include_str!("../../src/render-presets.json")'))
  fail("Rust no longer consumes the shared render preset catalog");
if (!renderBoundary.includes("schema, 1 | 2 | 3 | 4 | 5"))
  fail("Rust render boundary does not retain schema v4 and validate schema v5");
if (!renderWorkerBuild.includes("../../src/render-presets.json"))
  fail("C++ render worker no longer consumes the shared render preset catalog");

const assertLegacyReplacement = (schema, path, replacement) => {
  if (schema["x-formai-status"] !== "legacy")
    fail(`${path} must be marked legacy`);
  if (schema["x-formai-replaced-by"] !== replacement)
    fail(`${path} must point to ${replacement}`);
};
assertLegacyReplacement(
  legacyModelSchema,
  "schemas/model-command.schema.json",
  "src/ai-tool-contract.json#/transactionSchema",
);
assertLegacyReplacement(
  legacyRenderSchema,
  "schemas/render-manifest.schema.json",
  "src/render-scene.ts#RenderScene",
);

console.log(
  `Contract audit passed: ${aiCommandTypes.length} AI mutations; project schema v3; render schema v5 with v4 compatibility.`,
);
