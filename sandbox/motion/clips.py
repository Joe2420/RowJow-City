"""Small arm gestures: a drawn pose becomes a short clip in which only the arms, the paws and the eyes move (Wan 2.2 5B with the
FastWan LoRA), and each frame is cut out like the stills. A clip that moves too much is not used: the still pose stands in."""
import io, os
import numpy as np
from PIL import Image
from common import comfy_run, comfy_upload, matte, wan
from pictures import cut_out

STAY = ("{gesture} He stays in place facing the camera; the head and the body keep still, only the arms and paws move, slowly and gently, and the eyes blink once. "
        "Locked static camera, plain empty backdrop, the same face, glasses, cap and hoodie in every frame, smooth high quality 3D animated film.")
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


def cut(job, pose, only=None):
    """The clip's frames (or just the first `only`) without their backdrop."""
    d = os.path.join(job, f"clip_{pose}"); names = sorted(f for f in os.listdir(d) if f.endswith(".png"))[:only]
    data = [open(os.path.join(d, f), "rb").read() for f in names]
    up = [comfy_upload(b, f"motion_{pose}_{i}.png") for i, b in enumerate(data)]
    masks = []
    for k in range(0, len(up), 14): masks += comfy_run(matte(up[k:k + 14], 640))
    m = np.stack([np.asarray(Image.open(io.BytesIO(x)).convert("L"), np.float32) for x in masks])
    m[1:-1] = 0.25 * m[:-2] + 0.5 * m[1:-1] + 0.25 * m[2:]  # calms edges that flicker from frame to frame
    return [cut_out(Image.open(io.BytesIO(b)), Image.fromarray(x.astype(np.uint8))) for b, x in zip(data, m)]
