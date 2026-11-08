Stage formai-render-worker.exe and the complete LuxCoreRender runtime bundle here before packaging.
The bundle must include luxcoreconsole.exe, LuxCore/OIDN libraries, license texts, and provenance.json with a checksum for every distributed binary or notice.
The worker receives: --scene <scene.json> --output <render.png>
Production scenes use schema v3 with real-world UVs and absolute packaged asset paths resolved only by the trusted Tauri bridge. The worker translates PBR imagemaps, normal maps, architectural glass, and infinite HDR lighting to LuxCore SDL while retaining scalar/procedural fallbacks for older schemas.
It must exit successfully only after writing a valid PNG.
Run strict runtime verification and the schema-v3 real-binary smoke test before producing release installers.
