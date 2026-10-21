Stage formai-render-worker.exe, provenance.json, and its replaceable LuxCoreRender/OIDN runtime libraries here before packaging.
The worker receives: --scene <scene.json> --output <render.png>
It must exit successfully only after writing a valid PNG.
Run strict runtime verification and the real-binary smoke test before producing release installers.
