import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";

const options = new Map();
for (let index = 2; index < process.argv.length; index += 1) {
  const key = process.argv[index];
  if (!key.startsWith("--")) throw new Error(`Unexpected argument: ${key}`);
  const next = process.argv[index + 1];
  if (!next || next.startsWith("--")) options.set(key, true);
  else {
    options.set(key, next);
    index += 1;
  }
}

const realLlama = options.get("--llama-cli");
const realModel = options.get("--ai-model");
const realRender = options.get("--render-worker");
const realLuxcore = options.get("--luxcore-console");
const requireReal = options.has("--require-real");
if (Boolean(realLlama) !== Boolean(realModel)) {
  throw new Error("--llama-cli and --ai-model must be supplied together");
}
if (requireReal && (!realLlama || !realRender)) {
  throw new Error(
    "Strict smoke testing requires --llama-cli, --ai-model, and --render-worker",
  );
}

const workspace = mkdtempSync(join(tmpdir(), "formai-runtime-smoke-"));
const run = (command, args, label, timeout) => {
  const result = spawnSync(command, args, {
    encoding: "utf8",
    timeout,
    maxBuffer: 3 * 1024 * 1024,
    windowsHide: true,
  });
  if (result.error)
    throw new Error(`${label} failed to start: ${result.error.message}`);
  if (result.status !== 0) {
    throw new Error(
      `${label} exited with ${result.status}: ${(result.stderr ?? "").trim()}`,
    );
  }
  return result.stdout ?? "";
};

try {
  const revision = "runtime-smoke-revision";
  const scenePath = join(workspace, "scene.json");
  const outputPath = join(workspace, "render.png");
  const visualAssets = join(
    resolve(import.meta.dirname, ".."),
    "public",
    "assets",
    "visual",
  );
  writeFileSync(
    scenePath,
    JSON.stringify({
      schemaVersion: 5,
      session: { id: "runtime-smoke-session" },
      projectId: "runtime-smoke",
      projectRevision: revision,
      quality: "preview",
      units: { length: "meter", angle: "radian" },
      colorManagement: {
        workingSpace: "linear-srgb",
        display: "srgb",
        toneMapping: "reinhard",
        exposure: 0,
      },
      preset: {
        catalogVersion: 1,
        id: "preview",
        settings: {
          width: 320,
          height: 240,
          sampleLimit: 16,
          maxPathDepth: 6,
          denoise: true,
          progressiveIntervalMs: 750,
          backend: "cpu",
        },
      },
      aovs: ["beauty", "albedo", "normal", "depth"],
      assetProvenance: {
        policy: "packaged-trusted",
        catalogVersion: 1,
      },
      width: 320,
      height: 240,
      camera: { position: [4, 3, 4], target: [0, 1, 0], fieldOfView: 48 },
      environment: {
        sunDirection: [-0.4, -0.8, -0.3],
        sunIntensity: 3,
        skyIntensity: 0.75,
        image: {
          id: "farm-field-puresky",
          rotation: Math.PI * 0.34,
          intensity: 0.85,
          resolvedPath: join(
            visualAssets,
            "environment",
            "farm_field_puresky_1k.hdr",
          ),
        },
      },
      lights: [
        {
          id: "smoke-point",
          kind: "point",
          position: [0, 2.4, 1.5],
          target: [0, 1.4, 1.5],
          colorTemperature: 3200,
          luminousPower: 900,
          efficacy: 100,
          coneAngle: Math.PI / 3,
          coneBlend: 0.15,
          width: 0.2,
          height: 0.2,
          enabled: true,
          castShadow: true,
        },
        {
          id: "smoke-spot",
          kind: "spot",
          position: [1, 2.8, 0],
          target: [0, 0.8, 0],
          colorTemperature: 3000,
          luminousPower: 1100,
          efficacy: 100,
          coneAngle: Math.PI / 3,
          coneBlend: 0.2,
          width: 0.12,
          height: 0.12,
          enabled: true,
          castShadow: true,
          iesAssetId: "formai-symmetric-downlight",
          resolvedIesPath: join(
            visualAssets,
            "lighting",
            "formai_symmetric_downlight.ies",
          ),
        },
        {
          id: "smoke-area",
          kind: "area",
          position: [-1.2, 2.6, 0],
          target: [-1.2, 0, 0],
          colorTemperature: 3000,
          luminousPower: 2400,
          efficacy: 100,
          coneAngle: Math.PI / 3,
          coneBlend: 0.15,
          width: 1.2,
          height: 0.4,
          enabled: true,
          castShadow: true,
        },
      ],
      materials: {
        plaster: {
          id: "plaster",
          label: "Warm plaster",
          baseColor: [0.69, 0.64, 0.56],
          roughness: 0.84,
          metallic: 0,
          normalStrength: 1,
          ambientOcclusionStrength: 1,
          displacementScale: 0,
          opacity: 1,
          transmission: 0,
          ior: 1.5,
          clearcoat: 0.2,
          clearcoatRoughness: 0.25,
          sheen: 0.1,
          sheenColor: [0.8, 0.6, 0.4],
          emissiveColor: [1, 0.72, 0.38],
          emissiveIntensity: 2,
          doubleSided: false,
          densityKgM3: 900,
          textures: {
            id: "plaster",
            scaleMeters: 2,
            rotation: 0.5,
            offset: [0.1, -0.2],
            resolutionTier: "1k",
            albedoPath: join(visualAssets, "plaster", "albedo.jpg"),
            normalPath: join(visualAssets, "plaster", "normal.jpg"),
            roughnessPath: join(visualAssets, "plaster", "roughness.jpg"),
          },
        },
        glass: {
          id: "glass",
          label: "Architectural glazing",
          baseColor: [0.56, 0.72, 0.78],
          roughness: 0.05,
          metallic: 0,
          normalStrength: 1,
          ambientOcclusionStrength: 1,
          displacementScale: 0,
          opacity: 0.16,
          transmission: 0.96,
          ior: 1.52,
          clearcoat: 1,
          clearcoatRoughness: 0.06,
          sheen: 0,
          sheenColor: [1, 1, 1],
          emissiveColor: [0, 0, 0],
          emissiveIntensity: 0,
          doubleSided: true,
          densityKgM3: 2500,
        },
      },
      primitives: [
        {
          id: "wall-1",
          kind: "box",
          size: [4, 3, 0.2],
          position: [0, 1.5, 0],
          rotationY: 0,
          material: "plaster",
        },
        {
          id: "glass-1",
          kind: "mesh",
          vertices: [
            [-1, 0.4, 0.2],
            [1, 0.4, 0.2],
            [1, 2.4, 0.2],
            [-1, 2.4, 0.2],
          ],
          indices: [0, 1, 2, 0, 2, 3],
          uvs: [
            [0, 0],
            [2, 0],
            [2, 2],
            [0, 2],
          ],
          material: "glass",
        },
      ],
    }),
  );

  let renderCommand = realRender;
  let renderPrefix = [];
  if (!renderCommand) {
    const fixture = join(workspace, "render-fixture.mjs");
    writeFileSync(
      fixture,
      `import { writeFileSync } from "node:fs";\nconst output = process.argv[process.argv.indexOf("--output") + 1];\nwriteFileSync(output, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64"));\n`,
    );
    renderCommand = process.execPath;
    renderPrefix = [fixture];
  }
  const renderArguments = [
    ...renderPrefix,
    "--scene",
    scenePath,
    "--output",
    outputPath,
  ];
  if (realLuxcore) renderArguments.push("--luxcore-console", realLuxcore);
  run(renderCommand, renderArguments, "Render adapter", 180_000);
  const png = readFileSync(outputPath);
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  if (png.length <= 24 || !png.subarray(0, 8).equals(signature)) {
    throw new Error("Render adapter did not produce a valid PNG signature");
  }
  if (realRender) {
    const width = png.readUInt32BE(16);
    const height = png.readUInt32BE(20);
    if (width !== 320 || height !== 240) {
      throw new Error(
        `Real render dimensions were ${width}x${height}, expected 320x240`,
      );
    }
    const config = readFileSync(
      join(workspace, "luxcore-job", "render.cfg"),
      "utf8",
    );
    const scene = readFileSync(
      join(workspace, "luxcore-job", "scene.scn"),
      "utf8",
    );
    const requiredSceneFragments = [
      "inlinedmesh",
      ".uvs = ",
      ".type = imagemap",
      ".normaltex = ",
      ".normaltex.scale = 1",
      ".mapping.rotation = 28.647",
      ".mapping.uvdelta = 0.1 -0.2",
      ".clearcoat = 0.2",
      ".emission.gain = 2 2 2",
      ".type = archglass",
      ".interiorior = 1.52",
      ".type = twosided",
      "scene.lights.light_smoke_point_0.type = point",
      "scene.lights.light_smoke_point_0.power = 9",
      "scene.lights.light_smoke_point_0.efficency = 100",
      "scene.lights.light_smoke_spot_1.type = spot",
      "scene.lights.light_smoke_spot_1.target = 0 0.8 0",
      "scene.lights.light_smoke_spot_1.coneangle = 60",
      "scene.lights.light_smoke_spot_1.conedeltaangle = 12",
      "scene.lights.light_smoke_spot_1.mapfile = ",
      "scene.materials.light_smoke_area_2_emitter.emission.power = 24",
      "scene.materials.light_smoke_area_2_emitter.emission.efficency = 100",
      "scene.shapes.light_smoke_area_2_shape.type = inlinedmesh",
      "scene.lights.formai_environment.type = infinite",
    ];
    const requiredConfigFragments = [
      "renderengine.type = PATHCPU",
      "film.width = 320",
      "film.height = 240",
      "batch.haltspp = 16",
      "path.pathdepth.total = 6",
      "INTEL_OIDN",
    ];
    const missingConfig = requiredConfigFragments.filter(
      (fragment) => !config.includes(fragment),
    );
    const missingScene = requiredSceneFragments.filter(
      (fragment) => !scene.includes(fragment),
    );
    if (missingConfig.length > 0 || missingScene.length > 0) {
      throw new Error(
        `Real render did not preserve schema-v5 translation; missing config=${JSON.stringify(missingConfig)} scene=${JSON.stringify(missingScene)}`,
      );
    }
  }

  let aiCommand = realLlama;
  let aiPrefix = [];
  let modelPath = realModel;
  if (!aiCommand) {
    const fixture = join(workspace, "ai-fixture.mjs");
    modelPath = join(workspace, "assistant.gguf");
    writeFileSync(modelPath, "fixture");
    writeFileSync(
      fixture,
      `const prompt = process.argv[process.argv.indexOf("--prompt") + 1];\nconst request = JSON.parse(prompt);\nconsole.log(JSON.stringify({ schemaVersion: 1, expectedUpdatedAt: request.context.project.revision, source: "ai", commands: [{ schemaVersion: 1, type: "create_wall", start: [0,0,0], end: [4,0,0] }] }));\n`,
    );
    aiCommand = process.execPath;
    aiPrefix = [fixture];
  }
  const request = JSON.stringify({
    instruction:
      "Return only one JSON ModelTransaction. Copy context.project.revision into expectedUpdatedAt.",
    userRequest: "Create one four metre wall",
    context: { schemaVersion: 1, project: { revision } },
  });
  const point = {
    type: "array",
    prefixItems: [{ type: "number" }, { type: "number" }, { type: "number" }],
    minItems: 3,
    maxItems: 3,
  };
  const positive = { type: "number", exclusiveMinimum: 0 };
  const material = { enum: ["plaster", "concrete", "timber"] };
  const transactionSchema = JSON.stringify({
    type: "object",
    additionalProperties: false,
    required: ["schemaVersion", "expectedUpdatedAt", "commands"],
    properties: {
      schemaVersion: { const: 1 },
      expectedUpdatedAt: { const: revision },
      label: { type: "string" },
      source: { enum: ["ai"] },
      commands: {
        type: "array",
        minItems: 1,
        maxItems: 1,
        items: {
          oneOf: [
            {
              type: "object",
              additionalProperties: false,
              required: ["schemaVersion", "type", "start", "end"],
              properties: {
                schemaVersion: { const: 1 },
                type: { const: "create_wall" },
                id: { type: "string" },
                start: point,
                end: point,
                height: positive,
                thickness: positive,
                material,
                levelId: { type: "string" },
              },
            },
            {
              type: "object",
              additionalProperties: false,
              required: [
                "schemaVersion",
                "type",
                "openingType",
                "hostWallId",
                "offset",
              ],
              properties: {
                schemaVersion: { const: 1 },
                type: { const: "place_opening" },
                id: { type: "string" },
                openingType: { enum: ["door", "window"] },
                hostWallId: { type: "string" },
                offset: { type: "number", minimum: 0 },
                width: positive,
                height: positive,
                sillHeight: { type: "number", minimum: 0 },
              },
            },
            {
              type: "object",
              additionalProperties: false,
              required: ["schemaVersion", "type", "start", "end"],
              properties: {
                schemaVersion: { const: 1 },
                type: { const: "create_slab" },
                id: { type: "string" },
                start: point,
                end: point,
                thickness: positive,
                material,
                levelId: { type: "string" },
              },
            },
            {
              type: "object",
              additionalProperties: false,
              required: ["schemaVersion", "type", "start", "end"],
              properties: {
                schemaVersion: { const: 1 },
                type: { const: "create_roof" },
                id: { type: "string" },
                start: point,
                end: point,
                baseElevation: { type: "number" },
                thickness: positive,
                rise: positive,
                gableAxis: { enum: ["x", "z"] },
                material,
                levelId: { type: "string" },
              },
            },
            {
              type: "object",
              additionalProperties: false,
              required: ["schemaVersion", "type", "entityId", "material"],
              properties: {
                schemaVersion: { const: 1 },
                type: { const: "set_material" },
                entityId: { type: "string" },
                material,
              },
            },
            {
              type: "object",
              additionalProperties: false,
              required: ["schemaVersion", "type", "entityId", "patch"],
              properties: {
                schemaVersion: { const: 1 },
                type: { const: "update_entity" },
                entityId: { type: "string" },
                patch: {
                  type: "object",
                  additionalProperties: false,
                  minProperties: 1,
                  properties: {
                    name: { type: "string" },
                    height: positive,
                    width: positive,
                    thickness: positive,
                    sillHeight: { type: "number", minimum: 0 },
                    offset: { type: "number", minimum: 0 },
                    baseElevation: { type: "number" },
                    rise: positive,
                    gableAxis: { enum: ["x", "z"] },
                  },
                },
              },
            },
            {
              type: "object",
              additionalProperties: false,
              required: ["schemaVersion", "type", "entityId"],
              properties: {
                schemaVersion: { const: 1 },
                type: { const: "delete_entity" },
                entityId: { type: "string" },
              },
            },
            {
              type: "object",
              additionalProperties: false,
              required: ["schemaVersion", "type", "entityId", "delta"],
              properties: {
                schemaVersion: { const: 1 },
                type: { const: "move_entity" },
                entityId: { type: "string" },
                delta: point,
              },
            },
          ],
        },
      },
    },
  });
  const aiOutput = run(
    aiCommand,
    [
      ...aiPrefix,
      "--model",
      modelPath,
      "--ctx-size",
      "4096",
      "--n-predict",
      "256",
      "--temp",
      "0.1",
      "--no-display-prompt",
      "--single-turn",
      "--simple-io",
      "--jinja",
      "--chat-template",
      "{{ messages[-1]['content'] }}",
      "--skip-chat-parsing",
      "--json-schema",
      transactionSchema,
      "--prompt",
      request,
    ],
    "AI adapter",
    90_000,
  );
  const objects = [];
  let start = -1;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = 0; index < aiOutput.length; index += 1) {
    const character = aiOutput[index];
    if (depth === 0) {
      if (character === "{") {
        start = index;
        depth = 1;
        inString = false;
        escaped = false;
      }
      continue;
    }
    if (inString) {
      if (escaped) escaped = false;
      else if (character === "\\") escaped = true;
      else if (character === '"') inString = false;
      continue;
    }
    if (character === '"') inString = true;
    else if (character === "{") depth += 1;
    else if (character === "}") {
      depth -= 1;
      if (depth === 0) objects.push(aiOutput.slice(start, index + 1));
    }
  }
  let proposal;
  for (let index = objects.length - 1; index >= 0; index -= 1) {
    try {
      proposal = JSON.parse(objects[index]);
      break;
    } catch {
      // Keep scanning earlier complete objects.
    }
  }
  if (!proposal)
    throw new Error("AI adapter output did not contain a valid JSON object");
  if (
    proposal.schemaVersion !== 1 ||
    proposal.expectedUpdatedAt !== revision ||
    !Array.isArray(proposal.commands) ||
    proposal.commands.length === 0
  ) {
    throw new Error(
      `AI adapter returned an invalid or stale ModelTransaction: parsed=${JSON.stringify(proposal).slice(0, 1000)} raw=${JSON.stringify(aiOutput).slice(0, 2000)}`,
    );
  }
  console.log(
    `Render adapter smoke passed (${realRender ? "real" : "fixture"}).`,
  );
  console.log(`AI adapter smoke passed (${realLlama ? "real" : "fixture"}).`);
} finally {
  rmSync(workspace, { recursive: true, force: true });
}
