"""Step 3: moving pictures without a video model. The set gets a depth map (Depth Anything V2 Small, Apache-2.0) and a slow
2.5D camera move; 3D props get their glow; cut-outs become light WebP pictures for the editor."""
import glob, os
from concurrent.futures import ThreadPoolExecutor
import numpy as np
import torch
import torch.nn.functional as F
from PIL import Image

DEPTH = os.environ.get("DEPTH_MODEL", r"C:\Users\joep0\AI\depth")
DEV = "cuda" if torch.cuda.is_available() else "cpu"


def depth_maps(files):
    """0 = far, 1 = near, one map per picture."""
    from transformers import AutoImageProcessor, AutoModelForDepthEstimation
    pre, net = AutoImageProcessor.from_pretrained(DEPTH), AutoModelForDepthEstimation.from_pretrained(DEPTH).to(DEV).eval()
    out = {}
    with torch.no_grad():
        for f in files:
            im = Image.open(f).convert("RGB")
            d = net(**pre(images=im, return_tensors="pt").to(DEV)).predicted_depth[None]
            d = F.interpolate(d, size=(im.height, im.width), mode="bicubic")[0, 0]
            lo, hi = torch.quantile(d[::4, ::4], 0.02), torch.quantile(d[::4, ::4], 0.98)
            out[f] = ((d - lo) / (hi - lo)).clamp(0, 1)
    return out


def gauss(x, sigma):
    if sigma <= 0: return x
    r = int(sigma * 3) + 1
    k = torch.exp(-(torch.arange(-r, r + 1, device=x.device, dtype=x.dtype) ** 2) / (2 * sigma ** 2)); k /= k.sum()
    c = x.shape[1]
    x = F.conv2d(F.pad(x, (r, r, 0, 0), mode="replicate"), k.view(1, 1, 1, -1).expand(c, 1, 1, -1), groups=c)
    return F.conv2d(F.pad(x, (0, 0, r, r), mode="replicate"), k.view(1, 1, -1, 1).expand(c, 1, -1, 1), groups=c)


def plate(png, depth, n, out, move, W=1080, H=1920, blur=3.0):
    """One slow camera move through a still. move: {"x": sideways, "y": up and down, "push": into the room}, as shares of the frame."""
    import av
    im = torch.from_numpy(np.asarray(Image.open(png).convert("RGB")).copy()).to(DEV).permute(2, 0, 1)[None].float() / 255
    im = F.interpolate(im, size=(H, W), mode="bicubic", align_corners=False).clamp(0, 1)
    d = F.interpolate(depth[None, None].to(DEV), size=(H, W), mode="bilinear")
    # Near things keep a small margin, so their edges do not smear into what is behind them.
    d = gauss(F.max_pool2d(d, 25, 1, 12), 9.0)
    im = gauss(im, blur)  # a little out of focus: the character is the sharp thing in the picture
    ys, xs = torch.meshgrid(torch.linspace(-1, 1, H, device=DEV), torch.linspace(-1, 1, W, device=DEV), indexing="ij")
    c = av.open(out, "w"); s = c.add_stream("libx264", rate=30); s.width, s.height, s.pix_fmt = W, H, "yuv420p"
    s.options = {"crf": "14", "preset": "veryfast", "tune": "animation"}
    with torch.no_grad():
        for f in range(n):
            u = f / max(1, n - 1); u = u * u * (3 - 2 * u) * 0.5 + u * 0.5
            px, py, push = move.get("x", 0) * (u - 0.5) * 2, move.get("y", 0) * (u - 0.5) * 2, move.get("push", 0.08) * u
            gx, gy = xs * 0.93, ys * 0.93
            for _ in range(3):
                z = F.grid_sample(d, torch.stack([gx, gy], -1)[None], align_corners=False, padding_mode="border")[0, 0]
                k = 0.93 / (1 + push * (0.35 + 1.3 * z))
                gx, gy = xs * k - px * (z - 0.35), ys * k - py * (z - 0.35)
            y = F.grid_sample(im, torch.stack([gx, gy], -1)[None], mode="bilinear", align_corners=False, padding_mode="reflection")[0]
            fr = (y.permute(1, 2, 0).clamp(0, 1) * 255 + torch.rand(H, W, 1, device=DEV)).clamp(0, 255).byte().cpu().numpy()
            for p in s.encode(av.VideoFrame.from_ndarray(fr, format="rgb24")): c.mux(p)
        for p in s.encode(): c.mux(p)
    c.close()


def webp(a, path, q=88):
    Image.fromarray(a, "RGBA").save(path, "WEBP", quality=q, method=1, alpha_quality=95)


def glow_props(src, dst, strength=0.85):
    """Adds a soft bloom around the bright parts of a rendered prop and saves small see-through pictures."""
    os.makedirs(dst, exist_ok=True)
    pool = ThreadPoolExecutor(12)
    files = sorted(glob.glob(os.path.join(src, "*.png")))
    load = lambda f: np.asarray(Image.open(f).convert("RGBA")).copy()
    for f, raw in zip(files, pool.map(load, files)):
        x = torch.from_numpy(raw).to(DEV).permute(2, 0, 1)[None].float() / 255
        rgb, a = x[:, :3], x[:, 3:]
        pre = rgb * a
        lum, sat = pre.amax(1, keepdim=True), pre.amax(1, keepdim=True) - pre.amin(1, keepdim=True)
        hot = pre * ((lum - 0.62) / 0.38).clamp(0, 1) * (0.35 + sat).clamp(0, 1)
        small = F.interpolate(hot, scale_factor=0.25, mode="area")
        g = sum(gauss(small, s) * w for s, w in ((3, 0.5), (9, 0.6), (22, 0.7)))
        g = F.interpolate(g, size=x.shape[2:], mode="bilinear").clamp(0, 1) * strength
        ga = g.amax(1, keepdim=True)
        col, al = pre + g * (1 - pre), a + ga * (1 - a)
        y = torch.cat([(col / al.clamp(min=1e-4)).clamp(0, 1), al], 1)[0].permute(1, 2, 0)
        pool.submit(webp, (y * 255).round().byte().cpu().numpy(), os.path.join(dst, os.path.basename(f).replace(".png", ".webp")))
    pool.shutdown()
    return len(files)
