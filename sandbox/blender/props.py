"""
The studio's 3D props, built and animated in code and rendered by Blender's EEVEE with a see-through background.
  blender -b -P sandbox/blender/props.py -- spec.json out_dir [--save scene.blend]
spec.json: [{"id": "coins1", "prop": "coins", "seconds": 1.5, "size": [1080, 1920], ...the prop's own settings}]
Each prop becomes out_dir/<id>/0000.png and so on, 30 pictures a second.
Props: phone, coins, clock, word, counter, tiles, reels, charge, switch, icon, note, pile, boulder, shatter, stopwatch, checks, sparks, tabs, notepad, and test (phone, coins and clock together).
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
    """A 3D word whose letters pop up one after another, then sway."""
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
    """One thick 3D sign that jumps in on a word: arrow (points right and knocks), infinity, next, ticket, save (a floppy disk)."""
    g = empty("icon", root); k = p["icon"]; m = mat("face", p.get("color", GOLD), 0.1, 0.25, 0.75, coat=1); back = mat("back", p.get("color2", PURPLE), 0.2, 0.3, 0.7)
    def solid(name, shapes, at=(0, 0)):
        plate(name, shapes, 0.55, 0.12, m, g).location = (at[0], 0, at[1]); b = plate(name + "b", shapes, 0.5, 0.2, back, g); b.location = (at[0], 0.42, at[1])
    if k == "arrow": solid("arrow", [[(-1.7, 0.42), (0.1, 0.42), (0.1, 1.15), (1.7, 0), (0.1, -1.15), (0.1, -0.42), (-1.7, -0.42)]])
    if k == "next":
        for x in (-1.25, 0.35): solid("tri", [[(-0.75, 1.2), (0.85, 0), (-0.75, -1.2)]], (x, 0))
        solid("bar", [outline(0.42, 2.4, 0.12)], (1.65, 0))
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


def pad(parent, n, opens, written=()):
    """A spiral notepad. Its cover flips up and over at `opens` seconds; a line of writing appears at every moment in `written`."""
    g = empty("pad", parent); w, h = 3.7, 4.5; plate("back", [outline(w, h, 0.2)], 0.22, 0.06, mat("back", "#7a4a24", 0, 0.6), g).location.y = 0.16; plate("paper", [outline(w - 0.16, h - 0.16, 0.14)], 0.16, 0.03, mat("paper", "#fff8e6", 0, 0.6, 0.18), g)
    rule, ring, ink = mat("rule", "#a9c4ea", 0, 0.6), mat("ring", "#d9deea", 0.9, 0.25), mat("pen", "#2b2350", 0, 0.5)
    for k in range(6): plate("r", [outline(w - 0.6, 0.045, 0.02)], 0.03, 0.005, rule, g).location = (0, -0.1, 1.2 - 0.58 * k)
    top = empty("hinge", g); top.location = (0, -0.12, h / 2 - 0.12); plate("cover", [outline(w, h, 0.2)], 0.12, 0.04, mat("cover", "#ff8a3c", 0, 0.45, 0.25, coat=1), top).location = (0, -0.05, -h / 2 + 0.12); t = text("TABS", 1.15, 0.06, 0.012, mat("name", "#fff8e6", 0, 0.5, 0.2), parent=top); t.location = (0, -0.16, -h / 2 + 0.4)
    for k in range(9): bpy.ops.mesh.primitive_torus_add(major_radius=0.2, minor_radius=0.045, major_segments=20, minor_segments=8); o = bpy.context.object; o.parent = g; o.data.materials.append(ring); o.location = (-w / 2 + 0.35 + k * (w - 0.7) / 8, 0, h / 2 - 0.02); o.rotation_euler = (0, math.radians(90), 0)
    for f in range(n + 1): u = min(1, max(0, (f / FPS - opens) / 0.3)); key(top, f, rot=(-178 * u * u * (3 - 2 * u), 0, 0)); 
    for k, s0 in enumerate(written):
        q = w - 0.9 - 0.45 * (k % 3); o = plate("ink", [outline(q, 0.17, 0.08)], 0.05, 0.01, ink, g)
        for f in range(n + 1): u = min(1, max(0, (f / FPS - s0) / 0.12)); o.location = (-(w - 0.9) / 2 + q * u / 2, -0.13, 1.35 - 0.58 * k); o.scale = (max(0.001, u), 1, 1); o.keyframe_insert("location", frame=f); o.keyframe_insert("scale", frame=f)
    return g


def notepad(root, n, p):
    """A notepad that jumps in closed and flips open at `at` seconds."""
    g = empty("np", root); pad(g, n, p.get("at", 0.5))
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


def test(root, n, p):
    a, b, c = empty("a", root), empty("b", root), empty("c", root)
    phone(a, n, {"side": 1}); a.location, a.scale = (0.9, 0, -1.2), (0.8,) * 3
    clock(b, n, {}); b.location, b.scale = (-1.0, -1.5, 2.7), (0.62,) * 3
    coins(c, n, {})


PROPS = {k: globals()[k] for k in ("phone", "coins", "clock", "word", "counter", "tiles", "reels", "charge", "switch", "icon", "note", "pile", "boulder", "shatter", "stopwatch", "checks", "sparks", "tabs", "notepad", "test")}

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
