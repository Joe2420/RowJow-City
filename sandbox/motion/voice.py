"""Step 1: the narration (Qwen3-TTS). Up to three neighbouring sentences are read in one take, so the rhythm between them is the voice's own (joe on
round 9: Rex's pauses between phrases feel off); each take is then cut into its sentences, and every sentence is judged by its kind (delivery.py): are all
words understood, does it sound like the chosen voice, do pitch, speed and ending fit? Then the word times (faster-whisper) for captions and cuts.
  python voice.py --rhythm <job folder> ...     lists the silences of finished voice tracks
  python voice.py --words <job folder> ...      lists the words that are not said clearly (pronounce.py)"""
import difflib, glob, io, json, os, re, shutil, subprocess, sys
from concurrent.futures import ThreadPoolExecutor
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import CHATTERBOX, VOICE, WHISPER, http, multipart, wait_for_player
from delivery import KINDS, MIDDLE, PACE, choose, fades, groups, leans_on, lift, line_shape, lines, pause, rises, score, small_words, speed, stands_out, together, tokens, unlike, voice_print
from pronounce import agree, bare, fails, rejoin, respell, why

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


def quiet_runs(x, sr, under=24.0, least=0.04):
    """The stretches the ear hears as silence: [start, end] in seconds, `under` dB below the loud parts. A word's soft tail counts as silence."""
    n = sr // 100; e = np.sqrt((x[:len(x) // n * n].reshape(-1, n) ** 2).mean(1)); e = np.convolve(e, np.ones(3) / 3, "same")
    q = np.concatenate([[False], e < np.percentile(e, 95) * 10 ** (-under / 20), [False]]).astype(int); d = np.diff(q)
    return [[a / 100, b / 100] for a, b in zip(np.where(d == 1)[0], np.where(d == -1)[0]) if b - a >= least * 100]


def audible(x, sr):
    """Where a line is heard to start and to end, in seconds."""
    r = quiet_runs(x, sr); end = len(x) // (sr // 100) / 100
    return (r[0][1] if r and r[0][0] == 0 and r[0][1] < end else 0.0), (r[-1][0] if r and r[-1][1] >= end and r[-1][0] > 0 else len(x) / sr)


def shorten_pauses(x, sr, longest=0.14):
    """Hesitations inside a line are cut to `longest` seconds. The middle of the silence goes and the two sides overlap softly, so no breath is chopped off."""
    s, e = audible(x, sr); f = int(sr * 0.02)
    for a, b in reversed([r for r in quiet_runs(x, sr) if r[0] > s and r[1] < e and r[1] - r[0] > longest + 0.03]):
        i, j = int((a + longest * 0.6) * sr) + f // 2, int((b - longest * 0.4) * sr) - f // 2; k = np.linspace(0, 1, f, dtype=np.float32)
        x = np.concatenate([x[:i - f], x[i - f:i] * np.sqrt(1 - k) + x[j:j + f] * np.sqrt(k), x[j + f:]])
    return x


def room(n, sr, db=-58.0):
    """The sound of a quiet room, as soft as the air in the takes themselves: under the whole track, so a pause is never dead."""
    from scipy.signal import butter, sosfilt
    x = sosfilt(butter(1, [120, 2500], "band", fs=sr, output="sos"), np.random.default_rng(3).standard_normal(n))
    return (x / x.std() * 10 ** (db / 20)).astype(np.float32)


def lay(parts, gaps, sr, lead=0.08, tail=0.75):
    """Puts the lines on one track so that exactly gaps[i] seconds of silence are heard before line i (gaps[0] is not used). A line keeps a bit of its
    own air on both sides, faded into the room tone. Returns the track and every line's [heard from, heard to]."""
    spans = [audible(x, sr) for x in parts]; t, at = lead, []
    for i, (s, e) in enumerate(spans):
        if i: t += gaps[i]
        at.append([t, t + e - s]); t = at[-1][1]
    out = room(int((t + tail) * sr) + 1, sr)
    for i, (x, (s, e), (a, b)) in enumerate(zip(parts, spans, at)):
        before, after = min(s, a if not i else gaps[i] * 0.6), min(len(x) / sr - e, tail if i == len(parts) - 1 else gaps[i + 1] * 0.7)
        y = x[int((s - before) * sr):int((e + after) * sr)].astype(np.float32).copy(); p, q = max(int(before * 0.7 * sr), int(0.004 * sr)), max(int(after * 0.7 * sr), int(0.008 * sr))
        y[:p] *= np.linspace(0, 1, p); y[-q:] *= np.linspace(1, 0, q); k = int((a - before) * sr); y = y[:len(out) - k]; out[k:k + len(y)] += y
    return out, at


def norm(w):
    return re.sub(r"[^a-z0-9]", "", w.lower())


SAME = {"wanna": "want to", "gonna": "going to"}  # the listener's spelling of the same words
from pronounce import two as _two
NUMBERS = {**{str(n): _two(n) for n in range(100) if " " not in _two(n)}, "100": "hundred"}  # the listener writes "20" for "twenty" (25 Dec: flagged as misheard)


def misheard(a, b):
    """Per written word: how much the listener did not hear as written. A wrong word counts even when the number of words is right."""
    b = [NUMBERS.get(w, w) for w in b]; off = [0] * len(a)
    if "".join(a) == "".join(b): return off  # "jack pot" is "jackpot"
    for t, i1, i2, j1, j2 in difflib.SequenceMatcher(None, a, b, autojunk=False).get_opcodes():
        if t != "equal": off[min(i1, len(a) - 1)] += max(i2 - i1, j2 - j1)
    return off


def word_times(path, text):
    """Where every written word is said: (words, the missing ones, how much was misheard per word). A word that is not clear has a "flag"."""
    body, head = multipart([("model", os.environ.get("WHISPER_MODEL", "Systran/faster-whisper-small")), ("response_format", "verbose_json"), ("timestamp_granularities[]", "word"), ("language", "en")], "file", "a.wav", open(path, "rb").read())
    heard = json.loads(http(f"{WHISPER}/v1/audio/transcriptions", body, head))["words"]
    heard = [{"word": p, "probability": h.get("probability", 1), "start": h["start"] + (h["end"] - h["start"]) * k / len(ps), "end": h["start"] + (h["end"] - h["start"]) * (k + 1) / len(ps)} for h in heard for ps in [SAME.get(norm(h["word"]), h["word"]).split() or [h["word"]]] for k, p in enumerate(ps)]
    heard = rejoin(heard, text); words = text.replace("...", "... ").split()
    a, b = [norm(w) for w in words], [norm(h["word"]) for h in heard]
    at = [None] * len(words); off = misheard(a, b); flags = [{"word": re.sub(r"[*.,!?…]", "", w), "why": "misheard", "heard": ""} if o else None for w, o in zip(words, off)]
    for t, i1, i2, j1, j2 in difflib.SequenceMatcher(None, a, b, autojunk=False).get_opcodes():
        if t == "equal" or (t == "replace" and i2 - i1 == j2 - j1):
            for k in range(i2 - i1):
                h = heard[j1 + k]; at[i1 + k] = (h["start"], h["end"])
                if t == "equal" and not flags[i1 + k] and (y := why(a[i1 + k] if "'" not in words[i1 + k] else words[i1 + k].strip("*.,!?"), h["probability"], h["end"] - h["start"])): flags[i1 + k] = {"word": re.sub(r"[*.,!?…]", "", words[i1 + k]), "why": y, "p": round(h["probability"], 2), "seconds": round(h["end"] - h["start"], 2)}
        if t != "equal" and flags[min(i1, len(words) - 1)]: flags[min(i1, len(words) - 1)]["heard"] = " ".join(b[j1:j2]) or "nothing"
    missing = [w for w, t in zip(words, at) if t is None]
    known = [(i, t) for i, t in enumerate(at) if t]
    for i, t in enumerate(at):  # a word the listener missed sits between its neighbours
        if t is None:
            prev = max((k for k in known if k[0] < i), default=(-1, (0, 0)))
            nxt = min((k for k in known if k[0] > i), default=(len(at), (prev[1][1] + 0.3 * (len(at) - prev[0]),) * 2))
            step = (nxt[1][0] - prev[1][1]) / (nxt[0] - prev[0])
            at[i] = (prev[1][1] + step * (i - prev[0] - 0.5), prev[1][1] + step * (i - prev[0] + 0.5))
    return [{"word": re.sub(r"\*", "", w), "strong": "*" in w, "start": round(s, 3), "end": round(e, 3), **({"flag": f} if f else {})} for w, (s, e), f in zip(words, at, flags)], missing, off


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


def shapes(job, name, spec):
    """Per line {"fade", "slide"} (shape.py: word lengths, loudness and pitch, with exact word borders). Without the Kokoro server it is empty and the run goes on."""
    try: got = tool(LISTEN, "shape.py", job, name + "-shape", spec, os.path.join(job, "takes", name + "-shape-out.json"))
    except RuntimeError as e: print(f"  NOT checked for fading endings: {str(e).strip().splitlines()[-1]}", flush=True); return [{} for _ in spec]
    return [line_shape(g["words"]) if g else {} for g in got]


def spoken(text, cta=False):
    """The words for the voice: no stars and a real ellipsis (the server would cut the line at three dots)."""
    if cta: text = re.sub(r"\*?\b([A-Z]{3,})\b\*?", lambda m: f'"{m[1].lower()}"', text)  # "Comment CLOSED" ran together as "comment slow" in every take
    return text.replace("*", "").replace("...", "…")


def whole(text):
    """The voice server reads sentence by sentence and puts pure silence between them. An invisible character after the full stop keeps them in one take."""
    return re.sub(r"(?<=[.!?])\s+", "\u200b ", text)


def faults(ws):
    """{word number: its flag} for a list of words."""
    return {i: w["flag"] for i, w in enumerate(ws) if "flag" in w}


def weak_words(path, text, tag=""):
    """The strict listener: the same sound twice under soft noise, like a phone in a busy room. A word that both times is not heard well is weak. In clean
    sound the listener guesses it from the sentence: it did not notice round 10's "And the bad thing?" and "Three slow breaths" every time."""
    from scipy.signal import butter, sosfilt
    x, sr = read_wav(open(path, "rb").read()); x = np.pad(x, int(sr * 0.3)); r = np.sqrt((x[np.abs(x) > 0.01] ** 2).mean()) if (np.abs(x) > 0.01).any() else 0.05; got = []
    for seed in (1, 2):
        z = sosfilt(butter(1, [150, 3500], "band", fs=sr, output="sos"), np.random.default_rng(seed).standard_normal(len(x))); p = f"{path[:-4]}{tag}_noise{seed}.wav"
        write_wav(p, (x + z / z.std() * r * 0.5) * 0.6, sr); got.append(faults(word_times(p, text)[0])); os.remove(p)
    return {i: f for i, f in got[0].items() if i in got[1]}


def say(row, look_say, take, look, seed):
    """One take of one to three sentences. Qwen follows the spoken direction. If its server is down the run stops: another voice in the middle of a video is worse than no video.
    With VOICE_STANDIN=1 Chatterbox reads the lines instead, with its emotion settings."""
    wait_for_player()
    text = whole(" ".join(respell(spoken(l["speak"] if "speak" in l and take % 2 else l["text"], l["kind"] == "cta"), look) for l in row))
    try: return http(f"{VOICE}/tts", {"text": text, "voice": look, "instruct": look_say[take % len(look_say)], "seed": seed + take, "temperature": 0.75})
    except OSError as e:
        if os.environ.get("VOICE_STANDIN") != "1": raise RuntimeError(f"Qwen3-TTS on {VOICE} does not answer ({e}). Start it and run this again: the takes so far are kept.")
        print(f"  Qwen3-TTS did not answer ({e}); Chatterbox reads this line", flush=True)
        ex, cfg, temp = KINDS[row[-1]["kind"]]["chatterbox"]
        return http(f"{CHATTERBOX}/tts", {"text": " ".join(l["text"] for l in row).replace("*", ""), "voice": {"koda": "am_onyx", "rex": "am_puck", "vexa": "af_nova"}.get(look, ""), "exaggeration": ex, "cfg_weight": cfg, "temperature": temp, "seed": seed + take})


BATCH = int(os.environ.get("VOICE_BATCH", 5))  # the missing takes of a line are made in one call to /tts_many (measured 26 Dec: README, "Faster voice"); 1: one at a time


def say_many(row, look_say, ts, look, seed):
    """The takes ts of one row in one call, as say() would make them one by one; None if the server has no /tts_many (then say() is used)."""
    import base64
    items = [{"text": whole(" ".join(respell(spoken(l["speak"] if "speak" in l and t % 2 else l["text"], l["kind"] == "cta"), look) for l in row)), "instruct": look_say[t % len(look_say)]} for t in ts]
    wait_for_player()
    try: got = json.loads(http(f"{VOICE}/tts_many", {"items": items, "voice": look, "seed": seed + ts[0], "temperature": 0.75, "batch": BATCH}))
    except Exception as e: print(f"  /tts_many did not work ({str(e)[:60]}), one take at a time", flush=True); return None
    return [base64.b64decode(w) for w in got["wavs"]]


def settle(ws, s, e):
    """Keeps a sentence's words inside [s, e]. The listener sometimes puts a word in the silence next to its sentence: it then shares the place of its
    neighbour, by the number of letters."""
    ws = [{**w, "start": min(max(s, w["start"]), e), "end": min(max(s, w["end"]), e)} for w in ws]
    for i, w in enumerate(ws):
        if w["end"] - w["start"] >= 0.08 or len(ws) == 1: continue
        a = i - 1 if i and (i == len(ws) - 1 or w["start"] - s > e - w["end"]) else i + 1 if i + 1 < len(ws) else i - 1; one, two = (ws[a], w) if a < i else (w, ws[a])
        p, q = min(one["start"], two["start"]), max(one["end"], two["end"], e if two is ws[-1] else 0); k = len(one["word"]) / (len(one["word"]) + len(two["word"])); one["start"], two["end"] = p, q; one["end"] = two["start"] = p + (q - p) * k
    if len(ws) == 1: ws[0]["start"], ws[0]["end"] = s, e
    return [{**w, "start": round(w["start"], 3), "end": round(w["end"], 3)} for w in ws]


def split(x, sr, words, counts):
    """Cuts a take into its sentences, in the silence between them. Returns per sentence {"from", "to", "gap"}: its place in the take and the silence
    heard before it (0: the voice ran on)."""
    runs = quiet_runs(x, sr, least=0.03); cuts, i = [], 0
    for c in counts[:-1]:
        i += c; a, b = words[i - 1], words[i]; lo, hi = (a["start"] + a["end"]) / 2, max(b["start"] + 0.12, (b["start"] + b["end"]) / 2)
        near = [r for r in runs if r[1] > lo and r[0] < hi and r[0] > 0]
        if near: r = max(near, key=lambda r: r[1] - r[0]); cuts.append((r[0] + (r[1] - r[0]) * 0.6, r[1] - r[0]))
        else:
            n = sr // 100; p, q = int(lo * 100), max(int(lo * 100) + 1, int(hi * 100)); cuts.append(((p + int(np.argmin([(x[k * n:(k + 1) * n] ** 2).mean() for k in range(p, q)]))) / 100, 0.0))
    at = [0.0] + [float(c) for c, _ in cuts] + [len(x) / sr]
    for k in range(1, len(at) - 1): at[k] = min(max(at[k], at[k - 1]), at[-1])  # a sentence the voice skipped is an empty piece
    return [{"from": a, "to": b, "gap": None if k == 0 else round(float(cuts[k - 1][1]), 3)} for k, (a, b) in enumerate(zip(at, at[1:]))]


def key_gap(words):
    """The silence before the first strong word."""
    k = next((i for i, w in enumerate(words) if w["strong"]), 0)
    return words[k]["start"] - words[k - 1]["end"] if k else None


def border(x, sr, words, k):
    """The listener ends a word too early (inside "for|ty"). The real border with the next word is the softest moment just after that."""
    n = int(sr * 0.01); a = int(max(words[k - 1]["end"] + 0.03, words[k - 1]["start"] + 0.24) * 100); b = min(a + 24, len(x) // n - 5)
    if b > a: words[k - 1]["end"] = words[k]["start"] = round((a + int(np.argmin([(x[(i - 1) * n:(i + 2) * n] ** 2).mean() for i in range(a, b)]))) / 100, 2)


def last_border(x, sr, a, b):
    """Where an idea word gives way to one last small word ("proud | of."), between a and b seconds: the deepest dip that is at least 4 dB under both
    sides, or None. The listener put it 0.14 s late, so "of" was made louder together with "proud"."""
    n = sr // 100; e = 20 * np.log10(np.sqrt((x[:len(x) // n * n].reshape(-1, n) ** 2).mean(1)) + 1e-6); e = np.convolve(e, np.ones(3) / 3, "same"); lo, hi = int((a + 0.15) * 100), min(int(b * 100), len(e)) - 4
    deep = [(min(e[int(a * 100):k].max(), e[k + 1:hi + 4].max()) - e[k], k) for k in range(lo, hi)]; d, k = max(deep, default=(0, 0)); return k / 100 if d >= 4 else None


def key_span(words, key, end=0):
    """The seconds in which a line's idea word (or two) is said. The listener cuts the last word short, so that one runs to the line's end."""
    ws = words[key["at"]:key["at"] + key["n"]]
    return [ws[0]["start"], max(end, ws[-1]["end"]) if key["at"] + key["n"] == len(words) else ws[-1]["end"]]


def stress(l, src, dst):
    """A short held breath in front of the scene's main idea, and the idea word a little louder. Returns the word's new place."""
    x, sr = read_wav(open(src, "rb").read()); x = x.copy()
    if l["best"].get("as_is"): l["softened"] = []; write_wav(dst, x, sr); return l["best"]["key"], 0.0  # joe picked this sound by ear: it stays exactly so
    (a, b), m = l["best"]["key"], l["best"]; j = l["key"]["at"] + l["key"]["n"]; up = lift(float(np.clip(3.0 - m.get("key_db", 0), 0.5, 5.5)), {} if l.get("pinned") else m, j == len(tokens(l["text"])))
    if j == len(m.get("small", [])) - 1 and m["small"][j] and (k := last_border(x, sr, m["spans"][j - 1][0], audible(x, sr)[1])):
        n = sr // 100; e = np.convolve(np.sqrt((x[:len(x) // n * n].reshape(-1, n) ** 2).mean(1)), np.ones(5) / 5, "same"); b = k; m = {**m, "spans": [list(p) for p in m["spans"]], "words": [list(w) for w in m["words"]]}
        m["spans"][j - 1][1], m["spans"][j] = k, [k, audible(x, sr)[1]]
        for i in (j - 1, j): p, q = m["spans"][i]; m["words"][i][0] = round(20 * float(np.log10(np.percentile(e[int(p * 100):max(int(p * 100) + 3, int(q * 100))], 90) + 1e-9)), 2)
    lean, t = leans_on(l["text"], l["key"], m), np.arange(len(x)) / sr; l["softened"] = []
    if "over_db" in lean and m.get("small") and not l.get("pinned"):  # (lines joe approved stay as they are) a small word that is still nearly as loud as the idea word is turned down, at most 5 dB
        top = max(m["words"][i][0] for i in range(l["key"]["at"], l["key"]["at"] + l["key"]["n"]) if m["words"][i][0] is not None) + up
        for i, w in enumerate(m["small"]):
            near = next((v[0] for j, v in list(enumerate(m["words"]))[i + 1:] if not m["small"][j] and v[0] is not None), None)  # the word it leads to
            if near is None: near = next((v[0] for j, v in reversed(list(enumerate(m["words"]))[:i]) if not m["small"][j] and v[0] is not None), None)  # or, at the end of a line, the one it follows: "proud of"
            less = float(np.clip(max(m["words"][i][0] - (top - 4.0), 0 if near is None or m["words"][i][0] < near - 2 else m["words"][i][0] - near + 3.5), 0, 5)) if w and m["words"][i][0] is not None else 0
            if less > 0.3: p, q = m["spans"][i]; x *= 10 ** (-less * np.clip(np.minimum((t - p + 0.03) / 0.03, (q + 0.03 - t) / 0.03), 0, 1) / 20); l["softened"].append([w, round(less, 1)])
    run = 0  # words said in one go before it: after a single short one a held breath only blurs both ("just | next")
    for w in l["text"].replace("...", "... ").split()[:l["key"]["at"]]: run = 0 if w[-1] in ".,!?" else run + 1
    if l["key"]["big"] and run > 1 and l.get("breath", True):
        n = int(sr * 0.01); lo = max(0, int((a - 0.07) * 100)); env = np.array([np.sqrt((x[i * n:(i + 1) * n] ** 2).mean()) for i in range(len(x) // n)])
        k = lo + int(np.argmin(env[lo:int(a * 100) + 3])); gap = l["best"]["key_gap"] or 0
        if env[k] < env.max() * 0.3 and gap < 0.16:  # only where the voice already dips, so no sound is cut in half
            cut = int((k + 0.5) * n); f = int(sr * 0.012); hold = int(sr * (0.17 - max(0, gap))); left, right = x[:cut].copy(), x[cut:].copy()
            left[-f:] *= np.linspace(1, 0, f); right[:f] *= np.linspace(0, 1, f); x = np.concatenate([left, np.zeros(hold, x.dtype), right]); a, b = max(a, k / 100) + hold / sr, b + hold / sr
    t = np.arange(len(x)) / sr
    k = np.clip(np.minimum((t - a + 0.04) / 0.04, (b + (0.0 if j == len(m.get("small", [])) - 1 else 0.05) - t) / 0.05), 0, 1); x *= 10 ** (up * k / 20)
    write_wav(dst, x * min(1, 0.95 / np.abs(x).max()), sr)
    return [round(a, 3), round(b, 3)], round(up, 1)


def record(script, job, seed=int(os.environ.get("VOICE_SEED", 11)), takes=int(os.environ.get("VOICE_TAKES", 5)), most=int(os.environ.get("VOICE_MOST", 15))):
    """The best take of every group of sentences; all numbers go to takes/report.json. Takes whose words, kinds and directions did not change since the last
    report are used again. Takes are made in rounds of five: a group stops as soon as it has a good one."""
    d = os.path.join(job, "takes"); os.makedirs(d, exist_ok=True); look = script["look"]; vp = voice_print(look); todo, sets = [], []
    for i, sc in enumerate(lines(script)):
        for a, b in groups(sc):
            row = [{**l, "scene": i, "n": a + k, "first": a, "with": " ".join(x["text"] for x in sc[a:b]), "own": l["say"], "say": together(sc[a:b], script, script["scenes"][i]["emotion"]), **({"said": said} if (said := respell(" ".join(x["text"] for x in sc[a:b]), look)) != " ".join(x["text"] for x in sc[a:b]) else {})} for k, l in enumerate(sc[a:b])]; todo += row; sets.append(row)
    old = os.path.join(d, "report.json"); same = lambda l: (l["scene"], l["n"], l["text"], l["kind"], l["say"], l.get("with"), l.get("speak"), l.get("said"))
    was = json.load(open(old, encoding="utf8")) if os.path.exists(old) else []; kept = {json.dumps(same(l)): l for l in was}; level = [None]
    raw = lambda row, t: os.path.join(d, f"take_{row[0]['scene']}_{row[0]['n']}_{t}.wav")
    solo = lambda l, t: os.path.join(d, f"solo_{l['scene']}_{l['n']}_{t}.wav")
    for row in sets:
        before = [kept.get(json.dumps(same(l))) for l in row]
        if was and not all(before):  # takes made for other words or directions are no longer candidates
            for f in glob.glob(raw(row, "*")) + [f for l in row for f in glob.glob(solo(l, "*"))]: os.remove(f)
        elif all(before) and all(w["key"] == l["key"] for w, l in zip(before, row)) and len({len(w.get("takes", [])) for w in before}) == 1:
            for w, l in zip(before, row): l["takes"] = [t for t in w.get("takes", []) if os.path.exists(raw(row, t["take"]))]; l["solo"] = [t for t in w.get("solo", []) if os.path.exists(solo(l, t["take"]))]
    for l in todo:  # the last run may have been started from another folder
        for t in l.get("takes", []) + l.get("solo", []): t["file"] = os.path.join(d, os.path.basename(t["file"].replace("\\", "/")))
    def save():
        with open(old + ".new", "w", encoding="utf8") as o: json.dump(todo, o, indent=1, ensure_ascii=False)
        os.replace(old + ".new", old)
    save()  # a run that is stopped goes on with the takes it has
    pins = os.path.join(d, "approved.json"); pins = json.load(open(pins, encoding="utf8")) if os.path.exists(pins) else {}  # {"sentence": take}: joe liked these, so they stay
    pinned = lambda row: next((pins[l["text"]] for l in row if l["text"] in pins), None)
    def check(f, row, t):
        """Listens to one take and cuts it into its sentences."""
        x, sr = read_wav(open(f, "rb").read()); words, _, off = word_times(f, " ".join(starred(l["text"]) for l in row)); snap(words, x, sr)
        counts = [len(tokens(l["text"])) for l in row]; out, i = [], 0
        for l, c, cut in zip(row, counts, split(x, sr, words, counts)):
            skipped = cut["to"] - cut["from"] < 0.15
            if skipped: cut["from"] = min(cut["from"], len(x) / sr - 0.2); cut["to"] = cut["from"] + 0.2  # such a take never wins
            a, b = int(cut["from"] * sr), int(cut["to"] * sr); y = x[a:b]; s, e = audible(y, sr); a += int(max(0, s - 0.16) * sr); y = x[a:min(b, a + int((e - max(0, s - 0.16) + 0.2) * sr))]
            s, e = audible(y, sr); p = os.path.join(d, f"{l['scene']}_{l['n']}_{t}.wav"); write_wav(p, y, sr); z = a / sr
            ws = settle([{**w, "start": w["start"] - z, "end": w["end"] - z} for w in words[i:i + c]], s, e)
            if "peak" in KINDS[l["kind"]] and l["key"]["at"] + l["key"]["n"] < len(ws): border(y, sr, ws, l["key"]["at"] + l["key"]["n"])
            dips = sum(1 for p0, p1 in quiet_runs(y, sr) if p0 > s and p1 < e and p1 - p0 > 0.12)
            out.append({"file": p, "wrong": sum(off[i:i + c]) + 5 * skipped, "key_gap": key_gap(ws), "key": key_span(ws, l["key"], e), "spans": [[w["start"], w["end"]] for w in ws], "gap": cut["gap"], "dips": dips, "runs_on": bool(cut["gap"] is not None and cut["gap"] < 0.05), "heard1": faults(words[i:i + c])}); i += c
        return out
    def batch(rows, name, alone_=False, clear=False):
        """Takes on the card one by one; the listener (on the processor) checks each while the next is made."""
        made = []
        with ThreadPoolExecutor(4) as ears:
            for row in rows:
                have = 100 + len(row[0].get("solo", [])) if alone_ else len(row[0].get("takes", [])); there = len(glob.glob(raw(row, "*"))) if not have else 0; pin = None if alone_ else pinned(row)
                ts = [pin] if pin is not None else list(range(have, max(there, have + takes)))
                miss = [t for t in ts if not os.path.exists(solo(row[0], t) if alone_ else raw(row, t))]
                if BATCH > 1 and len(miss) > 1 and os.environ.get("VOICE_STANDIN") != "1":
                    many = say_many(row, [f"{row[0]['own'][0][:-1]}, a little slower, every word clear."] if clear else row[0]["own" if alone_ else "say"], miss, look, seed + row[0]["scene"] * 100 + row[0]["n"] * 10)
                    for t, data in zip(miss, many or []):
                        with open(solo(row[0], t) if alone_ else raw(row, t), "wb") as o: o.write(data)
                for t in ts:
                    f = solo(row[0], t) if alone_ else raw(row, t)
                    if not os.path.exists(f):
                        data = say(row, [f"{row[0]['own'][0][:-1]}, a little slower, every word clear."] if clear else row[0]["own" if alone_ else "say"], t, look, seed + row[0]["scene"] * 100 + row[0]["n"] * 10)
                        with open(f, "wb") as o: o.write(data)
                    made.append((row, t, ears.submit(check, f, row, t)))
        cut = [(l, t, h) for row, t, c in made for l, h in zip(row, c.result())]
        found = tool(LISTEN, "prosody.py", job, name, [{"file": h["file"], "text": l["text"].replace("*", ""), "key": h["key"], "words": h["spans"]} for l, _, h in cut], os.path.join(d, name + "-out.json"))
        for (_, _, h), z in zip(cut, shapes(job, name, [{"file": h["file"], "text": l["text"]} for l, _, h in cut])): h.update(z)
        if level[0] is None: level[0] = float(np.median([m["db"] for (l, *_), m in zip(cut, found) if m and l["kind"] == "plain"] or [-20]))
        for (l, t, h), m in zip(cut, found): l.setdefault("solo" if alone_ else "takes", []).append({"take": t, **h, **({**m, "small": small_words(l["text"], l["key"])} if m else {"silent": True}), **({"clear": True} if clear else {})})
        rate(); save()
    def rate():
        for l in todo:
            for t in l.get("takes", []) + l.get("solo", []): t.update(leans_on(l["text"], l["key"], t)); t["score"] = score(None if t.get("silent") else t, l["kind"], vp, t["wrong"], t["key_gap"], level[0], PACE.get(look, 1.0), MIDDLE.get(look), l["scene"] == 0); t["score"] = round(t["score"] + 8.0 * sum(f["why"] != "misheard" for f in flags(t)) + 10.0 * bool(t.get("track_stress")) + 4.0 * t.get("dips", 0) * (l["scene"] == 0), 2)  # the first line is the hook: a stop inside it sounds unsure
    def flags(t):
        """The words of a take that are not clear: in two hearings (in its take and alone), and in the finished track if it was tried there."""
        a, b = ({int(i): f for i, f in t.get(k, {}).items()} for k in ("heard1", "heard2")); return list({**(agree(a, b) if "heard2" in t else a), **{int(i): f for i, f in t.get("in_track", {}).items()}}.values())
    unclear = lambda t, unknown=99: (len(flags(t)), len(t["weak"]) if "weak" in t else unknown)
    def pick(row):
        """The takes of one group, and its cost. A sentence read by itself only wins when it is clearly better: it does not share the rhythm."""
        which, cost = choose([list(z) for z in zip(*[[t["score"] for t in l["takes"]] for l in row])]); out = [l["takes"][k] for l, k in zip(row, which)]
        for i, l in enumerate(row):
            best = min(l.get("solo") or [out[i]], key=lambda t: t["score"])
            if best["score"] + 3.0 < out[i]["score"] and pinned(row) is None: out[i] = best
            if unclear(out[i], 0) > (0, 0) and pinned(row) is None:  # a clearer take, if it still passes the stress, ending, pause and voice checks
                ok = [t for t in l["takes"] + l.get("solo", []) if unclear(t) < unclear(out[i], 0) and (flags(out[i]) or t["score"] < out[i]["score"] + 10) and not fails(t, l["kind"], unlike(t, vp))]
                if ok: out[i] = min(ok, key=lambda t: (*unclear(t), t["score"]))
        return out, cost
    old_ones = [(row, l, t, raw(row, t["take"]) if k == "takes" else solo(l, t["take"])) for row in sets for l in row for k in ("takes", "solo") for t in l.get(k, []) if "heard1" not in t]
    if old_ones:  # takes from before the word check: listen to them once more
        files = {f: [l] if os.path.basename(f).startswith("solo") else row for row, l, _, f in old_ones}
        with ThreadPoolExecutor(4) as ears: again = dict(zip(files, ears.map(lambda f: word_times(f, " ".join(starred(l["text"]) for l in files[f]))[0], files)))
        for row, l, t, f in old_ones: k = next(i for i, x in enumerate(files[f]) if x is l); n = [len(tokens(x["text"])) for x in files[f]]; t["heard1"] = faults(again[f][sum(n[:k]):sum(n[:k + 1])])
        save()
    blind = [(l, t) for l in todo for t in l.get("takes", []) + l.get("solo", []) if "fade" not in t and len(tokens(l["text"])) > 2 and os.path.exists(t["file"])]
    if blind:  # takes from before the check for fading endings
        for (_, t), z in zip(blind, shapes(job, "old", [{"file": t["file"], "text": l["text"]} for l, t in blind])): t.update(z)
        save()
    known = [t["db"] for l in todo if l["kind"] == "plain" for t in l.get("takes", []) if "db" in t]
    if known: level[0] = float(np.median(known))
    for row in sets:
        if pinned(row) is not None:
            for l in row: l["takes"] = [t for t in l.get("takes", []) if t["take"] == pinned(row)]
    new = [row for row in sets if not row[0].get("takes")]
    if new: batch(new, "round1")
    rate()
    for n in range(2, 9):
        weak = [row for row in sets if pinned(row) is None and pick(row)[1] > (3.5 if len(row) == 1 else 5.0) and len(row[0]["takes"]) < most]
        if not weak: break
        print(f"  round {n}, {len(weak)} takes:", "; ".join(row[0]["with"] for row in weak), flush=True); batch(weak, f"round{n}")
    for n in (1, 2):  # sentences that are still weak get takes of their own
        weak = [[l] for row in sets if pinned(row) is None and len(row) > 1 for l, t in zip(row, pick(row)[0]) if t["score"] > 6 and len(l.get("solo", [])) < 5 * n] if most else []
        if weak: print(f"  on their own, {len(weak)} lines:", "; ".join(l["text"] for l, in weak), flush=True); batch(weak, f"solo{n}", True)
    again = [w.strip().lower() for w in os.environ.get("VOICE_AGAIN", "").split("|") if w.strip()]  # "out of the window|try this": more slow, clear takes of these lines, however many there are
    weak = [[l] for row in sets if pinned(row) is None for l in row if any(w in l["text"].replace("*", "").lower() for w in again)]
    if weak: print(f"  asked again, {len(weak)} lines:", "; ".join(l["text"] for l, in weak), flush=True); batch(weak, "again", True, True)
    def alone(l, t):
        """Listens to one cut-out sentence by itself: a word of its neighbour left in it would be heard twice next to another take."""
        ws, _, off = word_times(t["file"], starred(l["text"])); t["wrong_alone"] = sum(off); t["heard2"] = faults(ws); t["weak"] = weak_words(t["file"], starred(l["text"])); t["wrong"] = max(t["wrong"], t["wrong_alone"])
    def listen_alone():
        for _ in range(30):  # until every chosen piece is right on its own
            todo_ = [(l, t) for row in sets for l, t in zip(row, pick(row)[0]) if "weak" not in t]
            if not todo_: break
            with ThreadPoolExecutor(4) as ears: list(ears.map(lambda q: alone(*q), todo_))
            rate()
    listen_alone()
    def hear_more(ts):
        with ThreadPoolExecutor(4) as ears: list(ears.map(lambda q: alone(*q), [(l, t) for l, t in ts if "weak" not in t and not fails(t, l["kind"], unlike(t, vp))]))
        rate(); listen_alone()
    for n in range(1, 4):  # a phrase with an unclear word is said again: new seeds, a little slower, at most 15 takes (10 when only the strict listener minds)
        now = [(l, t) for row in sets if pinned(row) is None for l, t in zip(row, pick(row)[0]) if unclear(t) > (0, 0)]
        if n == 1: hear_more([(l, t) for l, was_ in now for t in sorted((t for t in l["takes"] + l.get("solo", []) if t["score"] < was_["score"] + 6), key=lambda t: t["score"])[:5]])  # first the good takes there are
        weak = [[l] for row in sets if pinned(row) is None for l, t in zip(row, pick(row)[0]) if unclear(t) > (0, 0) and sum(bool(x.get("clear")) for x in l.get("solo", [])) < (15 if flags(t) else 10)] if most else []
        if not weak: break
        print(f"  clearer, round {n}:", "; ".join(l["text"] for l, in weak), flush=True); batch(weak, f"clear{n}", True, True); hear_more([(l, t) for l, in weak for t in l["solo"] if t.get("clear")])
    http(f"{VOICE}/free", b"", method="POST")
    for row in sets:
        which, cost = pick(row)
        for l, t in zip(row, which): l["best"] = t; l["pinned"] = pinned(row) is not None; l["file"] = os.path.join(job, f"line_{l['scene']}_{l['n']}.wav")
        q = np.mean([np.clip(speed(l["best"], l["kind"], PACE.get(look, 1.0)) / l["best"]["rate"], 0.95, 1.2) for l in row])
        for l in row: l["faster"] = 1.0 if l["best"].get("clear") else float(np.clip(q, 1.0, 1.1)); l["unclear"] = flags(l["best"])  # a line said slower on purpose stays so; one speed for the whole take, or its rhythm is lost; only slow ones are hurried
        for l, m in zip(row[1:], row): l["flows"] = l["best"]["take"] == m["best"]["take"]
    save()
    for l in todo: f = l["best"]; print(f"  {l['kind']:8} take {f['take']:2} {f['hz']:5.0f} Hz, end {f.get('end', 0):+5.1f}, {f['rate']:.1f} syl/s, {f['db']:.0f} dB, unlike the voice {unlike(f, vp):.2f}, misheard {f['wrong']}, score {f['score']:5.1f}, small word {max(f.get('over_db', -9), f.get('over_st', -9)):+.1f}, hesitations {f['dips']}, {len(l['takes'])}+{len(l.get('solo', []))} takes: {l['text']}", flush=True)


def emphasis(rows, scenes, job):
    """Listens to the finished track: does every idea word stand out from its line, and is no small word louder than its line's idea word or than the
    main idea of its scene?"""
    f = os.path.join(job, "voice.wav"); spec = []; ls = [x for s in scenes for x in s["lines"]]
    for x in ls: spec.append({"file": f, "start": x["start"], "end": x["end"], "text": x["text"].replace("*", ""), "key": [x["key"][0] - x["start"], x["key"][1] - x["start"]], "words": [[w["start"] - x["start"], w["end"] - x["start"]] for s in scenes for w in s["words"] if x["start"] <= w["start"] < x["end"]]})
    found = tool(LISTEN, "prosody.py", job, "track", spec, os.path.join(job, "takes", "track-out.json")); by = {id(x): m for x, m in zip(ls, found)}
    for m, z in zip(found, shapes(job, "track", [{"file": f, "start": max(0, x["start"] - 0.06), "end": x["end"] + 0.08, "text": x["text"]} for x in ls])): m.update(z) if m else None
    loud = lambda x: max([v[0] for v in by[id(x)]["words"][x["at"]["at"]:x["at"]["at"] + x["at"]["n"]] if v[0] is not None] or [-99])
    for s in scenes:
        main = max(s["lines"], key=lambda x: (x["at"]["big"], not x["at"].get("quiet"), loud(x)))
        for x in s["lines"]:
            own = leans_on(x["text"], x["at"], by[id(x)]); small = [(v[0], w) for v, w in zip(by[id(x)]["words"], small_words(x["text"], x["at"])) if w and v[0] is not None]
            x["small_word"] = {**own, "over_main": round(max(small)[0] - loud(main), 2)} if small else {}
            if own.get("over_db", -9) > 0 or x["small_word"].get("over_main", -9) > 0: print(f"  LEANS on \"{max(small)[1]}\": {x['text']} {x['small_word']}", flush=True)
    for x, m in zip(ls, found):
        if fades(x["kind"], m): print(f"  FADES AWAY, the last word is {m['fade']:.1f} dB under the loudest: {x['text']}", flush=True)
        whole = len(x["idea"].split()) == len(x["text"].split()); x.update(measured=m, stands_out=whole or stands_out(m)); print(f"  {'line' if whole else 'ok  ' if x['stands_out'] else 'WEAK'} {x['idea']:15} {m.get('key_st', 0):+5.1f} st {m.get('key_db', 0):+5.1f} dB  {x['kind']}: {x['text']}", flush=True)


def assemble(script, job):
    """Joins the sentences: between them the voice's own pause, kept natural (delivery.pause), room tone underneath, even loudness, and a slightly
    quicker pace for slow takes. Then the word times, heard in the finished track."""
    rows = json.load(open(os.path.join(job, "takes", "report.json"), encoding="utf8")); look = script["look"]; parts, gaps = [], []
    for i, l in enumerate(rows):
        # No pitch or length processing: that changes how the voice sounds. The idea word only gets louder, the main idea a held breath.
        l["key_seconds"], l["key_louder"] = stress(l, l["best"]["file"], l["file"]); k = KINDS[l["kind"]]; x, sr = read_wav(open(l["file"], "rb").read())
        x = shorten_pauses(x, sr, 0.17 if l["key"]["big"] else 0.2 if re.search(r"[,…]|\.\.\.", l["text"]) else 0.13)
        x = x * min(0.95 / np.abs(x).max(), 0.12 * 10 ** (k["db"] / 20) / np.sqrt((x[np.abs(x) > 0.01] ** 2).mean()))
        parts.append(tempo(x, sr, l["faster"]) if l["faster"] > 1.005 else x)
        gaps.append(pause(l, i > 0 and l["scene"] != rows[i - 1]["scene"], l["best"]["gap"] / l["faster"] if l.get("flows") and l["best"]["gap"] else None, look))
    track, at = lay(parts, gaps, sr); write_wav(os.path.join(job, "voice.wav"), track, sr)
    def listen(i):
        """The words of one scene, on its own stretch of the track."""
        mine = [k for k, l in enumerate(rows) if l["scene"] == i]; a, b = max(0, at[mine[0]][0] - 0.12), at[mine[-1]][1] + 0.16; x = track[int(a * sr):int(b * sr)]; p = os.path.join(job, f"said_{i}.wav"); write_wav(p, x, sr)
        words, _, off = word_times(p, " ".join(starred(rows[k]["text"]) for k in mine)); snap(words, x, sr); out, j = [], 0
        for k in mine:
            c = len(tokens(rows[k]["text"])); s, e = at[k]; ws = settle([{**w, "start": w["start"] + a, "end": w["end"] + a} for w in words[j:j + c]], s, e); ws[0]["start"] = round(s, 3); ws[-1]["end"] = round(e, 3); out.append((k, ws)); j += c
        return out, sum(off)
    with ThreadPoolExecutor(2) as pool: heard = list(pool.map(listen, range(rows[-1]["scene"] + 1)))
    out = []
    for i, (found, wrong) in enumerate(heard):
        s = {"start": round(at[found[0][0]][0], 3) if i else 0.0, "words": [], "lines": [], "misheard": wrong}; out.append(s)
        for k, ws in found:
            l, key = rows[k], rows[k]["key"]; mine = [{**w, "key": (0 if key.get("quiet") else 2 if key["big"] else 1) if key["at"] <= j < key["at"] + key["n"] else 0} for j, w in enumerate(ws)]; s["words"] += mine; span = mine[key["at"]:key["at"] + key["n"]]
            s["lines"].append({"kind": l["kind"], "text": l["text"], "start": round(at[k][0], 3), "end": round(at[k][1], 3), "idea": " ".join(w["word"].strip(".,!?") for w in span), "key": [span[0]["start"], span[-1]["end"]], "faster": round(l["faster"], 3), "at": key, "softened": l["softened"], "gap": gaps[k] if k else None})
    for a, b in zip(out, out[1:]): a["end"] = b["start"]
    t = len(track) / sr; out[-1]["end"] = round(t, 3)
    emphasis(rows, out, job)
    json.dump({"seconds": round(t, 3), "scenes": out}, open(os.path.join(job, "voice.json"), "w", encoding="utf8"), indent=1)
    print(f"  {t:.1f} s; misheard words per scene: {[o['misheard'] for o in out]}", flush=True); rhythm(job)


def rhythm(job):
    """The silences the ear hears in a finished track, and how much of them is digital zero."""
    x, sr = read_wav(open(os.path.join(job, "voice.wav"), "rb").read()); v = json.load(open(os.path.join(job, "voice.json"), encoding="utf8")); ls = [(i, l) for i, s in enumerate(v["scenes"]) for l in s["lines"]]; got = {"phrase": [], "beat": [], "scene": [], "inside": []}
    runs = quiet_runs(x, sr); used = []
    for (i, a), (j, b) in zip(ls, ls[1:]):
        r = max((r for r in runs if r[1] > max(a["end"] - 0.35, a["start"] + 0.1) and r[0] < b["start"] + 0.15), key=lambda r: r[1] - r[0], default=[0, 0]); used.append(r)
        got["scene" if i != j else "beat" if KINDS[b["kind"]]["gap"] >= 0.39 else "phrase"].append(r[1] - r[0])
    got["inside"] = [b - a for a, b in runs if [a, b] not in used and b - a >= 0.08 and a > ls[0][1]["start"] and b < ls[-1][1]["end"]]
    zero = np.abs(x) < 1 / 32768; n = sr // 100; dead = zero[:len(x) // n * n].reshape(-1, n).all(1).sum() / 100; talk = ls[-1][1]["end"] - ls[0][1]["start"]
    print(f"  rhythm of {os.path.basename(os.path.normpath(job))}: {talk:.1f} s, " + ", ".join(f"{k} {len(g)}x median {np.median(g):.2f} ({min(g):.2f}-{max(g):.2f})" for k, g in got.items() if g) + f"; silent {sum(b - a for a, b in runs) / talk:.0%} of the time, digital zero {dead:.2f} s", flush=True)
    return got, dead


def listen_twice(job, video=None):
    """The words that are not clear in a finished track: each scene is heard on its own and once more in the whole track. With `video` that file is heard
    too, music and all, and only what is misheard there counts. Returns (words, {(scene, line): {word number: flag}}, the misheard ones under the music,
    the ones the strict listener minds)."""
    x, sr = read_wav(open(os.path.join(job, "voice.wav"), "rb").read()); v = json.load(open(os.path.join(job, "voice.json"), encoding="utf8")); d = os.path.join(job, "takes"); jobs = []
    for i, s in enumerate(v["scenes"]):
        p = os.path.join(d, f"scene_{i}.wav"); write_wav(p, x[int(max(0, s["lines"][0]["start"] - 0.12) * sr):int((s["lines"][-1]["end"] + 0.16) * sr)], sr); jobs.append((p, " ".join(l["text"] for l in s["lines"])))
    everything = " ".join(t for _, t in jobs); jobs.append((os.path.join(job, "voice.wav"), everything))
    if video: jobs.append((video, everything))
    with ThreadPoolExecutor(4) as ears: got = [faults(w) for w in ears.map(lambda q: word_times(*q)[0], jobs)]
    n, out, k = [len(tokens(t)) for _, t in jobs[:len(v["scenes"])]], {}, 0
    for i, s in enumerate(v["scenes"]):
        both = agree(got[i], {q - k: f for q, f in got[len(n)].items() if k <= q < k + n[i]}); k += n[i]; j = 0
        for r, l in enumerate(s["lines"]):
            c = len(tokens(l["text"])); mine = {q - j: f for q, f in both.items() if j <= q < j + c}; j += c
            if mine: out[i, r] = mine
    return sum(n), out, [f for f in got[-1].values() if f["why"] == "misheard"] if video else [], list(weak_words(os.path.join(job, "voice.wav"), everything).values())


def make(script, job, rounds=3):
    """The voice track. The finished track is heard again: a line that is only unclear there gets another take, and the clearest track is kept."""
    best, keep = None, ("voice.wav", "voice.json"); d = os.path.join(job, "takes"); rep = os.path.join(d, "report.json")
    for n in range(rounds):
        record(script, job); assemble(script, job); words, bad, _, weak = listen_twice(job); v = json.load(open(os.path.join(job, "voice.json"), encoding="utf8"))
        off = {(i, r) for i, s in enumerate(v["scenes"]) for r, l in enumerate(s["lines"]) if not l["stands_out"] or rises(l["kind"], l["measured"]) or fades(l["kind"], l["measured"]) or max(l["small_word"].get("over_db", -9), l["small_word"].get("over_main", -9)) > 0}  # the stress or the ending went wrong in the finished track
        count = (sum(len(f) for f in bad.values()) + len(off), len(weak))
        print(f"  track {n + 1}: {sum(len(f) for f in bad.values())} of {words} words not clear, {len(off)} lines with the wrong stress, {count[1]} weak ({', '.join(f['word'] for f in weak)})" + "".join(f"; {f['word']} {f['why']}" + (f" (heard {f['heard']})" if f.get("heard") else "") for q in bad.values() for f in q.values()), flush=True)
        if best is None or count < best:
            best = count
            for f in keep: shutil.copy(os.path.join(job, f), os.path.join(d, "best_" + f))
        if not count[0] or n == rounds - 1: break
        rows = json.load(open(rep, encoding="utf8")); seen = {}
        for l in rows:
            r = seen[l["scene"]] = seen.get(l["scene"], -1) + 1
            if ((l["scene"], r) in bad or (l["scene"], r) in off) and not l["pinned"]:
                for t in l["takes"] + l.get("solo", []):
                    if t["take"] == l["best"]["take"]: t["in_track"] = bad.get((l["scene"], r), {}); t["track_stress"] = (l["scene"], r) in off
        json.dump(rows, open(rep, "w", encoding="utf8"), indent=1, ensure_ascii=False)
    for f in keep: shutil.copy(os.path.join(d, "best_" + f), os.path.join(job, f))


if __name__ == "__main__" and sys.argv[1:2] == ["--rhythm"]:
    for j in sys.argv[2:]: rhythm(j)
if __name__ == "__main__" and sys.argv[1:2] == ["--words"]:
    for j in sys.argv[2:]:
        f = os.path.join(j, "video.mp4"); n, bad, mix, weak = listen_twice(j, f if os.path.exists(f) else None); print(f"{os.path.basename(os.path.normpath(j))}: {sum(len(b) for b in bad.values())} of {n} words not clear", [f for b in bad.values() for f in b.values()], "| misheard under the music:", mix, f"| {len(weak)} weak:", [w["word"] for w in weak], flush=True)
