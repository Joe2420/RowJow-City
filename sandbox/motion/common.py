"""Small helpers for the motion studio: the model servers on this PC, pictures, and step timings."""
import io, json, os, time, urllib.parse, urllib.request, uuid

COMFY = os.environ.get("COMFY_URL", "http://127.0.0.1:8188")
VOICE = os.environ.get("EXPRESSIVE_VOICE_URL", "http://127.0.0.1:8005")
CHATTERBOX = os.environ.get("CHATTERBOX_URL", "http://127.0.0.1:8004")
WHISPER = os.environ.get("WHISPER_URL", "http://127.0.0.1:8001")
MUSIC = os.environ.get("MUSIC_URL", "http://127.0.0.1:8002")
FPS = 30


def http(url, body=None, headers=None, timeout=600, method=None):
    data = json.dumps(body).encode() if isinstance(body, (dict, list)) else body
    head = {"content-type": "application/json"} if isinstance(body, (dict, list)) else {}
    req = urllib.request.Request(url, data=data, headers={**head, **(headers or {})}, method=method)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read()


def wait_for_player():
    """joe's games come first: while a full-screen program (not a browser) is in front, the studio starts nothing new on the graphics card."""
    if os.name != "nt": return
    import ctypes
    from ctypes import wintypes
    said = False; u, k = ctypes.windll.user32, ctypes.windll.kernel32
    while True:
        state = ctypes.c_int(); ctypes.windll.shell32.SHQueryUserNotificationState(ctypes.byref(state)); name = ctypes.create_unicode_buffer(512)
        if state.value == 2:  # some full-screen window; 3 is a full-screen game
            pid, n = wintypes.DWORD(), wintypes.DWORD(512); u.GetWindowThreadProcessId(u.GetForegroundWindow(), ctypes.byref(pid)); h = k.OpenProcess(0x1000, False, pid.value)
            if h: k.QueryFullProcessImageNameW(h, 0, name, ctypes.byref(n)); k.CloseHandle(h)
        if state.value != 3 and not (state.value == 2 and not any(b in name.value.lower() for b in ("chrome", "msedge", "firefox", "vlc", "explorer", "wallpaper", "claude"))): return
        if not said: print("  a full-screen game is running: waiting", flush=True); said = True
        time.sleep(20)


def multipart(fields, name, filename, data):
    b = uuid.uuid4().hex
    parts = [f'--{b}\r\ncontent-disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode() for k, v in fields]
    parts.append(f'--{b}\r\ncontent-disposition: form-data; name="{name}"; filename="{filename}"\r\ncontent-type: application/octet-stream\r\n\r\n'.encode() + data + f"\r\n--{b}--\r\n".encode())
    return b"".join(parts), {"content-type": f"multipart/form-data; boundary={b}"}


class Times:
    """Seconds per step, kept in times.json so a report can name them."""
    def __init__(self, path):
        self.path, self.rows = path, {}
        if os.path.exists(path):
            self.rows = json.load(open(path, encoding="utf8"))

    def run(self, name, fn):
        t = time.time()
        print(f"> {name}", flush=True)
        out = fn()
        self.rows[name] = round(time.time() - t, 1)
        json.dump(self.rows, open(self.path, "w", encoding="utf8"), indent=1)
        print(f"< {name}: {self.rows[name]} s", flush=True)
        return out
        return out


# ---- ComfyUI ----
def comfy_free():
    try: http(f"{COMFY}/free", {"unload_models": True, "free_memory": True}, timeout=30)
    except OSError: pass  # not running: it holds no graphics memory


def comfy_upload(data, name):
    body, head = multipart([("overwrite", "true")], "image", name, data)
    return json.loads(http(f"{COMFY}/upload/image", body, head))["name"]


def comfy_run(graph, timeout=1200):
    """Runs one graph and returns the files it saved, as bytes, in order."""
    pid = json.loads(http(f"{COMFY}/prompt", {"prompt": graph, "client_id": "rowjow-motion"}))["prompt_id"]
    until = time.time() + timeout
    while time.time() < until:
        time.sleep(0.7)
        job = json.loads(http(f"{COMFY}/history/{pid}", timeout=30)).get(pid)
        if not job:
            continue
        if job["status"]["status_str"] == "error":
            raise RuntimeError("ComfyUI failed: " + json.dumps(job["status"]["messages"])[-600:])
        # In the order of the graph: the history lists them in the order they happened to finish.
        files = [f for n in graph for o in [job["outputs"].get(n, {})] for v in o.values() if isinstance(v, list) for f in v if isinstance(f, dict) and "filename" in f]
        return [http(f"{COMFY}/view?" + urllib.parse.urlencode({k: f.get(k, "") for k in ("filename", "subfolder", "type")})) for f in files]
    raise TimeoutError("ComfyUI took too long")


def zimage(prompt, w, h, seed, steps=8):
    return {
        "1": {"class_type": "UNETLoader", "inputs": {"unet_name": "z_image_turbo_int8_convrot.safetensors", "weight_dtype": "default"}},
        "2": {"class_type": "CLIPLoader", "inputs": {"clip_name": "qwen_3_4b_fp8_mixed.safetensors", "type": "lumina2", "device": "default"}},
        "3": {"class_type": "VAELoader", "inputs": {"vae_name": "ae.safetensors"}},
        "4": {"class_type": "ModelSamplingAuraFlow", "inputs": {"model": ["1", 0], "shift": 3}},
        "5": {"class_type": "CLIPTextEncode", "inputs": {"clip": ["2", 0], "text": prompt}},
        "6": {"class_type": "ConditioningZeroOut", "inputs": {"conditioning": ["5", 0]}},
        "7": {"class_type": "EmptySD3LatentImage", "inputs": {"width": w, "height": h, "batch_size": 1}},
        "8": {"class_type": "KSampler", "inputs": {"model": ["4", 0], "positive": ["5", 0], "negative": ["6", 0], "latent_image": ["7", 0], "seed": seed, "steps": steps, "cfg": 1, "sampler_name": "res_multistep", "scheduler": "simple", "denoise": 1}},
        "9": {"class_type": "VAEDecode", "inputs": {"samples": ["8", 0], "vae": ["3", 0]}},
        "10": {"class_type": "PreviewImage", "inputs": {"images": ["9", 0]}},
    }


def wan(image, prompt, w, h, frames, seed, steps=4):
    """Wan 2.2 5B with the FastWan few-step LoRA (Apache-2.0; the similar "Turbo" LoRA is non-commercial, so not used):
    one pass per step instead of two and a third of the steps, so a clip takes a fraction of the time."""
    return {
        "1": {"class_type": "UNETLoader", "inputs": {"unet_name": "wan2.2_ti2v_5B_fp16.safetensors", "weight_dtype": "default"}},
        "11": {"class_type": "LoraLoaderModelOnly", "inputs": {"model": ["1", 0], "lora_name": "Wan2_2_5B_FastWanFullAttn_lora_rank_128_bf16.safetensors", "strength_model": 1.0}},
        "2": {"class_type": "CLIPLoader", "inputs": {"clip_name": "umt5_xxl_fp8_e4m3fn_scaled.safetensors", "type": "wan", "device": "default"}},
        "3": {"class_type": "VAELoader", "inputs": {"vae_name": "wan2.2_vae.safetensors"}},
        "4": {"class_type": "ModelSamplingSD3", "inputs": {"model": ["11", 0], "shift": 5}},
        "5": {"class_type": "LoadImage", "inputs": {"image": image}},
        "6": {"class_type": "CLIPTextEncode", "inputs": {"clip": ["2", 0], "text": prompt}},
        "7": {"class_type": "ConditioningZeroOut", "inputs": {"conditioning": ["6", 0]}},
        "8": {"class_type": "Wan22ImageToVideoLatent", "inputs": {"vae": ["3", 0], "start_image": ["5", 0], "width": w, "height": h, "length": frames, "batch_size": 1}},
        "9": {"class_type": "KSampler", "inputs": {"model": ["4", 0], "positive": ["6", 0], "negative": ["7", 0], "latent_image": ["8", 0], "seed": seed, "steps": steps, "cfg": 1, "sampler_name": "euler", "scheduler": "simple", "denoise": 1}},
        # In tiles: decoding the whole picture at once does not fit in 6 GB and crawls for minutes.
        "10": {"class_type": "VAEDecodeTiled", "inputs": {"samples": ["9", 0], "vae": ["3", 0], "tile_size": 320, "overlap": 32, "temporal_size": 64, "temporal_overlap": 8}},
        "12": {"class_type": "PreviewImage", "inputs": {"images": ["10", 0]}},
    }


def matte(images, resolution=1024):
    """BiRefNet (MIT) cut-out masks for uploaded pictures of one size."""
    g = {"1": {"class_type": "LoadBackgroundRemovalModel", "inputs": {"bg_removal_name": "birefnet.safetensors"}}}
    for i, name in enumerate(images):
        g[f"a{i}"] = {"class_type": "LoadImage", "inputs": {"image": name}}
        g[f"b{i}"] = {"class_type": "RemoveBackground", "inputs": {"bg_removal_model": ["1", 0], "image": [f"a{i}", 0], "resolution": resolution}}
        g[f"c{i}"] = {"class_type": "MaskToImage", "inputs": {"mask": [f"b{i}", 0]}}
        g[f"d{i}"] = {"class_type": "PreviewImage", "inputs": {"images": [f"c{i}", 0]}}
    return g
