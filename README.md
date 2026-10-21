# FORM AI Studio

Desktop-first architectural modeling, BIM documentation, local AI proposals, and renderer-neutral photoreal output built with Tauri, React, Three.js, Rust, OCCT, and IfcOpenShell.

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
- `npm run stage:runtimes -- <arguments>` stages optional AI/render files and writes SHA-256 checksums. Model staging requires `-ModelLicense` and `-ModelSource`.
- Environment overrides: `FORMAI_LLAMA_CLI`, `FORMAI_AI_MODEL`, and `FORMAI_RENDER_WORKER`.

## Commercial distribution

Run `npm run compliance` before packaging. It generates `src-tauri/resources/compliance/sbom.cdx.json` and bundles the third-party register. Optional runtime and asset licenses must be reviewed for the exact release; no model weights, textures, or HDRIs are bundled by default.
