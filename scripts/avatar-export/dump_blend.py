"""Step 1 of the avatar export: reads a .blend and writes plain arrays (.npz). Never saves the .blend.

blender -b --factory-startup --enable-autoexec FILE.blend --python dump_blend.py -- OUT.npz [--jaw]

Positions are world space in metres, Blender axes. With --jaw the jaw bone is also opened to
half and full, so the skinned result (bone plus corrective shape) can be stored as a shape.
"""
import math
import sys

import bpy
import numpy as np

args = sys.argv[sys.argv.index("--") + 1 :]
out = {}
arm = next(o for o in bpy.data.objects if o.name == "TTC_1_Character")
JAW_FULL = 31.0  # degrees: where the rig's own driver takes the Jaw_Open shape to 1


def world(ob, a):
    m = np.array(ob.matrix_world)
    return (a.reshape(-1, 3) @ m[:3, :3].T + m[:3, 3]).astype("f4")


def coords(block):
    a = np.empty(len(block) * 3)
    block.foreach_get("co", a)
    return a


meshes = [o for o in bpy.data.objects if o.type == "MESH" and not o.name.startswith("WGT")]
for ob in meshes:
    me = ob.data
    me.calc_loop_triangles()
    tris = np.empty(len(me.loop_triangles) * 3, "i4")
    loops = np.empty(len(me.loop_triangles) * 3, "i4")
    me.loop_triangles.foreach_get("vertices", tris)
    me.loop_triangles.foreach_get("loops", loops)
    mat = np.empty(len(me.loop_triangles), "i4")
    me.loop_triangles.foreach_get("material_index", mat)
    uv = np.empty(len(me.loops) * 2, "f4")
    me.uv_layers[0].data.foreach_get("uv", uv)
    n = ob.name
    out[n + "#verts"] = world(ob, coords(me.vertices))
    out[n + "#tris"] = tris.reshape(-1, 3)
    out[n + "#loops"] = loops.reshape(-1, 3)
    out[n + "#mat"] = mat
    out[n + "#uv"] = uv.reshape(-1, 2)
    out[n + "#materials"] = np.array([m.name if m else "" for m in me.materials])
    if me.shape_keys:
        for k in me.shape_keys.key_blocks:
            out[f"{n}|{k.name}"] = world(ob, coords(k.data))
    groups = [g.name for g in ob.vertex_groups]
    idx = np.zeros((len(me.vertices), 8), "i4")
    wgt = np.zeros((len(me.vertices), 8), "f4")
    for v in me.vertices:
        for c, (g, w) in enumerate(sorted(((g.group, g.weight) for g in v.groups if groups[g.group].startswith("DEF-")), key=lambda x: -x[1])[:8]):
            idx[v.index, c], wgt[v.index, c] = g, w
    out[n + "#groups"], out[n + "#gi"], out[n + "#gw"] = np.array(groups), idx, wgt

if "--jaw" in args:
    jaw = arm.pose.bones["jaw_master"]
    jaw.rotation_mode = "XYZ"

    def evaluated(ob):
        bpy.context.view_layer.update()
        e = ob.evaluated_get(bpy.context.evaluated_depsgraph_get())
        m = e.to_mesh()
        a = world(ob, coords(m.vertices))
        e.to_mesh_clear()
        return a

    for ob in meshes:  # the file ships with a mild expression switched on
        for k in ob.data.shape_keys.key_blocks if ob.data.shape_keys else []:
            k.value = 0
    for step, share in (("0", 0.0), ("half", 0.5), ("full", 1.0)):
        jaw.rotation_euler = (math.radians(JAW_FULL * share), 0, 0)
        for n in ("Body", "Teeth", "Tongue"):
            out[f"{n}@jaw_{step}"] = evaluated(bpy.data.objects[n])

np.savez_compressed(args[0], **out)
print("dump ok", args[0], len(out))
