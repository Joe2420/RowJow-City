"""Step 4: the edit list. Every cut, prop, punch-in and caption hangs on a spoken word; the editor only draws it."""
import json, os

FPS = 30
CHAR_W, CHAR_TOP = 1010, 232  # the cut-out's width and top edge: face in the middle, hands above the captions
# joe 27 Dec 2026: "i prefer the lower one but if its better for tiktok use the higher one". At 1490 the big words sat ~140 px in
# TikTok's bottom text; at 1330 they are clear of it. Old height: CAPTION_Y=1490 or plan "caption_y".
CAPTION_Y = int(os.environ.get("CAPTION_Y", 1330))


def clock(voice):
    """(scene, word index) -> seconds. 7.5 is half a word further; anything past the last word is the end of the scene."""
    def at(scene, w):
        s = voice["scenes"][scene]; ws = s["words"]
        if w >= len(ws): return s["end"]
        a = ws[int(w)]["start"]; b = ws[int(w) + 1]["start"] if int(w) + 1 < len(ws) else ws[int(w)]["end"]
        return a + (b - a) * (w - int(w))
    return at


def captions(voice):
    """At most three words at a time. A scene's main idea stands alone, except for one short word right before it ("just NEXT")."""
    out = []; big = lambda w: w.get("key") == 2
    for s in voice["scenes"]:
        line = []; ws = s["words"]
        for i, w in enumerate(ws):
            new = bool(line) and (len(line) == 3 or line[-1]["word"][-1] in ".!?," or sum(len(x["word"]) for x in line) + len(w["word"]) > 15 or big(line[-1]) and not big(w))
            if line and big(w) and not big(line[-1]): new = new or len(line) > 1 or w["start"] - line[0]["start"] > 0.4
            if line and w.get("key") and not line[-1].get("key") and i + 1 < len(ws) and ws[i + 1].get("key") and w["word"][-1] not in ".!?,": new = True  # an idea of two words is wide when it pops
            if new: out.append(line); line = []
            line.append(w)
        if line: out.append(line)
    rows = []
    for i, l in enumerate(out):
        nxt = out[i + 1][0]["start"] if i + 1 < len(out) else 1e9
        end = min(nxt, l[-1]["end"] + 0.45)
        rows.append({"start": round((l[0]["start"] - 0.03) * FPS) if i else 0, "end": round((end - 0.03) * FPS), "words": [{"text": w["word"].strip(".,!?"), "at": round(w["start"] * FPS), "key": w.get("key", 0)} for w in l]})
    for a, b in zip(rows, rows[1:]):  # a main idea stays long enough to be read, also when the voice runs on
        big = next((w["at"] for w in a["words"] if w["key"] == 2), None)
        if big is not None and a["end"] == b["start"]: a["end"] = b["start"] = min(max(a["end"], big + 14), b["end"] - 8)
    return rows


def safe_box(face, shot, z=1.0):
    """The face on the screen, in pixels, at camera zoom z."""
    fx, fy = shot["face"]; l, t, r, b = (shot["x"] - shot["w"] / 2 + face[0] * shot["w"], shot["y"] + face[1] * shot["h"], shot["x"] - shot["w"] / 2 + face[2] * shot["w"], shot["y"] + face[3] * shot["h"])
    return [fx + (l - fx) * z, fy + (t - fy) * z, fx + (r - fx) * z, fy + (b - fy) * z]


def zooms(shot):
    return [1.0, 1.045 * max([p["zoom"] for p in shot["punches"]], default=1.0)]


def clear_faces(edit, job, gap=14):
    """No prop in front of the face: a prop that would touch it moves aside, or gets smaller, as little as needed. Coins already fly around it."""
    import numpy as np
    from PIL import Image
    for i, s in enumerate(edit["shots"]):
        for p in s["props"]:
            if p["layer"] != "front" or "safe" not in s: continue
            d = os.path.join(job, "public", "props", p["id"]); every = [np.asarray(Image.open(os.path.join(d, f"{k:04d}.webp")).getchannel("A").resize((90, round(90 * p["h"] / p["w"])))) > 40 for k in range(6 if p["n"] > 12 else 0, p["n"], 2)]
            if p["h"] >= 1900:  # a full-screen burst: only report how much of the face it hides
                worst = 0
                for a in every:
                    l, t, r, b = [int(v / 12) for v in safe_box(s["safe"], s)]; worst = max(worst, a[t:b, l:r].mean())
                print(f"  shot {i + 1} {p['id']}: hides at most {worst:.0%} of the face", flush=True); continue
            a = np.any(every, 0); ys, xs = np.where(a); box = [xs.min() / a.shape[1] - 0.5, ys.min() / a.shape[0] - 0.5, (xs.max() + 1) / a.shape[1] - 0.5, (ys.max() + 1) / a.shape[0] - 0.5]
            def place(x, y, k, z):
                q, (fx, fy) = 1 + (z - 1) * 0.4, s["face"]
                l, t, r, b = x + box[0] * p["w"] * k, y + box[1] * p["h"] * k, x + box[2] * p["w"] * k, y + box[3] * p["h"] * k
                return fx + (l - fx) * q, fy + (t - fy) * q, fx + (r - fx) * q, fy + (b - fy) * q
            def bad(x, y, k):
                n = 0
                for z in zooms(s):
                    l, t, r, b = place(x, y, k, z); L, T, R, B = safe_box(s["safe"], s, z)
                    if l < R + gap and r > L - gap and t < B + gap and b > T - gap: return 1e9
                    n += max(0, 8 - l) + max(0, r - 1072) + max(0, 30 - t)
                return n
            best = min(((abs(dx) + abs(dy) + 900 * (1 - k) + 4 * bad(p["x"] + dx, p["y"] + dy, k), dx, dy, k) for k in (1, 0.92, 0.85, 0.78, 0.7, 0.62, 0.55) for dx in range(-240, 241, 20) for dy in range(-240, 241, 20)))
            if best[0] >= 1e9: raise RuntimeError(f"No room beside the face for {p['id']}.")
            if best[1:] != (0, 0, 1): print(f"  shot {i + 1} {p['id']}: moved {best[1]:+d}, {best[2]:+d}, size {best[3]:.0%}, to keep the face free", flush=True)
            p["x"] += best[1]; p["y"] += best[2]; p["w"] = round(p["w"] * best[3]); p["h"] = round(p["h"] * best[3])
    json.dump(edit, open(os.path.join(job, "public", "edit.json"), "w", encoding="utf8"))


def ideas(voice):
    """The moment of every idea word: [frame, 1 or 2 (a scene's main idea)]."""
    out = []
    for s in voice["scenes"]:
        for a, w in zip([{}] + s["words"], s["words"]):
            if w.get("key") and (a.get("key") != w["key"] or a["word"][-1] in ".!?"): out.append((round(w["start"] * FPS), w["key"]))
    return out


def build(plan, voice, job, chars, plates, faces={}, actions={}):
    """edit.json for the editor, the Blender order list, and the moments that get a sound."""
    at, shots, orders, sounds = clock(voice), [], [], []; notable = ideas(voice)
    total = round(voice["seconds"] * FPS)
    starts = [0 if i == 0 else round((at(s["scene"], s["at"]) - 0.05) * FPS) for i, s in enumerate(plan["shots"])]
    for i, s in enumerate(plan["shots"]):
        a, b, sc = starts[i], starts[i + 1] if i + 1 < len(starts) else total, s["scene"]
        fr = lambda w: round(at(sc, w) * FPS)
        w, x = CHAR_W * s.get("scale", 1), s.get("x", 540); h = w * 1216 / 832; top = s.get("y", CHAR_TOP) + (CHAR_W - w) * 0.9
        props = []
        # In a moving shot the character walks through the whole picture, so a prop would land on the face: only a word stays, high up.
        own = [{**p, "y": min(p.get("y", 960), 330), "layer": "front"} for p in s["props"] if p["prop"] == "word"] if i in actions else s["props"]
        for k, p in enumerate(own):
            f0 = max(a, fr(p["at"]) - 3) if p["at"] > s["at"] else a
            f1 = b if p["until"] >= 99 else min(b, fr(p["until"]))
            n = min(f1 - f0, round(p.get("seconds", 99) * FPS))
            o = {q: v for q, v in p.items() if q not in ("at", "until", "x", "y", "layer", "land", "plug", "flip", "stops", "hit", "gone", "opens", "pops", "shuts", "fly", "cringe", "when", "sfx")}
            o.update(id=f"{i + 1}{k + 1}_{p['prop']}", seconds=n / FPS, rimA=plan["palettes"][sc]["accent2"], rimB=plan["palettes"][sc]["accent"])
            rel = lambda q: round((fr(q) - f0) / FPS, 3)
            if "land" in p: o["run"] = rel(p["land"]); sounds.append(("count", f0, o["run"])); sounds.append(("ding", fr(p["land"]) + 9, 0))  # after the word, not on it
            if "plug" in p: o["at"] = rel(p["plug"]) + 0.12; sounds.append(("plug", fr(p["plug"]) + 3, 0))
            if "flip" in p: o["at"] = rel(p["flip"]); sounds.append(("click", fr(p["flip"]), 0))
            if "hit" in p: o["at"] = rel(p["hit"]); sounds.append(("crack" if p["prop"] == "shatter" else "hit", fr(p["hit"]), 0))  # the rock stops, the word breaks
            if "gone" in p: o["run"] = rel(p["gone"]); sounds.append(("flutter", f0, o["run"]))  # the pile flies away until one note is left
            if "opens" in p: o["at"] = rel(p["opens"]); sounds.append(("flip", fr(p["opens"]), 0))
            for q, name in (("pops", "pop"), ("shuts", "click"), ("fly", "swish")):  # one moment for every browser tab
                if q in p:
                    if len(p[q]) != len(p["tabs"]): raise ValueError(f"Shot {i + 1}: {len(p['tabs'])} tabs but {len(p[q])} {q}.")
                    o[q] = [rel(v) if v > s["at"] else -0.12 for v in p[q]]; sounds += [(name, max(a, fr(v)), 0) for v in p[q] if q != "pops" or v > s["at"]]
            for q, v in p.get("when", {}).items(): o[q] = max(0, rel(v))  # any of the prop's own times, as a spoken word: {"at": 5}
            for name, v in p.get("sfx", []): sounds.append((name, max(a, fr(v)), 0))
            if "cringe" in p: sounds.append(("cringe", fr(p["cringe"]) + 2, 0))
            if p["prop"] == "stopwatch": sounds.append(("ticks", f0, n / FPS))
            if p["prop"] == "checks": o["stops"] = [rel(q) for q in p["stops"]]; sounds += [("ding", fr(q) + 2, 0) for q in p["stops"]]
            elif "stops" in p: o["stops"] = [rel(q) for q in p["stops"]]; sounds.append(("spin", f0, max(o["stops"]))); sounds += [("clunk", fr(q), 0) for q in p["stops"]]
            if p["prop"] == "coins" and s["pose"] in faces:  # the burst goes around the face (in the prop's own units, 0 is the middle)
                ps = [{"zoom": 1.2}]; me = {"x": x, "y": top, "w": w, "h": h, "face": [x, round(top + h * 0.45)], "punches": ps}
                z = zooms(me)[1]; L, T, R, B = safe_box(faces[s["pose"]], me, z); u = p["height"] / p["size"][1] / (1 + (z - 1) * 0.4)
                o["clear"] = [round(v, 3) for v in (((L + R) / 2 - p.get("x", 540)) * u, (p.get("y", 960) - (T + B) / 2) * u, (R - L) / 2 * u, (B - T) / 2 * u)]
            sounds.append(({"coins": "coins", "word": "pop", "icon": "pop", "shatter": "pop", "checks": None, "sparks": None, "tabs": None, "shoes": None, "bubble": "pop", "letters": None, "three": None, "ember": None, "dumbbell": "pop", "walker": "pop", "pile": "whoosh" if a else None}.get(p["prop"], "whoosh"), f0, 0))
            orders.append(o)
            props.append({"id": o["id"], "n": n, "start": f0, "end": min(f1, f0 + n), "x": p.get("x", 540), "y": p.get("y", 960), "w": p["size"][0], "h": p["size"][1], "layer": p.get("layer", "front")})
        shot = {"start": a, "end": b, "scene": sc, "plate": plates[sc]["file"], "plateFrom": plates[sc]["from"], "char": chars[s["pose"]], "x": x, "y": top, "w": w, "h": h,
                "face": [x, round(top + h * 0.45)], "punches": [{"at": f - 1, "zoom": 1.2 if big == 2 else 1.1, "big": big == 2} for f, big in notable if a <= f < b], "props": props}
        for p in props: p["bumps"] = [f for f, _ in notable if p["start"] + 8 < f < p["end"] - 4]  # what is already there answers the idea word
        if i in actions: shot["film"] = actions[i]  # real movement: the editor shows this clip full frame (actions.py)
        elif s["pose"] in faces: shot["safe"] = faces[s["pose"]][:4]
        if "ring" in s: shot["ring"] = {**s["ring"], "at": fr(s["ring"]["at"])}; sounds.append(("pop", shot["ring"]["at"], 0))
        if "dim" in s: shot["dim"] = fr(s["dim"])
        if "tense" in s: shot["tense"] = s["tense"]
        shots.append(shot)
        if i and sc != plan["shots"][i - 1]["scene"]: sounds.append(("sweep", a, 0))
        elif i: sounds.append(("whoosh", a, 0))
    sounds = [x for x in sounds if x[0]]
    taken = [f for name, f, _ in sounds if name in ("coins", "clunk", "plug", "click", "hit", "crack", "thud", "latch", "strike")]
    for f, big in notable:  # a small hit under every idea word, unless its prop already makes one
        if not any(abs(f - q) < 5 for q in taken): sounds.append(("hit" if big == 2 else "tap", f, 0))
    edit = {"fps": FPS, "width": 1080, "height": 1920, "frames": total, "captionY": plan.get("caption_y", CAPTION_Y), "palettes": plan["palettes"], "shots": shots, "captions": captions(voice), "ideas": [{"at": f, "big": k == 2} for f, k in notable]}
    json.dump(edit, open(os.path.join(job, "public", "edit.json"), "w", encoding="utf8"))
    json.dump(orders, open(os.path.join(job, "props.json"), "w", encoding="utf8"), indent=1)
    return edit, orders, sounds
