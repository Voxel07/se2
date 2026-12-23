"""Makes the planner's own model files from the .blend files in this folder.

    blender -b --factory-startup -P frontend/blender/export.py

A file is named after its block, with "-" for "/". Blender's zero point is the block's
position, Z is up and Y is the block's front. The view gives the material "paint" the
block's colour.
"""
from pathlib import Path

import bpy

here = Path(__file__).resolve().parent
out = here.parent / "src" / "lib" / "models"
out.mkdir(exist_ok=True)

for file in sorted(here.glob("*.blend")):
    bpy.ops.wm.open_mainfile(filepath=str(file), load_ui=False)
    meshes = [o for o in bpy.context.scene.objects if o.type == "MESH" and not o.hide_render]
    # One mesh, so that the view gets a single part for each material.
    drawn = bpy.context.evaluated_depsgraph_get()
    for o in meshes:
        o.data = bpy.data.meshes.new_from_object(o.evaluated_get(drawn))
        o.modifiers.clear()
        # Joining would keep it, but the exporter leaves out what cannot be selected.
        o.hide_set(False)
        o.hide_select = False
    with bpy.context.temp_override(active_object=meshes[0], selected_editable_objects=meshes):
        bpy.ops.object.join()
    for o in bpy.context.scene.objects:
        o.select_set(o == meshes[0])
    bpy.ops.export_scene.gltf(
        filepath=str(out / f"{file.stem}.glb"), export_format="GLB", use_selection=True, export_apply=True,
        export_texcoords=False, export_animations=False, export_yup=True)
    print(file.stem, len(meshes[0].data.loop_triangles) or len(meshes[0].data.polygons), "faces")
