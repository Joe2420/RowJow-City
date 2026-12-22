"""Step 1: the narration (Qwen3-TTS), one sentence at a time. Each kind of sentence gets its own delivery (delivery.py); of two to four takes the one
whose words are all understood and whose pitch, speed and ending fit best is used. Then the word times (faster-whisper) for captions and cuts."""
import difflib, io, json, os, re, subprocess
from concurrent.futures import ThreadPoolExecutor
import numpy as np
from common import CHATTERBOX, VOICE, WHISPER, http, multipart
from delivery import KINDS, MIDDLE, lines, score

HERE = os.path.dirname(os.path.abspath(__file__))
LISTEN = os.environ.get("PROSODY_PYTHON", r"C:\Users\joep0\AI\qwen-tts\.venv\Scripts\python.exe")  # has librosa
SHAPE = os.environ.get("SHAPE_PYTHON", r"C:\Users\joep0\AI\prosody\.venv\Scripts\python.exe")  # has Praat (praat-parselmouth)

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


def spoken(text, breath=False):
    """The words for the voice: no stars, a real ellipsis (the server would cut the line at three dots) and, for advice, a breath before the key word."""
    if breath: text = re.sub(r"(?<=[a-z]) \*", "… *", text, count=1)
    return text.replace("*", "").replace("...", "…")


def say(line, take, look, seed):
    """One take. Qwen follows the spoken direction; Chatterbox stands in with its emotion settings if Qwen's server is down."""
    breath = line["kind"] == "advice" and take > 0
    try: return http(f"{VOICE}/tts", {"text": spoken(line["text"], breath), "voice": look, "instruct": line["say"][take % 3], "seed": seed + take, "temperature": 0.8})
    except OSError as e:
        print(f"  Qwen3-TTS did not answer ({e}); Chatterbox reads this line", flush=True)
        ex, cfg, temp = KINDS[line["kind"]]["chatterbox"]
        return http(f"{CHATTERBOX}/tts", {"text": line["text"].replace("*", ""), "voice": {"koda": "am_onyx", "rex": "am_puck", "vexa": "af_nova"}.get(look, ""), "exaggeration": ex, "cfg_weight": cfg, "temperature": temp, "seed": seed + take})


def key_gap(words):
    """The silence before the first strong word."""
    k = next((i for i, w in enumerate(words) if w["strong"]), 0)
    return words[k]["start"] - words[k - 1]["end"] if k else None


def record(script, job, seed=11, takes=2):
    """The best take of every sentence goes to line_<scene>_<n>.wav; all numbers go to takes/report.json."""
    d = os.path.join(job, "takes"); os.makedirs(d, exist_ok=True); look = script["look"]
    todo = [{**l, "scene": i, "n": k} for i, sc in enumerate(lines(script)) for k, l in enumerate(sc)]
    def check(f, l):
        x, sr = read_wav(open(f, "rb").read()); words, _, wrong = word_times(f, starred(l["text"])); snap(words, x, sr)
        return wrong, key_gap(words)
    def batch(rows, first, count, name):
        """Takes on the card one by one; the listener (on the processor) checks each while the next is made."""
        made = []
        with ThreadPoolExecutor(2) as ears:
            for l in rows:
                for t in range(first, first + count):
                    f = os.path.join(d, f"{l['scene']}_{l['n']}_{t}.wav"); data = say(l, t, look, seed + l["scene"] * 100 + l["n"] * 10)
                    with open(f, "wb") as o: o.write(data)
                    made.append((l, t, f, ears.submit(check, f, l)))
        for (l, t, f, c), m in zip(made, tool(LISTEN, "prosody.py", job, name, [{"file": f, "text": l["text"].replace("*", "")} for l, _, f, _ in made], os.path.join(d, name + "-out.json"))):
            wrong, gap = c.result(); l.setdefault("takes", []).append({"take": t, "file": f, "wrong": wrong, "key_gap": gap, "score": score(m, l["kind"], look, wrong, gap), **(m or {})})
    batch(todo, 0, takes, "first")
    weak = [l for l in todo if min(t["score"] for t in l["takes"]) > 3.5]
    if weak: print("  once more:", "; ".join(l["text"] for l in weak), flush=True); batch(weak, takes, takes, "second")
    http(f"{VOICE}/free", b"", method="POST")
    # Small corrections only: the voice does the acting, Praat brings a take the last bit to its aim.
    spec = []
    for l in todo:
        b, k = min(l["takes"], key=lambda t: t["score"]), KINDS[l["kind"]]; off = MIDDLE.get(look, 6.5) + k["st"] - b["st"]
        shift = float(np.clip(off, -2, 2)) if abs(off) > 1 else 0.0; stretch = float(np.clip(b["rate"] / k["rate"], 0.88, 1.15)); stretch = stretch if abs(stretch - 1) > 0.04 else 1.0
        lift = float(np.clip(k["rise"] - b["rise"], 0, 4)) if "rise" in k else 0.0
        l.update(best=b, shaped={"shift": round(shift, 2), "stretch": round(stretch, 3), "lift": round(lift, 2)}, file=os.path.join(job, f"line_{l['scene']}_{l['n']}.wav"))
        spec.append({"in": b["file"], "out": l["file"], **l["shaped"]})
    tool(SHAPE, "shape.py", job, "shape", spec)
    for l, m in zip(todo, tool(LISTEN, "prosody.py", job, "final", [{"file": l["file"], "text": l["text"].replace("*", "")} for l in todo], os.path.join(d, "final-out.json"))): l["final"] = m
    json.dump(todo, open(os.path.join(d, "report.json"), "w", encoding="utf8"), indent=1, ensure_ascii=False)
    for l in todo: f = l["final"]; print(f"  {l['kind']:8} {f['hz']:5.0f} Hz, end {f['rise']:+5.1f}, {f['rate']:.1f} syl/s, misheard {l['best']['wrong']}, score {l['best']['score']:5.1f} {l['shaped']}: {l['text']}", flush=True)


def assemble(script, job, target=25.0):
    """Joins the sentences: a pause that fits the kind of line before each (a beat before a punchline), even loudness, and only if the whole
    is too long a slightly quicker pace (8% at most, so slow advice stays slow). Then the word times."""
    rows = json.load(open(os.path.join(job, "takes", "report.json"), encoding="utf8")); lead, tail = 0.08, 0.75; parts = []
    for l in rows:
        k = KINDS[l["kind"]]; x, sr = read_wav(open(l["file"], "rb").read()); x = shorten_pauses(x, sr, k["pause"])
        x = x * min(0.95 / np.abs(x).max(), 0.12 * 10 ** (k["db"] / 20) / np.sqrt((x[np.abs(x) > 0.01] ** 2).mean()))
        n = int(sr * 0.008); x[:n] *= np.linspace(0, 1, n); x[-n:] *= np.linspace(1, 0, n); parts.append(x)
    gaps = [lead] + [KINDS[l["kind"]]["gap"] for l in rows[1:]]
    speed = min(1.08, max(1.0, sum(len(x) for x in parts) / sr / (target - sum(gaps) - tail)))
    def timed(l, x):
        p = l["file"].replace("line_", "said_"); write_wav(p, x, sr); words, _, wrong = word_times(p, starred(l["text"])); snap(words, x, sr)
        return words, wrong
    if speed > 1.005: parts = [tempo(x, sr, speed) for x in parts]
    with ThreadPoolExecutor(2) as pool: heard = list(pool.map(timed, rows, parts))
    track, t, out = [], 0.0, []
    for i, (l, x, g, (words, wrong)) in enumerate(zip(rows, parts, gaps, heard)):
        if l["scene"] == len(out): out.append({"start": round(t, 3), "words": [], "lines": [], "misheard": 0})
        track += [np.zeros(int(g * sr), np.float32), x.astype(np.float32)]; a = t + g; t = a + len(x) / sr; s = out[-1]
        s["words"] += [{**w, "start": round(w["start"] + a, 3), "end": round(w["end"] + a, 3)} for w in words]; s["misheard"] += wrong
        s["lines"].append({"kind": l["kind"], "text": l["text"], "start": round(a, 3), "end": round(t, 3)}); s["end"] = round(t, 3)
    for a, b in zip(out, out[1:]): a["end"] = b["start"]
    t += tail; out[-1]["end"] = round(t, 3); track.append(np.zeros(int(tail * sr), np.float32))
    write_wav(os.path.join(job, "voice.wav"), np.concatenate(track), sr)
    json.dump({"seconds": round(t, 3), "speed": round(speed, 3), "scenes": out}, open(os.path.join(job, "voice.json"), "w", encoding="utf8"), indent=1)
    print(f"  {t:.1f} s at {speed:.2f}x; misheard words per scene: {[o['misheard'] for o in out]}", flush=True)


def make(script, job, target=25.0):
    record(script, job); assemble(script, job, target)
