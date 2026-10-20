"""Blender-side render worker.

Run with: blender --background --python render_scene.py -- <manifest.json>
This GPL-compatible boundary is intentionally isolated from proprietary app code.
"""

import json
import sys
from pathlib import Path


def load_manifest() -> dict:
    separator = sys.argv.index("--")
    manifest_path = Path(sys.argv[separator + 1])
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    if manifest.get("schemaVersion") != 1:
        raise ValueError("Unsupported render manifest")
    return manifest


def main() -> None:
    import bpy

    manifest = load_manifest()
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE_NEXT" if manifest.get("quality") == "preview" else "CYCLES"
    scene.render.resolution_x = manifest.get("width", 1280)
    scene.render.resolution_y = manifest.get("height", 720)
    scene.render.filepath = manifest["outputPath"]
    # Geometry/material transfer lands here once Blender is configured locally.
    bpy.ops.render.render(write_still=True)


if __name__ == "__main__":
    main()
