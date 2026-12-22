"""Step 1: the narration (Qwen3-TTS), one sentence at a time. Each kind of sentence gets its own delivery (delivery.py); of six
or more takes the one whose words are all understood, that sounds like the chosen voice and whose pitch, speed and ending fit best is used. Then the word times (faster-whisper) for captions and cuts."""
import difflib, glob, io, json, os, re, subprocess
from concurrent.futures import ThreadPoolExecutor
import numpy as np
from common import CHATTERBOX, VOICE, WHISPER, http, multipart
from delivery import KINDS, MIDDLE, PACE, leans_on, lines, score, small_words, speed, stands_out, unlike, voice_print

HERE = os.path.dirname(os.path.abspath(__file__))
LISTEN = os.environ.get("PROSODY_PYTHON", r"C:\Users\joep0\AI\qwen-tts\.venv\Scripts\python.exe")  # has librosa

def read_wav(data):
    from scipy.io import wavfile
    sr, x = wavfile.read(io.BytesIO(data))  # Qwen sends whole numbers, Chatterbox fractions
    x = x.astype(np.float32) / 32768 if x.dtype == np.int16 else x.astype(np.float32)
    return (x if x.ndim == 1 else x.mean(1)), sr


def write_wav(path, x, sr):
    import wave
    x = (np.clip(x, -1, 1) * 32767).astype(np.int16)
    with wave.open(path, "wb") as w:
        w.setnchannels(1 if x.ndim == 1 else x.shape[1]); w.setsampwidth(2); w.setframerate(sr); w.writeframes(x.tobytes())


def shorten_pauses(x, sr, longest=0.34):
    """Long silences inside a line are cut to `longest` seconds, so the edit keeps its pace."""
    n = int(sr * 0.02)
    env = np.array([np.sqrt((x[i:i + n] ** 2).mean()) for i in range(0, len(x), n)])
    quiet = env < max(1e-4, env.max() * 0.03)
    keep, run = [], 0
    for i, q in enumerate(quiet):
        run = run + 1 if q else 0
        if run * 0.02 <= longest:
            keep.append(x[i * n:(i + 1) * n])
    return np.concatenate(keep)


def norm(w):
    return re.sub(r"[^a-z0-9]", "", w.lower())


NUMBERS = {"40": "forty", "1": "one", "2": "two", "3": "three", "10": "ten", "100": "hundred"}


def misheard(a, b):
    """How many written words the listener did not hear as written. A wrong word counts even when the number of words is right."""
    b = [NUMBERS.get(w, w) for w in b]
    if "".join(a) == "".join(b): return 0  # "jack pot" is "jackpot"
    return sum(max(i2 - i1, j2 - j1) for t, i1, i2, j1, j2 in difflib.SequenceMatcher(None, a, b, autojunk=False).get_opcodes() if t != "equal")


def word_times(path, text):
    body, head = multipart([("model", os.environ.get("WHISPER_MODEL", "Systran/faster-whisper-small")), ("response_format", "verbose_json"), ("timestamp_granularities[]", "word"), ("language", "en")], "file", "a.wav", open(path, "rb").read())
    heard = json.loads(http(f"{WHISPER}/v1/audio/transcriptions", body, head))["words"]
    words = text.replace("...", "... ").split()
    a, b = [norm(w) for w in words], [norm(h["word"]) for h in heard]
    at = [None] * len(words)
    for t, i1, i2, j1, j2 in difflib.SequenceMatcher(None, a, b, autojunk=False).get_opcodes():
        if t == "equal" or (t == "replace" and i2 - i1 == j2 - j1):
            for k in range(i2 - i1):
                at[i1 + k] = (heard[j1 + k]["start"], heard[j1 + k]["end"])
    missing = [w for w, t in zip(words, at) if t is None]
    known = [(i, t) for i, t in enumerate(at) if t]
    for i, t in enumerate(at):  # a word the listener missed sits between its neighbours
        if t is None:
            prev = max((k for k in known if k[0] < i), default=(-1, (0, 0)))
            nxt = min((k for k in known if k[0] > i), default=(len(at), (prev[1][1] + 0.3 * (len(at) - prev[0]),) * 2))
            step = (nxt[1][0] - prev[1][1]) / (nxt[0] - prev[0])
            at[i] = (prev[1][1] + step * (i - prev[0] - 0.5), prev[1][1] + step * (i - prev[0] + 0.5))
    wrong = misheard(a, b)
    return [{"word": re.sub(r"\*", "", w), "strong": "*" in w, "start": round(s, 3), "end": round(e, 3)} for w, (s, e) in zip(words, at)], missing, wrong


def snap(words, x, sr):
    """The listener often starts a word in the pause before it: move such a start to where the sound begins."""
    n = int(sr * 0.01)
    env = np.array([np.sqrt((x[i:i + n] ** 2).mean()) for i in range(0, len(x), n)])
    loud = env > env.max() * 0.05
    for w in words:
        a, b = int(w["start"] * 100), min(len(loud), int(w["end"] * 100))
        k = a
        while k < b:  # skip a short tail of the word before, then the silence
            if not loud[k]:
                j = k
                while j < b and not loud[j]: j += 1
                if j - k >= 6 and k - a <= 14 and j < b: w["start"] = round(j / 100, 3)
                k = j
            else: k += 1


def tempo(x, sr, speed):
    """Faster speech at the same pitch (ffmpeg's atempo)."""
    import av
    g = av.filter.Graph()
    src = g.add_abuffer(sample_rate=sr, format="flt", layout="mono", time_base="1/%d" % sr)
    at, sink = g.add("atempo", f"{speed:.4f}"), g.add("abuffersink")
    src.link_to(at); at.link_to(sink); g.configure()
    fr = av.AudioFrame.from_ndarray(x.astype(np.float32)[None], format="flt", layout="mono"); fr.sample_rate = sr; fr.pts = 0
    g.push(fr); g.push(None)
    out = []
    while True:
        try: out.append(g.pull().to_ndarray().reshape(-1))
        except (av.error.EOFError, av.error.BlockingIOError): break
    return np.concatenate(out)


def starred(text):
    return re.sub(r"\*([^*]+)\*", lambda m: " ".join(f"*{w}*" for w in m[1].split()), text)


def tool(python, script, job, name, spec, out=None):
    p = os.path.join(job, "takes", name + ".json"); json.dump(spec, open(p, "w", encoding="utf8"))
    r = subprocess.run([python, os.path.join(HERE, script), p] + ([out] if out else []), capture_output=True, text=True, errors="replace")
    if r.returncode: raise RuntimeError(f"{script} failed: {r.stderr[-800:]}")
    return json.load(open(out)) if out else None


def spoken(text, breath=False, cta=False):
    """The words for the voice: no stars, a real ellipsis (the server would cut the line at three dots) and, for advice, a breath before the key word."""
    if cta: text = re.sub(r"\*?\b([A-Z]{3,})\b\*?", lambda m: f'"{m[1].lower()}"', text)  # "Comment CLOSED" ran together as "comment slow" in every take
    if breath: text = re.sub(r"(?<=[a-z]) \*", "… *", text, count=1)
    return text.replace("*", "").replace("...", "…")


def say(line, take, look, seed):
    """One take. Qwen follows the spoken direction. If its server is down the run stops: another voice in the middle of a video is worse than no video.
    With VOICE_STANDIN=1 Chatterbox reads the lines instead, with its emotion settings."""
    breath = line["kind"] == "advice" and take % 2 == 1
    try: return http(f"{VOICE}/tts", {"text": spoken(line["speak"] if "speak" in line and take % 2 else line["text"], breath and "speak" not in line, line["kind"] == "cta"), "voice": look, "instruct": line["say"][take % len(line["say"])], "seed": seed + take, "temperature": 0.75})
    except OSError as e:
        if os.environ.get("VOICE_STANDIN") != "1": raise RuntimeError(f"Qwen3-TTS on {VOICE} does not answer ({e}). Start it and run this again: the takes so far are kept.")
        print(f"  Qwen3-TTS did not answer ({e}); Chatterbox reads this line", flush=True)
        ex, cfg, temp = KINDS[line["kind"]]["chatterbox"]
        return http(f"{CHATTERBOX}/tts", {"text": line["text"].replace("*", ""), "voice": {"koda": "am_onyx", "rex": "am_puck", "vexa": "af_nova"}.get(look, ""), "exaggeration": ex, "cfg_weight": cfg, "temperature": temp, "seed": seed + take})


def key_gap(words):
    """The silence before the first strong word."""
    k = next((i for i, w in enumerate(words) if w["strong"]), 0)
    return words[k]["start"] - words[k - 1]["end"] if k else None


def border(x, sr, words, k):
    """The listener ends a word too early (inside "for|ty"). The real border with the next word is the softest moment just after that."""
    n = int(sr * 0.01); a = int(max(words[k - 1]["end"] + 0.03, words[k - 1]["start"] + 0.24) * 100); b = min(a + 24, len(x) // n - 5)
    if b > a: words[k - 1]["end"] = words[k]["start"] = round((a + int(np.argmin([(x[(i - 1) * n:(i + 2) * n] ** 2).mean() for i in range(a, b)]))) / 100, 2)


def key_span(words, key, end=0):
    """The seconds in which a line's idea word (or two) is said. The listener cuts the last word short, so that one runs to the line's end."""
    ws = words[key["at"]:key["at"] + key["n"]]
    return [ws[0]["start"], max(end, ws[-1]["end"]) if key["at"] + key["n"] == len(words) else ws[-1]["end"]]


def stress(l, src, dst):
    """A short held breath in front of the scene's main idea, and the idea word a little louder. Returns the word's new place."""
    x, sr = read_wav(open(src, "rb").read()); x = x.copy(); (a, b), m = l["best"]["key"], l["best"]; up = float(np.clip(3.0 - m.get("key_db", 0), 0.5, 5.5))
    lean, t = leans_on(l["text"], l["key"], m), np.arange(len(x)) / sr; l["softened"] = []
    if "over_db" in lean and not l.get("pinned"):  # (lines joe approved stay as they are) a small word that is still nearly as loud as the idea word is turned down, at most 5 dB
        top = max(m["words"][i][0] for i in range(l["key"]["at"], l["key"]["at"] + l["key"]["n"]) if m["words"][i][0] is not None) + up
        for i, w in enumerate(m["small"]):
            less = float(np.clip(m["words"][i][0] - (top - 4.0), 0, 5)) if w and m["words"][i][0] is not None else 0
            if less > 0.3: p, q = m["spans"][i]; x *= 10 ** (-less * np.clip(np.minimum((t - p + 0.03) / 0.03, (q + 0.03 - t) / 0.03), 0, 1) / 20); l["softened"].append([w, round(less, 1)])
    run = 0  # words said in one go before it: after a single short one a held breath only blurs both ("just | next")
    for w in l["text"].replace("...", "... ").split()[:l["key"]["at"]]: run = 0 if w[-1] in ".,!?" else run + 1
    if l["key"]["big"] and run > 1:
        n = int(sr * 0.01); lo = max(0, int((a - 0.07) * 100)); env = np.array([np.sqrt((x[i * n:(i + 1) * n] ** 2).mean()) for i in range(len(x) // n)])
        k = lo + int(np.argmin(env[lo:int(a * 100) + 3])); gap = l["best"]["key_gap"] or 0
        if env[k] < env.max() * 0.3 and gap < 0.16:  # only where the voice already dips, so no sound is cut in half
            cut = int((k + 0.5) * n); f = int(sr * 0.012); hold = int(sr * (0.17 - max(0, gap))); left, right = x[:cut].copy(), x[cut:].copy()
            left[-f:] *= np.linspace(1, 0, f); right[:f] *= np.linspace(0, 1, f); x = np.concatenate([left, np.zeros(hold, x.dtype), right]); a, b = max(a, k / 100) + hold / sr, b + hold / sr
    t = np.arange(len(x)) / sr
    k = np.clip(np.minimum((t - a + 0.04) / 0.04, (b + 0.05 - t) / 0.05), 0, 1); x *= 10 ** (up * k / 20)
    write_wav(dst, x * min(1, 0.95 / np.abs(x).max()), sr)
    return [round(a, 3), round(b, 3)], round(up, 1)


def record(script, job, seed=11, takes=5, most=15):
    """The best take of every sentence goes to line_<scene>_<n>.wav; all numbers go to takes/report.json. Takes of a sentence whose words,
    kind and directions did not change since the last report are used again. Takes are made in rounds of five: a line stops as soon as it has a good one."""
    d = os.path.join(job, "takes"); os.makedirs(d, exist_ok=True); look = script["look"]; vp = voice_print(look)
    todo = [{**l, "scene": i, "n": k} for i, sc in enumerate(lines(script)) for k, l in enumerate(sc)]
    old = os.path.join(d, "report.json"); same = lambda l: (l["scene"], l["n"], l["text"], l["kind"], l["say"])
    was = json.load(open(old, encoding="utf8")) if os.path.exists(old) else []; kept = [same(l) for l in was]; level = [None]
    for l in todo:  # takes made for other words or directions are no longer candidates
        if same(l) not in kept:
            for f in glob.glob(os.path.join(d, f"{l['scene']}_{l['n']}_*.wav")): os.remove(f)
        else:  # takes that were measured for the same idea word need no second listening
            w = was[kept.index(same(l))]; l["takes"] = [t for t in w.get("takes", []) if w["key"] == l["key"] and "spans" in t and os.path.exists(os.path.join(d, os.path.basename(t["file"])))]
    save = lambda: json.dump(todo, open(old, "w", encoding="utf8"), indent=1, ensure_ascii=False); save()  # a run that is stopped goes on with the takes it has
    pins = os.path.join(d, "approved.json"); pins = json.load(open(pins, encoding="utf8")) if os.path.exists(pins) else {}  # {"sentence": take}: joe liked these, so they stay
    def check(f, l):
        x, sr = read_wav(open(f, "rb").read()); words, _, wrong = word_times(f, starred(l["text"])); snap(words, x, sr)
        if "peak" in KINDS[l["kind"]] and l["key"]["at"] + l["key"]["n"] < len(words): border(x, sr, words, l["key"]["at"] + l["key"]["n"])
        return wrong, key_gap(words), key_span(words, l["key"], len(x) / sr), [[w["start"], w["end"]] for w in words]
    def batch(rows, name):
        """Takes on the card one by one; the listener (on the processor) checks each while the next is made."""
        made = []
        with ThreadPoolExecutor(4) as ears:
            for l in rows:
                have = len(l.setdefault("takes", [])); old = len(glob.glob(os.path.join(d, f"{l['scene']}_{l['n']}_*.wav"))) if same(l) in kept and not have else 0
                for t in [pins[l["text"]]] if l["text"] in pins else range(have, max(old, have + takes)):
                    f = os.path.join(d, f"{l['scene']}_{l['n']}_{t}.wav")
                    if not os.path.exists(f):
                        data = say(l, t, look, seed + l["scene"] * 100 + l["n"] * 10)
                        with open(f, "wb") as o: o.write(data)
                    made.append((l, t, f, ears.submit(check, f, l)))
        heard = [c.result() for *_, c in made]
        found = tool(LISTEN, "prosody.py", job, name, [{"file": f, "text": l["text"].replace("*", ""), "key": h[2], "words": h[3]} for (l, _, f, _), h in zip(made, heard)], os.path.join(d, name + "-out.json"))
        if level[0] is None: level[0] = float(np.median([m["db"] for (l, *_), m in zip(made, found) if m and l["kind"] == "plain"] or [-20]))
        for (l, t, f, _), (wrong, gap, key, spans), m in zip(made, heard, found):
            m = {**m, **leans_on(l["text"], l["key"], m), "small": small_words(l["text"], l["key"]), "spans": spans} if m else m
            l["takes"].append({"take": t, "file": f, "wrong": wrong, "key_gap": gap, "key": key, **(m or {"silent": True})})
        rate(); save()
    def rate():
        for l in todo:
            for t in l.get("takes", []): t.update(leans_on(l["text"], l["key"], t)); t["score"] = score(None if t.get("silent") else t, l["kind"], vp, t["wrong"], t["key_gap"], level[0], PACE.get(look, 1.0), MIDDLE.get(look))
    for l in todo:
        if l["text"] in pins: l["takes"] = [t for t in l.get("takes", []) if t["take"] == pins[l["text"]]]
    known = [t["db"] for l in todo if l["kind"] == "plain" for t in l.get("takes", []) if "db" in t]
    if known: level[0] = float(np.median(known))
    new = [l for l in todo if not l.get("takes")]
    if new: batch(new, "round1")
    rate()
    for n in range(2, 9):
        weak = [l for l in todo if l["text"] not in pins and min(t["score"] for t in l["takes"]) > 3.5 and len(l["takes"]) < max(most, KINDS[l["kind"]].get("takes", 0) + 8)]
        if not weak: break
        print(f"  round {n}, {len(weak)} lines:", "; ".join(l["text"] for l in weak), flush=True); batch(weak, f"round{n}")
    http(f"{VOICE}/free", b"", method="POST")
    for l in todo: l["best"] = min(l["takes"], key=lambda t: t["score"]); l["pinned"] = l["text"] in pins; l["file"] = os.path.join(job, f"line_{l['scene']}_{l['n']}.wav")
    save()
    for l in todo: f = l["best"]; print(f"  {l['kind']:8} take {f['take']:2} {f['hz']:5.0f} Hz, end {f.get('end', 0):+5.1f}, {f['rate']:.1f} syl/s, {f['db']:.0f} dB, unlike the voice {unlike(f, vp):.2f}, misheard {f['wrong']}, score {f['score']:5.1f}, small word {max(f.get('over_db', -9), f.get('over_st', -9)):+.1f}, {len(l['takes'])} takes: {l['text']}", flush=True)


def emphasis(rows, scenes, job):
    """Listens to the finished track: does every idea word stand out from its line, and is no small word louder than its line's idea word or than the
    main idea of its scene?"""
    f = os.path.join(job, "voice.wav"); spec = []; ls = [x for s in scenes for x in s["lines"]]
    for x in ls: spec.append({"file": f, "start": x["start"], "end": x["end"], "text": x["text"].replace("*", ""), "key": [x["key"][0] - x["start"], x["key"][1] - x["start"]], "words": [[w["start"] - x["start"], w["end"] - x["start"]] for s in scenes for w in s["words"] if x["start"] <= w["start"] < x["end"]]})
    found = tool(LISTEN, "prosody.py", job, "track", spec, os.path.join(job, "takes", "track-out.json")); by = {id(x): m for x, m in zip(ls, found)}
    loud = lambda x: max([v[0] for v in by[id(x)]["words"][x["at"]["at"]:x["at"]["at"] + x["at"]["n"]] if v[0] is not None] or [-99])
    for s in scenes:
        main = max(s["lines"], key=lambda x: (x["at"]["big"], not x["at"].get("quiet"), loud(x)))
        for x in s["lines"]:
            own = leans_on(x["text"], x["at"], by[id(x)]); small = [(v[0], w) for v, w in zip(by[id(x)]["words"], small_words(x["text"], x["at"])) if w and v[0] is not None]
            x["small_word"] = {**own, "over_main": round(max(small)[0] - loud(main), 2)} if small else {}
            if own.get("over_db", -9) > 0 or x["small_word"].get("over_main", -9) > 0: print(f"  LEANS on \"{max(small)[1]}\": {x['text']} {x['small_word']}", flush=True)
    for x, m in zip(ls, found):
        whole = len(x["idea"].split()) == len(x["text"].split()); x.update(measured=m, stands_out=whole or stands_out(m)); print(f"  {'line' if whole else 'ok  ' if x['stands_out'] else 'WEAK'} {x['idea']:15} {m.get('key_st', 0):+5.1f} st {m.get('key_db', 0):+5.1f} dB  {x['kind']}: {x['text']}", flush=True)


def assemble(script, job):
    """Joins the sentences: a pause that fits the kind of line before each (a beat before a punchline), even loudness, and a slightly
    quicker pace for slow lines. Then the word times."""
    rows = json.load(open(os.path.join(job, "takes", "report.json"), encoding="utf8")); lead, tail = 0.08, 0.75; parts = []
    for l in rows:
        # No pitch or length processing: that changes how the voice sounds. The idea word only gets louder, the main idea a held breath.
        l["key_seconds"], l["key_louder"] = stress(l, l["best"]["file"], l["file"])
        k = KINDS[l["kind"]]; x, sr = read_wav(open(l["file"], "rb").read()); x = shorten_pauses(x, sr, k["pause"])
        x = x * min(0.95 / np.abs(x).max(), 0.12 * 10 ** (k["db"] / 20) / np.sqrt((x[np.abs(x) > 0.01] ** 2).mean()))
        n = int(sr * 0.008); x[:n] *= np.linspace(0, 1, n); x[-n:] *= np.linspace(1, 0, n); parts.append(x)
    gaps = [lead] + [l.get("gap", KINDS[l["kind"]]["gap"]) for l in rows[1:]]
    # Only a line that is slower than its kind should be is hurried, by 10% at most (round 5 ran 12% faster as a whole).
    speeds = [float(np.clip(speed(l["best"], l["kind"], PACE.get(script["look"], 1.0)) / l["best"]["rate"], 1.0, 1.1)) for l in rows]
    def timed(l, x):
        p = l["file"].replace("line_", "said_"); write_wav(p, x, sr); words, _, wrong = word_times(p, starred(l["text"])); snap(words, x, sr)
        return words, wrong
    parts = [tempo(x, sr, q) if q > 1.005 else x for x, q in zip(parts, speeds)]
    with ThreadPoolExecutor(2) as pool: heard = list(pool.map(timed, rows, parts))
    track, t, out = [], 0.0, []
    for l, x, g, q, (words, wrong) in zip(rows, parts, gaps, speeds, heard):
        if l["scene"] == len(out): out.append({"start": round(t, 3), "words": [], "lines": [], "misheard": 0})
        track += [np.zeros(int(g * sr), np.float32), x.astype(np.float32)]; a = t + g; t = a + len(x) / sr; s = out[-1]
        key = l["key"]; mine = [{**w, "start": round(w["start"] + a, 3), "end": round(w["end"] + a, 3), "key": (0 if key.get("quiet") else 2 if key["big"] else 1) if key["at"] <= i < key["at"] + key["n"] else 0} for i, w in enumerate(words)]; s["words"] += mine; span = mine[key["at"]:key["at"] + key["n"]]; s["misheard"] += wrong
        s["lines"].append({"kind": l["kind"], "text": l["text"], "start": round(a, 3), "end": round(t, 3), "idea": " ".join(w["word"].strip(".,!?") for w in span), "key": [span[0]["start"], round(t, 3) if span[-1] is mine[-1] else span[-1]["end"]], "faster": round(q, 3), "at": key, "softened": l["softened"]}); s["end"] = round(t, 3)
    for a, b in zip(out, out[1:]): a["end"] = b["start"]
    t += tail; out[-1]["end"] = round(t, 3); track.append(np.zeros(int(tail * sr), np.float32))
    write_wav(os.path.join(job, "voice.wav"), np.concatenate(track), sr)
    emphasis(rows, out, job)
    json.dump({"seconds": round(t, 3), "scenes": out}, open(os.path.join(job, "voice.json"), "w", encoding="utf8"), indent=1)
    print(f"  {t:.1f} s; misheard words per scene: {[o['misheard'] for o in out]}", flush=True)


def make(script, job):
    record(script, job); assemble(script, job)
