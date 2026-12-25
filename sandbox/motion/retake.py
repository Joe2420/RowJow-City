"""Lines joe named: many fresh takes of only those lines, ranked, and a few different ones to choose from by ear.
  python retake.py takes <spec.json> [--takes 24]     makes the takes (one at a time on the card; every take is kept, a stopped run goes on)
  python retake.py rank <spec.json> [--only rex-look]     hears and measures them, with the takes the job already had, and picks three different good ones
  python retake.py wav <spec.json> --name 19-EYES-PICK --out <folder>     one WAV per line: "candidate 1", 2, 3
  python retake.py use <spec.json> [--pick 1]     puts that candidate of every line into the finished jobs and makes their voice tracks again
spec.json: {"job": "eye-break", "lines": {"rex-look": {"look", "scene", "n": the sentence in its scene, "speak": [spellings for the voice], "say": [directions], "before"/"after"?: sentences read around it in the same take and cut off again, "rejected": [takes of the job joe turned down], "kind"?: judged as this kind}}}
The script's words and the captions stay the same; only what the voice is given to read differs."""
import argparse, glob, json, math, os, re, shutil, sys, time
from concurrent.futures import ThreadPoolExecutor
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import voice
from delivery import MIDDLE, PACE, VOICES, WEAK, fades, leans_on, line_shape, lines, score, small_words, tokens, unlike, voice_print
from make import REPO
from pronounce import fails

MOTION = os.path.join(REPO, "videos", "motion")
read = lambda p: json.load(open(p, encoding="utf8"))


def folder(spec, name): d = os.path.join(MOTION, f"_retakes-{spec['job']}", name); os.makedirs(d, exist_ok=True); return d


def ways(l, k):
    """Take k: every spelling meets every direction before a pair comes back with another seed."""
    a, b = len(l["speak"]), len(l["say"]); return l["speak"][k % a], l["say"][(k + k // (a * b // math.gcd(a, b))) % b]


def takes(spec, count):
    for k in range(count):  # one of every line in turn, so a stopped run has some of each
        for name, l in spec["lines"].items():
            f = os.path.join(folder(spec, name), f"raw_{k:02}.wav")
            if os.path.exists(f): continue
            speak, say = ways(l, k); t = time.time(); row = [{"text": x, "kind": "plain"} for x in (l.get("before"), speak, l.get("after")) if x]
            data = voice.say(row, [f"{VOICES[l['look']]}. Delivery: {say}."], 0, l["look"], 1900 + k * 7)
            json.dump({"speak": speak, "say": say, "seed": 1900 + k * 7}, open(f[:-4] + ".json", "w", encoding="utf8"))
            with open(f + ".new", "wb") as o: o.write(data)
            if len(row) > 1:  # keep the whole take, cut the line out of it
                shutil.copy(f + ".new", os.path.join(os.path.dirname(f), f"whole_{k:02}.wav")); x, sr = voice.read_wav(data); words = voice.word_times(f + ".new", " ".join(r["text"] for r in row))[0]; voice.snap(words, x, sr)
                c = voice.split(x, sr, words, [len(tokens(r["text"])) for r in row])[1 if l.get("before") else 0]; voice.write_wav(f + ".new", x[int(c["from"] * sr):int(c["to"] * sr)], sr)
            os.replace(f + ".new", f); print(f"{name} {k} {time.time() - t:.0f} s", flush=True)


def the_line(spec, l):
    """(the job folder, its script, the line as delivery.py sees it)."""
    job = os.path.join(MOTION, f"{spec['job']}-{l['look']}"); script = read(os.path.join(job, "script.json")); return job, script, lines(script)[l["scene"]][l["n"]]


def against_reading(g):
    """Per word: length (log2), dB, semitones and glide against the plain readings, each line around its own middle."""
    a = lambda w: np.array([[np.nan if v is None else v for v in x] for x in w], float)
    def rel(w): w = a(w); return np.c_[np.log2(w[:, 0]), w[:, 1] - np.nanmedian(w[:, 1]), w[:, 2] - np.nanmedian(w[:, 2]), w[:, 4] - w[:, 3]]
    d = rel(g["words"]) - np.nanmean([rel(w) for w in g["readings"]], 0); d[:, 0] -= np.median(d[:, 0]); return d


def odd(g, text):
    """How far a line's rhythm and melody are from joe's liked lines (voices/liked.json), in their own spreads: about 0.8 is usual there. It does not
    find the lines he dislikes by itself; it only orders takes that pass the checks."""
    p = read(os.path.join(os.path.dirname(os.path.abspath(__file__)), "voices", "liked.json")); d = against_reading(g); n = len(d); s = small_words(text, {"at": 0, "n": 0})
    z = np.array([(d[i] - p[c][0]) / p[c][1] for i in range(n) for c in ["last" if i == n - 1 else "small" if s[i] else "word"]]); return float(np.sqrt(np.nanmean(np.minimum(np.abs(z), 5) ** 2)))


def flip(g, text):
    """How many semitones a small word sits above the main word just before it: "look AT something"."""
    s, st = small_words(text, {"at": 0, "n": 0}), [w[2] for w in g["words"]]; return max([st[i] - st[i - 1] for i in range(1, len(st)) if s[i] and not s[i - 1] and None not in (st[i], st[i - 1])], default=0.0)


def rank(spec, name, listen=16):
    l = spec["lines"][name]; job, script, x = the_line(spec, l); d = folder(spec, name); os.makedirs(os.path.join(d, "takes"), exist_ok=True); vp = voice_print(l["look"]); text = x["text"]; kind = l.get("kind", x["kind"]); rows = []
    for f in sorted(glob.glob(os.path.join(d, "raw_*.wav"))): rows.append({"take": "new " + os.path.basename(f)[4:-4], "raw": f, **read(f[:-4] + ".json")})
    old = next(q for q in read(os.path.join(job, "takes", "report.json")) if q["text"] == text)
    for t in old["takes"] + old.get("solo", []):
        if t["take"] not in l.get("rejected", []): rows.append({"take": f"old {t['take']}", "raw": os.path.join(job, "takes", os.path.basename(t["file"].replace("\\", "/"))), "speak": old.get("speak", text), "say": "18-EYES"})
    def trim(r):
        y, sr = voice.read_wav(open(r["raw"], "rb").read()); s, e = voice.audible(y, sr); y = y[int(max(0, s - 0.16) * sr):int((e + 0.2) * sr)]; r["seconds"] = round(e - s, 2)
        y = voice.shorten_pauses(y, sr, 0.2 if "," in text else 0.13); s, e = voice.audible(y, sr); r["file"] = os.path.join(d, "takes", r["take"].replace(" ", "_") + ".wav"); voice.write_wav(r["file"], y, sr)
    def hear(r):
        """The listener is slow: only for takes that sound right by the numbers, and once per take."""
        c = r["file"][:-4] + ".heard.json"
        if os.path.exists(c): r.update(read(c)); return
        ws, _, off = voice.word_times(r["file"], voice.starred(text)); h = {"wrong": sum(off), "heard": [f["word"] + " " + f["why"] for f in voice.faults(ws).values()], "weak": [f["word"] for f in voice.weak_words(r["file"], voice.starred(text)).values()]}
        json.dump(h, open(c, "w", encoding="utf8")); r.update(h)
    for r in rows: trim(r)
    a, n = x["key"]["at"], x["key"]["n"]; shapes = voice.tool(voice.LISTEN, "shape.py", d, "shape", [{"file": r["file"], "text": text} for r in rows], os.path.join(d, "takes", "shape-out.json"))
    at = [g["at"] if g else [[0, 0.1]] * len(tokens(text)) for g in shapes]
    found = voice.tool(voice.LISTEN, "prosody.py", d, "prosody", [{"file": r["file"], "text": text.replace("*", ""), "key": [w[a][0], w[a + n - 1][1]], "words": w} for r, w in zip(rows, at)], os.path.join(d, "takes", "prosody-out.json"))
    for r, g, m in zip(rows, shapes, found):
        if not g or not m: r["cost"] = 999.0; continue
        m = {**m, **line_shape(g["words"]), "small": small_words(text, x["key"])}; m.update(leans_on(text, x["key"], m)); far = unlike(m, vp)
        r.update(fade=m["fade"], slide=m["slide"], flip=round(flip(g, text), 1), odd=round(odd(g, text), 2), end=m["end"], rate=m["rate"], unlike=far, words=g["words"], score=score(m, kind, vp, 0, None, None, PACE.get(l["look"], 1.0), MIDDLE.get(l["look"])))
        r["bad"] = [b for b, yes in (("fades", fades(x["kind"], m)), ("slides", m["slide"] > 9), ("rises", m["end"] > 0.5), ("another voice", far > 1.3), ("small word on top", r["flip"] > 4), ("odd", r["odd"] > 1.25)) if yes]
        r["cost"] = round(r["score"] + 4 * r["odd"] + 0.7 * max(0, r["flip"] - 1) + 1.0 * max(0, r["fade"] - 2) + 10 * len(r["bad"]), 2)
    rows.sort(key=lambda r: r["cost"]); best = [r for r in rows if r["cost"] < 900][:listen]
    with ThreadPoolExecutor(4) as ears: list(ears.map(hear, best))
    for r in best: r["bad"] += [b for b in ("misheard", "unclear") if r["wrong" if b == "misheard" else "heard"]]; r["cost"] = round(r["cost"] + 40 * r["wrong"] + 10 * bool(r["heard"]) + 1.5 * len(r["weak"]), 2)
    rows = sorted(best, key=lambda r: r["cost"]) + [r for r in rows if r not in best]; clean = sum(not r.get("bad", True) for r in rows); good = best = sorted(best, key=lambda r: r["cost"])
    tune = lambda r: np.array([[w[2] if w[2] is not None else 0, 1.0 * w[1], 8 * np.log2(w[0])] for w in r["words"]]) - np.array([[np.median([w[2] or 0 for w in r["words"]]), np.median([w[1] for w in r["words"]]), 0]])
    picks = [good[0]]; close = [r for r in good if r["cost"] < good[0]["cost"] + 6 and not r["bad"]] or good
    while len(picks) < 3:  # the next one: good, and said differently from the ones already chosen
        left = [r for r in (close if len(close) > len(picks) else good) if r not in picks]; picks.append(min(left, key=lambda r: r["cost"] - 1.5 * min(np.abs(tune(r) - tune(p)).mean() for p in picks)))
    json.dump({"line": text, "picks": [p["take"] for p in picks], "rows": rows}, open(os.path.join(d, "ranked.json"), "w", encoding="utf8"), indent=1)
    show = lambda r: f"{r['take']:8} cost {r['cost']:5.1f} score {r['score']:5.1f} fade {r['fade']:4.1f} slide {r['slide']:+5.1f} flip {r['flip']:+4.1f} odd {r['odd']:.2f} end {r['end']:+5.1f} {r['rate']:.1f} syl/s unlike {r['unlike']:.2f} weak {r['weak']} {r['bad']} | {r['speak']} | {r['say'][:40]}"
    print(f"== {name}: {len(rows)} takes, {clean} pass, {len(good)} listened to", *[("PICK " if r in picks else "     ") + show(r) for r in good[:12] + [p for p in picks if p not in good[:12]]], sep="\n", flush=True)


def label(n, sr):
    """"Candidate one", in a neutral voice that is clearly not the character's."""
    from common import http
    x, r = voice.read_wav(http(f"{os.environ.get('KOKORO_URL', 'http://127.0.0.1:8880')}/v1/audio/speech", {"model": "kokoro", "input": f"Candidate {n}.", "voice": "bf_emma", "response_format": "wav"})); from scipy.signal import resample_poly
    x = resample_poly(x, sr, r).astype(np.float32); return x * 0.09 / np.sqrt((x[np.abs(x) > 0.01] ** 2).mean())


def level(x): return x * min(0.95 / np.abs(x).max(), 0.12 / np.sqrt((x[np.abs(x) > 0.01] ** 2).mean()))


def wav(spec, name, out, start):
    """The three picks, exactly as they would sound in the video."""
    got = read(os.path.join(folder(spec, name), "ranked.json")); by = {r["take"]: r for r in got["rows"]}; parts = []
    for n, p in enumerate(got["picks"], 1): x, sr = voice.read_wav(open(by[p]["file"], "rb").read()); parts += [label(n, sr), np.zeros(int(sr * 0.35), np.float32), level(x), np.zeros(int(sr * 0.9), np.float32)]
    f = os.path.join(out, f"{start}-{name.upper()}.wav"); voice.write_wav(f, np.concatenate(parts), sr); print(f, got["picks"], flush=True)


def use(spec, n):
    """Candidate n of every line goes into its finished job. It stays as joe heard it: no louder idea word, no tempo change."""
    jobs = {}
    for name, l in spec["lines"].items(): job, script, x = the_line(spec, l); jobs.setdefault(job, (script, []))[1].append((l, x, name))
    for job, (script, mine) in jobs.items():
        rep = os.path.join(job, "takes", "report.json"); rows = read(rep)
        if not os.path.exists(rep + ".before-retakes"): shutil.copy(rep, rep + ".before-retakes")
        for q in rows: q["file"] = os.path.join(job, os.path.basename(q["file"].replace("\\", "/"))); q["best"]["file"] = os.path.join(job, "takes", os.path.basename(q["best"]["file"].replace("\\", "/")))
        for l, x, name in mine:
            got = read(os.path.join(folder(spec, name), "ranked.json")); r = next(r for r in got["rows"] if r["take"] == got["picks"][n - 1]); i = next(i for i, q in enumerate(rows) if q["text"] == x["text"]); q = rows[i]
            f = os.path.join(job, "takes", f"{l['scene']}_{l['n']}_picked{n}.wav"); shutil.copy(r["file"], f); q["best"] = {**q["best"], **{k: r[k] for k in ("fade", "slide", "end", "rate", "score")}, "take": f"picked {r['take']}", "file": f, "as_is": True, "gap": None}; q["faster"] = 1.0; q["flows"] = False
            if i + 1 < len(rows): rows[i + 1]["flows"] = False
        json.dump(rows, open(rep, "w", encoding="utf8"), indent=1, ensure_ascii=False); print("==", os.path.basename(job), flush=True); voice.assemble(script, job)


if __name__ == "__main__":
    a = argparse.ArgumentParser(); a.add_argument("what"); a.add_argument("spec"); a.add_argument("--takes", type=int, default=24); a.add_argument("--only", default=""); a.add_argument("--name", default=""); a.add_argument("--out", default=""); a.add_argument("--pick", type=int, default=1); a = a.parse_args()
    if a.what == "takes": takes(read(a.spec), a.takes)
    elif a.what == "rank":
        for name in read(a.spec)["lines"]:
            if not a.only or name in a.only.split(","): rank(read(a.spec), name)
    elif a.what == "wav":
        for name in read(a.spec)["lines"]: wav(read(a.spec), name, a.out, a.name)
    elif a.what == "use": use(read(a.spec), a.pick)
