import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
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
  writeFileSync(
    scenePath,
    JSON.stringify({
      schemaVersion: 1,
      projectId: "runtime-smoke",
      projectRevision: revision,
      quality: "preview",
      width: 320,
      height: 240,
      camera: { position: [4, 3, 4], target: [0, 1, 0], fieldOfView: 48 },
      environment: {
        sunDirection: [-0.4, -0.8, -0.3],
        sunIntensity: 3,
        skyIntensity: 0.75,
      },
      materials: {
        plaster: {
          id: "plaster",
          label: "Warm plaster",
          baseColor: [0.69, 0.64, 0.56],
          roughness: 0.84,
          metallic: 0,
          densityKgM3: 900,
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
  run(
    renderCommand,
    [...renderPrefix, "--scene", scenePath, "--output", outputPath],
    "Render adapter",
    180_000,
  );
  const png = readFileSync(outputPath);
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  if (png.length <= 24 || !png.subarray(0, 8).equals(signature)) {
    throw new Error("Render adapter did not produce a valid PNG signature");
  }
  if (realRender) {
    const width = png.readUInt32BE(16);
    const height = png.readUInt32BE(20);
    if (width !== 320 || height !== 240) {
      throw new Error(`Real render dimensions were ${width}x${height}, expected 320x240`);
    }
    const config = readFileSync(join(workspace, "luxcore-job", "render.cfg"), "utf8");
    const scene = readFileSync(join(workspace, "luxcore-job", "scene.scn"), "utf8");
    if (!config.includes("INTEL_OIDN") || !scene.includes("inlinedmesh")) {
      throw new Error("Real render did not preserve the expected LuxCore adapter files");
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
    instruction: "Return only one JSON ModelTransaction.",
    userRequest: "Create one four metre wall",
    context: { schemaVersion: 1, project: { revision } },
  });
  const aiOutput = run(
    aiCommand,
    [
      ...aiPrefix,
      "--model",
      modelPath,
      "--ctx-size",
      "8192",
      "--temp",
      "0.1",
      "--json-schema",
      '{"type":"object","required":["schemaVersion","expectedUpdatedAt","commands"]}',
      "--prompt",
      request,
    ],
    "AI adapter",
    90_000,
  );
  const start = aiOutput.indexOf("{");
  const end = aiOutput.lastIndexOf("}");
  if (start < 0 || end < start)
    throw new Error("AI adapter output did not contain JSON");
  const proposal = JSON.parse(aiOutput.slice(start, end + 1));
  if (
    proposal.schemaVersion !== 1 ||
    proposal.expectedUpdatedAt !== revision ||
    !Array.isArray(proposal.commands) ||
    proposal.commands.length === 0
  ) {
    throw new Error("AI adapter returned an invalid or stale ModelTransaction");
  }
  console.log(
    `Render adapter smoke passed (${realRender ? "real" : "fixture"}).`,
  );
  console.log(`AI adapter smoke passed (${realLlama ? "real" : "fixture"}).`);
} finally {
  rmSync(workspace, { recursive: true, force: true });
}
