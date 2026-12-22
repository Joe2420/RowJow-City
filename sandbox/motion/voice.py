"""Step 1: the narration (Qwen3-TTS), trimmed, with word times (faster-whisper) for the captions and the cuts."""
import difflib, io, json, os, re
import numpy as np
from common import VOICE, WHISPER, http, multipart

DELIVERY = {
    "playful": "playful and teasing, a smile in the voice, brisk", "serious": "serious and grounded, every word weighted, brisk",
    "calm": "calm and gentle, close to the microphone, unhurried but flowing", "warm": "warm and kind, smiling", "hyped": "hyped and quick",
}
VOICES = {"koda": "a warm, slightly nasal young man, relaxed and playful, with a dry deadpan wit"}


def read_wav(data):
    import wave
    w = wave.open(io.BytesIO(data))
    return np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float32) / 32768, w.getframerate()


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
    wrong = sum(1 for x, y in zip(a, [norm(h["word"]) for h in heard]) if x != y) if len(a) == len(b) else len(missing)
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


def record(script, job, seed=11):
    """One file per scene; up to three takes until every word is heard back."""
    style = VOICES.get(script["look"], "a warm young narrator")
    for i, s in enumerate(script["scenes"]):
        p = os.path.join(job, f"voice_{i}.wav")
        if os.path.exists(p): continue
        raw, best = starred(s["narration"]), None
        for take in range(3):
            x, sr = read_wav(http(f"{VOICE}/tts", {"text": raw.replace("*", ""), "voice": script["look"], "instruct": f"{style}. Delivery: {DELIVERY.get(s['emotion'], s['emotion'])}.", "seed": seed + i * 10 + take, "temperature": 0.75}))
            tmp = p + ".take.wav"; write_wav(tmp, x, sr)
            missing = word_times(tmp, raw)[1]; os.remove(tmp)
            if best is None or len(missing) < best[0]: best = (len(missing), x)
            if not missing: break
        write_wav(p, best[1], sr)
    http(f"{VOICE}/free", b"", method="POST")


def starred(text):
    return re.sub(r"\*([^*]+)\*", lambda m: " ".join(f"*{w}*" for w in m[1].split()), text)


def assemble(script, job, target=24.0):
    """Joins the scenes: pauses kept short and the pace raised a little (12% at most) to reach the wanted length; then the word times."""
    lead, gap, tail = 0.08, 0.16, 0.9
    parts = []
    for i in range(len(script["scenes"])):
        x, sr = read_wav(open(os.path.join(job, f"voice_{i}.wav"), "rb").read()); parts.append(shorten_pauses(x, sr, 0.2))
    fixed = lead + gap * (len(parts) - 1) + tail
    speed = min(1.12, max(1.0, sum(len(x) for x in parts) / sr / (target - fixed)))
    out, track, t = [], [np.zeros(int(lead * sr), np.float32)], lead
    for i, (s, x) in enumerate(zip(script["scenes"], parts)):
        x = tempo(x, sr, speed) if speed > 1.005 else x
        p = os.path.join(job, f"said_{i}.wav"); write_wav(p, x, sr)
        words, missing, _ = word_times(p, starred(s["narration"]))
        snap(words, x, sr)
        for w in words: w["start"], w["end"] = round(w["start"] + t, 3), round(w["end"] + t, 3)
        rest = gap if i < len(parts) - 1 else tail
        start, t = (0.0 if i == 0 else t), t + len(x) / sr + rest
        out.append({"start": round(start, 3), "end": round(t, 3), "words": words, "unheard": missing}); track += [x, np.zeros(int(rest * sr), np.float32)]
    write_wav(os.path.join(job, "voice.wav"), np.concatenate(track), sr)
    json.dump({"seconds": round(t, 3), "speed": round(speed, 3), "scenes": out}, open(os.path.join(job, "voice.json"), "w", encoding="utf8"), indent=1)
    print(f"  {t:.1f} s at {speed:.2f}x; not heard back: {[o['unheard'] for o in out if o['unheard']] or 'nothing'}", flush=True)


def make(script, job, target=24.0):
    record(script, job); assemble(script, job, target)
