"""The shape of a spoken line: how long, how loud and how high every word is, against four plain readings of the same words (Kokoro, a different voice
model on this PC, which also tells exactly when it says each word). The listener only says which words it understood, and its word times are up to 0.2 s
off; here the take is laid over the readings (dynamic time warping), so a word's length can be trusted. Runs in the voice server's Python (librosa):
  shape.py <spec.json> <out.json>     the spec is a list of {"file", "text", "start"?, "end"?}"""
import base64, hashlib, io, json, os, re, sys
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import http
from prosody import syllables

READER = os.environ.get("KOKORO_URL", "http://127.0.0.1:8880")
READERS = ("am_michael", "am_fenrir", "am_puck", "am_onyx")
KEEP = os.environ.get("READINGS", os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "videos", "motion", "_readings"))
SR, HOP = 16000, 160


def plain(text):
    """The words for the readers: no stars, and no capitals they would spell out."""
    return re.sub(r"\b[A-Z]{3,}\b", lambda m: m[0].lower(), text.replace("*", ""))


def reading(text, who):
    """(sound at 16 kHz, [start, end] of every word) of one plain reading; kept on disk."""
    import librosa
    text = plain(text); f = os.path.join(KEEP, f"{hashlib.sha1(text.encode()).hexdigest()[:16]}-{who}.json"); os.makedirs(KEEP, exist_ok=True)
    if not os.path.exists(f):
        r = http(f"{READER}/dev/captioned_speech", {"model": "kokoro", "input": text, "voice": who, "response_format": "wav", "stream": False, "speed": 1})
        with open(f"{f}.{os.getpid()}", "wb") as o: o.write(r)
        os.replace(f"{f}.{os.getpid()}", f)
    d = json.load(open(f, encoding="utf8")); x, _ = librosa.load(io.BytesIO(base64.b64decode(d["audio"])), sr=SR)
    at = [[max(0.0, t["start_time"]), t["end_time"]] for t in d["timestamps"] if re.search(r"\w", t["word"])]
    return (x, at) if len(at) == len(text.split()) else None


def features(x):
    import librosa
    m = librosa.feature.mfcc(y=x, sr=SR, n_mfcc=20, n_fft=512, hop_length=HOP)[1:]; e = librosa.feature.rms(y=x, frame_length=512, hop_length=HOP)[0]
    m = np.vstack([m, librosa.feature.delta(m) * 2, librosa.power_to_db(e ** 2, top_db=50)[None] * 1.0]); loud = e > e.max() * 0.05
    return (m - m[:, loud].mean(1, keepdims=True)) / (m[:, loud].std(1, keepdims=True) + 1e-6), e


def heard(e):
    """First and last sounding frame."""
    k = np.where(e > e.max() * 0.04)[0]; return int(k[0]), int(k[-1]) + 1


def align(x, others):
    """[start, end] of every word in x: each reading's word times carried over to it; the middle one of the readers counts."""
    import librosa
    F, e = features(x); a, b = heard(e); got = []
    for y, at in others:
        G, g = features(y); p, q = heard(g); _, w = librosa.sequence.dtw(G[:, p:q], F[:, a:b], metric="cosine"); w = w[::-1]
        to = lambda t: a + float(np.median(w[w[:, 0] == min(max(int(t * 100) - p, 0), q - p - 1), 1])); got.append([[to(s), to(f)] for s, f in at])
    t = np.median(np.array(got), 0) / 100; t[0, 0], t[-1, 1] = a / 100, b / 100
    return t, np.array(got).std(0).max(1) / 100


def words(x, at):
    """Per word: seconds, loudness (dB) and pitch (semitones above 100 Hz: its middle, and where it starts and ends)."""
    import librosa
    f0, _, _ = librosa.pyin(x, fmin=60, fmax=420, sr=SR, frame_length=1024, hop_length=HOP, resolution=0.05); st = 12 * np.log2(f0 / 100); ok = ~np.isnan(st); mid = np.median(st[ok]); ok &= np.abs(st - mid) < 11
    e = np.convolve(librosa.feature.rms(y=x, frame_length=512, hop_length=HOP)[0], np.ones(5) / 5, "same"); out = []
    for s, f in at:
        i = min(int(s * 100), len(e) - 4); j = max(i + 4, int(f * 100)); v = st[i:j][ok[i:j]]; n = max(2, len(v) // 4)
        out.append([round(f - s, 3), round(20 * float(np.log10(np.percentile(e[i:j], 90) + 1e-6)), 2), *([round(float(z), 2) for z in (np.median(v), np.median(v[:n]), np.median(v[-n:]))] if len(v) > 3 else [None] * 3)])
    return out


def one(r):
    import librosa
    x, _ = librosa.load(r["file"], sr=SR, offset=r.get("start", 0), duration=r["end"] - r["start"] if "end" in r else None)
    if len(x) < SR * 0.3 or np.abs(x).max() < 0.005: return None  # nothing said
    others = [o for o in (reading(r["text"], w) for w in READERS) if o]
    if len(others) < 2: return None
    at, unsure = align(x, others); return {"at": at.round(3).tolist(), "unsure": unsure.round(3).tolist(), "words": words(x, at), "readings": [words(y, t) for y, t in others], "syllables": [syllables(w) for w in plain(r["text"]).split()]}


def main(spec, out):
    from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
    rows = json.load(open(spec, encoding="utf8"))
    with ThreadPoolExecutor(4) as t: list(t.map(lambda q: reading(*q), [(x, w) for x in dict.fromkeys(plain(r["text"]) for r in rows) for w in READERS]))  # first, so no two processes ask for the same one
    with ProcessPoolExecutor(min(8, max(1, len(rows) // 3))) as pool: json.dump(list(pool.map(one, rows)), open(out, "w"))


if __name__ == "__main__": main(sys.argv[1], sys.argv[2])
