"""In-between frames for the moving shots (Practical-RIFE v4.26, MIT; joe 28 Dec: "not bad at all").

Wan draws 24 frames a second, and a quick move judders on a phone. RIFE draws a frame between each pair, so a shot
plays at 48. The kit (smooth.py, train_log/ with the weights, model/) lives outside the repository, at RIFE_KIT
(default sandbox/motion/rife-kit, weights fetched once with rife-kit/get_weights.py); without them the shots stay as they are. SMOOTH_FRAMES=1 switches it off.
"""
import os, sys

KIT = os.environ.get("RIFE_KIT", os.path.join(os.path.dirname(os.path.abspath(__file__)), "rife-kit"))
TIMES = int(os.environ.get("SMOOTH_FRAMES", 2))
_model = None


def ready():
    return TIMES > 1 and os.path.exists(os.path.join(KIT, "train_log", "flownet.pkl"))


def _load():
    global _model
    if _model is None:
        import torch
        torch.set_grad_enabled(False)
        if KIT not in sys.path: sys.path.insert(0, KIT)
        from train_log.RIFE_HDv3 import Model
        m = Model(); m.load_model(os.path.join(KIT, "train_log"), -1); m.eval(); m.device(); _model = m
    return _model


def between(frames, times=None, model=None):
    """frames: uint8 arrays (h, w, 3). Returns them with times-1 drawn frames between each pair (n -> (n-1)*times+1)."""
    times = times or TIMES
    if times <= 1 or len(frames) < 2: return list(frames)
    import numpy as np, torch
    from torch.nn import functional as F
    m = model or _load(); h, w = frames[0].shape[:2]; ph, pw = ((h - 1) // 128 + 1) * 128, ((w - 1) // 128 + 1) * 128
    dev = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    t = lambda f: F.pad(torch.from_numpy(np.array(f)).permute(2, 0, 1)[None].to(dev).float() / 255.0, (0, pw - w, 0, ph - h))
    out = []
    for i in range(len(frames) - 1):
        a, b = t(frames[i]), t(frames[i + 1]); out.append(frames[i])
        for k in range(1, times):
            mid = m.inference(a, b, k / times, 0.5)
            out.append((mid[0, :, :h, :w].clamp(0, 1) * 255).round().byte().permute(1, 2, 0).cpu().numpy())
    out.append(frames[-1])
    return out


def retime(frames, src, dst, model=None):
    """The clip at dst frames a second instead of src, each new frame drawn at its own moment between the two around it
    (24 -> 30: a film at 30 showing a 48 clip skips frames unevenly, 28 Dec test). Same length in seconds."""
    if dst <= src or len(frames) < 2: return list(frames)
    import numpy as np, torch
    from torch.nn import functional as F
    m = model or _load(); h, w = frames[0].shape[:2]; ph, pw = ((h - 1) // 128 + 1) * 128, ((w - 1) // 128 + 1) * 128
    dev = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    t = lambda f: F.pad(torch.from_numpy(np.array(f)).permute(2, 0, 1)[None].to(dev).float() / 255.0, (0, pw - w, 0, ph - h))
    out, n = [], int((len(frames) - 1) * dst / src + 0.5) + 1
    for j in range(n):
        p = min(j * src / dst, len(frames) - 1); i = int(p); k = p - i
        if k < 1e-3 or i + 1 >= len(frames): out.append(frames[i]); continue
        mid = m.inference(t(frames[i]), t(frames[i + 1]), k, 0.5)
        out.append((mid[0, :, :h, :w].clamp(0, 1) * 255).round().byte().permute(1, 2, 0).cpu().numpy())
    return out


def free():
    global _model
    if _model is not None:
        _model = None
        try:
            import torch; torch.cuda.empty_cache()
        except Exception: pass
