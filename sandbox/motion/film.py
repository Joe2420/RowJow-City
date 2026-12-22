"""Step 4: the edit list. Every cut, prop, punch-in and caption hangs on a spoken word; the editor only draws it."""
import json, os

FPS = 30
CHAR_W, CHAR_TOP = 1010, 232  # the cut-out's width and top edge: face in the middle, hands above the captions
CAPTION_Y = 1490


def clock(voice):
    """(scene, word index) -> seconds. 7.5 is half a word further; anything past the last word is the end of the scene."""
    def at(scene, w):
        s = voice["scenes"][scene]; ws = s["words"]
        if w >= len(ws): return s["end"]
        a = ws[int(w)]["start"]; b = ws[int(w) + 1]["start"] if int(w) + 1 < len(ws) else ws[int(w)]["end"]
        return a + (b - a) * (w - int(w))
    return at


def captions(voice):
    out = []
    for s in voice["scenes"]:
        line = []
        for w in s["words"]:
            if line and (len(line) == 3 or line[-1]["word"][-1] in ".!?," or sum(len(x["word"]) for x in line) + len(w["word"]) > 15):
                out.append(line); line = []
            line.append(w)
        if line: out.append(line)
    rows = []
    for i, l in enumerate(out):
        nxt = out[i + 1][0]["start"] if i + 1 < len(out) else 1e9
        end = min(nxt, l[-1]["end"] + 0.45)
        rows.append({"start": round((l[0]["start"] - 0.03) * FPS) if i else 0, "end": round((end - 0.03) * FPS), "words": [{"text": w["word"].strip(".,!?"), "at": round(w["start"] * FPS), "strong": w["strong"]} for w in l]})
    return rows


def build(plan, voice, job, chars, plates):
    """edit.json for the editor, the Blender order list, and the moments that get a sound."""
    at, shots, orders, sounds = clock(voice), [], [], []
    total = round(voice["seconds"] * FPS)
    starts = [0 if i == 0 else round((at(s["scene"], s["at"]) - 0.05) * FPS) for i, s in enumerate(plan["shots"])]
    for i, s in enumerate(plan["shots"]):
        a, b, sc = starts[i], starts[i + 1] if i + 1 < len(starts) else total, s["scene"]
        fr = lambda w: round(at(sc, w) * FPS)
        w, x = CHAR_W * s.get("scale", 1), s.get("x", 540); h = w * 1216 / 832; top = s.get("y", CHAR_TOP) + (CHAR_W - w) * 0.9
        props = []
        for k, p in enumerate(s["props"]):
            f0 = max(a, fr(p["at"]) - 2) if p["at"] > s["at"] else a
            f1 = b if p["until"] >= 99 else min(b, fr(p["until"]))
            n = min(f1 - f0, round(p.get("seconds", 99) * FPS))
            o = {q: v for q, v in p.items() if q not in ("at", "until", "x", "y", "layer", "land", "plug", "flip", "stops")}
            o.update(id=f"{i + 1}{k + 1}_{p['prop']}", seconds=n / FPS, rimA=plan["palettes"][sc]["accent2"], rimB=plan["palettes"][sc]["accent"])
            rel = lambda q: round((fr(q) - f0) / FPS, 3)
            if "land" in p: o["run"] = rel(p["land"]); sounds.append(("count", f0, o["run"])); sounds.append(("ding", fr(p["land"]) + 9, 0))  # after the word, not on it
            if "plug" in p: o["at"] = rel(p["plug"]) + 0.12; sounds.append(("plug", fr(p["plug"]) + 3, 0))
            if "flip" in p: o["at"] = rel(p["flip"]); sounds.append(("click", fr(p["flip"]), 0))
            if "stops" in p: o["stops"] = [rel(q) for q in p["stops"]]; sounds.append(("spin", f0, max(o["stops"]))); sounds += [("clunk", fr(q), 0) for q in p["stops"]]
            sounds.append(({"coins": "coins", "word": "pop"}.get(p["prop"], "whoosh"), f0, 0))
            orders.append(o)
            props.append({"id": o["id"], "n": n, "start": f0, "end": min(f1, f0 + n), "x": p.get("x", 540), "y": p.get("y", 960), "w": p["size"][0], "h": p["size"][1], "layer": p.get("layer", "front")})
        shot = {"start": a, "end": b, "scene": sc, "plate": plates[sc]["file"], "plateFrom": plates[sc]["from"], "char": chars[s["pose"]], "x": x, "y": top, "w": w, "h": h,
                "face": [x, round(top + h * 0.45)], "punches": [{"at": fr(q), "zoom": 1.12 if j % 2 == 0 else 1.2} for j, q in enumerate(s.get("punch", []))], "props": props}
        if "ring" in s: shot["ring"] = {**s["ring"], "at": fr(s["ring"]["at"])}; sounds.append(("pop", shot["ring"]["at"], 0))
        if "dim" in s: shot["dim"] = fr(s["dim"])
        shots.append(shot)
        if i and sc != plan["shots"][i - 1]["scene"]: sounds.append(("sweep", a, 0))
        elif i: sounds.append(("whoosh", a, 0))
    edit = {"fps": FPS, "width": 1080, "height": 1920, "frames": total, "captionY": CAPTION_Y, "palettes": plan["palettes"], "shots": shots, "captions": captions(voice)}
    json.dump(edit, open(os.path.join(job, "public", "edit.json"), "w", encoding="utf8"))
    json.dump(orders, open(os.path.join(job, "props.json"), "w", encoding="utf8"), indent=1)
    return edit, orders, sounds
