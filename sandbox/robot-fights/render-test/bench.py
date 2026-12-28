"""Measures how fast this machine renders one real film frame of the robots.

blender -b --python bench.py -- [WIDTH HEIGHT]
Writes PNG frames and results.json next to this file, in out/. Changes nothing else.
"""
import json
import os
import platform
import subprocess
import sys
import time

import bpy
import numpy as np
from mathutils import Matrix, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import mats
import picmat

args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
WIDTH, HEIGHT = (int(args[0]), int(args[1])) if len(args) > 1 else (1920, 1080)
OUT = os.path.join(HERE, "out")
os.makedirs(OUT, exist_ok=True)

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
results = {"cpu": platform.processor(), "blender": bpy.app.version_string, "size": [WIDTH, HEIGHT], "runs": []}


def add(name, mesh, material, location=(0, 0, 0)):
    ob = bpy.data.objects.new(name, mesh)
    ob.location = location
    mesh.materials.append(material)
    scene.collection.objects.link(ob)
    return ob


def aim(ob, pos, target):
    ob.matrix_world = Matrix.Translation(pos) @ (Vector(target) - Vector(pos)).to_track_quat("-Z", "Y").to_matrix().to_4x4()


def robot(kind, prefix):
    d = np.load(os.path.join(HERE, kind + ".npz"))
    verts, faces, uv = d["frames"], d["f"], d["uv"].copy()
    me = bpy.data.meshes.new(kind)
    me.from_pydata(verts[0].tolist(), [], faces.tolist())
    me.polygons.foreach_set("use_smooth", np.ones(len(faces), bool))
    idx = np.zeros(len(faces) * 3, np.int32)
    me.loops.foreach_get("vertex_index", idx)
    uv[:, 1] = 1 - uv[:, 1]
    me.uv_layers.new(name="pic").data.foreach_set("uv", uv[idx].ravel())
    me.attributes.new("vis", "FLOAT", "POINT").data.foreach_set("value", d["vis"])
    me.update()
    add(kind, me, picmat.material(kind, os.path.join(HERE, prefix)))
    return me, verts


def light(kind, pos, target, power, size, colour):
    data = bpy.data.lights.new("l", kind)
    data.energy, data.color = power, colour
    if kind == "SPOT":
        data.spot_size, data.shadow_soft_size = size, 0.3
    else:
        data.size = size
    ob = bpy.data.objects.new("l", data)
    scene.collection.objects.link(ob)
    aim(ob, pos, target)


rhino, rv = robot("rhino", "RH")
wolf, wv = robot("wolf", "WH")
centre = rv[0].mean(0)
cx, cy = float(centre[0]), float(centre[1])

rng = np.random.default_rng(4)
floor = mats.metal("floor", (.03, .03, .032), (.10, .095, .09), (.15, .6), .1, .3, 0, 1., metallic=0., edge=(.2, .2, .2))
concrete = mats.metal("concrete", (.07, .07, .07), (.16, .155, .15), (.7, .9), .1, .4, 0, 1., metallic=0., edge=(.3, .3, .29))
bpy.ops.mesh.primitive_plane_add(size=120)
bpy.context.object.data.materials.append(floor)
bpy.ops.mesh.primitive_cube_add(size=1)
proto = bpy.context.object
proto.modifiers.new("b", "BEVEL").width = .04
proto.data.materials.append(concrete)
for i in range(2500):
    ob = bpy.data.objects.new("rubble", proto.data)
    r, a, s = rng.uniform(4, 30), rng.uniform(0, 6.283), rng.uniform(.05, .45)
    ob.matrix_world = Matrix.LocRotScale((cx + r * np.cos(a), cy + r * np.sin(a), s * .3), rng.uniform(0, 6.28, 3).tolist() and Matrix.Rotation(rng.uniform(0, 6.28), 3, "Z").to_quaternion(), Vector((s, s * .7, s * .5)))
    scene.collection.objects.link(ob)
for i in range(18):
    ob = bpy.data.objects.new("column", proto.data)
    a = i * 6.283 / 18
    ob.matrix_world = Matrix.LocRotScale((cx + 26 * np.cos(a), cy + 26 * np.sin(a), 9), None, Vector((1.6, 1.6, 18)))
    scene.collection.objects.link(ob)
proto.location.z = -50

fog = bpy.data.materials.new("fog")
nodes, links = fog.node_tree.nodes, fog.node_tree.links
nodes.clear()
vol = nodes.new("ShaderNodeVolumePrincipled")
noise = nodes.new("ShaderNodeTexNoise")
noise.inputs["Scale"].default_value = 1.6
noise.inputs["Detail"].default_value = 4
ramp = nodes.new("ShaderNodeMapRange")
for k, v in ((1, .42), (2, .75), (3, .003), (4, .05)):
    ramp.inputs[k].default_value = v
links.new(noise.outputs[0], ramp.inputs[0])
links.new(ramp.outputs[0], vol.inputs["Density"])
links.new(vol.outputs[0], nodes.new("ShaderNodeOutputMaterial").inputs["Volume"])
bpy.ops.mesh.primitive_cube_add(size=1, location=(cx, cy, 8))
box = bpy.context.object
box.scale = (56, 56, 17)
box.data.materials.append(fog)

light("SPOT", (cx - 12, cy + 16, 13), (cx, cy, 2), 42000, .7, (.72, .86, 1))
light("SPOT", (cx - 16, cy - 6, 12), (cx, cy, 2), 26000, .8, (.72, .86, 1))
light("AREA", (cx + 9, cy - 9, 6), (cx, cy, 2), 1500, 4, (.8, .9, 1))
light("AREA", (cx + 2, cy + 12, 1), (cx, cy, 2), 1400, 3, (1, .5, .2))
world = bpy.data.worlds.new("w")
scene.world = world
world.node_tree.nodes["Background"].inputs[0].default_value = (.2, .3, .4, 1)
world.node_tree.nodes["Background"].inputs[1].default_value = .05

cam = bpy.data.cameras.new("c")
cam.lens = 28
cam.dof.use_dof = True
cam.dof.aperture_fstop = 2.8
cam.dof.focus_distance = 11
camera = bpy.data.objects.new("c", cam)
scene.collection.objects.link(camera)
scene.camera = camera
aim(camera, (cx + 10.5, cy - 7.5, .8), (cx + 1, cy, 2.3))
scene.view_settings.exposure = .6
scene.render.image_settings.file_format = "PNG"
scene.render.use_persistent_data = True


def gpu_memory():
    try:
        q = subprocess.run(["nvidia-smi", "--query-gpu=name,memory.used,memory.total,driver_version", "--format=csv,noheader"], capture_output=True, text=True, timeout=10)
        return q.stdout.strip()
    except (OSError, subprocess.SubprocessError):
        return ""


def timed(label, frames, width=WIDTH, height=HEIGHT):
    """The first frame includes loading; the rest show the real cost per film frame."""
    scene.render.resolution_x, scene.render.resolution_y = width, height
    times, memory = [], ""
    for k in range(frames):
        t0 = time.time()
        for me, v in ((rhino, rv), (wolf, wv)):
            me.vertices.foreach_set("co", v[k % len(v)].ravel())
            me.update()
        scene.render.filepath = os.path.join(OUT, f"{label}_{k}.png")
        try:
            bpy.ops.render.render(write_still=True)
        except RuntimeError as err:
            results["runs"].append({"label": label, "error": str(err)[:300]})
            save()
            return
        times.append(round(time.time() - t0, 1))
        memory = gpu_memory()
    results["runs"].append({"label": label, "size": [width, height], "seconds": times, "gpu_after": memory})
    save()
    print("RESULT", results["runs"][-1], flush=True)


def save():
    with open(os.path.join(OUT, "results.json"), "w") as fh:
        json.dump(results, fh, indent=1)


results["gpu_before"] = gpu_memory()
prefs = bpy.context.preferences.addons.get("cycles") or bpy.context.preferences.addons.new()
prefs.module = "cycles"
p = prefs.preferences
gpu = False
try:
    p.compute_device_type = "OPTIX"
    p.get_devices()
    for d in p.devices:
        d.use = d.type == "OPTIX"
        gpu |= d.use
except TypeError:
    pass
results["optix"] = gpu
scene.render.engine = "CYCLES"
cy_ = scene.cycles
cy_.device = "GPU" if gpu else "CPU"
cy_.use_denoising = True
if gpu:
    cy_.denoiser = "OPTIX"
cy_.max_bounces = 6
cy_.volume_bounces = 0
cy_.use_adaptive_sampling = True
cy_.adaptive_threshold = .03
quick = "QUICK" in os.environ
for spp in ((8,) if quick else (64, 192)):
    cy_.samples = spp
    timed(f"cycles_{spp}", 1 if quick else 3)
if not quick:
    scene.render.use_motion_blur = True
    cy_.samples = 64
    timed("cycles_64_blur", 2)
    scene.render.use_motion_blur = False
    box.hide_render = True
    timed("cycles_64_nofog", 2)
    box.hide_render = False
    scene.render.engine = "BLENDER_EEVEE"
    scene.eevee.taa_render_samples = 64
    scene.eevee.use_raytracing = True
    timed("eevee_64", 3)
save()
