# FORM AI Studio

Desktop-first architectural modeling, BIM documentation, local-first AI proposals, and renderer-neutral photoreal output built with Tauri, React, Three.js, Rust, OCCT, and IfcOpenShell.

## Development

- `npm install` installs the frontend and Tauri tooling.
- `npm run dev` starts the Vite frontend.
- `npm run tauri dev` starts the desktop application.
- `npm test` runs the TypeScript unit suite.
- `npm run build` type-checks and builds the frontend.
- `cargo test --manifest-path src-tauri/Cargo.toml` runs native tests.
- `python -m unittest discover -s services/bim -p "test_*.py"` validates IFC4 export when IfcOpenShell is installed.

## Native runtimes

The OCCT geometry worker, llama.cpp AI runtime/model, and LuxCore/OIDN renderer are replaceable sidecars. Missing optional runtimes are reported as unavailable rather than emulated.

- `scripts/stage-geometry-occt.ps1` stages the geometry runtime and licenses.
- `npm run stage:runtimes -- <arguments>` stages optional AI/render files and writes SHA-256 checksums. AI, model, and render artifacts each require explicit source and license provenance.
- `npm run verify:runtimes -- -RequireGeometry -RequireAi -RequireRender` is the strict production preflight. It verifies every manifest size/hash plus AI and renderer provenance.
- `npm run test:runtime-tools` validates staging, provenance, checksum verification, and tamper rejection in an isolated temporary directory.
- `npm run smoke:runtimes` checks both adapter contracts with disposable fixtures. Add `-- --require-real --llama-cli <path> --ai-model <path> --render-worker <path>` to smoke-test explicit production binaries.
- Environment overrides: `FORMAI_LLAMA_CLI`, `FORMAI_AI_MODEL`, and `FORMAI_RENDER_WORKER`.

## AI providers and privacy

`llama.cpp` remains the default offline provider. Users may explicitly configure an OpenAI-compatible Responses endpoint or Anthropic Messages API from the assistant settings. There is no automatic cloud fallback. Cloud API keys are stored only in the OS credential manager; non-secret provider, model, endpoint, and context-scope preferences are stored separately under the native app-data directory.

Cloud requests disclose the selected context scope and serialized size before submission. Supported scopes are selected objects, current level, sanitized summary, and entire project. Every provider returns the same revision-bound `ModelTransaction`, which remains subject to impact review and explicit confirmation. Set `FORMAI_DISABLE_CLOUD_AI=1` to disable cloud providers for managed deployments. OpenAI-compatible custom endpoints require HTTPS, except loopback HTTP for local self-hosted services.

## Commercial distribution

Before a production package, run the strict runtime preflight, real-binary smoke test, `npm run compliance`, and `npm run tauri -- build`. Compliance generates `src-tauri/resources/compliance/sbom.cdx.json` and bundles the third-party register. Optional runtime and asset licenses must be reviewed for the exact release; no model weights, textures, or HDRIs are bundled by default.
