"""Small arm gestures: a drawn pose becomes a short clip in which only the arms, the paws and the eyes move (Wan 2.2 5B with the
FastWan LoRA), and each frame is cut out like the stills. A clip that moves too much is not used: the still pose stands in."""
import io, os
import numpy as np
from PIL import Image
from common import comfy_run, comfy_upload, matte, wan
from pictures import cut_out, whole

STAY = ("{gesture} He stays in place facing the camera; the head and the body keep still, only the arms and hands move, slowly and gently, and the eyes blink once. "
        "Locked static camera, plain empty backdrop, the same face and clothes in every frame, smooth high quality 3D animated film.")
W, H, FRAMES, CLIP_FPS = 576, 832, 33, 24


def drift(frames):
    """How far the head moves (share of the picture's width) and how much the colours shift, from the first frame."""
    small = [np.asarray(f.convert("RGB").resize((176, 256)), np.float32) for f in frames]
    a = small[0][40:135]
    worst = 0
    for b in small[4::6]:
        best = min(((np.abs(np.roll(b[40:135], (dy, dx), (0, 1))[14:-14, 20:-20] - a[14:-14, 20:-20]).mean(), max(abs(dx), abs(dy))) for dx in range(-14, 15, 2) for dy in range(-10, 11, 2)))
        worst = max(worst, best[1] / 176)
    return worst, max(abs(b.mean() - small[0].mean()) for b in small)


def clip(job, pose, gesture, seed, steps=4):
    src = Image.open(os.path.join(job, f"pose_{pose}.png")).convert("RGB").resize((W, H), Image.LANCZOS)
    buf = io.BytesIO(); src.save(buf, "PNG")
    raw = comfy_run(wan(comfy_upload(buf.getvalue(), f"motion_{pose}.png"), STAY.format(gesture=gesture), W, H, FRAMES, seed, steps))
    first = np.asarray(src, np.float32); m0, s0 = first.mean((0, 1)), first.std((0, 1))
    d = os.path.join(job, f"clip_{pose}"); os.makedirs(d, exist_ok=True); out = []
    for i, b in enumerate(raw):  # the few-step model adds contrast after the first frame: bring every frame back to the drawn colours
        x = np.asarray(Image.open(io.BytesIO(b)).convert("RGB"), np.float32)
        x = (x - x.mean((0, 1))) * (s0 / x.std((0, 1))) + m0
        out.append(Image.fromarray(np.clip(x, 0, 255).astype(np.uint8))); out[-1].save(os.path.join(d, f"{i:04d}.png"), compress_level=1)
    return out


def nudge(job, pose, moves, n=22):
    """A gesture without a video model: round areas of the still (a paw, a book) lift and turn as one solid piece and the cloth around them
    gives way softly. The hand itself cannot change shape, so a thumbs up stays a thumbs up. moves: [{"x", "y", "r", "dx", "dy", "turn"}],
    shares of the picture's width (y: of its height), turn in degrees. The editor plays it forwards and back."""
    import torch
    import torch.nn.functional as F
    im = np.asarray(Image.open(os.path.join(job, f"cut_{pose}.png")).convert("RGBA"), np.float32) / 255
    im[..., :3] *= im[..., 3:]; h, w = im.shape[:2]; t = torch.from_numpy(im).permute(2, 0, 1)[None]
    ys, xs = torch.meshgrid(torch.arange(h, dtype=torch.float32), torch.arange(w, dtype=torch.float32), indexing="ij"); out = []
    for i in range(n):
        u = i / (n - 1); u = u * u * (3 - 2 * u); gx, gy = xs.clone(), ys.clone()
        for m in moves:
            cx, cy, r = m["x"] * w, m["y"] * h, m["r"] * w; d = torch.hypot(xs - cx, ys - cy) / r
            k = ((2.0 - d) / 1.0).clamp(0, 1); k = k * k * (3 - 2 * k); a = np.radians(m.get("turn", 0)) * u * k
            rx, ry = xs - cx, ys - cy
            gx += (rx * torch.cos(a) + ry * torch.sin(a) - rx) - m.get("dx", 0) * w * u * k; gy += (-rx * torch.sin(a) + ry * torch.cos(a) - ry) - m.get("dy", 0) * w * u * k
        y = F.grid_sample(t, torch.stack([(gx + 0.5) / w * 2 - 1, (gy + 0.5) / h * 2 - 1], -1)[None], mode="bicubic", align_corners=False, padding_mode="border")[0].permute(1, 2, 0).clamp(0, 1).numpy()
        y[..., :3] /= np.maximum(y[..., 3:], 1e-4); out.append(Image.fromarray((np.clip(y, 0, 1) * 255).round().astype(np.uint8), "RGBA"))
    return out


VISION = os.environ.get("VISION_MODEL", "qwen3-vl:4b")  # Apache-2.0 (qwen2.5vl:3b is research, non-commercial only: 25 Dec)
PAW = """This is a cartoon character on a plain background. Where is the hand or paw that is doing something (raised, pointing, holding or waving)?
Answer as JSON: {"x": 0.0, "y": 0.0, "size": 0.0} with x and y the middle of that hand as shares of the picture's width and height (0 to 1),
and size its width as a share of the picture's width. If no hand is raised, give the hand that is easiest to see."""


def find_paw(job, pose, ask=None):
    """The moving part for a nudge when no person placed one: the local vision model finds the hand; a typical place when it cannot."""
    import base64, json as js, urllib.request
    def vision(img):
        body = js.dumps({"model": VISION, "prompt": PAW, "images": [img], "stream": False, "format": "json", "keep_alive": 0, **({"think": False} if "qwen3" in VISION else {}), "options": {"temperature": 0}}).encode()
        req = urllib.request.Request(os.environ.get("OLLAMA_URL", "http://127.0.0.1:11434") + "/api/generate", data=body, headers={"content-type": "application/json"})
        with urllib.request.urlopen(req, timeout=180) as r: return js.loads(js.loads(r.read())["response"])
    try:
        im = Image.open(os.path.join(job, f"cut_{pose}.png")).convert("RGBA"); bg = Image.new("RGB", im.size, (235, 235, 235)); bg.paste(im, (0, 0), im); buf = io.BytesIO(); bg.convert("RGB").resize((416, round(416 * im.height / im.width))).save(buf, "JPEG", quality=88)
        a = (ask or vision)(base64.b64encode(buf.getvalue()).decode())
        x, y, size = float(a["x"]), float(a["y"]), float(a.get("size", 0.15))
        if (x > 1.5 or y > 1.5) and "2.5" not in VISION: x, y, size = x / 1000, y / 1000, size / 1000 if size > 1.5 else size  # Qwen3-VL's own 0-1000 scale
        elif x > 1.5 or y > 1.5: x, y = x / 416, y / round(416 * im.height / im.width)  # pixels instead of shares
        if not (0.05 < x < 0.95 and 0.25 < y < 0.95): raise ValueError(f"off the body: {x:.2f}, {y:.2f}")
        found = True
    except Exception as e:
        print(f"  {pose}: the hand was not found ({str(e)[:60]}), a typical place is used", flush=True); x, y, size, found = 0.3, 0.66, 0.15, False
    r = min(0.22, max(0.11, size))
    return [{"x": round(x, 3), "y": round(y, 3), "r": round(r, 3), "dx": 0, "dy": -0.02 if y > 0.55 else -0.012, "turn": 5 if x < 0.5 else -5}], found


def faces(job, plan):
    """Where the face is in every pose, as shares of the picture [left, top, right, bottom]: the face marked in one pose of the plan
    ("face": {"pose", "box"}) is looked for in the others, at a few sizes."""
    from scipy.signal import fftconvolve
    W = 208; ref = plan["face"]; l, t, r, b = ref["box"]; out = {}
    def grey(p):
        im = Image.open(os.path.join(job, f"cut_{p}.png")); bg = Image.new("RGB", im.size, (90, 40, 110)); bg.paste(im, (0, 0), im); return bg.convert("L").resize((W, round(W * im.height / im.width)), Image.LANCZOS)
    base = grey(ref["pose"]); H = base.height; patch = base.crop((round(l * W), round(t * H), round(r * W), round(b * H)))
    for p in plan["poses"]:
        g = np.asarray(grey(p["id"]), np.float32); g = g - g.mean(); best = (-2,)
        for s, tilt in ((s, a) for s in (0.85, 0.92, 1, 1.08, 1.16) for a in (0, -9, 9)):
            q = np.asarray(patch.resize((round(patch.width * s), round(patch.height * s)), Image.LANCZOS).rotate(tilt, Image.BICUBIC, fillcolor=int(np.asarray(patch).mean())), np.float32); q = q - q.mean(); one = np.ones_like(q)
            c = fftconvolve(g, q[::-1, ::-1], "valid"); v = fftconvolve(g * g, one, "valid") - fftconvolve(g, one, "valid") ** 2 / q.size
            c = c / np.sqrt(np.maximum(v, 1e-3) * (q * q).sum()); c = c[:max(1, int(H * 0.67) - q.shape[0])]; y, x = np.unravel_index(np.argmax(c), c.shape)
            if c[y, x] > best[0]: best = (float(c[y, x]), [x / W, y / H, (x + q.shape[1]) / W, (y + q.shape[0]) / H])
        if best[0] < 0.4: print(f"  the face in {p['id']} is only a guess ({best[0]:.2f}): look at it", flush=True)
        out[p["id"]] = [round(float(v), 4) for v in best[1]] + [round(best[0], 2)]
    return out


def cut(job, pose, only=None, keep=False):
    """The clip's frames (or just the first `only`) without their backdrop."""
    d = os.path.join(job, f"clip_{pose}"); names = sorted(f for f in os.listdir(d) if f.endswith(".png"))[:only]
    data = [open(os.path.join(d, f), "rb").read() for f in names]
    if keep: return [whole(Image.open(io.BytesIO(b))) for b in data]
    up = [comfy_upload(b, f"motion_{pose}_{i}.png") for i, b in enumerate(data)]
    masks = []
    for k in range(0, len(up), 14): masks += comfy_run(matte(up[k:k + 14], 640))
    m = np.stack([np.asarray(Image.open(io.BytesIO(x)).convert("L"), np.float32) for x in masks])
    m[1:-1] = 0.25 * m[:-2] + 0.5 * m[1:-1] + 0.25 * m[2:]  # calms edges that flicker from frame to frame
    return [cut_out(Image.open(io.BytesIO(b)), Image.fromarray(x.astype(np.uint8))) for b, x in zip(data, m)]
