"""How a spoken line sounds, in numbers: pitch (librosa's pyin), how it ends, how fast it is. Runs in the voice server's own Python,
which already has librosa: prosody.py <spec.json> <out.json>; the spec is a list of {"file", "start", "end", "text"} (start and end optional)."""
import json, re, sys
import numpy as np


def syllables(text):
    """A close count for English: groups of vowels, without a silent e at the end."""
    n = 0
    for w in re.findall(r"[a-z']+", text.lower()):
        w = w.replace("'", ""); k = len(re.findall(r"[aeiouy]+", w))
        if re.search(r"[^aeiouyl]es?$", w) and k > 1: k -= 1
        n += max(1, k)
    return n


def measure(x, sr, text):
    import librosa
    hop = sr // 100
    f0, _, _ = librosa.pyin(np.pad(x, sr // 10), fmin=60, fmax=420, sr=sr, frame_length=int(sr * 0.05), hop_length=hop, resolution=0.05)
    f0 = f0[10:10 + len(x) // hop]
    st = 12 * np.log2(f0 / 100)  # semitones above 100 Hz: steps the ear hears as equal
    ok = ~np.isnan(st)
    if ok.sum() < 8: return None
    med = float(np.median(st[ok])); st[ok & (np.abs(st - med) > 11)] = np.nan; ok = ~np.isnan(st)  # an octave slip is not a melody
    rms = np.array([np.sqrt((x[i:i + hop] ** 2).mean()) for i in range(0, len(f0) * hop, hop)]); loud = rms > rms.max() * 0.04
    last = np.where(loud)[0][-1]
    # The end: from the voiced sound about 300 ms before the last voiced moment to that last moment.
    v = np.where(ok & (np.arange(len(st)) <= last))[0]; e = v[-1]; tail = v[v > e - 30]
    third = max(3, len(tail) // 3); rise = float(np.median(st[tail[-third:]]) - np.median(st[tail[:third]]))
    # Speed without the pauses: silences over 120 ms do not count as speaking.
    quiet, run, talk = 0, 0, 0
    for q in loud[np.where(loud)[0][0]:last + 1]:
        run = 0 if q else run + 1
        if q: talk += 1
        elif run <= 12: talk += 1
    lo, hi = np.percentile(st[ok], [5, 95])
    return {"hz": round(float(np.median(f0[ok])), 1), "st": round(float(np.median(st[ok])), 2), "low": round(float(lo), 2), "high": round(float(hi), 2), "range": round(float(hi - lo), 2), "rise": round(rise, 2),
            "rate": round(syllables(text) / (talk / 100), 2), "seconds": round(len(x) / sr, 2), "rms": round(float(np.sqrt((x[np.abs(x) > 0.01] ** 2).mean())), 4)}


def one(r):
    import soundfile as sf
    x, sr = sf.read(r["file"], dtype="float32")
    return measure(x[int(r.get("start", 0) * sr):int(r["end"] * sr) if "end" in r else None], sr, r["text"])


if __name__ == "__main__":
    from concurrent.futures import ProcessPoolExecutor
    rows = json.load(open(sys.argv[1], encoding="utf8"))
    with ProcessPoolExecutor(min(6, max(1, len(rows) // 3))) as pool: out = list(pool.map(one, rows, chunksize=3))
    json.dump(out, open(sys.argv[2], "w"))
