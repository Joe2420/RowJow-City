"""One robot test shot in ComfyUI: Wan 2.2 VACE-Fun A14B (Apache-2.0), a depth guide film and one reference picture.

python run.py --comfy http://127.0.0.1:8188 --depth <folder of frames> --ref <picture> --out robot_test
Uploads the inputs over ComfyUI's own API, queues one job and waits for it.
"""
import argparse, glob, io, json, os, time, urllib.request, uuid

p = argparse.ArgumentParser()
p.add_argument("--comfy", default="http://127.0.0.1:8188")
p.add_argument("--depth", required=True)
p.add_argument("--ref", required=True)
p.add_argument("--out", default="robot_test")
p.add_argument("--clip", default="umt5_xxl_fp8_e4m3fn_scaled.safetensors")
p.add_argument("--vae", default="wan_2.1_vae.safetensors")
p.add_argument("--high", default="wan2.2_fun_vace_high_noise_14B_fp8_scaled.safetensors")
p.add_argument("--low", default="wan2.2_fun_vace_low_noise_14B_fp8_scaled.safetensors")
p.add_argument("--width", type=int, default=480)
p.add_argument("--height", type=int, default=832)
p.add_argument("--strength", type=float, default=0.85, help="how closely the first steps follow the guide")
p.add_argument("--strength-low", type=float, default=0.5, help="the same for the detail steps")
p.add_argument("--steps", type=int, default=6, help="half on the high model, half on the low")
p.add_argument("--seed", type=int, default=11)
p.add_argument("--first", help="finished picture for the first frame (optional)")
p.add_argument("--last", help="finished picture for the last frame (optional)")
p.add_argument("--dump", help="also save the workflow in ComfyUI's API format here")
a = p.parse_args()
PROMPT = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "prompt.txt"), encoding="utf-8").read().strip()


def upload(path, name):
    b = uuid.uuid4().hex
    body = io.BytesIO()
    body.write(f'--{b}\r\nContent-Disposition: form-data; name="overwrite"\r\n\r\ntrue\r\n'.encode())
    body.write(f'--{b}\r\nContent-Disposition: form-data; name="image"; filename="{name}"\r\nContent-Type: image/png\r\n\r\n'.encode())
    body.write(open(path, "rb").read())
    body.write(f"\r\n--{b}--\r\n".encode())
    r = urllib.request.Request(a.comfy + "/upload/image", body.getvalue(), {"Content-Type": f"multipart/form-data; boundary={b}"})
    return json.load(urllib.request.urlopen(r))["name"]


frames = sorted(glob.glob(os.path.join(a.depth, "*.png")))
assert len(frames) % 4 == 1, f"need 4k+1 frames, got {len(frames)}"
n = lambda c, **i: {"class_type": c, "inputs": i}
g = {
    "clip": n("CLIPLoader", clip_name=a.clip, type="wan", device="default"),
    "pos": n("CLIPTextEncode", clip=["clip", 0], text=PROMPT),
    "neg": n("CLIPTextEncode", clip=["clip", 0], text=""),
    "vae": n("VAELoader", vae_name=a.vae),
    "ref": n("LoadImage", image=upload(a.ref, "robot_ref.png")),
    "refs": n("ImageScale", image=["ref", 0], upscale_method="lanczos", width=a.width, height=a.height, crop="center"),
}
last = None
for i, f in enumerate(frames):
    g[f"d{i}"] = n("LoadImage", image=upload(f, f"robot_depth_{i:03d}.png"))
    if last is None:
        last = [f"d{i}", 0]
    else:
        g[f"b{i}"] = n("ImageBatch", image1=last, image2=[f"d{i}", 0])
        last = [f"b{i}", 0]
# Pinned pictures replace their depth frame, and the mask tells the model to keep them (0) and film the rest (1).
if a.first or a.last:
    def black_white(key, white, count):
        g[key] = n("EmptyImage", width=a.width, height=a.height, batch_size=count, color=0xFFFFFF if white else 0)
    parts, masks = [], []
    middle = len(frames) - bool(a.first) - bool(a.last)
    for key, path in (("first", a.first), ("last", a.last)):
        if path:
            g[key + "_in"] = n("LoadImage", image=upload(path, f"robot_{key}.png"))
            g[key] = n("ImageScale", image=[key + "_in", 0], upscale_method="lanczos", width=a.width, height=a.height, crop="center")
            black_white("m_" + key, False, 1)
    g["mid"] = n("ImageFromBatch", image=last, batch_index=int(bool(a.first)), length=middle)
    black_white("m_mid", True, middle)
    for key in (["first"] if a.first else []) + ["mid"] + (["last"] if a.last else []):
        parts.append([key, 0])
        masks.append(["m_" + key, 0])
    for name, chain in (("pin", parts), ("pinm", masks)):
        cur = chain[0]
        for i, x in enumerate(chain[1:]):
            g[f"{name}{i}"] = n("ImageBatch", image1=cur, image2=x)
            cur = [f"{name}{i}", 0]
        if name == "pin":
            last = cur
        else:
            g["mask"] = n("ImageToMask", image=cur, channel="red")
g["vace"] = n("WanVaceToVideo", positive=["pos", 0], negative=["neg", 0], vae=["vae", 0], width=a.width, height=a.height,
              length=len(frames), batch_size=1, strength=a.strength, control_video=last, reference_image=["refs", 0])
if "mask" in g:
    g["vace"]["inputs"]["control_masks"] = ["mask", 0]
g["vacel"] = {"class_type": "WanVaceToVideo", "inputs": {**g["vace"]["inputs"], "strength": a.strength_low}}
half = a.steps // 2
for k, unet, lora in (("h", a.high, "wan22_seko2_high.safetensors"), ("l", a.low, "wan22_seko2_low.safetensors")):
    g[k + "0"] = n("UnetLoaderGGUF", unet_name=unet) if unet.endswith(".gguf") else n("UNETLoader", unet_name=unet, weight_dtype="default")
    g[k + "1"] = n("LoraLoaderModelOnly", model=[k + "0", 0], lora_name=lora, strength_model=1.0)
    g[k + "2"] = n("ModelSamplingSD3", model=[k + "1", 0], shift=5.0)
s = dict(noise_seed=a.seed, steps=a.steps, cfg=1.0, sampler_name="euler", scheduler="simple")
g["ks1"] = n("KSamplerAdvanced", model=["h2", 0], add_noise="enable", positive=["vace", 0], negative=["vace", 1], latent_image=["vace", 2], start_at_step=0, end_at_step=half, return_with_leftover_noise="enable", **s)
g["ks2"] = n("KSamplerAdvanced", model=["l2", 0], add_noise="disable", positive=["vacel", 0], negative=["vacel", 1], latent_image=["ks1", 0], start_at_step=half, end_at_step=10000, return_with_leftover_noise="disable", **s)
g["trim"] = n("TrimVideoLatent", samples=["ks2", 0], trim_amount=["vace", 3])
g["dec"] = n("VAEDecodeTiled", samples=["trim", 0], vae=["vae", 0], tile_size=256, overlap=64, temporal_size=64, temporal_overlap=8)
g["vid"] = n("CreateVideo", images=["dec", 0], fps=16.0)
g["save"] = n("SaveVideo", video=["vid", 0], filename_prefix=a.out, **{"format": "mp4", "format.codec": "h264"})

if a.dump:
    json.dump(g, open(a.dump, "w"), indent=1)
t = time.time()
try:
    r = urllib.request.urlopen(urllib.request.Request(a.comfy + "/prompt", json.dumps({"prompt": g}).encode(), {"Content-Type": "application/json"}))
except urllib.error.HTTPError as e:
    raise SystemExit(e.read().decode())
pid = json.load(r)["prompt_id"]
print("queued", pid, flush=True)
while True:
    h = json.load(urllib.request.urlopen(f"{a.comfy}/history/{pid}"))
    if pid in h:
        break
    time.sleep(5)
print(h[pid]["status"]["status_str"], round(time.time() - t), "s", json.dumps(h[pid]["outputs"]))
if h[pid]["status"]["status_str"] != "success":
    print(json.dumps(h[pid]["status"]["messages"])[-3000:])
