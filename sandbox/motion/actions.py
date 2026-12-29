"""Shots with real movement (joe, 27 Dec 2026: "include real movements", not a character that only shakes).

A shot in the plan can carry "action": the character is drawn inside the scene's set, already in the moment
("start"), and Wan 2.2 5B (FastWan LoRA, Apache-2.0) animates the whole picture: the character walks, turns,
picks something up, and the camera moves with it. The editor shows that clip full frame instead of the
cut-out over the moving backdrop. Captions, props and sounds stay as they are.

  "action": {"start": "He stands in the open round front door, one foot on the step, holding his shoes.",
             "move": "He steps out of the door and walks toward the camera, swinging his arms.",
             "camera": "The camera slowly pulls back.", "seed": 3}
"""
import io, json, math, os
import numpy as np
from PIL import Image
import smooth
from common import FPS, comfy_free, comfy_run, comfy_upload, wan, zimage
from pictures import FILM

W, H, CLIP_FPS = 544, 960, 24  # multiples of 32; bigger than this hung the decode on the 6 GB card
MOST = 73  # about 3 seconds, the longest the card handles in one go; a longer shot slows the clip a little, never loops it


def picture_prompt(char, s, a):
    place = s["set_prompt"].replace("A scene, nobody in it, no text: ", "").replace("Nobody is there", "")
    # What he does comes before the room: placed after it, the start was lost (28 Dec test: "at the window" came out mid-room).
    return (f"{a.get('framing', 'Medium-wide shot, the whole body in view, eye level')}, vertical 9:16. {char['look']}. {a['start']} In this place: {place} "
            f"Both eyes open and bright, a clear lively face. {s.get('light', '')} No text, no letters. {FILM}, depth of field.")


CALM = ("Small, slow, gentle movement: he stays where he is, his arms stay low and close to his body, his mouth stays closed, "
        "he does not talk, no gestures, no waving, no presenting. Smooth high quality 3D animated feature film, the same face, colours and clothes from the first to the last frame.")
BIG = ("Natural, confident, full-body movement with weight and follow-through, his mouth stays closed, he does not talk, smooth high quality 3D animated feature film, "
       "the same face, colours and clothes from the first to the last frame.")


def move_prompt(char, a):
    """The voice plays over a moving shot but nothing syncs the mouth to it, so he never talks here (29 Dec: joe saw
    Koda's mouth make up its own shapes during "Screens all day will do that"). energy "calm": the few-step model turns any move into big presenting arms unless told otherwise (28 Dec: joe found the moves goofy)."""
    return (f"{char['name']}, the same cartoon character in every frame: {a['move']} {a.get('camera', 'The camera follows smoothly.')} "
            + (CALM if a.get("energy") == "calm" else BIG))


def length(seconds):
    """Wan wants 4k+1 frames: at least the whole shot at 24 a second (rounded up, so no frame has to be shown twice), at most MOST."""
    n = min(MOST, max(33, math.ceil(seconds * CLIP_FPS) + 1))
    n += -(n - 1) % 4
    return min(n, MOST)


def shot_seconds(plan, voice, i):
    from film import clock
    at = clock(voice); s = plan["shots"][i]
    a = at(s["scene"], s["at"]) if i else 0
    nxt = plan["shots"][i + 1] if i + 1 < len(plan["shots"]) else None
    b = at(nxt["scene"], nxt["at"]) if nxt else voice["seconds"]
    return max(0.5, b - a)


TRIES = int(os.environ.get("START_TRIES", 3))
VISION = os.environ.get("VISION_MODEL", "qwen3-vl:4b")  # Apache-2.0
SEE = """Describe this picture of the cartoon character {name} plainly, as JSON. Do not guess what was meant, say only what is visible:
{{"pose": "standing", "sitting", "lying" or other, "on": what he stands or sits on,
"looks_at": where he looks, "eyes": "open" or "closed", "mouth": "closed" or "open", "arms": "low" (by his sides, on a surface, or in his lap) or "raised",
"body": "clean" or "broken" (extra or missing limbs, melted face)}}"""
def _ollama(q, img_b64=None, ask=None):
    import json as js, urllib.request
    if ask: return ask(img_b64, q)
    body = js.dumps({"model": VISION, "prompt": q, **({"images": [img_b64]} if img_b64 else {}), "stream": False, "format": "json", "keep_alive": "1m",
                     **({"think": False} if "qwen3" in VISION else {}), "options": {"temperature": 0, "num_predict": 2048}}).encode()
    req = urllib.request.Request(os.environ.get("OLLAMA_URL", "http://127.0.0.1:11434") + "/api/generate", data=body, headers={"content-type": "application/json"})
    with urllib.request.urlopen(req, timeout=180) as r: return js.loads(js.loads(r.read())["response"])


SOFT = {"looks_at"}  # 29 Dec: the model says "forward" for nine of ten gazes; reported, never a reason to redraw


def expected(a):
    """What the start picture must show. A plan can say it in a["expect"] (e.g. {"pose": "sitting", "looks_at": ["window", "hills"]});
    otherwise it is read from the start sentence. Paws are not asked: the model mixes up paws and feet (29 Dec)."""
    if "expect" in a: return a["expect"]
    t, e = a["start"].lower(), {}
    for word, pose in (("sits", "sitting"), ("sitting", "sitting"), ("stands", "standing"), ("standing", "standing"), ("lies ", "lying"), ("lying", "lying")):
        if word in t: e["pose"] = pose; break
    if "mouth closed" in t: e["mouth"] = "closed"
    if "eyes gently closed" in t or "eyes closed" in t: e["eyes"] = "closed"
    return e


def look(img_b64, a, name, ask=None):
    """The model says what it sees without knowing the plan; code compares that with what the plan expects
    (29 Dec: asked "how well does it match?" it gave every wrong picture 5 of 5, and asked to compare it came back empty)."""
    seen = _ollama(SEE.format(name=name), img_b64, ask)
    if not isinstance(seen, dict) or not seen: raise ValueError("empty description")
    missed, notes = [], []
    for k, want in expected(a).items():
        got = str(seen.get(k, "")).lower()
        ok = any(w.lower() in got for w in want) if isinstance(want, list) else got.strip() == str(want).lower()
        if not ok: (notes if k in SOFT else missed).append(f"{k}: wanted {want}, saw {got or '?'}")
    return {**seen, "missed": missed, "notes": notes, "all_met": not missed}


def start_score(seen, a):
    """Higher is better: every missed requirement costs 2. A calm shot also needs a closed mouth and low arms
    (28 Dec: an open mouth in the start picture stayed open all shot)."""
    calm = a.get("energy") == "calm"
    return (10 - 2 * len(seen.get("missed") or []) + (2 if seen.get("mouth") == "closed" else 0 if calm else 1)
            + (1 if not calm or any(w in str(seen.get("arms", "")).lower() for w in ("low", "side", "lap", "rest")) else 0) - (5 if seen.get("body") == "broken" else 0))


def best_start(char, place, a, pic, i, ask=None, draw=None, free=None):
    """Draws the start picture with up to TRIES seeds, then up to TRIES more if none shows everything the plan asks,
    and keeps the one closest to the plan (28 Dec: five seeds by hand missed "paws on the windowsill"; the pose comes
    from this picture, not from the movement). Returns (index kept, whether it met the whole plan)."""
    import base64
    draw = draw or (lambda seed: comfy_run(zimage(picture_prompt(char, place, a), 864, 1536, seed))[0])
    base, n = a.get("seed", 3), max(1, TRIES)
    if n == 1:
        Image.open(io.BytesIO(draw(base))).convert("RGB").resize((W, H), Image.LANCZOS).save(pic); return 0, None
    seeds, pics, scores, met = [], [], [], []
    for rnd in range(2):
        new = [base + 10 * k for k in range(rnd * n, (rnd + 1) * n)]
        new_pics = [Image.open(io.BytesIO(draw(sd))).convert("RGB").resize((W, H), Image.LANCZOS) for sd in new]
        (free or comfy_free)()  # the 6 GB card can't hold the picture model and the vision model together
        for sd, im in zip(new, new_pics):
            buf = io.BytesIO(); im.resize((416, round(416 * H / W))).save(buf, "JPEG", quality=88)
            try: seen = look(base64.b64encode(buf.getvalue()).decode(), a, char["name"], ask); sc = start_score(seen, a)
            except Exception as e: seen, sc = {"error": str(e)[:80]}, -9  # a failed check is not a bad picture
            seeds.append(sd); pics.append(im); scores.append(sc); met.append(bool(seen.get("all_met")))
            failed = all(sc == -9 for sc in scores)
            print(f"  shot {i + 1} start, seed {sd}: {sc} {seen}", flush=True)
        if any(met) or failed: break
    k = max(range(len(pics)), key=lambda j: (met[j], scores[j]))
    pics[k].save(pic)
    for j, im in enumerate(pics):
        if j != k: im.save(pic.replace(".png", f".other{j}.png"))
    note = "" if met[k] else ("  WARNING: the picture check failed, first picture kept" if failed else "  WARNING: no start picture shows the whole plan; simplify this shot's start")
    print(f"  shot {i + 1}: start picture seed {seeds[k]} kept ({scores[k]}){note}", flush=True)
    return k, met[k]


def make(plan, voice, job, redo=False):
    """public/action/<shot>/0000.webp ... for every shot with an "action". Returns {shot index: {"dir", "n", "fps"}}."""
    char, sets, out = plan["character"], plan["sets"], {}
    for i, s in enumerate(plan["shots"]):
        a = s.get("action")
        if not a: continue
        d = os.path.join(job, "public", "action", str(i + 1)); done = os.path.join(d, "done.json")
        if os.path.exists(done) and not redo: out[i] = json.load(open(done)); continue
        os.makedirs(d, exist_ok=True)
        pic = os.path.join(job, f"action_{i + 1}.png")
        if redo or not os.path.exists(pic): best_start(char, sets[s["scene"]], a, pic, i)
        src = Image.open(pic).convert("RGB"); buf = io.BytesIO(); src.save(buf, "PNG")
        n = length(shot_seconds(plan, voice, i))
        raw = comfy_run(wan(comfy_upload(buf.getvalue(), f"action_{i + 1}.png"), move_prompt(char, a), W, H, n, a.get("seed", 3), a.get("steps", 4)))
        first = np.asarray(src, np.float32); m0, s0 = first.mean((0, 1)), first.std((0, 1))
        for k, b in enumerate(raw):  # the few-step model adds contrast after the first frame: keep the drawn colours
            x = np.asarray(Image.open(io.BytesIO(b)).convert("RGB"), np.float32)
            x = (x - x.mean((0, 1))) * (s0 / np.maximum(x.std((0, 1)), 1)) + m0
            Image.fromarray(np.clip(x, 0, 255).astype(np.uint8)).save(os.path.join(d, f"{k:04d}.webp"), "WEBP", quality=93, method=1)
        out[i] = {"dir": f"action/{i + 1}", "n": len(raw), "fps": CLIP_FPS}
        json.dump(out[i], open(done, "w"))
        print(f"  shot {i + 1}: {len(raw)} frames of real movement", flush=True)
    return smoothed(job, out)


def smoothed(job, out):
    """Frames for every shot not smoothed yet at the film's own rate (24 -> 30 a second, each one drawn at its true moment, so
    no frame is shown twice or skipped), once the clips are made: ComfyUI's models are let go first, since the card has 6 GB.
    A shot keeps its 24 frames a second when the kit is missing."""
    todo = [i for i, o in out.items() if not o.get("smooth")]
    if not todo or not smooth.ready(): return out
    comfy_free()
    for i in todo:
        o = out[i]; d = os.path.join(job, "public", o["dir"])
        frames = [np.asarray(Image.open(os.path.join(d, f"{k:04d}.webp")).convert("RGB")) for k in range(o["n"])]
        more = smooth.retime(frames, o["fps"], FPS)
        for k, f in enumerate(more): Image.fromarray(f).save(os.path.join(d, f"{k:04d}.webp"), "WEBP", quality=93, method=1)
        out[i] = {**o, "n": len(more), "fps": FPS, "smooth": FPS}
        json.dump(out[i], open(os.path.join(d, "done.json"), "w"))
        print(f"  shot {i + 1}: smoothed to {len(more)} frames", flush=True)
    smooth.free()
    return out
