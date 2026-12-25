"""
The studio's 3D props, built and animated in code and rendered by Blender's EEVEE with a see-through background.
  blender -b -P sandbox/blender/props.py -- spec.json out_dir [--save scene.blend]
spec.json: [{"id": "coins1", "prop": "coins", "seconds": 1.5, "size": [1080, 1920], ...the prop's own settings}]
Each prop becomes out_dir/<id>/0000.png and so on, 30 pictures a second.
Props: phone, coins, clock, word, counter, tiles, reels, charge, switch, icon, note, pile, boulder, shatter, stopwatch, checks, sparks, tabs, notepad, dumbbell, shoes, walker, door, bubble, letters, three, ember, speech, wall, footprints, notify, numbers, scroll, snip, and test (phone, coins and clock together).
"""
import json, math, os, random, sys, time
import bpy
from mathutils import Euler, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
FONT = os.environ.get("PROP_FONT", os.path.join(HERE, "..", "..", "apps", "api", "assets", "fonts", "Anton-Regular.ttf"))
TEX = os.environ.get("PROP_TEXTURES", os.path.join(HERE, "textures"))
FPS = 30
GOLD, PINK, CYAN, PURPLE, GREEN = "#ffcf4a", "#ff4d8d", "#38e1ff", "#8b5cff", "#3cff96"


# ---- small tools ----
def rgb(h):
    c = [int(h.lstrip("#")[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return [x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c]


def out(t):  # fast in, soft stop
    t = min(1, max(0, t)); return 1 - (1 - t) ** 4


def spring(t, bounce=0.35):  # 0 to 1 with a little overshoot
    if t <= 0: return 0.0
    return 1 - math.exp(-7 * t) * math.cos(t * 11 * bounce * 2.4)


def mat(name, color="#ffffff", metal=0.0, rough=0.35, glow=0.0, coat=0.0, image=None):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = next(n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    b.inputs["Base Color"].default_value = (*rgb(color), 1)
    b.inputs["Metallic"].default_value = metal
    b.inputs["Roughness"].default_value = rough
    b.inputs["Coat Weight"].default_value = coat
    b.inputs["Emission Color"].default_value = (*rgb(color), 1)
    b.inputs["Emission Strength"].default_value = glow
    if image:
        t = m.node_tree.nodes.new("ShaderNodeTexImage")
        t.image = bpy.data.images.load(os.path.join(TEX, image), check_existing=True)
        uv = m.node_tree.nodes.new("ShaderNodeTexCoord"); mp = m.node_tree.nodes.new("ShaderNodeMapping"); mp.name = "move"
        L = m.node_tree.links
        L.new(uv.outputs["UV"], mp.inputs["Vector"]); L.new(mp.outputs["Vector"], t.inputs["Vector"])
        L.new(t.outputs["Color"], b.inputs["Base Color"]); L.new(t.outputs["Color"], b.inputs["Emission Color"])
    return m


def link(o, parent=None, material=None):
    bpy.context.scene.collection.objects.link(o)
    if parent: o.parent = parent
    if material: o.data.materials.append(material)
    return o


def empty(name, parent=None):
    return link(bpy.data.objects.new(name, None), parent)


def outline(w, h, r, n=10):
    pts = []
    for cx, cy, a0 in ((w / 2 - r, h / 2 - r, 0), (-w / 2 + r, h / 2 - r, 90), (-w / 2 + r, -h / 2 + r, 180), (w / 2 - r, -h / 2 + r, 270)):
        pts += [(cx + r * math.cos(math.radians(a0 + 90 * k / n)), cy + r * math.sin(math.radians(a0 + 90 * k / n))) for k in range(n + 1)]
    return pts


def heart_pts(s, n=64):
    """A heart with a blunt tip and notch (sharp corners grow spikes when bevelled)."""
    p = [(16 * math.sin(t) ** 3 / 17, (13 * math.cos(t) - 5 * math.cos(2 * t) - 2 * math.cos(3 * t) - math.cos(4 * t)) / 17) for t in (2 * math.pi * k / n for k in range(n))]
    for _ in range(4):
        p = [((p[i - 1][0] + 2 * p[i][0] + p[(i + 1) % n][0]) / 4, (p[i - 1][1] + 2 * p[i][1] + p[(i + 1) % n][1]) / 4) for i in range(n)]
    p = [q for i, q in enumerate(p) if abs(i - n / 2) > 5 and min(i, n - i) > 2]
    return [(s * x, s * y) for x, y in p]


def plate(name, shapes, depth, edge, material, parent=None):
    """A solid plate from outlines (the first is the edge, the others are holes), standing upright and facing the camera."""
    c = bpy.data.curves.new(name, "CURVE")
    c.dimensions, c.fill_mode, c.extrude, c.bevel_depth, c.bevel_resolution = "2D", "BOTH", max(0.001, depth / 2 - edge), edge, 4
    for pts in shapes:
        s = c.splines.new("POLY"); s.points.add(len(pts) - 1); s.use_cyclic_u = True
        for p, (x, y) in zip(s.points, pts): p.co = (x, y, 0, 1)
    o = link(bpy.data.objects.new(name, c), parent, material)
    o.rotation_euler = (math.radians(90), 0, 0)
    return o


def panel(name, w, h, r, y, material, parent=None, v=(0, 1)):
    """A flat picture with round corners, just in front of a plate (y is towards the camera when negative)."""
    pts = outline(w, h, r)
    me = bpy.data.meshes.new(name)
    me.from_pydata([(x, y, z) for x, z in pts], [], [list(range(len(pts)))])
    uv = me.uv_layers.new()
    for l in me.loops:
        x, z = pts[l.vertex_index]
        uv.data[l.index].uv = (x / w + 0.5, v[0] + (z / h + 0.5) * (v[1] - v[0]))
    return link(bpy.data.objects.new(name, me), parent, material)


def text(body, size, depth, edge, face, side=None, parent=None):
    c = bpy.data.curves.new(body, "FONT")
    c.body, c.font = body, bpy.data.fonts.load(FONT, check_existing=True)
    c.align_x, c.align_y, c.size, c.extrude, c.bevel_depth, c.bevel_resolution = "CENTER", "CENTER", size, depth / 2, edge, 4
    o = link(bpy.data.objects.new(body, c), parent, face)
    o.rotation_euler = (math.radians(90), 0, 0)
    return o


def key(o, f, loc=None, rot=None, scale=None):
    if loc is not None: o.location = loc; o.keyframe_insert("location", frame=f)
    if rot is not None: o.rotation_euler = Euler([math.radians(a) for a in rot]); o.keyframe_insert("rotation_euler", frame=f)
    if scale is not None: o.scale = (scale,) * 3 if isinstance(scale, (int, float)) else scale; o.keyframe_insert("scale", frame=f)


def glow_key(m, f, v):
    s = next(n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED").inputs["Emission Strength"]
    s.default_value = v; s.keyframe_insert("default_value", frame=f)


def slide_uv(m, f, v):
    s = m.node_tree.nodes["move"].inputs["Location"]
    s.default_value = (0, v, 0); s.keyframe_insert("default_value", frame=f)


# ---- the stage ----
def stage(size, a=PINK, b=CYAN, height=10.0):
    """An empty scene: see-through background, studio reflections, a key light and two coloured rim lights. 10 units fit the picture's height."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    s = bpy.context.scene
    s.render.engine = "BLENDER_EEVEE"
    s.render.resolution_x, s.render.resolution_y, s.render.fps = size[0], size[1], FPS
    s.render.film_transparent = True
    s.render.image_settings.file_format, s.render.image_settings.color_mode, s.render.image_settings.compression = "PNG", "RGBA", 5
    s.eevee.taa_render_samples = 12
    s.render.use_motion_blur, s.render.motion_blur_shutter = True, 0.35
    s.view_settings.view_transform = "Standard"
    w = bpy.data.worlds.new("studio"); s.world = w; w.use_nodes = True
    bg = next(n for n in w.node_tree.nodes if n.type == "BACKGROUND")
    env = w.node_tree.nodes.new("ShaderNodeTexEnvironment")
    env.image = bpy.data.images.load(os.path.join(bpy.utils.system_resource("DATAFILES"), "studiolights", "world", "studio.exr"))
    w.node_tree.links.new(env.outputs[0], bg.inputs[0]); bg.inputs[1].default_value = 1.1
    cam = bpy.data.cameras.new("cam"); cam.sensor_fit = "VERTICAL"; dist = 18.0
    cam.angle = 2 * math.atan(height / 2 / dist)
    co = link(bpy.data.objects.new("cam", cam)); co.location = (0, -dist, 0); co.rotation_euler = (math.radians(90), 0, 0); s.camera = co
    for n, loc, col, e, sz in (("key", (-4, -9, 7), "#ffffff", 900, 5), ("rimA", (7, 4, 4), a, 1600, 4), ("rimB", (-7, 4, -2), b, 1400, 4)):
        l = bpy.data.lights.new(n, "AREA"); l.energy, l.size, l.color = e, sz, rgb(col)
        o = link(bpy.data.objects.new(n, l)); o.location = loc; o.rotation_euler = (-Vector(loc)).to_track_quat("-Z", "Y").to_euler()
    return s


# ---- the props: each builds itself under `root` and sets its keys for n frames ----
def phone(root, n, p, screen="feed.png"):
    g = empty("phone", root)
    plate("body", [outline(3.0, 6.2, 0.5)], 0.42, 0.09, mat("shell", "#23242e", 0.9, 0.25, coat=1), g)
    plate("edge", [outline(3.08, 6.28, 0.54), outline(2.98, 6.18, 0.49)], 0.3, 0.04, mat("edge", p.get("color", PURPLE), 1, 0.2, 0.6), g)
    sm = mat("screen", rough=0.12, glow=p.get("glow", 1.0), image=screen)
    panel("screen", 2.76, 5.94, 0.4, -0.222, sm, g, (5 / 6, 1) if screen == "feed.png" else (0, 1))
    plate("lens", [outline(0.17, 0.17, 0.084)], 0.03, 0.008, mat("lens", "#050507", 0, 0.2), g).location = (0, -0.225, 2.72)
    side = p.get("side", 1)
    for f in range(n + 1):
        t = f / FPS; e = spring(t * 1.5)
        key(g, f, (side * (1 - e) * 7, 0, 0.12 * math.sin(t * 2.4)), (4 * math.sin(t * 1.7), 0, side * (22 + (1 - e) * 60 + 5 * math.sin(t * 1.9))))
        if screen == "feed.png":  # a flick every 0.42 s
            k = t / 0.42; slide_uv(sm, f, -(math.floor(k) + out((k % 1) * 1.6)) / 6)
    return g, sm


def coin(name, r, parent):
    gold = bpy.data.materials.get("gold") or mat("gold", GOLD, 0.85, 0.24, 0.3)
    deep = bpy.data.materials.get("deep") or mat("deep", "#f09a10", 0.85, 0.32, 0.22)
    g = empty(name, parent)
    circle = lambda q: [(q * math.cos(2 * math.pi * k / 48), q * math.sin(2 * math.pi * k / 48)) for k in range(48)]
    plate("disc", [circle(r * 0.86)], r * 0.16, r * 0.02, deep, g)
    plate("rim", [circle(r), circle(r * 0.78)], r * 0.26, r * 0.05, gold, g)
    h = plate("mark", [heart_pts(r * 0.46)], r * 0.26, r * 0.04, gold, g); h.location.z = -0.02 * r
    return g


def coins(root, n, p):
    """Coins and hearts burst up from below and fall again. `clear` [x, z, half width, half height] is a space (the face) they fly around."""
    hole = p.get("clear")
    rnd = random.Random(p.get("seed", 3))
    red = mat("heart", p.get("color", "#ff2f74"), 0.05, 0.22, 0.12, coat=1)
    for i in range(p.get("count", 34)):
        r = rnd.uniform(0.32, 0.62)
        if i % 3 == 2:
            g = empty(f"h{i}", root); plate("heart", [heart_pts(r)], r * 0.6, r * 0.2, red, g)
        else:
            g = coin(f"c{i}", r, root)
        a = rnd.uniform(-1, 1); vx, vz, y = a * 4.6, rnd.uniform(9.5, 16.5), rnd.uniform(-5, 3)
        spin = [rnd.uniform(-500, 500) for _ in range(3)]; t0 = rnd.uniform(0, 0.28)
        for f in range(n + 1):
            t = max(0, f / FPS - t0)
            x, z = a * 0.8 + vx * t * 0.62, -6.2 + vz * t - 8.2 * t * t
            if hole:  # seen from the camera (18 away): near the height of the face, push sideways until the whole coin is clear of it
                q = 18 / (18 + y); far = max(0, abs(z * q - hole[1]) - hole[3] - r * q); k = max(0, 1 - far / 2.6); k = k * k * (3 - 2 * k)
                side = 1 if x * q >= hole[0] else -1; x = (hole[0] + side * max(abs(x * q - hole[0]), k * (hole[2] + r * q * 1.15))) / q
            key(g, f, (x, y, z), [s * t * 0.7 + 20 * i for s in spin])


def clock(root, n, p):
    c = p.get("color", CYAN); g = empty("clock", root)
    ring = lambda q: [(q * math.cos(2 * math.pi * k / 96), q * math.sin(2 * math.pi * k / 96)) for k in range(96)]
    plate("back", [ring(2.5)], 0.35, 0.1, mat("back", "#15142a", 0.4, 0.3, coat=1), g)
    neon = mat("neon", c, 0, 0.5, 1.15); white = mat("hand", "#ffffff", 0, 0.3, 2.0); hot = mat("hot", p.get("color2", PINK), 0, 0.5, 1.15)
    plate("tube", [ring(2.42), ring(2.26)], 0.22, 0.07, neon, g).location.y = -0.24
    for k in range(12):
        a = math.radians(30 * k); q = 1.92
        b = plate("tick", [outline(0.1, 0.42 if k % 3 == 0 else 0.22, 0.05)], 0.1, 0.03, white if k % 3 == 0 else neon, g)
        b.location = (q * math.sin(a), -0.24, q * math.cos(a)); b.rotation_euler = (math.radians(90), a, 0)
    hands = []
    for L, w, m, y in ((1.05, 0.2, white, -0.3), (1.6, 0.14, hot, -0.38)):
        e = empty("hand", g); plate("h", [outline(w, L, w / 2)], 0.1, 0.03, m, e).location = (0, y, L / 2 - 0.12); hands.append(e)
    turns = p.get("turns", 3)
    for f in range(n + 1):
        t = f / FPS; u = out(t / (n / FPS)); s = spring(t * 1.6)
        key(g, f, (0, 0, 0.08 * math.sin(t * 2)), (0, 0, -14 + 8 * math.sin(t * 1.5)), max(0.001, s))
        key(hands[0], f, rot=(0, 300 + 30 * turns * u, 0)); key(hands[1], f, rot=(0, 360 * turns * u, 0))


def word(root, n, p):
    """A 3D word whose letters pop up one after another, then sway. `strike` (seconds): a red bar crosses it out."""
    g = empty("word", root); drop = p.get("drop"); face = mat("face", p.get("color", "#ffffff"), 0.0, 0.22, p.get("glow", 0.42), coat=1)
    back = mat("back", p.get("color2", PURPLE), 0.2, 0.3, 0.7)
    lines = p["text"].split("\n"); size = p.get("fit", 5.0)
    probe = []
    for line in lines:
        o = [text(ch, 1, 0.08, 0.02, face, parent=None) if ch != " " else None for ch in line]
        bpy.context.view_layer.update()
        ws = [x.dimensions.x + 0.1 if x else 0.22 for x in o]; probe.append((o, ws, sum(ws)))
    k = min(size / max(w for _, _, w in probe), p.get("tall", 3.2) / 1.0)
    i = 0
    for li, (o, ws, w) in enumerate(probe):
        x = -w / 2
        for ch, cw in zip(o, ws):
            if ch:
                e = empty("l", g); ch.parent = e; at = (k * (x + cw / 2), 0, -k * 1.02 * (li - (len(lines) - 1) / 2))
                sh = ch.copy(); sh.data = ch.data.copy(); sh.data.materials.clear(); sh.data.materials.append(back); sh.data.extrude = 0.2; sh.location.y = 0.26; link(sh, e)
                for f in range(n + 1):
                    t = f / FPS - i * 0.045; s = 1 if drop else spring(t * 1.7)
                    key(e, f, (at[0], at[1], at[2] + (1 - min(1, s)) * -1.2), ((1 - s) * -70, 0, 0), max(0.001, k * s))
                i += 1
            x += cw
    if "strike" in p:
        w = max(q for _, _, q in probe) * k + 0.2; bar = empty("strike", g); bar.location = (-w / 2, -0.75, w / 2 * math.sin(math.radians(7))); plate("bar", [outline(w, 0.42, 0.18)], 0.3, 0.1, mat("bar", "#ff2f45", 0, 0.3, 0.9, coat=1), bar).location.x = w / 2
        for f in range(n + 1): u = out((f / FPS - p["strike"]) / 0.22); key(bar, f, rot=(0, 7, 0)); bar.scale = (max(0.001, u), 1 if u else 0.001, 1 if u else 0.001); bar.keyframe_insert("scale", frame=f)
    for f in range(n + 1):
        t = f / FPS; up = 0  # `drop`: it falls in from above and bounces twice
        if drop: up = 8 * (1 - (t / 0.16) ** 2) if t < 0.16 else 1.3 * (1 - ((t - 0.31) / 0.15) ** 2) if t < 0.46 else 0.35 * (1 - ((t - 0.54) / 0.08) ** 2) if t < 0.62 else 0
        key(g, f, (0, 0, up), (3 * math.sin(t * 1.6), 0, p.get("turn", -8) + 9 * math.sin(t * 1.3)))


def counter(root, n, p):
    """A number that races from 1 to `to`, faster and faster, and lands with a kick."""
    g = empty("counter", root); to = p.get("to", 40); run = p.get("run", 0.9)
    plate("plate", [outline(4.6, 3.5, 0.6)], 0.5, 0.12, mat("plate", "#1a1630", 0.5, 0.25, coat=1), g).location.y = 0.35
    neon = mat("neon", p.get("color", PINK), 0, 0.5, 1.15)
    plate("ring", [outline(4.6, 3.5, 0.6), outline(4.36, 3.26, 0.5)], 0.18, 0.05, neon, g).location.y = 0.02
    face = mat("face", "#ffffff", 0, 0.25, 0.25, coat=1)
    at = [1 + round((to - 1) * min(1, (f / FPS) / run) ** 1.5) for f in range(n + 1)]
    for v in sorted(set(at)):
        o = text(str(v), 3.9, 0.4, 0.03, face, parent=g); o.location = (0, -0.15, -0.02)
        fs = [f for f in range(n + 1) if at[f] == v]
        for f, hide in ((0, 0 not in fs), (fs[0], False), (fs[-1] + 1, fs[-1] < n)):
            o.hide_render = hide; o.keyframe_insert("hide_render", frame=f)
    for f in range(n + 1):
        t = f / FPS; hit = max(0, t - run); kick = 0.22 * math.exp(-7 * hit) * math.cos(hit * 24) if t >= run else 0
        key(g, f, (0, 0, 0.06 * math.sin(t * 2)), (2 * math.sin(t * 2), 0, 14 - 8 * min(1, t / run) + 3 * math.sin(t * 1.4)), max(0.001, spring(t * 2 + p.get("lead", 0)) * (1 + kick)))


def tiles(root, n, p):
    """Endless video cards that stream upwards on both sides, the feed that never ends."""
    g = empty("tiles", root); g.rotation_euler = (math.radians(-12), 0, 0)
    ms = [mat(f"card{i}", rough=0.35, glow=0.3, image=f"card{i}.png") for i in range(6)]; dark = mat("dark", "#1b1a2c", 0.6, 0.3, coat=1)
    gap, rows = 3.35, 7
    for c, (x, y, turn, sp) in enumerate(((-2.05, 0.5, 24, 3.4), (0, 3.2, 0, 2.6), (2.05, 0.5, -24, 3.9))):
        for r in range(rows):
            e = empty("t", g); plate("b", [outline(2.0, 2.9, 0.24)], 0.22, 0.06, dark, e); panel("p", 1.86, 2.76, 0.2, -0.125, ms[(r * 2 + c) % 6], e)
            L = gap * rows; z0 = r * gap + c * 1.1
            for f in range(n + 1):
                t = f / FPS; z = (z0 + sp * t) % L - L / 2
                key(e, f, (x, y, z), (0, 0, turn), 0.001 if abs(z) > L / 2 - 0.6 else 1)


def reels(root, n, p):
    """A little slot machine: three reels spin and clunk to a stop, one after another, on the boring grey face."""
    g = empty("slot", root); w = 1.36
    hole = lambda x: [(x + a, b) for a, b in outline(w, 1.9, 0.16)]
    plate("front", [outline(5.1, 3.3, 0.55), hole(-1.5), hole(0), hole(1.5)], 0.6, 0.12, mat("gold", p.get("color", GOLD), 0.85, 0.24, 0.28), g).location.y = -1.05
    plate("neon", [outline(5.3, 3.5, 0.62), outline(5.12, 3.32, 0.56)], 0.24, 0.06, mat("neon", PINK, 0, 0.5, 1.15), g).location.y = -1.2
    plate("back", [outline(5.0, 3.2, 0.5)], 0.2, 0.05, mat("dark", "#1b1026", 0.4, 0.4), g).location.y = 1.4
    m = mat("reel", rough=0.6, glow=0.05, image="reel.png"); R, seg = 1.72, 64
    stops = p.get("stops", [0.55, 0.95, 1.35])
    for i, x in enumerate((-1.5, 0, 1.5)):
        me = bpy.data.meshes.new("reel"); vs, fs, uvs = [], [], []
        for k in range(seg + 1):
            a = 2 * math.pi * k / seg; vs += [(-w / 2, -R * math.cos(a), R * math.sin(a)), (w / 2, -R * math.cos(a), R * math.sin(a))]
        for k in range(seg):
            fs.append((2 * k, 2 * k + 1, 2 * k + 3, 2 * k + 2)); uvs += [(0, k / seg), (1, k / seg), (1, (k + 1) / seg), (0, (k + 1) / seg)]
        me.from_pydata(vs, [], fs); u = me.uv_layers.new()
        for l, q in zip(u.data, uvs): l.uv = q
        me.polygons.foreach_set("use_smooth", [True] * len(fs))
        o = link(bpy.data.objects.new("reel", me), g, m); o.location = (x, 0, 0)
        for f in range(n + 1):
            t = f / FPS; left = max(0, stops[i] - t); after = max(0, t - stops[i])
            key(o, f, rot=(-22.5 - 90 * i - 760 * left + (7 * math.exp(-12 * after) * math.sin(after * 40) if after else 0), 0, 0))
    for f in range(n + 1):
        t = f / FPS; bump = sum(0.05 * math.exp(-14 * (t - s)) for s in stops if t >= s)
        key(g, f, (0, 0, -bump * 2), (2, 0, 12 * math.cos(t * 1.2)), max(0.001, spring(t * 2.4)))


def charge(root, n, p):
    """A phone standing still while the cable plugs in and the battery turns green."""
    g, sm = phone(root, n, {**p, "color": GREEN, "side": p.get("side", 1)}, "charge0.png")
    full = panel("full", 2.76, 5.94, 0.4, -0.226, mat("full", rough=0.12, glow=1.2, image="charge1.png"), g)
    plug = empty("plug", g); white = mat("plug", "#f4f6ff", 0.1, 0.25, 0.1, coat=1)
    plate("head", [outline(0.62, 0.8, 0.14)], 0.34, 0.1, white, plug); plate("tip", [outline(0.36, 0.4, 0.08)], 0.12, 0.03, mat("tip", "#c9ced8", 1, 0.2), plug).location.z = 0.5
    c = bpy.data.curves.new("cable", "CURVE"); c.dimensions, c.bevel_depth, c.bevel_resolution = "3D", 0.09, 6
    s = c.splines.new("BEZIER"); s.bezier_points.add(2)
    for b, co in zip(s.bezier_points, ((0, 0, -0.35), (0.5, 0, -1.9), (-0.7, 0, -4.5))): b.co = co; b.handle_left_type = b.handle_right_type = "AUTO"
    link(bpy.data.objects.new("cable", c), plug, white)
    hit = p.get("at", 0.55)
    for f in range(n + 1):
        t = f / FPS; e = min(1, max(0, (t - hit + 0.3) / 0.3)) ** 3
        key(plug, f, (0, 0, -3.62 - 2.6 * (1 - e)))
        full.hide_render = t < hit; full.keyframe_insert("hide_render", frame=f)


def switch(root, n, p):
    """A light switch that flips off; its little lamp goes out."""
    g = empty("switch", root); white = mat("white", "#f3efff", 0, 0.3, 0.05, coat=0.6)
    plate("plate", [outline(3.2, 4.6, 0.5), outline(1.7, 2.9, 0.2)], 0.36, 0.12, white, g)
    plate("well", [outline(1.8, 3.0, 0.2)], 0.1, 0.02, mat("well", "#3a3550", 0, 0.5), g).location.y = 0.15
    r = empty("rocker", g); plate("r", [outline(1.6, 2.8, 0.22)], 0.5, 0.12, white, r)
    lm = mat("lamp", p.get("color", GOLD), 0, 0.3, 4.0); plate("lamp", [outline(0.7, 0.16, 0.08)], 0.08, 0.02, lm, r).location = (0, -0.27, 0.85)
    next(n for n in lm.node_tree.nodes if n.type == "BSDF_PRINCIPLED").inputs["Base Color"].default_value = (0.05, 0.04, 0.06, 1)  # dark once it is off
    hit = p.get("at", 0.5)
    for f in range(n + 1):
        t = f / FPS; e = min(1, max(0, (t - hit) / 0.09)); after = max(0, t - hit)
        key(r, f, rot=(-11 + 22 * e, 0, 0)); glow_key(lm, f, 4.0 * (1 - e))
        key(g, f, (0, 0, -0.12 * math.exp(-9 * after) * math.sin(after * 30) if after else 0), (3, 0, -20 + 5 * math.sin(t * 1.3)), max(0.001, spring(t * 1.9 + 0.3)))


def icon(root, n, p):
    """One thick 3D sign that jumps in on a word: arrow (points right and knocks), infinity, next, pause, ticket, save (a floppy disk)."""
    g = empty("icon", root); k = p["icon"]; m = mat("face", p.get("color", GOLD), 0.1, 0.25, 0.75, coat=1); back = mat("back", p.get("color2", PURPLE), 0.2, 0.3, 0.7)
    def solid(name, shapes, at=(0, 0)):
        plate(name, shapes, 0.55, 0.12, m, g).location = (at[0], 0, at[1]); b = plate(name + "b", shapes, 0.5, 0.2, back, g); b.location = (at[0], 0.42, at[1])
    if k == "arrow": solid("arrow", [[(-1.7, 0.42), (0.1, 0.42), (0.1, 1.15), (1.7, 0), (0.1, -1.15), (0.1, -0.42), (-1.7, -0.42)]])
    if k == "next":
        for x in (-1.25, 0.35): solid("tri", [[(-0.75, 1.2), (0.85, 0), (-0.75, -1.2)]], (x, 0))
        solid("bar", [outline(0.42, 2.4, 0.12)], (1.65, 0))
    if k == "pause":
        for x in (-0.85, 0.85): solid("bar", [outline(1.05, 3.4, 0.24)], (x, 0))
    if k == "ticket":
        notch = lambda x, s: [(x + s * 0.36 * math.cos(a), 0.36 * math.sin(a)) for a in (math.radians(90 - 180 * j / 10) for j in range(11))]
        solid("ticket", [[(-2.3, 1.15), (2.3, 1.15)] + notch(2.3, -1) + [(2.3, -1.15), (-2.3, -1.15)] + notch(-2.3, 1)[::-1]])
        t = text(p.get("text", "WIN?"), 2.4, 0.16, 0.03, mat("ink", p.get("ink", "#5a1030"), 0, 0.4, 0.1), parent=g); t.location = (0, -0.42, 0)
    if k == "save":
        solid("disk", [[(-1.7, 1.7), (1.25, 1.7), (1.7, 1.25), (1.7, -1.7), (-1.7, -1.7)]])
        for name, w, h, x, z, y, c in (("metal", 1.7, 1.05, -0.1, 1.12, -0.33, "#dfe6f5"), ("slot", 0.36, 0.72, 0.38, 1.12, -0.42, "#39415f"), ("label", 2.5, 1.55, 0, -0.78, -0.33, "#ffffff")):
            plate(name, [outline(w, h, 0.09)], 0.14, 0.03, mat(name, c, 0.6 if name == "metal" else 0, 0.3, 0.1), g).location = (x, y, z)
        for z in (-0.45, -0.8, -1.15): plate("line", [outline(1.9, 0.12, 0.05)], 0.05, 0.01, mat("line", "#9aa6c8", 0, 0.5), g).location = (0, -0.42, z)
    if k == "infinity":
        for name, r, mm, y in (("tube", 0.36, m, 0), ("tubeb", 0.44, back, 0.4)):
            c = bpy.data.curves.new(name, "CURVE"); c.dimensions, c.bevel_depth, c.bevel_resolution = "3D", r, 8
            s = c.splines.new("POLY"); s.points.add(119); s.use_cyclic_u = True
            for j, q in enumerate(s.points): a = 2 * math.pi * j / 120; w = 2.5 / (1 + math.sin(a) ** 2); q.co = (w * math.cos(a), y - 0.22 * math.cos(a) * math.sin(a), 1.25 * w * math.sin(a) * math.cos(a), 1)
            link(bpy.data.objects.new(name, c), g, mm)
    for f in range(n + 1):
        t = f / FPS; s = spring(t * 2.6, 0.5); knock = 0.22 * abs(math.sin(t * 7)) if k == "arrow" else 0
        key(g, f, (-knock, 0, 0.07 * math.sin(t * 2.4)), (4 * math.sin(t * 1.9), (1 - s) * 50, p.get("turn", -10) + 10 * math.sin(t * 2.1)), max(0.001, s))


def sheet(name, w, material, parent, curl=0.5):
    """A square paper note, standing up, its lower edge curling towards the camera. The origin is the middle of its top edge."""
    me = bpy.data.meshes.new(name); n = 14; vs, fs = [], []
    for j in range(n + 1):
        v = j / n
        for i in range(2): vs.append(((i - 0.5) * w, -curl * max(0, v - 0.45) ** 2 * 2, -v * w))
    for j in range(n): fs.append((2 * j, 2 * j + 1, 2 * j + 3, 2 * j + 2))
    me.from_pydata(vs, [], fs); me.polygons.foreach_set("use_smooth", [True] * n)
    o = link(bpy.data.objects.new(name, me), parent, material); s = o.modifiers.new("thick", "SOLIDIFY"); s.thickness = 0.05
    return o


NOTES = ("#ffb52e", "#2ed3c6", "#ff7a3c", "#ffe45c", "#ff5d8f")


def note(root, n, p):
    """A sticky note with a word on it that flaps in on its glued top edge."""
    g = empty("note", root); w = 5.0; sheet("paper", w, mat("paper", p.get("color", NOTES[0]), 0, 0.55, 0.28), g)
    plate("glue", [outline(w * 0.4, 0.5, 0.05)], 0.06, 0.01, mat("tape", "#ffffff", 0, 0.4, 0.1), g).location = (0, -0.06, -0.02)
    t = text(p["text"], 1, 0.05, 0.012, mat("ink", p.get("ink", "#3a1408"), 0, 0.5), parent=g); bpy.context.view_layer.update()
    k = min(w * 0.86 / t.dimensions.x, 1.9 / t.dimensions.y); t.scale = (k,) * 3; t.location = (0, -0.09, -w * 0.42)
    for f in range(n + 1):
        t = f / FPS; e = spring(t * 1.5, 0.3); swing = 62 * math.exp(-3.2 * t) * math.cos(t * 13) + 5 * math.sin(t * 3)
        key(g, f, ((1 - e) * p.get("side", -1) * 6, 0, w / 2), (-abs(swing) * 0.9, 5 * math.sin(t * 2.2) + (1 - e) * 40, -8 + 8 * math.sin(t * 1.7)), max(0.001, min(1, 0.4 + e * 0.6)))


def pile(root, n, p):
    """A wobbly pile of sticky notes. With `run` the notes fly off from the top until one is left."""
    g = empty("pile", root); g.rotation_euler = (math.radians(16), 0, 0); rnd = random.Random(p.get("seed", 5)); many = p.get("count", 30); ms = [mat(f"n{i}", c, 0, 0.55, 0.22) for i, c in enumerate(NOTES)]
    h = 0.2; low = 1.1 - p.get("height", 10) / 2; w = p.get("wide", 4.2); run = p.get("run")
    for i in range(many):
        e = empty("n", g); q = w * rnd.uniform(0.8, 1.0); plate("s", [outline(q, q, 0.04)], h * 0.7, 0.02, ms[i % 5 if i else 3], e).rotation_euler = (0, 0, 0)
        at = (rnd.uniform(-0.28, 0.28), rnd.uniform(-0.2, 0.2), low + i * h); turn = rnd.uniform(-24, 24); side = 1 if i % 2 else -1
        go = None if not run or i == 0 else run * (many - 1 - i) / (many - 1)
        for f in range(n + 1):
            t = f / FPS; u = max(0, t - go) if go is not None else 0; s = 1 if run else spring(max(0, t + p.get("lead", 0) - i * 0.008) * 2.2)
            key(e, f, (at[0] + side * u * 11, at[1], at[2] + u * 9 - u * u * 12 + 0.03 * math.sin(t * 3 + i * 0.4)), (u * 300, side * u * 240, turn + 1.5 * math.sin(t * 2 + i * 0.3)), 0.001 if u > 0.55 else max(0.001, s))
    if run:  # the last one stands up and shows itself
        for o in g.children[:1]:
            for f in range(n + 1):
                t = max(0, f / FPS - run); s = spring(t * 1.8, 0.45) if t else 0; key(o, f, (0, 0, low + 3.6 * s), (72 * s, 0, -10 * s + 8 * math.sin(f / FPS * 2) * s), 1 + 0.12 * s)


def boulder(root, n, p):
    """A heavy rock with a word on it; it sinks slowly and stops with a shudder at `at` seconds."""
    from mathutils import noise
    g = empty("rock", root); bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=5, radius=2.5); o = bpy.context.object; o.parent = g; o.data.materials.append(mat("stone", p.get("color", "#8d93a8"), 0, 0.85, 0.05))
    for v in o.data.vertices:
        d = v.co.normalized(); chip = math.floor(noise.noise(d * 1.7) * 7) / 7
        v.co = d * 2.5 * (1 + 0.17 * chip + 0.05 * noise.noise(d * 5)); v.co.x *= 1.3; v.co.y = max(-1.75, v.co.y * 0.95)  # a flat front for the word
    face = mat("word", p.get("ink", "#ffc23a"), 0, 0.35, p.get("glow", 0.08)); t = text(p["text"], 1, 0.16, 0.04, face, parent=g); bpy.context.view_layer.update(); k = 4.9 / t.dimensions.x; t.scale = (k,) * 3; t.location = (0, -1.95, 0)
    hit = p.get("at", 0.9)
    for f in range(n + 1):
        t = f / FPS; u = min(1, t / hit); a = max(0, t - hit)
        shake = 0.2 * math.exp(-9 * a) * math.sin(a * 45) if a else 0
        key(g, f, (shake, 0, 7.6 * (1 - u ** 2) + (0.05 * math.sin(a * 3) if a else 0)), (0, -4 + 4 * u + 2 * math.sin(t * 1.5), 6 * math.sin(t * 1.2)), 1)


def shatter(root, n, p):
    """A 3D word that stands there, then cracks: at `at` seconds every letter breaks into pieces that fall."""
    import bmesh
    g = empty("shatter", root); face = mat("face", p.get("color", "#ffffff"), 0, 0.3, p.get("glow", 0.12)); back = mat("in", p.get("color2", PURPLE), 0.1, 0.4, 0.8); rnd = random.Random(p.get("seed", 2)); hit = p.get("at", 0.4)
    ls = [text(ch, 1, 0.3, 0.02, face) for ch in p["text"]]; bpy.context.view_layer.update(); ws = [o.dimensions.x + 0.09 for o in ls]; k = min(p.get("fit", 8.4) / sum(ws), p.get("tall", 3.6)); x = -sum(ws) / 2; dg = bpy.context.evaluated_depsgraph_get()
    for i, (o, w) in enumerate(zip(ls, ws)):
        whole = bpy.data.meshes.new_from_object(o.evaluated_get(dg)); bpy.data.objects.remove(o); cx = x + w / 2; x += w; c = [(rnd.uniform(-0.08, 0.08), rnd.uniform(-0.1, 0.1), rnd.uniform(20, 70)), (rnd.uniform(-0.08, 0.08), rnd.uniform(-0.1, 0.1), rnd.uniform(110, 160))]
        for sa in (1, -1):
            for sb in (1, -1):
                b = bmesh.new(); b.from_mesh(whole); bmesh.ops.remove_doubles(b, verts=b.verts, dist=1e-4)
                for (px, py, deg), s in zip(c, (sa, sb)):
                    a = math.radians(deg); r = bmesh.ops.bisect_plane(b, geom=b.verts[:] + b.edges[:] + b.faces[:], plane_co=(px, py, 0), plane_no=(s * math.cos(a), s * math.sin(a), 0), clear_outer=True)
                    es = [q for q in r["geom_cut"] if isinstance(q, bmesh.types.BMEdge)]
                    if es:
                        for q in bmesh.ops.triangle_fill(b, edges=es, use_beauty=True)["geom"]:
                            if isinstance(q, bmesh.types.BMFace): q.material_index = 1
                if len(b.verts) < 4: b.free(); continue
                mid = sum((v.co for v in b.verts), Vector()) / len(b.verts)
                for v in b.verts: v.co -= mid
                me = bpy.data.meshes.new("shard"); b.to_mesh(me); b.free(); me.materials.clear(); me.materials.append(face); me.materials.append(back); q = link(bpy.data.objects.new("shard", me), g)
                home = Vector((k * (cx + mid.x), 0, k * mid.y)); out_ = Vector((mid.x * 14 + rnd.uniform(-1.6, 1.6) + home.x * 0.5, rnd.uniform(-5, 1), mid.y * 9 + rnd.uniform(1, 4.5))); spin = [rnd.uniform(-420, 420) for _ in range(3)]
                for f in range(n + 1):
                    t = f / FPS; s = spring((t - i * 0.02) * 2.4); u = max(0, t - hit); crack = min(1, max(0, (t - hit + 0.12) / 0.12)) * 0.05
                    key(q, f, tuple(home + Vector((mid.x, 0, mid.y)) * crack * 8 + out_ * u + Vector((0, 0, -8.5)) * u * u), (90 + spin[0] * u, spin[1] * u, spin[2] * u), max(0.001, k * s))


def stopwatch(root, n, p):
    """A stopwatch that starts at 2:00 and ticks down, its hand jumping every beat (`beat` seconds)."""
    g = empty("watch", root); ring = lambda q: [(q * math.cos(2 * math.pi * k / 72), q * math.sin(2 * math.pi * k / 72)) for k in range(72)]; c = p.get("color", GOLD); metal = mat("metal", c, 0.7, 0.25, 0.3, coat=1)
    plate("body", [ring(2.55)], 0.7, 0.16, metal, g); plate("dial", [ring(2.15)], 0.1, 0.02, mat("dial", "#fffaf0", 0, 0.4, 0.35), g).location.y = -0.38
    plate("stem", [outline(0.5, 0.7, 0.1)], 0.4, 0.08, metal, g).location.z = 2.8; plate("crown", [outline(1.15, 0.5, 0.16)], 0.6, 0.12, mat("crown", p.get("color2", "#ff5a36"), 0.1, 0.3, 0.5, coat=1), g).location.z = 3.25
    dark, hot = mat("ink", "#2a1a10", 0, 0.5), mat("hot", p.get("color2", "#ff5a36"), 0, 0.4, 0.8)
    for k in range(12):
        a = math.radians(30 * k); b = plate("tick", [outline(0.1, 0.34 if k % 3 == 0 else 0.2, 0.04)], 0.06, 0.01, dark, g); b.location = (1.85 * math.sin(a), -0.45, 1.85 * math.cos(a)); b.rotation_euler = (math.radians(90), a, 0)
    beat = p.get("beat", 0.5); shown = {}
    for f in range(n + 1): shown.setdefault(min(3, int(f / FPS / beat)), []).append(f)
    for v, fs in shown.items():
        o = text("2:00" if v == 0 else f"1:{60 - v}", 1.45, 0.08, 0.02, dark, parent=g); o.location = (0, -0.48, -0.72)
        for f, hide in ((0, 0 not in fs), (fs[0], False), (fs[-1] + 1, fs[-1] < n)): o.hide_render = hide; o.keyframe_insert("hide_render", frame=f)
    e = empty("hand", g); e.location = (0, -0.56, 0.25); plate("h", [outline(0.15, 1.6, 0.07)], 0.08, 0.02, hot, e).location.z = 0.6; plate("hub", [outline(0.4, 0.4, 0.19)], 0.12, 0.03, hot, e)
    for f in range(n + 1):
        t = f / FPS; q = t / beat; j = math.floor(q) + min(1, (q % 1) * beat / 0.07) - 1 if q >= 1 else 0; key(e, f, rot=(0, 30 * j, 0)); jolt = 0.05 * math.exp(-14 * ((q % 1) * beat)) if q >= 1 else 0
        key(g, f, (0, 0, -0.35 + 0.05 * math.sin(t * 2)), (3 * math.sin(t * 1.7), 4 * math.sin(t * 9) * math.exp(-3 * t), -12 + 8 * math.sin(t * 1.4)), max(0.001, spring(t * 1.9) * (1 + jolt)))


def checks(root, n, p):
    """Fat green check marks that pop up one after another, at `stops` seconds."""
    g = empty("checks", root); m, b = mat("face", p.get("color", "#35e06a"), 0.05, 0.25, 0.6, coat=1), mat("back", p.get("color2", "#0b7f5a"), 0.2, 0.3, 0.6); stops = p.get("stops", [0]); pts = [(-1.45, 0.05), (-0.95, 0.55), (-0.35, -0.05), (1.05, 1.35), (1.55, 0.85), (-0.35, -1.1)]
    for i, s0 in enumerate(stops):
        e = empty("c", g); plate("c", [pts], 0.5, 0.12, m, e); plate("cb", [pts], 0.5, 0.2, b, e).location.y = 0.4; x = (i - (len(stops) - 1) / 2) * 3.7
        for f in range(n + 1):
            t = f / FPS - s0; s = spring(t * 2.6, 0.5); key(e, f, (x, 0, -0.15 + 0.07 * math.sin(f / FPS * 2.4 + i)), (0, (1 - s) * -80, -12 + 9 * math.sin(f / FPS * 2 + i)), max(0.001, 1.15 * s))


def sparks(root, n, p):
    """Hot sparks that shoot out of the middle, for behind a word."""
    rnd = random.Random(p.get("seed", 8)); ms = [mat(f"s{i}", c, 0, 0.4, 2.2) for i, c in enumerate((p.get("color", GOLD), "#ffffff", p.get("color2", "#ff7a2e")))]
    for i in range(p.get("count", 46)):
        a = rnd.uniform(0, 2 * math.pi); v = rnd.uniform(5, 13); L = rnd.uniform(0.3, 0.8); t0 = 0 if i % 3 else rnd.uniform(0.1, 0.45); o = plate("s", [outline(L, 0.11, 0.05)], 0.1, 0.02, ms[i % 3], root)
        for f in range(n + 1):
            t = f / FPS - t0; r = v * (1 - math.exp(-3 * max(0, t))) / 3; key(o, f, (1.35 * r * math.cos(a), 0.6, r * math.sin(a) - 1.6 * max(0, t) ** 2), (90, -math.degrees(a), 0), 0.001 if t < 0 else max(0.001, 1.3 - t * 1.5))


def tab(parent, label, color):
    """A little glowing browser window: a coloured bar with three dots and a cross, and a page with a word or some lines on it."""
    g = empty("tab", parent); bar, ink = mat("bar", color, 0, 0.35, 0.75, coat=1), mat("ink", "#1b1638", 0, 0.5); white = mat("page", "#f6f4ff", 0, 0.4, 0.22); grey = mat("grey", "#b9b4d6", 0, 0.5, 0.1)
    plate("body", [outline(3.2, 2.4, 0.26)], 0.3, 0.08, mat("body", "#241d47", 0.2, 0.3, coat=1), g); plate("bar", [outline(3.0, 0.52, 0.18)], 0.08, 0.02, bar, g).location = (0, -0.17, 0.84)
    for k in range(3): plate("dot", [outline(0.17, 0.17, 0.08)], 0.05, 0.01, white, g).location = (-1.24 + 0.27 * k, -0.24, 0.84)
    for a in (45, -45): o = plate("x", [outline(0.32, 0.08, 0.035)], 0.05, 0.01, white, g); o.location = (1.24, -0.24, 0.84); o.rotation_euler = (math.radians(90), math.radians(a), 0)
    plate("page", [outline(2.96, 1.56, 0.14)], 0.08, 0.02, white, g).location = (0, -0.17, -0.27)
    if label:
        t = text(label, 1, 0.08, 0.015, ink, parent=g); bpy.context.view_layer.update(); k = min(2.6 / t.dimensions.x, 1.1 / t.dimensions.y); t.scale = (k,) * 3; t.location = (0, -0.26, -0.27)
    else:
        plate("block", [outline(0.95, 1.1, 0.1)], 0.05, 0.01, bar, g).location = (-0.85, -0.23, -0.27)
        for k, w in enumerate((1.5, 1.2, 1.4)): plate("l", [outline(w, 0.17, 0.07)], 0.05, 0.01, grey, g).location = (-0.2 + w / 2, -0.23, 0.13 - 0.38 * k)
    return g


def pad(parent, n, opens, written=(), name="TABS"):
    """A spiral notepad. Its cover flips up and over at `opens` seconds; a line of writing appears at every moment in `written`."""
    g = empty("pad", parent); w, h = 3.7, 4.5; plate("back", [outline(w, h, 0.2)], 0.22, 0.06, mat("back", "#7a4a24", 0, 0.6), g).location.y = 0.16; plate("paper", [outline(w - 0.16, h - 0.16, 0.14)], 0.16, 0.03, mat("paper", "#fff8e6", 0, 0.6, 0.18), g)
    rule, ring, ink = mat("rule", "#a9c4ea", 0, 0.6), mat("ring", "#d9deea", 0.9, 0.25), mat("pen", "#2b2350", 0, 0.5)
    for k in range(6): plate("r", [outline(w - 0.6, 0.045, 0.02)], 0.03, 0.005, rule, g).location = (0, -0.1, 1.2 - 0.58 * k)
    top = empty("hinge", g); top.location = (0, -0.12, h / 2 - 0.12); plate("cover", [outline(w, h, 0.2)], 0.12, 0.04, mat("cover", "#ff8a3c", 0, 0.45, 0.25, coat=1), top).location = (0, -0.05, -h / 2 + 0.12); fitted(name, w - 0.6, 1.7, 0.06, 0.012, mat("name", "#fff8e6", 0, 0.5, 0.2), top, (0, -0.16, -h / 2 + 0.3))
    for k in range(9): bpy.ops.mesh.primitive_torus_add(major_radius=0.2, minor_radius=0.045, major_segments=20, minor_segments=8); o = bpy.context.object; o.parent = g; o.data.materials.append(ring); o.location = (-w / 2 + 0.35 + k * (w - 0.7) / 8, 0, h / 2 - 0.02); o.rotation_euler = (0, math.radians(90), 0)
    for f in range(n + 1): u = min(1, max(0, (f / FPS - opens) / 0.3)); key(top, f, rot=(-178 * u * u * (3 - 2 * u), 0, 0)); 
    for k, s0 in enumerate(written):
        q = w - 0.9 - 0.45 * (k % 3); o = plate("ink", [outline(q, 0.17, 0.08)], 0.05, 0.01, ink, g)
        for f in range(n + 1): u = min(1, max(0, (f / FPS - s0) / 0.12)); o.location = (-(w - 0.9) / 2 + q * u / 2, -0.13, 1.35 - 0.58 * k); o.scale = (max(0.001, u), 1, 1); o.keyframe_insert("location", frame=f); o.keyframe_insert("scale", frame=f)
    return g


def notepad(root, n, p):
    """A notepad that jumps in closed and flips open at `at` seconds."""
    g = empty("np", root); pad(g, n, p.get("at", 0.5), p.get("written", ()), p.get("name", "TABS"))
    for f in range(n + 1):
        t = f / FPS; key(g, f, (0, 0, -0.45 + 0.06 * math.sin(t * 2.2)), (4 * math.sin(t * 1.7) - 6, 0, -16 + 8 * math.sin(t * 1.3)), max(0.001, spring(t * 2)))


def tabs(root, n, p):
    """Browser tabs that pop open one by one (`pops`, seconds). They float; `shuts`: each snaps shut; `fly`: each flies into the notepad at `to`."""
    to = p.get("to", [0, -1.6]); fly = p.get("fly"); shuts = p.get("shuts"); colors = (CYAN, PINK, GOLD, GREEN, PURPLE)
    if fly: g = empty("where", root); g.location = (to[0], 0.4, to[1]); g.rotation_euler = (math.radians(-10), 0, math.radians(-8)); g.scale = (p.get("pad", 0.8),) * 3; pad(g, n, -1, [s + 0.34 for s in fly])
    for i, c in enumerate(p["tabs"]):
        e = tab(root, c.get("text"), c.get("color", colors[i % 5])); s0 = p["pops"][i]; size, turn = c.get("s", 1), c.get("turn", 0)
        for f in range(n + 1):
            t = f / FPS; u = spring((t - s0) * 2.4, 0.5); at = [c["x"], c.get("y", -0.12 * i), c["z"] + 0.09 * math.sin(t * 2.1 + i * 1.7)]; rot = [5 * math.sin(t * 1.6 + i), 2 * math.sin(t * 1.9 + i * 2), turn + 6 * math.sin(t * 1.3 + i)]; k = size * max(0, u); flat = 1
            if c.get("side"): at[0] += (1 - min(1, u)) * 8 * c["side"]; k = size if t >= s0 else 0
            if fly and t > fly[i]: q = min(1, (t - fly[i]) / 0.36); q *= q; at = [at[0] + (to[0] - at[0]) * q, at[1] - 1.5 * math.sin(math.pi * q), at[2] + (to[1] - at[2]) * q + 1.2 * math.sin(math.pi * q)]; rot[2] += 200 * q; k *= 1 - 0.85 * q; k = 0 if q >= 1 else k
            if shuts and t > shuts[i]: q = (t - shuts[i]) / 0.13; flat = max(0.03, 1 - q * 1.3); k = 0 if q >= 1 else k * (1 + 0.12 * math.sin(math.pi * min(1, q)))
            key(e, f, at, rot, 1); e.scale = (max(0.001, k),) * 2 + (max(0.001, k * flat),); e.keyframe_insert("scale", frame=f)


def wire(name, pts, r, material, parent, closed=False):
    """A thin round line through points."""
    c = bpy.data.curves.new(name, "CURVE"); c.dimensions, c.bevel_depth, c.bevel_resolution = "3D", r, 4; s = c.splines.new("POLY"); s.points.add(len(pts) - 1); s.use_cyclic_u = closed
    for q, v in zip(s.points, pts): q.co = (*v, 1)
    return link(bpy.data.objects.new(name, c), parent, material)


def soft(pts, times=2):
    """Rounds the corners of an outline."""
    for _ in range(times): pts = [q for a, b in zip(pts, pts[1:] + pts[:1]) for q in ((0.75 * a[0] + 0.25 * b[0], 0.75 * a[1] + 0.25 * b[1]), (0.25 * a[0] + 0.75 * b[0], 0.25 * a[1] + 0.75 * b[1]))]
    return pts


def dumbbell(root, n, p):
    """A dumbbell nobody has touched for a long time: a cobweb with a little spider on it. With `at` it first pumps up and down, shiny and new, and on that
    second it drops dead: the web shoots over it and the spider falls in."""
    g = empty("db", root); at = p.get("at"); net = empty("web", g); steel, disc, edge = mat("steel", "#cfd6e4", 0.9, 0.25), mat("disc", p.get("color", PINK), 0.1, 0.3, 0.35, coat=1), mat("edge", p.get("color2", PURPLE), 0.2, 0.3, 0.5, coat=1); web = mat("web", "#ffffff", 0, 0.6, 0.9)
    def roll(x, r, d, m):
        bpy.ops.mesh.primitive_cylinder_add(vertices=48, radius=r, depth=d, location=(x, 0, 0), rotation=(0, math.radians(90), 0)); o = bpy.context.object; o.parent = g; o.data.materials.append(m); b = o.modifiers.new("b", "BEVEL"); b.width, b.segments = 0.09, 4; o.data.polygons.foreach_set("use_smooth", [True] * len(o.data.polygons)); return o
    roll(0, 0.24, 4.6, steel)
    for s in (-1, 1): roll(s * 1.75, 1.5, 0.62, disc); roll(s * 2.4, 1.15, 0.55, edge); roll(s * 2.85, 0.32, 0.4, steel)
    c = (0.35, -0.55, 0.62); spokes = [(1.25 + 0.35 * (k % 2), math.radians(36 * k + 8)) for k in range(10)]; tip = lambda k, q: (c[0] + spokes[k % 10][0] * q * math.cos(spokes[k % 10][1]), c[1], c[2] + spokes[k % 10][0] * q * math.sin(spokes[k % 10][1]))
    for k in range(10): wire("spoke", [c, tip(k, 1.08)], 0.022, web, net)
    for q in (0.3, 0.52, 0.76, 1.0):
        pts = []
        for k in range(10): a, b = tip(k, q), tip(k + 1, q); pts += [a, ((a[0] + b[0]) / 2 * 0.92 + c[0] * 0.08, c[1], (a[2] + b[2]) / 2 * 0.92 + c[2] * 0.08)]
        wire("ring", pts, 0.018, web, net, True)
    sp = empty("spider", g); ink = mat("ink", "#1a1430", 0, 0.4, coat=1); bpy.ops.mesh.primitive_uv_sphere_add(radius=0.24); o = bpy.context.object; o.parent = sp; o.data.materials.append(ink); white = mat("eye", "#ffffff", 0, 0.3, 0.6)
    for s in (-1, 1):
        bpy.ops.mesh.primitive_uv_sphere_add(radius=0.08, location=(s * 0.09, -0.2, 0.06)); e = bpy.context.object; e.parent = sp; e.data.materials.append(white)
        for j in range(3): wire("leg", [(s * 0.15, 0, 0.05), (s * 0.4, 0, 0.18 - 0.14 * j), (s * 0.5, 0, -0.1 - 0.14 * j)], 0.025, ink, sp)
    line = wire("thread", [(0, 0, 0), (0, 0, 3)], 0.014, web, sp)
    if at is not None:
        for f in range(n + 1):
            t, u = f / FPS, f / FPS - at; grow = max(0.001, spring(t * 1.9 + p.get("lead", 0)))
            up = 0.75 * abs(math.sin(math.pi * t / 0.42)) - 0.1; fall = min(1, max(0, (u + 0.1) / 0.1)); hit = math.exp(-9 * max(0, u)) * math.sin(u * 38) if u > 0 else 0
            key(g, f, (0, 0, up * (1 - fall) - 0.45 * fall + 0.22 * hit), (4 * math.sin(t * 7) * (1 - fall), 0, (10 * math.sin(t * 7.5)) * (1 - fall) - 14 * fall + 5 * hit), grow)
            key(net, f, (c[0] * (1 - max(0.001, spring(u * 2.4))), c[1] * (1 - max(0.001, spring(u * 2.4))), c[2] * (1 - max(0.001, spring(u * 2.4)))), (0, 0, 0), max(0.001, spring(u * 2.4)) if u > 0 else 0.001)
            key(sp, f, (-0.75, -0.8, 3.5 - 4.55 * out(u / 0.45) + 0.07 * math.sin(t * 5)), (0, 10 * math.sin(t * 6), 0), 1.0 if u > 0 else 0.001)
        return
    for f in range(n + 1):
        t = f / FPS; key(g, f, (0, 0, 0.08 * math.sin(t * 2)), (6 * math.sin(t * 1.6), 5 * math.sin(t * 1.1), -16 + 10 * math.sin(t * 1.3)), max(0.001, spring(t * 1.9 + p.get("lead", 0)))); key(sp, f, (-0.75, -0.8, -0.35 - 0.7 * out(t / 1.6) + 0.07 * math.sin(t * 5)), (0, 6 * math.sin(t * 3), 0))


def sneaker(parent, color, trim="#ffffff"):
    """A chunky plain sneaker seen from the side, its toe to the right. No brand marks."""
    g = empty("shoe", parent); up, sole, dark = mat("upper", color, 0, 0.45, 0.2, coat=0.4), mat("sole", trim, 0, 0.4, 0.2), mat("in", "#2a2140", 0, 0.7)
    plate("sole", [soft([(-1.85, -0.98), (-1.9, -0.5), (0.9, -0.5), (1.95, -0.42), (2.05, -0.75), (1.75, -0.98)])], 1.5, 0.12, sole, g)
    plate("upper", [soft([(-1.75, -0.6), (-1.75, 0.95), (-1.35, 1.15), (-0.55, 0.85), (0.3, 0.2), (1.35, 0.0), (1.9, -0.25), (1.95, -0.6)])], 1.3, 0.22, up, g); plate("toe", [soft([(1.15, -0.6), (1.2, 0.02), (1.65, -0.12), (1.98, -0.32), (1.98, -0.6)])], 1.42, 0.16, sole, g)
    plate("tongue", [soft([(-0.75, 0.7), (-0.85, 1.35), (-0.45, 1.4), (0.1, 0.45)])], 0.8, 0.12, sole, g); plate("collar", [outline(0.85, 0.2, 0.09)], 1.36, 0.06, dark, g).location = (-1.25, 0, 0.98)
    for k in range(3): o = plate("lace", [outline(0.5, 0.13, 0.06)], 1.46, 0.05, sole, g); o.location = (-0.32 + 0.33 * k, 0, 0.6 - 0.24 * k); o.rotation_euler = (math.radians(90), math.radians(-52), 0)
    for k in range(2): plate("dot", [outline(0.26, 0.26, 0.12)], 1.4, 0.03, sole, g).location = (-1.2 + 0.45 * k, 0, 0.05)
    return g


def shoes(root, n, p):
    """`under`: "boxes": a sneaker stuck under a pile of boxes that tumble onto it. Otherwise a pair that drops at `at` seconds with a thud and sparkles."""
    c = p.get("color", "#ff7a3c")
    if p.get("under") == "boxes":
        s = sneaker(root, c); ms = [mat(f"card{i}", q, 0, 0.75, 0.08) for i, q in enumerate(("#c98f55", "#b57a42", "#dba768"))]; tape = mat("tape", "#f3dfb6", 0, 0.5, 0.1)
        for f in range(n + 1): t = f / FPS; key(s, f, (0.35, -1.7, -1.95), (0, 4 * math.sin(t * 14) * max(0, math.sin(t * 2.6)), 8), 1.0)
        for i, (x, z, w, y, turn) in enumerate(((-3.0, -1.9, 2.1, -0.4, 8), (3.3, -1.95, 2.0, -0.4, -9), (-0.7, -1.7, 2.2, 0.9, 3), (1.4, -1.75, 2.0, 1.1, -5), (-1.75, 0.2, 2.0, -0.2, -7), (0.45, 0.25, 2.1, -0.3, 5), (2.5, 0.05, 1.8, 0.1, 9), (-0.6, 2.05, 1.8, -0.2, 11), (1.25, 1.95, 1.5, 0.1, -12))):
            e = empty("box", root); h = w * 0.88; plate("b", [outline(w, h, 0.07)], w * 0.8, 0.05, ms[i % 3], e); plate("t", [outline(w * 0.2, h + 0.02, 0.03)], w * 0.82, 0.02, tape, e); plate("lid", [outline(w * 0.99, 0.06, 0.02)], w * 0.83, 0.01, ms[1], e).location.z = h * 0.22
            for f in range(n + 1):
                t = f / FPS - 0.09 * i + p.get("lead", 0); q = max(0, 8 * (1 - (t / 0.24) ** 2)) if t < 0.24 else 0.3 * math.exp(-6 * (t - 0.24)) * abs(math.sin((t - 0.24) * 12)); key(e, f, (x, y, z + q if t > 0 else 12), (0, turn + 12 * math.exp(-5 * max(0, t)) + 1.2 * math.sin(f / FPS * 2 + i), turn * 0.8))
        return
    hit = p.get("at", 0.4); g = empty("pair", root); a, b = sneaker(g, c), sneaker(g, c); a.location, b.location = (-0.35, -0.9, -0.2), (0.5, 0.9, 0.35); gold = mat("star", GOLD, 0, 0.3, 1.6); rnd = random.Random(4)
    for f in range(n + 1):
        t = f / FPS; u = min(1, t / hit); a_ = max(0, t - hit); q = 7.5 * (1 - u * u) + 0.55 * math.exp(-5 * a_) * abs(math.sin(a_ * 11)) * bool(a_); flat = 1 - 0.2 * math.exp(-13 * a_) * math.cos(a_ * 30) if a_ else 1
        key(g, f, (0, 0, -0.45 + q), (6, 0, 16 + 7 * math.sin(t * 1.5)), 1); g.scale = (1.15 * (2 - flat), 1.15, 1.15 * flat); g.keyframe_insert("scale", frame=f)
    for i in range(14):
        an = math.pi * (0.04 + 0.92 * i / 13); r1 = rnd.uniform(2.6, 4.6); size = rnd.uniform(0.2, 0.42); pts = [((size if k % 2 == 0 else size * 0.32) * math.cos(k * math.pi / 4), (size if k % 2 == 0 else size * 0.32) * math.sin(k * math.pi / 4)) for k in range(8)]; o = plate("star", [pts], 0.12, 0.03, gold, root)
        for f in range(n + 1): t = f / FPS - hit - 0.02 * (i % 4); u = out(t / 0.6); key(o, f, (1.1 * r1 * math.cos(an) * (0.45 + 0.55 * u), -1.2, -1.4 + r1 * 0.85 * math.sin(an) * (0.35 + 0.65 * u)), (90, 60 * u + 20 * i, 0), 0.001 if t < 0 else max(0.001, spring(t * 3) * (0.62 + 0.38 * math.sin(t * 7 + i)) * max(0.0, 1 - max(0, t - 1.3) / 0.5)))


def walker(root, n, p):
    """A phone on little legs. At `at` seconds it turns and walks out of the picture."""
    g = empty("walker", root); b = empty("b", g); plate("body", [outline(2.0, 3.6, 0.36)], 0.4, 0.09, mat("shell", "#23242e", 0.9, 0.25, coat=1), b); plate("edge", [outline(2.07, 3.67, 0.4), outline(1.96, 3.56, 0.34)], 0.28, 0.04, mat("edge", p.get("color", PURPLE), 0.6, 0.2, 0.7), b)
    plate("screen", [outline(1.78, 3.36, 0.27)], 0.05, 0.01, mat("screen", p.get("screen", "#4fb8ff"), 0, 0.2, 0.75), b).location.y = -0.21; white, ink = mat("white", "#ffffff", 0, 0.3, 0.4), mat("ink", "#1a1430", 0, 0.3)
    eyes = []
    for s in (-1, 1):
        plate("eye", [outline(0.56, 0.7, 0.27)], 0.06, 0.02, white, b).location = (s * 0.4, -0.27, 0.55); q = plate("pupil", [outline(0.26, 0.36, 0.12)], 0.05, 0.01, ink, b); q.location = (s * 0.4, -0.33, 0.5); eyes.append((q, s))
    wire("mouth", [(0.42 * math.cos(a), -0.27, -0.42 - 0.26 * math.sin(a)) for a in (math.pi * k / 12 for k in range(13))], 0.05, ink, b); limb = mat("limb", "#2f3044", 0.2, 0.35, 0.05, coat=1); shoe = mat("shoe", p.get("color2", "#ff7a3c"), 0, 0.4, 0.5, coat=1); legs, arms = [], []
    for s in (-1, 1):
        e = empty("leg", g); e.location = (s * 0.5, 0, -1.75); wire("l", [(0, 0, 0), (0, 0, -0.95)], 0.12, limb, e); plate("f", [outline(0.72, 0.36, 0.16)], 0.55, 0.12, shoe, e).location = (0.14, 0, -1.02); legs.append((e, s))
        e = empty("arm", g); e.location = (s * 1.0, 0, -0.1); wire("a", [(0, 0, 0), (s * 0.45, 0, -0.3), (s * 0.8, 0, 0.1)], 0.1, limb, e); arms.append((e, s))
    go = p.get("at", 0.5); side = p.get("side", 1)
    for f in range(n + 1):
        t = f / FPS; u = max(0, t - go); w = min(1, u / 0.25); step = u * 13; key(g, f, (side * (u * 2.3 + u * u * 1.1), 0, 0.42 + 0.16 * abs(math.sin(step)) * w), (0, side * 6 * w * math.sin(step), side * (-14 * (1 - w) + 34 * w) + 4 * math.sin(t * 2)), max(0.001, spring(t * 2.2 + p.get("lead", 0))))
        for e, s in legs: key(e, f, rot=(0, 34 * s * math.sin(step) * w, 0))
        for e, s in arms: key(e, f, rot=(0, (16 * math.sin(step) if w else 0) + (-s * 14 * math.sin(t * 9) * (1 - w)), 0))
        for q, s in eyes: q.location.x = s * 0.4 + 0.1 * side * w; q.keyframe_insert("location", frame=f)


def door(root, n, p):
    """A door that swings shut at `at` seconds, on warm light and a tiny phone behind it."""
    g = empty("door", root); wood, frame = mat("wood", p.get("color", "#ff9a4d"), 0, 0.45, 0.22, coat=0.6), mat("frame", p.get("color2", "#fff1da"), 0, 0.4, 0.2, coat=0.5); w, h = 2.7, 4.7
    plate("frame", [outline(w + 0.75, h + 0.75, 0.16), outline(w, h, 0.05)], 0.6, 0.1, frame, g); plate("light", [outline(w + 0.1, h + 0.1, 0.05)], 0.06, 0.01, mat("light", "#ffd98a", 0, 0.5, 1.0), g).location.y = 0.5
    m = empty("mini", g); m.location = (0.2, 0.15, -1.1); plate("ph", [outline(0.95, 1.75, 0.18)], 0.16, 0.04, mat("ph", "#23242e", 0.6, 0.3), m); plate("sc", [outline(0.8, 1.56, 0.13)], 0.03, 0.005, mat("sc", "#4fb8ff", 0, 0.3, 0.9), m).location.y = -0.09
    hinge = empty("hinge", g); hinge.location = (-w / 2, -0.12, 0); plate("leaf", [outline(w - 0.06, h - 0.06, 0.06)], 0.26, 0.05, wood, hinge).location.x = w / 2; knob = mat("knob", GOLD, 0.8, 0.2, 0.3)
    for z, q in ((1.05, 1.75), (-1.15, 1.75)): plate("inset", [outline(w - 0.8, q, 0.12), outline(w - 1.0, q - 0.2, 0.08)], 0.12, 0.03, frame, hinge).location = (w / 2, -0.14, z)
    bpy.ops.mesh.primitive_uv_sphere_add(radius=0.2, location=(w - 0.32, -0.32, -0.05)); o = bpy.context.object; o.parent = hinge; o.data.materials.append(knob); hit = p.get("at", 0.8)
    for f in range(n + 1):
        t = f / FPS; u = min(1, max(0, (t - hit + 0.45) / 0.45)) ** 2; a = max(0, t - hit); shake = 0.09 * math.exp(-10 * a) * math.sin(a * 50) if a else 0
        key(hinge, f, rot=(0, 0, -108 * (1 - u) + (5 * math.exp(-9 * a) * -abs(math.sin(a * 16)) if a else 0))); key(m, f, (0.2, 0.15, -1.1), (0, 7 * math.sin(t * 11), 0)); key(g, f, (0.25 + shake, 0, 0), (0, 0, 13 + 5 * math.sin(t * 1.3)), max(0.001, spring(t * 2.1 + p.get("lead", 0))))


def color_key(m, f, a, b, u, glow):
    """A material on its way from one colour to another."""
    s = next(n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED"); c = [x + (y - x) * u for x, y in zip(rgb(a), rgb(b))]
    for q in ("Base Color", "Emission Color"): s.inputs[q].default_value = (*c, 1); s.inputs[q].keyframe_insert("default_value", frame=f)
    s.inputs["Emission Strength"].default_value = glow; s.inputs["Emission Strength"].keyframe_insert("default_value", frame=f)


def bubble(root, n, p):
    """A chat bubble with an angry word and hot sparks around it; at `calm` seconds it turns green, the sparks go and the word is a kind one."""
    g = empty("bubble", root); w, h = 5.4, 2.9; red, green = p.get("color", "#ff2f45"), p.get("color2", "#2fd573"); m = mat("face", red, 0, 0.3, 0.35, coat=1); back = mat("back", "#3a0d2a", 0.1, 0.4, 0.2); calm = p.get("calm", 99); white = mat("ink", "#ffffff", 0, 0.3, 0.5)
    body = outline(w, h, 0.75); cut = next(i for i, q in enumerate(body) if q[1] < -h / 2 + 0.01); body = body[:cut + 1] + [(-w / 2 + 1.1, -h / 2), (-w / 2 + 0.35, -h / 2 - 0.95), (-w / 2 + 2.1, -h / 2)] + [q for q in body[cut + 1:]]
    body = [q for i, q in enumerate(body) if i == 0 or math.dist(q, body[i - 1]) > 1e-4]; plate("b", [body], 0.55, 0.14, m, g); plate("bb", [body], 0.45, 0.24, back, g).location.y = 0.42; words = []
    for s, mine in ((p.get("text", "#@!!"), True), (p.get("then", "OK :)"), False)):
        t = text(s, 1, 0.12, 0.02, white, parent=g); bpy.context.view_layer.update(); k = min((w - 1.1) / t.dimensions.x, 1.75 / t.dimensions.y); t.location = (0, -0.38, 0); words.append((t, k, mine))
    hot = [mat(f"hot{i}", c, 0, 0.4, 1.6) for i, c in enumerate(("#ff2f45", "#ff8a2e", "#ffd23a"))]; bolts = []
    for i in range(12):
        a = 2 * math.pi * i / 12 + 0.2; o = plate("bolt", [[(-0.12, -0.45), (0.0, 0.6), (0.12, -0.45)]], 0.14, 0.03, hot[i % 3], g); bolts.append((o, a, i))
    for f in range(n + 1):
        t = f / FPS; u = min(1, max(0, (t - calm) / 0.35)); angry = 1 - u; color_key(m, f, red, green, u, 0.35 + 0.2 * angry * math.sin(t * 16)); hop = math.exp(-6 * max(0, t - calm)) * math.sin(max(0, t - calm) * 16) * 0.16
        key(g, f, (0.07 * angry * math.sin(t * 47), 0, 0.12 + 0.07 * math.sin(t * 2)), (3 * math.sin(t * 1.7), 2.4 * angry * math.sin(t * 39), p.get("turn", -10) + 6 * math.sin(t * 1.4)), max(0.001, 0.92 * spring(t * 2.4 + p.get("lead", 0)) * (1 + hop)))
        for o, k, mine in words: q = (1 - min(1, u * 2)) if mine else spring(max(0, t - calm - 0.12) * 2.4); key(o, f, scale=max(0.001, k * q))
        for o, a, i in bolts: q = 1 + 0.16 * math.sin(t * 21 + i * 1.9); key(o, f, (3.2 * q * math.cos(a), -0.1, 2.05 * q * math.sin(a)), (90, 90 - math.degrees(a), 0), max(0.001, angry * (0.75 + 0.35 * math.sin(t * 27 + i * 2.3))))


def letters(root, n, p):
    """Keyboard keys that shoot up while someone types too fast."""
    rnd = random.Random(p.get("seed", 6)); ms = [mat(f"cap{i}", c, 0, 0.35, 0.25, coat=1) for i, c in enumerate(("#f6f4ff", p.get("color", "#ff4d5e"), "#2b2450"))]; dark, light = mat("ink", "#1b1638", 0, 0.5), mat("inkl", "#ffffff", 0, 0.4, 0.5); low = -p.get("height", 6.2) / 2 + 0.3; every = p.get("every", 0.07)
    for i in range(min(30, int(n / FPS / every) + 5)):
        e = empty("key", root); plate("cap", [outline(1.15, 1.15, 0.24)], 0.55, 0.14, ms[i % 3], e); t0 = i * every - 0.35; ch = text(rnd.choice("WHATNOSERUY!?"), 1.75, 0.06, 0.012, light if i % 3 else dark, parent=e); ch.location.y = -0.47; a = rnd.uniform(-1, 1); a = a + 0.25 * (1 if a > 0 else -1); vx, vz = a * 2.5, rnd.uniform(9.5, 13.5); spin = [rnd.uniform(-70, 70), rnd.uniform(-170, 170), rnd.uniform(-70, 70)]; size = rnd.uniform(0.75, 1.15)
        for f in range(n + 1): t = f / FPS - t0; u = max(0, t); key(e, f, (a * 0.8 + vx * u, -0.05 * i, low + vz * u - 9 * u * u), [s * u for s in spin], max(0.001, size * min(1, max(0, vz * u - 9 * u * u) / 1.3)))  # small at the bottom, so no key is cut off by the edge


def three(root, n, p):
    """A number with soft rings that breathe in and out."""
    g = empty("three", root); face, back = mat("face", p.get("color", "#ffffff"), 0, 0.25, 0.4, coat=1), mat("back", p.get("color2", "#3d7bff"), 0.2, 0.3, 0.7); t0 = text(p.get("text", "3"), 3.1, 0.4, 0.05, face, parent=g); b = text(p.get("text", "3"), 3.1, 0.4, 0.12, back, parent=g); b.location.y = 0.45; rings = []
    for k in range(3):
        m = mat(f"r{k}", p.get("ring", "#8fd0ff"), 0, 0.4, 1.0 - 0.25 * k); bpy.ops.mesh.primitive_torus_add(major_radius=1.75 + 0.42 * k, minor_radius=0.075 - 0.015 * k, major_segments=96, minor_segments=12); o = bpy.context.object; o.parent = root; o.data.materials.append(m); o.data.polygons.foreach_set("use_smooth", [True] * len(o.data.polygons)); rings.append((o, k))
    for f in range(n + 1):
        t = f / FPS; q = spring(t * 1.9); air = 0.5 - 0.5 * math.cos(2 * math.pi * t / p.get("breath", 1.6)); key(g, f, (0, 0, 0), (0, 0, -10 + 8 * math.sin(t * 1.5)), max(0.001, q * (0.95 + 0.08 * air)))
        for o, k in rings: key(o, f, (0, 0.6 + 0.2 * k, 0), (90, 0, 0), max(0.001, spring((t - 0.08 * k) * 1.6, 0.2) * (0.86 + (0.1 + 0.05 * k) * air)))


def ember(root, n, p):
    """A red angry spark that shrinks to a small warm ember between `at` and `at` + `run` seconds."""
    g = empty("ember", root); star = lambda r, q, m, turn=0: [((r if k % 2 == 0 else r * q) * math.cos(math.pi * k / m + turn), (r if k % 2 == 0 else r * q) * math.sin(math.pi * k / m + turn)) for k in range(2 * m)]; layers = []; hit, run = p.get("at", 0.5), p.get("run", 1.0)
    for i, (r, q, m, a, b, y) in enumerate(((2.75, 0.6, 9, "#e0142c", "#b8401a", 0.3), (2.05, 0.6, 8, "#ff5a2e", "#ff7a2e", -0.05), (1.25, 0.62, 7, "#ffd23a", "#ffc46b", -0.4))): mm = mat(f"e{i}", a, 0, 0.4, 1.0); layers.append((plate("s", [star(r, q, m)], 0.4, 0.1, mm, g), mm, a, b, y, i))
    glow = mat("spark", "#ff9a3c", 0, 0.4, 1.8); rnd = random.Random(5); bits = [(plate("bit", [outline(0.16, 0.16, 0.07)], 0.08, 0.02, glow, root), rnd.uniform(-1.6, 1.6), rnd.uniform(0, 1), rnd.uniform(0.8, 1.5)) for _ in range(18)]
    for f in range(n + 1):
        t = f / FPS; u = min(1, max(0, (t - hit) / run)); u = u * u * (3 - 2 * u); big = 1 - 0.66 * u; mad = 1 - u; key(g, f, (0.08 * mad * math.sin(t * 43), 0, -0.9 * u), (0, 3 * mad * math.sin(t * 31), 0), max(0.001, big * spring(t * 2.4 + p.get("lead", 0))))
        for o, mm, a, b, y, i in layers: color_key(mm, f, a, b, u, 0.55 + 0.35 * math.sin(t * (17 * mad + 3) + i)); key(o, f, (0, y, 0), (90, (1 if i % 2 else -1) * (50 * t * mad + 20 * i), 0), 1 + 0.09 * mad * math.sin(t * 24 + 2 * i) + 0.04 * math.sin(t * 3 + i))
        for o, x, ph, sp in bits: q = (t * sp * 0.7 + ph) % 1; key(o, f, (x * big + 0.2 * math.sin(t * 3 + 9 * ph), -0.6, -0.9 * u + (0.4 + 3.0 * q) * (0.45 + 0.55 * big)), (90, 0, 0), max(0.001, (1 - q) * (0.5 + 0.6 * mad)))


def balloon(parent, w, h, face, back):
    """A speech bubble's body with its tail at the lower left, and a dark one behind it."""
    body = outline(w, h, 0.75); cut = next(i for i, q in enumerate(body) if q[1] < -h / 2 + 0.01)
    body = body[:cut + 1] + [(-w / 2 + 1.1, -h / 2), (-w / 2 + 0.35, -h / 2 - 0.95), (-w / 2 + 2.1, -h / 2)] + body[cut + 1:]
    body = [q for i, q in enumerate(body) if i == 0 or math.dist(q, body[i - 1]) > 1e-4]
    plate("b", [body], 0.55, 0.14, face, parent); plate("bb", [body], 0.45, 0.24, back, parent).location.y = 0.42


def fitted(body, w, h, depth, edge, m, parent, at):
    """A text as big as fits in w by h."""
    t = text(body, 1, depth, edge, m, parent=parent); t.data.space_character = 1.06; bpy.context.view_layer.update(); k = min(w / t.dimensions.x, h / t.dimensions.y); t.scale = (k,) * 3; t.location = at
    return t


def speech(root, n, p):
    """A speech bubble that says `text`. With `add`, that word slams onto its end at `at` seconds, sparks fly and the bubble turns from `color` to `color2`."""
    g = empty("speech", root); w, h = p.get("wide", 7.4), 2.7; a, b = p.get("color", "#ff4d5e"), p.get("color2", "#2fd573"); m = mat("face", a, 0, 0.3, 0.35, coat=1); balloon(g, w, h, m, mat("back", "#2a1040", 0.1, 0.4, 0.2))
    fitted(p["text"], w - 1.1, 1.6, 0.12, 0.02, mat("ink", "#ffffff", 0, 0.3, 0.5), g, (0, -0.38, 0)); hit = p.get("at", 99); add = p.get("add")
    if add:
        tag = empty("tag", g); gold = mat("gold", p.get("gold", "#ffd23a"), 0.05, 0.25, 0.75, coat=1); t = fitted(add, 3.9, 2.3, 0.2, 0.03, gold, tag, (0, 0, 0)); sh = t.copy(); sh.data = t.data.copy(); sh.data.materials.clear(); sh.data.materials.append(mat("shade", "#5a1a6e", 0.1, 0.3, 0.4)); sh.location.y = 0.75; link(sh, tag)
        rnd = random.Random(6); hot = [mat(f"hot{i}", c, 0, 0.4, 2.0) for i, c in enumerate((GOLD, "#ffffff", "#ff8a2e"))]; bits = [(plate("s", [outline(rnd.uniform(0.3, 0.7), 0.12, 0.05)], 0.1, 0.02, hot[i % 3], g), rnd.uniform(0, 2 * math.pi), rnd.uniform(5, 11)) for i in range(26)]
    for f in range(n + 1):
        t = f / FPS; u = t - hit; jolt = math.exp(-8 * u) * math.sin(u * 34) if u > 0 else 0; color_key(m, f, a, b, min(1, max(0, u / 0.35)), 0.35)
        key(g, f, (0, 0, 0.3 + 0.06 * math.sin(t * 2) - 0.22 * jolt), (3 * math.sin(t * 1.7), 3 * jolt, p.get("turn", -8) + 6 * math.sin(t * 1.4)), max(0.001, spring(t * 2.3 + p.get("lead", 0))))
        if add:
            q = min(1, max(0, (u + 0.14) / 0.14)); key(tag, f, (w / 2 - 1.2, -1.1 - 5 * (1 - q * q), -h / 2 - 0.15 + 2.6 * (1 - q)), (0, -9 + 30 * (1 - q), 0), max(0.001, (1 + 0.18 * jolt) if q else 0.001))
            for o, r, v in bits: d = v * (1 - math.exp(-3.5 * max(0, u))) / 3.5; key(o, f, (w / 2 - 1.2 + 1.5 * d * math.cos(r), -0.9, -h / 2 + d * math.sin(r) - 1.5 * max(0, u) ** 2), (90, -math.degrees(r), 0), max(0.001, 1.2 - 1.7 * u) if u > 0 else 0.001)


def wall(root, n, p):
    """A brick wall. At `at` seconds its bricks tumble down and lie there as a glowing path that winds into the distance."""
    g = empty("wall", root); cols, rows = 7, 5; hit = p.get("at", 1.2); a, b = p.get("color", "#b4523a"), p.get("color2", "#ffc83a"); m = mat("brick", a, 0, 0.7, 0.08); rnd = random.Random(4)
    for i in range(cols * rows):
        r, c = divmod(i, cols); e = empty("b", g); plate("b", [outline(1.2, 0.72, 0.09)], 0.6, 0.07, m, e); home = ((c - 3 + (0.32 if r % 2 else -0.32)) * 1.3, 0, (r - 2) * 0.82)
        far, side = divmod(i, 5); s = 1 - 0.1 * far; there = (1.5 * math.sin(far * 0.85) * s + (side - 2) * 1.3 * s, 2.0 * far - 3, -1.95 + 0.62 * far - 0.03 * far * far); t0 = hit + 0.018 * far + rnd.uniform(0, 0.08); turn = rnd.uniform(-200, 200)
        for f in range(n + 1):
            t = f / FPS; u = min(1, max(0, (t - t0) / 0.42)); v = u * u * (3 - 2 * u); grow = spring(max(0, t + p.get("lead", 0) - 0.03 * r) * 2.2); wob = 0.05 * math.sin(t * 2.2 + far * 0.8) * u
            key(e, f, tuple(x + (y - x) * v for x, y in zip(home, there)), (-58 * v, turn * math.sin(math.pi * u) * 0.35, 0), max(0.001, grow * (1 + (s * 1.02 - 1) * v))); e.location.z += 1.3 * math.sin(math.pi * u) + wob; e.keyframe_insert("location", frame=f)
    for f in range(n + 1): t = f / FPS; u = min(1, max(0, (t - hit - 0.1) / 0.5)); color_key(m, f, a, b, u, 0.08 + 0.75 * u); key(g, f, (0, 0, 0), (0, 0, (-9 + 5 * math.sin(t * 1.3)) * (1 - u) + 2 * math.sin(t * 1.1) * u))


def footprints(root, n, p):
    """Glowing footprints that appear one after another along a path winding into the distance (`run`: seconds until the last one)."""
    g = empty("feet", root); many = 9; run = p.get("run", 1.2); gold, road = mat("gold", p.get("color", "#ffd23a"), 0, 0.3, 1.0, coat=1), mat("road", p.get("color2", "#6a3fd0"), 0.05, 0.4, 0.35, coat=0.6)
    mid = lambda q: (1.25 * math.sin(q * 4.6 - 0.9) * (1 - 0.35 * q), -2.5 + 5.0 * q); size = lambda q: 1.15 - 0.68 * q; left, right = [], []
    for k in range(41):
        q = k / 40; x, z = mid(q); d = 1.6 * size(q); left.append((x - d, z)); right.append((x + d, z))
    plate("road", [left + right[::-1]], 0.4, 0.1, road, g).location.y = 0.6
    sole = soft([(-0.3, -0.05), (-0.4, 0.55), (-0.22, 0.95), (0.2, 0.98), (0.4, 0.6), (0.28, -0.05)]); heel = soft([(-0.27, -0.6), (-0.27, -0.2), (0.27, -0.2), (0.27, -0.6)])
    for i in range(many):
        q = (i + 0.6) / (many + 0.7); x, z = mid(q); x2, z2 = mid(q + 0.02); s = size(q); e = empty("foot", g); lean = math.degrees(math.atan2(x2 - x, z2 - z)); flip = 1 if i % 2 else -1
        for shape in (sole, heel): plate("f", [[(flip * u, v) for u, v in shape][::flip]], 0.2, 0.05, gold, e)
        for f in range(n + 1): t = f / FPS - run * i / (many - 1); u = spring(t * 3, 0.5) if t > 0 else 0; key(e, f, (x + flip * 0.62 * s, 0.1 - 0.9 * max(0, 1 - u), z), (0, lean, 0), max(0.001, 0.62 * s * u))
    for f in range(n + 1): t = f / FPS; key(g, f, (0, 0, 0.05 * math.sin(t * 2)), (-6, 0, 5 * math.sin(t * 1.2)), max(0.001, spring(t * 2 + p.get("lead", 0))))


def notify(root, n, p):
    """A buzzing phone; plain notification bubbles pour out of it and crowd the picture."""
    g = empty("notify", root); ph = empty("ph", g); plate("body", [outline(2.0, 3.7, 0.36)], 0.36, 0.08, mat("shell", "#23242e", 0.8, 0.25, coat=1), ph); plate("screen", [outline(1.76, 3.42, 0.26)], 0.04, 0.01, mat("screen", p.get("color", "#5b8cff"), 0, 0.2, 0.9), ph).location.y = -0.22
    white = mat("ink", "#ffffff", 0, 0.3, 0.6); ms = [mat(f"m{i}", c, 0, 0.3, 0.45, coat=1) for i, c in enumerate(("#ff4d5e", "#ffb52e", "#2fd573", "#8b5cff", "#38bdf8", "#ff5d8f"))]; rnd = random.Random(p.get("seed", 3)); marks = ("!", "9+", None, "5", "1", None, "?", "3", None, "!", "24", "12", None, "7")
    for i, k in enumerate(marks):
        e = empty("n", g); w = rnd.uniform(1.5, 1.9); plate("b", [outline(w, 1.15, 0.4)], 0.34, 0.1, ms[i % 6], e)
        if k is None: plate("h", [heart_pts(0.4)], 0.16, 0.05, white, e).location.y = -0.25
        else: fitted(k, w * 0.6, 0.62, 0.08, 0.015, white, e, (0, -0.25, 0))
        r = 2 * math.pi * (i * 0.382) ; ring = 0.74 if i % 2 else 1.0; at = (3.75 * ring * math.cos(r), rnd.uniform(-1.6, -0.4), 2.15 * ring * math.sin(r)); t0 = 0.07 * i - p.get("lead", 0)
        for f in range(n + 1): t = f / FPS; u = spring((t - t0) * 1.9, 0.4) if t > t0 else 0; key(e, f, (at[0] * u, at[1], at[2] * u + 0.08 * math.sin(t * 3 + i)), (0, 9 * math.sin(t * 2.3 + i * 1.3), 10 * math.sin(t * 1.7 + i)), max(0.001, min(1.1, u)))
    for f in range(n + 1): t = f / FPS; on = 1 if t % 0.5 < 0.32 else 0; key(ph, f, (0.07 * on * math.sin(t * 95), 0, 0), (0, 3 * on * math.sin(t * 80), -10 + 5 * math.sin(t * 1.4)), max(0.001, spring(t * 2.4 + p.get("lead", 0) * 4)))


def numbers(root, n, p):
    """1, 2 and 3 on fat tiles that jump in at `a`, `b` and `c` seconds."""
    g = empty("numbers", root); white, back = mat("ink", "#ffffff", 0, 0.25, 0.6, coat=1), mat("back", "#23123f", 0.1, 0.4, 0.2)
    for i, (q, c) in enumerate(zip("abc", p.get("colors", ("#ff7a3c", "#8b5cff", "#2ebf91")))):
        e = empty("n", g); plate("t", [outline(2.7, 3.2, 0.5)], 0.5, 0.14, mat(f"tile{i}", c, 0, 0.3, 0.35, coat=1), e); plate("tb", [outline(2.75, 3.25, 0.5)], 0.4, 0.2, back, e).location.y = 0.42; fitted(str(i + 1), 1.7, 2.1, 0.2, 0.03, white, e, (0, -0.4, 0)); s0 = p.get(q, 0.3 * i)
        for f in range(n + 1): t = f / FPS; u = spring((t - s0) * 2.5, 0.5) if t >= s0 else 0; key(e, f, ((i - 1) * 3.15, 0, 0.08 * math.sin(t * 2.2 + i)), (0, (1 - u) * -60, -8 + 8 * math.sin(t * 1.6 + i)), max(0.001, u))


def scroll(root, n, p):
    """A paper roll labelled TO DO that rolls across the picture and leaves an endless list behind it (`run` seconds)."""
    g = empty("scroll", root); run = p.get("run", 1.1); h, x0, x1 = 3.5, -5.0, 4.6; paper, ink, line = mat("paper", "#fff3d6", 0, 0.65, 0.2), mat("ink", p.get("color", "#ff5a36"), 0, 0.4, 0.3), mat("line", "#6b5a86", 0, 0.6)
    strip = empty("strip", g); strip.location = (x0, 0, 0); plate("p", [outline(x1 - x0, h, 0.05)], 0.08, 0.01, paper, strip).location.x = (x1 - x0) / 2; marks = [(x0 + 1.55, fitted("TO DO", 2.5, 1.5, 0.12, 0.02, ink, g, (x0 + 1.55, -0.12, 0)))]
    for c in range(3):
        for r in range(5): x = x0 + 3.55 + c * 2.0; z = 1.2 - 0.6 * r; marks += [(x, plate("box", [outline(0.3, 0.3, 0.05), outline(0.18, 0.18, 0.03)], 0.05, 0.01, ink, g)), (x + 0.8, plate("l", [outline(0.75 + 0.2 * ((r + c) % 3), 0.15, 0.06)], 0.05, 0.01, line, g))]; marks[-2][1].location, marks[-1][1].location = (x, -0.09, z), (x + 0.85, -0.09, z)
    bpy.ops.mesh.primitive_cylinder_add(vertices=48, radius=0.55, depth=h + 0.1); roll = bpy.context.object; axle = empty("axle", g); roll.parent = axle; roll.data.materials.append(paper); roll.data.polygons.foreach_set("use_smooth", [True] * len(roll.data.polygons))
    for z in (-h / 2 - 0.25, h / 2 + 0.25): bpy.ops.mesh.primitive_cylinder_add(vertices=32, radius=0.24, depth=0.5, location=(0, 0, z)); o = bpy.context.object; o.parent = axle; o.data.materials.append(ink)
    for k in range(6): a = math.pi * k / 3; o = plate("s", [outline(0.05, h, 0.02)], 0.03, 0.005, line, axle); o.location = (0.55 * math.cos(a), 0.55 * math.sin(a), 0); o.rotation_euler = (math.radians(90), 0, a + math.pi / 2)
    for f in range(n + 1):
        t = f / FPS; u = 1 - (1 - min(1, (t + p.get("lead", 0)) / run)) ** 2; x = x0 + (x1 - x0) * u; strip.scale = (max(0.001, u), 1, 1); strip.keyframe_insert("scale", frame=f); key(axle, f, (x, -0.45, 0), (0, 0, math.degrees(-(x - x0) / 0.55)), 1); key(g, f, (0, 0, 0.05 * math.sin(t * 2)), (3 * math.sin(t * 1.6) - 4, 4, 5 * math.sin(t * 1.2)))
        for q, o in marks: o.hide_render = q + 0.5 > x and u < 1; o.keyframe_insert("hide_render", frame=f)


def snip(root, n, p):
    """A long to-do list; scissors come in from the right and close at `at` seconds: the lower part falls away and three lines are left."""
    g = empty("snip", root); hit = p.get("at", 0.7); w = 4.2; paper, ink, line, steel, grip = mat("paper", "#fff3d6", 0, 0.65, 0.22), mat("ink", p.get("color", "#ff5a36"), 0, 0.4, 0.35), mat("line", "#5a4a78", 0, 0.6), mat("steel", "#dfe6f2", 0.85, 0.22), mat("grip", p.get("color2", "#2ebf91"), 0, 0.3, 0.4, coat=1)
    keep, gone = empty("keep", g), empty("gone", g); top, cut, low = 2.75, -0.35, -2.9; plate("p", [outline(w, top - cut, 0.04)], 0.1, 0.02, paper, keep).location.z = (top + cut) / 2; plate("p2", [outline(w, cut - low, 0.04)], 0.1, 0.02, paper, gone)
    for k in range(7):
        z = 2.2 - 0.82 * k; own = keep if k < 3 else gone; dz = 0 if k < 3 else -(cut + low) / 2; z = z if k < 3 else cut - 0.42 - 0.62 * (k - 3)
        for o, x in ((plate("box", [outline(0.46, 0.46, 0.08), outline(0.28, 0.28, 0.04)], 0.08, 0.015, ink, own), -1.5), (plate("l", [outline(2.4 - 0.3 * (k % 3), 0.24, 0.1)], 0.07, 0.015, line, own), 0.35 - 0.15 * (k % 3))): o.location = (x, -0.1, z + dz)
    sc = empty("scissors", g); arms = []
    for s in (1, -1):
        arm = empty("arm", sc); plate("blade", [[(0.25, 0.2 * s), (-2.9, 0.05 * s), (-3.0, -0.02 * s), (0.2, -0.2 * s)][::s]], 0.14, 0.03, steel, arm).location.y = -0.08 * s; ring = [(0.62 * math.cos(2 * math.pi * k / 40), 0.45 * math.sin(2 * math.pi * k / 40)) for k in range(40)]; hole = [(0.62 * x, 0.55 * y) for x, y in ring]
        plate("stem", [[(0.1, 0.16), (1.3, -0.32 * s + 0.12), (1.3, -0.32 * s - 0.12), (0.1, -0.16)][::-1]], 0.2, 0.05, grip, arm); plate("ring", [ring, hole], 0.24, 0.07, grip, arm).location = (1.75, 0, -0.45 * s); arms.append((arm, s))
    plate("pin", [outline(0.3, 0.3, 0.145)], 0.5, 0.04, ink, sc)
    for f in range(n + 1):
        t = f / FPS; u = t - hit; come = out((t + p.get("lead", 0)) / max(0.2, hit - 0.15)); away = max(0, u - 0.25); key(sc, f, (8.5 - 6.4 * come + 1.0 * out(away / 0.4), -0.9, cut), (0, 0, 0), 1); near = min(1, max(0, (u + 0.12) / 0.12)); a = 24 * (1 - near) * (0.85 + 0.15 * math.sin(t * 16)) + 1 + 14 * out(away / 0.4)
        for arm, s in arms: key(arm, f, rot=(0, -a * s * -1, 0))
        fall = max(0, u); key(gone, f, (0.5 * fall, -0.2 * fall, (cut + low) / 2 - 11 * fall * fall), (50 * fall, 40 * fall, 0), 1); hop = math.exp(-7 * fall) * math.sin(fall * 20) * 0.18 if u > 0 else 0; settle_ = out(away / 0.5) * 0.75
        key(keep, f, (0, 0, hop - settle_), (0, 2 * math.sin(t * 2) * (u > 0), 0), 1); key(g, f, (-0.7, 0, 0.04 * math.sin(t * 2)), (0, 0, -5 + 5 * math.sin(t * 1.3)), max(0.001, spring(t * 2.2 + p.get("lead", 0))))


def test(root, n, p):
    a, b, c = empty("a", root), empty("b", root), empty("c", root)
    phone(a, n, {"side": 1}); a.location, a.scale = (0.9, 0, -1.2), (0.8,) * 3
    clock(b, n, {}); b.location, b.scale = (-1.0, -1.5, 2.7), (0.62,) * 3
    coins(c, n, {})



def glass(root, n, p):
    """A glass of water: it jumps in empty and fills up from the bottom between `at` and `at` + `run` seconds, with bubbles rising."""
    g = empty("glass", root); hit, run = p.get("at", 0.3), p.get("run", 0.9); top, bottom, h = 1.55, 1.15, 4.2
    def cup(k):  # straight walls, only the corners a little round
        c = [(-bottom * k, -h / 2 * k), (bottom * k, -h / 2 * k), (top * k, h / 2 * k), (-top * k, h / 2 * k)]
        return [(a[0] + (b[0] - a[0]) * j / 8, a[1] + (b[1] - a[1]) * j / 8) for a, b in zip(c, c[1:] + c[:1]) for j in range(8)]
    rim = mat("rim", p.get("color2", "#dff6ff"), 0.1, 0.08, 0.55, coat=1); plate("wall", [soft(cup(1.0), 2), soft(cup(0.86), 2)], 0.5, 0.1, rim, g)
    plate("back", [soft(cup(0.88), 2)], 0.1, 0.02, mat("inside", "#1b3a5c", 0, 0.2, 0.15), g).location.y = 0.35
    shine = plate("shine", [outline(0.16, h * 0.62, 0.08)], 0.06, 0.02, mat("shine", "#ffffff", 0, 0.2, 2.2), g); shine.location = (-0.85, -0.32, 0.25); shine.rotation_euler = (math.radians(90), math.radians(-5), 0)
    blue = p.get("color", "#38b6ff"); water = mat("water", blue, 0, 0.1, 0.9, coat=1); fill = empty("fill", g); fill.location = (0, -0.05, -h / 2 * 0.86)
    full = 0.82 * h * 0.86; wb = bottom * 0.86; wt = wb + (top - bottom) * 0.86 * 0.82
    wc = [(-wb, 0), (wb, 0), (wt, full), (-wt, full)]
    plate("w", [soft([(a[0] + (b[0] - a[0]) * j / 8, a[1] + (b[1] - a[1]) * j / 8) for a, b in zip(wc, wc[1:] + wc[:1]) for j in range(8)], 2)], 0.3, 0.05, water, fill)
    level = p.get("fill", 1.0)  # 0: an empty glass (thirst), 1: it fills up
    rnd = random.Random(p.get("seed", 4)); white = mat("bub", "#e8fbff", 0, 0.2, 1.4); bubs = [(plate("b", [outline(r, r, r / 2)], 0.06, 0.02, white, g), rnd.uniform(-0.8, 0.8), rnd.uniform(0, 1), r) for r in [rnd.uniform(0.1, 0.22) for _ in range(9)]]
    for f in range(n + 1):
        t = f / FPS; u = min(1, max(0, (t - hit) / run)); u = level * u * u * (3 - 2 * u); slosh = math.exp(-4 * max(0, t - hit - run)) * math.sin(max(0, t - hit - run) * 14) * 0.03
        key(g, f, (0, 0, 0.08 * math.sin(t * 2)), (0, 0, p.get("turn", -6) + 4 * math.sin(t * 1.3)), max(0.001, spring(t * 2.2 + p.get("lead", 0))))
        key(fill, f, scale=(1, 1, max(0.001, u * (1 + slosh))))
        for o, x, ph, r in bubs:
            q = (t * 0.55 + ph) % 1; key(o, f, (x * (0.7 + 0.3 * q), -0.4, -h / 2 * 0.8 + q * full * u), scale=max(0.001, (1 if u > 0.15 else 0.001) * (1 - q * 0.5)))


def droplet(root, n, p):
    """A big water drop falls in, lands at `at` seconds and splashes: rings spread and little drops fly out."""
    g = empty("drop", root); hit = p.get("at", 0.5); blue = mat("water", p.get("color", "#38b6ff"), 0, 0.08, 0.9, coat=1); light = mat("light", p.get("color2", "#bff0ff"), 0, 0.1, 1.6)
    tear = [(1.5 * math.sin(a) * abs(math.sin(a / 2)) ** 0.6, 1.45 * math.cos(a)) for a in [math.pi * k / 40 for k in range(-40, 40)]]
    tear = [(x, z) for i, (x, z) in enumerate(tear) if i == 0 or math.dist((x, z), tear[i - 1]) > 1e-4]
    d = empty("d", g); plate("body", [tear], 0.7, 0.2, blue, d); hl = plate("hl", [outline(0.32, 0.6, 0.16)], 0.08, 0.02, light, d); hl.location = (-0.42, -0.42, -0.25)
    ring = lambda q, k=72: [(q * math.cos(2 * math.pi * j / k), 0.32 * q * math.sin(2 * math.pi * j / k)) for j in range(k)]
    rings = [plate("r", [ring(1.0), ring(0.86)], 0.06, 0.02, light, g) for _ in range(3)]
    rnd = random.Random(p.get("seed", 6)); bits = [(plate("s", [outline(0.22, 0.32, 0.11)], 0.12, 0.03, blue, g), rnd.uniform(-1, 1), rnd.uniform(3, 6)) for _ in range(10)]
    every, fallT = p.get("every", 1.8), min(0.7, max(0.25, hit))  # it keeps dripping: one drop every `every` seconds
    for f in range(n + 1):
        t = f / FPS; k = math.floor((t - hit) / every) if t >= hit else -1; land = hit + k * every; after = t - land if k >= 0 else -1; nxt = land + every if k >= 0 else hit
        if t > nxt - fallT: fall = (t - (nxt - fallT)) / fallT; key(d, f, (0, 0, 4.5 * (1 - fall * fall) - 1.2), (0, 0, 0), (0.9, 0.9, 0.9 * (1 + 0.25 * fall)))
        elif 0 <= after < 0.5: key(d, f, (0, 0, -1.2), (0, 0, 0), max(0.001, 0.9 * (1 - after * 2)))
        else: key(d, f, (0, 0, 4.5), (0, 0, 0), 0.001)
        for i, o in enumerate(rings):
            a = after - 0.12 * i; key(o, f, (0, -0.2, -2.3), (90, 0, 0), max(0.001, (0 if a < 0 else 0.4 + 2.2 * (1 - math.exp(-2.2 * a)))) * (1 if 0 <= a < 1.0 else 0.001))
        for o, x, v in bits:
            a = max(0, after); key(o, f, (x * 2.2 * a * v / 4, -0.3, -2.1 + v * a - 9 * a * a), (90, 0, 0), max(0.001, (1 if 0 < after < 0.7 else 0) * 0.7))
        key(g, f, (0, 0, 0.05 * math.sin(t * 2)), (0, 0, 0), max(0.001, spring(t * 3 + p.get("lead", 0) + 1)))

def sunrise(root, n, p):
    """A sun that rises from behind a cloud bank between `at` and `at` + `run` seconds; its rays turn slowly and the sky glows warmer."""
    g = empty("sunrise", root); hit, run = p.get("at", 0.2), p.get("run", 1.2); sun_c, ray_c = p.get("color", "#ffc93a"), p.get("color2", "#ff8a3d")
    circle = lambda r, k=72: [(r * math.cos(2 * math.pi * j / k), r * math.sin(2 * math.pi * j / k)) for j in range(k)]
    cloud = empty("cloud", g); cloud.location = (0, -0.6, -2.35)  # a soft cloud bank in front: the sun comes up from behind it (a hill floated oddly above a head)
    cm, cs = mat("cloud", p.get("cloud", "#fff4e6"), 0, 0.5, 0.5, coat=0.3), mat("cloudshade", p.get("shade", "#f3c9a8"), 0, 0.5, 0.3)
    for x, z, r in ((-2.2, 0.0, 0.95), (-1.0, 0.45, 1.25), (0.35, 0.6, 1.4), (1.7, 0.3, 1.1), (2.7, -0.05, 0.8)):
        plate("puff", [circle(r)], 0.5, 0.2, cm, cloud).location = (x, 0, z); plate("shade", [circle(r * 1.04)], 0.3, 0.1, cs, cloud).location = (x + 0.12, 0.3, z - 0.12)
    plate("base", [outline(6.2, 1.0, 0.5)], 0.5, 0.2, cm, cloud).location = (0.2, 0, -0.45); plate("baseshade", [outline(6.3, 1.0, 0.5)], 0.3, 0.1, cs, cloud).location = (0.3, 0.3, -0.55)
    sun = empty("sun", g); plate("disc", [circle(1.55)], 0.4, 0.12, mat("sun", sun_c, 0, 0.3, 2.0), sun)
    rays = empty("rays", sun); rm = mat("ray", ray_c, 0, 0.4, 1.6)
    for k in range(12):
        a = 2 * math.pi * k / 12; o = plate("ray", [[(-0.2, 1.95), (0.2, 1.95), (0, 2.9 if k % 2 else 2.55)]], 0.12, 0.03, rm, rays); o.rotation_euler = (math.radians(90), a, 0); o.location.y = 0.25
    halo = plate("halo", [circle(2.4)], 0.05, 0.01, mat("halo", ray_c, 0, 0.6, 0.45), sun); halo.location.y = 0.4
    for f in range(n + 1):
        t = f / FPS; u = min(1, max(0, (t - hit) / run)); u = 1 - (1 - u) ** 3
        key(sun, f, (0, 0.1, -2.3 + 2.2 * u), (0, 0, 0), max(0.001, 0.5 + 0.5 * u + 0.03 * math.sin(t * 3)))  # starts hidden behind the cloud
        key(rays, f, rot=(0, 12 * t, 0), scale=max(0.001, u * (1 + 0.06 * math.sin(t * 5))))
        key(g, f, (0, 0, 0.05 * math.sin(t * 2)), (0, 0, p.get("turn", 0) + 3 * math.sin(t * 1.1)), max(0.001, spring(t * 2 + p.get("lead", 0))))
        key(cloud, f, (0.12 * math.sin(t * 0.9), -0.6, -2.35))

PROPS = {k: globals()[k] for k in ("phone", "coins", "clock", "word", "counter", "tiles", "reels", "charge", "switch", "icon", "note", "pile", "boulder", "shatter", "stopwatch", "checks", "sparks", "tabs", "notepad", "dumbbell", "shoes", "walker", "door", "bubble", "letters", "three", "ember", "speech", "wall", "footprints", "notify", "numbers", "scroll", "snip", "glass", "droplet", "sunrise", "test")}

if __name__ == "__main__":
    args = sys.argv[sys.argv.index("--") + 1:]
    for p in json.load(open(args[0], encoding="utf8")):
        t0 = time.time(); size = p.get("size", [1080, 1920])
        s = stage(size, p.get("rimA", PINK), p.get("rimB", CYAN), p.get("height", 10.0))
        n = round(p["seconds"] * FPS)
        s.frame_start, s.frame_end = 0, n - 1
        PROPS[p["prop"]](empty("root"), n, p)
        d = os.path.join(args[1], p["id"]); os.makedirs(d, exist_ok=True)
        if "--save" in args: bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath(args[args.index("--save") + 1]), copy=True)
        if p.get("still") is not None:
            s.frame_set(p["still"]); s.render.filepath = os.path.join(d, f"{p['still']:04d}.png"); bpy.ops.render.render(write_still=True)
        else:
            s.render.filepath = os.path.join(d, "####.png"); bpy.ops.render.render(animation=True)
        print(f"PROP {p['id']} {n} frames {time.time() - t0:.1f} s", flush=True)
