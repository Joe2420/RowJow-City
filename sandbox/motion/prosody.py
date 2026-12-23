"""How a spoken line sounds, in numbers: pitch (librosa's pyin), how it ends, how fast it is. Runs in the voice server's own Python,
which already has librosa: prosody.py <spec.json> <out.json>; the spec is a list of {"file", "start", "end", "text", "key", "words"} (all but file and text optional; key: the seconds in which the idea word is said; words: [start, end] of every word)."""
import json, re, sys
import numpy as np


def syllables(text):
    """A close count for English: groups of vowels, without a silent e at the end. A year counts as five ("twenty fourteen"), other digits as one each."""
    n = sum(5 if len(d) == 4 else len(d) for d in re.findall(r"\d+", text))
    for w in re.findall(r"[a-z']+", text.lower()):
        w = w.replace("'", ""); k = len(re.findall(r"[aeiouy]+", w))
        if re.search(r"[^aeiouyl]es?$", w) and k > 1: k -= 1
        n += max(1, k)
    return n


def ending(st, ok, frames=40):
    """How a line ends, in semitones, over its last 400 ms: below 0 it falls from its last peak (a statement), above 0 it climbs, or
    falls and then lifts again (a question)."""
    v = np.where(ok)[0]
    if len(v) < 6: return 0.0
    t = st[v[v > v[-1] - frames]]; t = np.array([np.median(t[max(0, i - 2):i + 3]) for i in range(len(t))])
    last = float(np.median(t[-5:])); top = len(t) - 1 - int(np.argmax(t[::-1])); before = t[:-5] if last > t[top] - 1 else t[top:-5]
    climb = last - float(before.min()) if len(before) else 0.0  # against the lowest point before the last moment, so a steep fall is no lift
    if climb > 1.5: return climb
    return last - float(t[0] if last > t[top] - 1 else t[top])


def word_peaks(words, soft, loud, st, ok):
    """Every word's loudest moment (dB) and highest pitch (semitones, None when it is hardly voiced): which words does the voice lean on?"""
    out = []
    for a, b in words:
        inside = np.zeros(len(st), bool); inside[max(0, int(a * 100)):max(int(a * 100) + 5, int(b * 100))] = True
        out.append([round(20 * float(np.log10(np.percentile(soft[inside & loud], 90) + 1e-9)), 2) if (inside & loud).sum() > 2 else None,
                    round(float(np.percentile(st[inside & ok], 90)), 2) if (inside & ok).sum() > 2 else None])
    return out


def measure(x, sr, text, key=None, words=None):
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
    v = np.where(ok & (np.arange(len(st)) <= last))[0]
    if len(v) < 6: return None  # hardly any voice in it
    e = v[-1]; tail = v[v > e - 30]
    third = max(3, len(tail) // 3); rise = float(np.median(st[tail[-third:]]) - np.median(st[tail[:third]]))
    more = {"end": round(ending(st, ok & (rms > rms.max() * 0.15)), 2)}  # a nearly silent tail is not heard as the ending
    # Speed without the pauses: silences over 120 ms do not count as speaking.
    quiet, run, talk = 0, 0, 0
    for q in loud[np.where(loud)[0][0]:last + 1]:
        run = 0 if q else run + 1
        if q: talk += 1
        elif run <= 12: talk += 1
    lo, hi = np.percentile(st[ok], [5, 95]); v0 = np.where(ok)[0]
    more["first"] = round(float(np.median(st[v0[:18]])), 2); more["last"] = round(float(np.median(st[v0[-12:]])), 2)  # where the pitch starts and where it ends
    more["db"] = round(20 * float(np.log10(np.sqrt((rms[loud] ** 2).mean()) + 1e-9)), 2)
    F = np.abs(np.fft.rfft(x)) ** 2; fq = np.fft.rfftfreq(len(x), 1 / sr)  # breath against tone: a hushed voice has more of it
    more["breath"] = round(10 * float(np.log10(F[(fq > 1500) & (fq < 8000)].sum() / F[(fq > 80) & (fq < 1000)].sum())), 2)
    m = librosa.feature.mfcc(y=librosa.resample(x, orig_sr=sr, target_sr=16000), sr=16000, n_mfcc=20, n_fft=512, hop_length=160); e = librosa.feature.rms(y=librosa.resample(x, orig_sr=sr, target_sr=16000), frame_length=512, hop_length=160)[0][:m.shape[1]]
    more["colour"] = [round(float(v), 2) for v in m[1:, e > e.max() * 0.1].mean(1)]  # the voice's own sound, without its loudness
    if words: more["words"] = word_peaks(words, np.convolve(rms, np.ones(5) / 5, "same"), loud, st, ok)
    if key:  # the idea word against the rest of the line: its highest pitch and its loudest moment
        a, b = int(key[0] * 100), max(int(key[0] * 100) + 6, int(key[1] * 100) + 2); inside = np.zeros(len(st), bool); inside[a:b] = True
        soft = np.convolve(rms, np.ones(5) / 5, "same"); top = lambda z, m: float(np.percentile(z[m], 90))
        if (inside & loud).sum() > 4 and (~inside & loud).sum() > 4: more["key_db"] = round(20 * float(np.log10(top(soft, inside & loud) / top(soft, ~inside & loud))), 2); more["key_st"] = -9.0
        if (inside & ok).sum() > 3 and (~inside & ok).sum() > 3: more["key_st"] = round(top(st, inside & ok) - top(st, ~inside & ok), 2)
        if "key_db" not in more: more.pop("key_st", None)
        w = np.where(inside & ok)[0]
        if len(w) > 8: q = max(3, len(w) // 4); more["key_turn"] = round(float(np.median(st[w[-q:]]) - np.percentile(st[w], 92)), 2)  # from its peak to its own end: near 0 means it is still climbing, as in "forty?"
    return {**more, "hz": round(float(np.median(f0[ok])), 1), "st": round(float(np.median(st[ok])), 2), "low": round(float(lo), 2), "high": round(float(hi), 2), "range": round(float(hi - lo), 2), "rise": round(rise, 2),
            "syllables": syllables(text), "rate": round(syllables(text) / (talk / 100), 2), "seconds": round(len(x) / sr, 2), "rms": round(float(np.sqrt((x[np.abs(x) > 0.01] ** 2).mean())), 4)}


def one(r):
    import soundfile as sf
    x, sr = sf.read(r["file"], dtype="float32")
    return measure(x[int(r.get("start", 0) * sr):int(r["end"] * sr) if "end" in r else None], sr, r["text"], r.get("key"), r.get("words"))


def make_print(folder, out):
    """The voice print of a finished video: `prosody.py --print <job folder> <voices/name.json>`."""
    import soundfile as sf
    v = json.load(open(folder + "/voice.json", encoding="utf8")); x, sr = sf.read(folder + "/voice.wav", dtype="float32"); got = []
    for s in v["scenes"]:
        cur = []
        for w in s["words"]:
            cur.append(w)
            if re.search(r"[^.][.?!]$", w["word"]): got.append(measure(x[int((cur[0]["start"] - 0.03) * sr):int((cur[-1]["end"] + 0.08) * sr)], sr, "a")); cur = []
    c = np.array([g["colour"] for g in got if g])
    json.dump({"middle": round(float(np.median([g["st"] for g in got if g])), 2), "colour": c.mean(0).round(2).tolist(), "spread": (c.std(0) + 1).round(2).tolist()}, open(out, "w"))


if __name__ == "__main__" and sys.argv[1] == "--print": make_print(sys.argv[2], sys.argv[3])
elif __name__ == "__main__":
    from concurrent.futures import ProcessPoolExecutor
    rows = json.load(open(sys.argv[1], encoding="utf8"))
    with ProcessPoolExecutor(min(4, max(1, len(rows) // 3))) as pool: out = list(pool.map(one, rows, chunksize=3))
    json.dump(out, open(sys.argv[2], "w"))
