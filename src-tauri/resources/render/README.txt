Stage formai-render-worker.exe and the complete LuxCoreRender runtime bundle here before packaging.
The bundle must include luxcoreconsole.exe, LuxCore/OIDN libraries, license texts, and provenance.json with a checksum for every distributed binary or notice.
The worker receives: --scene <scene.json> --output <render.png>
It must exit successfully only after writing a valid PNG.
Run strict runtime verification and the non-empty real-binary smoke test before producing release installers.
