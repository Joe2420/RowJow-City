"""Recipe B in ComfyUI: film the frames between a finished first and last picture.

python run_fl.py shots.json 02:40 [--comfy http://127.0.0.1:8188] [--out out]
shots.json: [{"name": "S07a", "first": "a.png", "last": "b.png", "prompt": "...", "frames": 29, "seed": 11}, ...]
Optional: "depth": folder with one PNG per frame (the 3D guide film; the movement follows it), "ref": picture that
sets the look, "strength" and "strength_low" (how closely the depth is followed, default 0.85 and 0.5),
"lora_high" (strength, default 1.0). With "depth", first and last are optional; if given, they must match its pose.
Picture paths are relative to shots.json. One shot at a time, in order. A shot whose mp4 is already in --out is skipped.
Stops at the given local time: no shot starts that would not fit, and a shot still running then is interrupted.
Each shot gives out/<name>.mp4 (16 fps) and lossless frames in out/<name>/. Models are unloaded at the end.
"""
import argparse, datetime as dt, io, json, os, sys, time, urllib.error, urllib.parse, urllib.request, uuid

p = argparse.ArgumentParser()
p.add_argument("shots")
p.add_argument("until", help="local time, HH:MM")
p.add_argument("--comfy", default="http://127.0.0.1:8188")
p.add_argument("--out", default="out")
p.add_argument("--clip", default="umt5_xxl_fp8_e4m3fn_scaled.safetensors")
p.add_argument("--vae", default="wan_2.1_vae.safetensors")
p.add_argument("--high", default="wan2.2_fun_vace_high_noise_14B_fp8_scaled.safetensors")
p.add_argument("--low", default="wan2.2_fun_vace_low_noise_14B_fp8_scaled.safetensors")
p.add_argument("--lora-high", default="wan22_seko2_high.safetensors")
p.add_argument("--lora-low", default="wan22_seko2_low.safetensors")
p.add_argument("--width", type=int, default=480)
p.add_argument("--height", type=int, default=832)
a = p.parse_args()

HIGH = "1.0, 0.9375, 0.8333"
LOW = "0.8333, 0.714, 0.556, 0.333, 0.0"
now = dt.datetime.now()
h, m = map(int, a.until.split(":"))
END = now.replace(hour=h, minute=m, second=0, microsecond=0)
if END <= now:
    END += dt.timedelta(days=1)


def say(*x):
    print(dt.datetime.now().strftime("%H:%M:%S"), *x, flush=True)


def api(path, body=None):
    data = None if body is None else json.dumps(body).encode()
    r = urllib.request.Request(a.comfy + path, data, {"Content-Type": "application/json"} if data else {})
    try:
        raw = urllib.request.urlopen(r, timeout=60).read()
    except urllib.error.HTTPError as e:
        raise RuntimeError(f"{path}: {e.read().decode(errors='replace')[:3000]}")
    return json.loads(raw) if raw.strip() else {}


def upload(path, name):
    b = uuid.uuid4().hex
    body = io.BytesIO()
    body.write(f'--{b}\r\nContent-Disposition: form-data; name="overwrite"\r\n\r\ntrue\r\n'.encode())
    body.write(f'--{b}\r\nContent-Disposition: form-data; name="image"; filename="{name}"\r\nContent-Type: application/octet-stream\r\n\r\n'.encode())
    with open(path, "rb") as f:
        body.write(f.read())
    body.write(f"\r\n--{b}--\r\n".encode())
    r = urllib.request.Request(a.comfy + "/upload/image", body.getvalue(), {"Content-Type": f"multipart/form-data; boundary={b}"})
    return json.load(urllib.request.urlopen(r, timeout=60))["name"]


def workflow(s, up):
    w, hgt, f = s.get("width", a.width), s.get("height", a.height), s.get("frames", 29)
    n = lambda c, **i: {"class_type": c, "inputs": i}
    empty = lambda count, color: n("EmptyImage", width=w, height=hgt, batch_size=count, color=color)
    fit = lambda src: n("ImageScale", image=[src, 0], upscale_method="lanczos", width=w, height=hgt, crop="center")
    g = {
        "clip": n("CLIPLoader", clip_name=a.clip, type="wan", device="default"),
        "pos": n("CLIPTextEncode", clip=["clip", 0], text=s["prompt"]),
        "neg": n("CLIPTextEncode", clip=["clip", 0], text=""),
        "vae": n("VAELoader", vae_name=a.vae),
        "euler": n("KSamplerSelect", sampler_name="euler"),
        "noise": n("RandomNoise", noise_seed=s.get("seed", 11)),
        "quiet": n("DisableNoise"),
    }
    # One row per frame span: the picture or guide, and its mask. Mask 0 (black) keeps the picture, 1 (white) films it.
    def chain(name, parts):
        cur = parts[0]
        for i, x in enumerate(parts[1:]):
            g[f"{name}{i}"] = n("ImageBatch", image1=cur, image2=x)
            cur = [f"{name}{i}", 0]
        return cur

    for k in ("first", "last", "ref"):
        if k in up:
            g[k + "_in"] = n("LoadImage", image=up[k])
            g[k] = fit(k + "_in")
    start, end = int("first" in up), f - int("last" in up)
    if "depth" in up:
        for i in range(start, end):
            g[f"d{i}"] = n("LoadImage", image=up["depth"][i])
        middle = [[f"d{i}", 0] for i in range(start, end)]
    else:
        g["grey"] = empty(end - start, 0x7F7F7F)
        middle = [["grey", 0]]
    g["white"], g["black"] = empty(end - start, 0xFFFFFF), empty(1, 0)
    head, tail = [["first", 0]] * start, [["last", 0]] * (f - end)
    video = chain("v", head + middle + tail)
    mask = chain("k", [["black", 0]] * len(head) + [["white", 0]] + [["black", 0]] * len(tail))
    g["mask"] = n("ImageToMask", image=mask, channel="red")
    strong = {"h": s.get("strength", 0.85 if "depth" in up else 1.0), "l": s.get("strength_low", 0.5 if "depth" in up else 1.0)}
    for k in "hl":
        g[k + "_vace"] = n("WanVaceToVideo", positive=["pos", 0], negative=["neg", 0], vae=["vae", 0], width=w, height=hgt,
                           length=f, batch_size=1, strength=strong[k], control_video=video, control_masks=["mask", 0])
        if "ref" in up:
            g[k + "_vace"]["inputs"]["reference_image"] = ["ref", 0]
    for k, unet, lora, sig, noise, latent in (
        ("h", a.high, a.lora_high, HIGH, "noise", ["h_vace", 2]),
        ("l", a.low, a.lora_low, LOW, "quiet", ["h_run", 0]),
    ):
        g[k + "_unet"] = n("UNETLoader", unet_name=unet, weight_dtype="default")
        g[k + "_lora"] = n("LoraLoaderModelOnly", model=[k + "_unet", 0], lora_name=lora, strength_model=s.get("lora_high", 1.0) if k == "h" else 1.0)
        g[k + "_shift"] = n("ModelSamplingSD3", model=[k + "_lora", 0], shift=5.0)
        g[k + "_sig"] = n("ManualSigmas", sigmas=sig)
        g[k + "_guide"] = n("BasicGuider", model=[k + "_shift", 0], conditioning=[k + "_vace", 0])
        g[k + "_run"] = n("SamplerCustomAdvanced", noise=[noise, 0], guider=[k + "_guide", 0], sampler=["euler", 0],
                          sigmas=[k + "_sig", 0], latent_image=latent)
    g["trim"] = n("TrimVideoLatent", samples=["l_run", 0], trim_amount=["l_vace", 3])
    g["dec"] = n("VAEDecodeTiled", samples=["trim", 0], vae=["vae", 0], tile_size=256, overlap=64, temporal_size=64, temporal_overlap=8)
    g["vid"] = n("CreateVideo", images=["dec", 0], fps=16.0)
    g["save"] = n("SaveVideo", video=["vid", 0], filename_prefix=f"robotfight/{s['name']}", **{"format": "mp4", "format.codec": "h264"})
    g["frames"] = n("SaveImage", images=["dec", 0], filename_prefix=f"robotfight/{s['name']}_frames/f")
    return g


def fetch(item, path):
    q = urllib.parse.urlencode({k: item.get(k, "") for k in ("filename", "subfolder", "type")})
    data = urllib.request.urlopen(f"{a.comfy}/view?{q}", timeout=300).read()
    with open(path + ".part", "wb") as f:
        f.write(data)
    os.replace(path + ".part", path)


def stop(pid):
    q = api("/queue")
    if any(x[1] == pid for x in q.get("queue_running", [])):
        api("/interrupt", {"prompt_id": pid})
    api("/queue", {"delete": [pid]})


def guide(s, base):
    """The depth frames of a shot, spread evenly over its length if their number differs."""
    d = os.path.join(base, s["depth"])
    files = sorted(os.path.join(d, x) for x in os.listdir(d) if x.lower().endswith(".png"))
    f = s.get("frames", 29)
    return [files[round(i * (len(files) - 1) / (f - 1))] for i in range(f)]


def film(s, base):
    up = {k: upload(os.path.join(base, s[k]), f"rf_{s['name']}_{k}.png") for k in ("first", "last", "ref") if s.get(k)}
    if s.get("depth"):
        up["depth"] = [upload(x, f"rf_{s['name']}_d{i:03d}.png") for i, x in enumerate(guide(s, base))]
    t = time.time()
    pid = api("/prompt", {"prompt": workflow(s, up)})["prompt_id"]
    say(s["name"], "started", pid)
    try:
        while True:
            done = api(f"/history/{pid}").get(pid)
            if done:
                break
            if dt.datetime.now() >= END:
                say(s["name"], "interrupted at the time limit")
                stop(pid)
                return None
            time.sleep(5)
    except KeyboardInterrupt:
        stop(pid)
        raise
    if done["status"]["status_str"] != "success":
        raise RuntimeError(json.dumps(done["status"]["messages"])[-3000:])
    folder = os.path.join(a.out, s["name"])
    os.makedirs(folder, exist_ok=True)
    for i, item in enumerate(done["outputs"]["frames"]["images"]):
        fetch(item, os.path.join(folder, f"{i:03d}.png"))
    video = next(x for v in done["outputs"]["save"].values() if isinstance(v, list) for x in v if isinstance(x, dict) and "filename" in x)
    fetch(video, os.path.join(a.out, s["name"] + ".mp4"))
    return time.time() - t


with open(a.shots, encoding="utf-8") as f:
    shots = json.load(f)
base = os.path.dirname(os.path.abspath(a.shots))
os.makedirs(a.out, exist_ok=True)
info = api("/object_info")
bad = [f"ComfyUI has no node {c}" for c in ("WanVaceToVideo", "ManualSigmas", "SamplerCustomAdvanced", "BasicGuider", "DisableNoise", "TrimVideoLatent") if c not in info]
for s in shots:
    if s.get("frames", 29) % 4 != 1 or s.get("frames", 29) < 5:
        bad.append(f"{s['name']}: frames must be 4k+1, for example 29 or 33")
    bad += [f"{s['name']}: missing {s[k]}" for k in ("first", "last", "ref", "depth") if s.get(k) and not os.path.exists(os.path.join(base, s[k]))]
    if not s.get("depth") and not (s.get("first") and s.get("last")):
        bad.append(f"{s['name']}: needs first and last, or depth")
if bad:
    sys.exit("\n".join(bad))

failed, longest = [], 0
say("until", END.strftime("%d %b %H:%M"), "-", len(shots), "shots")
for s in shots:
    if os.path.exists(os.path.join(a.out, s["name"] + ".mp4")):
        say(s["name"], "already done, skipped")
        continue
    if dt.datetime.now() + dt.timedelta(seconds=longest) >= END:
        say("no time left for", s["name"])
        break
    try:
        took = film(s, base)
    except (RuntimeError, OSError, StopIteration, KeyError) as e:
        say(s["name"], "FAILED:", e)
        failed.append(s["name"])
        continue
    if took is None:
        break
    longest = max(longest, took)
    say(s["name"], "done in", round(took), "s")
api("/free", {"unload_models": True, "free_memory": True})
say("models unloaded.", "Failed: " + ", ".join(failed) if failed else "No failures.")
