"""Step 5: the sound. Music from ACE-Step on this PC, held under the voice; every sound effect is made here from scratch."""
import json, os, time, urllib.parse
import numpy as np
from scipy.ndimage import maximum_filter1d
from scipy.signal import butter, lfilter, resample_poly, sosfilt
from common import MUSIC, http
from voice import read_wav

SR = 48000
RNG = np.random.default_rng(4)
UNDER = 20.0  # dB between a spoken line and the music under it


def music(brief, seconds, path, bpm):
    task = json.loads(http(f"{MUSIC}/release_task", {"prompt": f"{brief}, instrumental, no vocals, leaves room for a narrator, polished modern mix", "lyrics": "[Instrumental]", "bpm": bpm, "audio_duration": max(15, int(seconds) + 4), "inference_steps": 8, "thinking": False, "use_random_seed": False, "seed": 21, "batch_size": 1, "audio_format": "wav", "vocal_language": "en"}))["data"]["task_id"]
    for _ in range(300):
        time.sleep(1.5)
        it = (json.loads(http(f"{MUSIC}/query_result", {"task_id_list": [task]})).get("data") or [{"status": 0}])[0]
        if it["status"] == 0: continue
        if it["status"] != 1: raise RuntimeError("The music maker failed.")
        f = json.loads(it["result"])[0]["file"]
        open(path, "wb").write(http(f if f.startswith("http") else MUSIC + (f if f.startswith("/v1") else "/v1/audio?path=" + urllib.parse.quote(f))))
        return
    raise TimeoutError("The music maker took too long.")


def load(path):
    import av
    c = av.open(path); r = av.AudioResampler("fltp", "stereo", SR); out = []
    for f in c.decode(audio=0): out += [x.to_ndarray() for x in r.resample(f)]
    return np.concatenate(out, 1).T


def band(x, lo, hi): return sosfilt(butter(2, [lo, hi], "band", fs=SR, output="sos"), x)
def low(x, f): return sosfilt(butter(2, f, "low", fs=SR, output="sos"), x, axis=0)
def T(d): return np.arange(int(SR * d)) / SR
def tone(f, d, k): t = T(d); return np.sin(2 * np.pi * f * t) * np.exp(-k * t)


def whoosh(d=0.38, lo=500, hi=3800):
    t = T(d) / d; n = RNG.standard_normal(len(t)); a = band(n, lo, hi * 0.5); b = band(n, lo * 2.5, hi * 1.8)
    return (a * (1 - t) + b * t) * np.sin(np.pi * t) ** 2 * 0.5


def fx(name, d):
    if name == "whoosh": return whoosh() * 0.55
    if name == "sweep": return whoosh(0.55, 250, 3000) * 0.95
    if name == "pop": t = T(0.13); return np.sin(2 * np.pi * (380 * t + 1500 * t ** 2)) * np.exp(-26 * t) * 0.5
    if name == "tap": t = T(0.16); return np.sin(2 * np.pi * (110 * t + 60 * (1 - np.exp(-40 * t)) / 40)) * np.exp(-24 * t) * 0.6 + band(RNG.standard_normal(len(t)), 1800, 5000) * np.exp(-110 * t) * 0.3
    if name == "hit": t = T(0.5); return np.sin(2 * np.pi * (48 * t + 34 * (1 - np.exp(-18 * t)) / 18 * 2)) * np.exp(-7 * t) * 0.8 + np.pad(tone(1568, 0.4, 9) * 0.16, (0, int(SR * 0.5) - int(SR * 0.4)))
    if name == "swish": return whoosh(0.24, 900, 5200) * 0.4
    if name == "flip": t = T(0.26); return band(RNG.standard_normal(len(t)), 700, 5000) * np.sin(np.pi * t / 0.26) ** 3 * 0.5 + np.pad(fx("click", 0) * 0.6, (int(SR * 0.15), int(SR * 0.26) - int(SR * 0.15) - int(SR * 0.09)))
    if name == "cringe":  # two notes that rub against each other and sag
        t = T(0.62); p = 2 * np.pi * (470 * t - 150 * t ** 2 + 2.2 * np.sin(2 * np.pi * 7 * t) / 2); return (np.sin(p) + 0.8 * np.sin(p * 1.06) + 0.25 * np.sin(2 * p)) * np.minimum(1, t / 0.02) * np.exp(-3.6 * t) * 0.2
    if name == "ding": return tone(1568, 0.5, 8) * 0.22 + tone(2352, 0.5, 10) * 0.1
    if name == "clunk": t = T(0.16); return (np.sin(2 * np.pi * 140 * t) * np.exp(-30 * t) + 0.4 * band(RNG.standard_normal(len(t)), 900, 2600) * np.exp(-60 * t)) * 0.6
    if name == "click": t = T(0.09); return band(RNG.standard_normal(len(t)), 1500, 6000) * np.exp(-90 * t) * 0.9 + np.sin(2 * np.pi * 210 * t) * np.exp(-60 * t) * 0.5
    if name == "plug": x = np.zeros(int(SR * 0.7)); c = fx("click", 0) * 0.7; x[:len(c)] += c; a, b = tone(784, 0.5, 7), tone(1175, 0.55, 6); s = int(SR * 0.08); x[s:s + len(a)] += a * 0.2; s = int(SR * 0.17); x[s:s + int(SR * 0.53)] += b[:int(SR * 0.53)] * 0.22; return x
    if name in ("count", "spin"):
        x = np.zeros(int(SR * (d + 0.1))); tk = tone(2100 if name == "count" else 900, 0.03, 160) * 0.22; n = 26 if name == "count" else int(d * 18)
        for k in range(n):
            s = int(SR * d * ((k / n) ** (1 / 1.5) if name == "count" else k / n)); x[s:s + len(tk)] += tk
        return x
    if name == "ticks":
        x = np.zeros(int(SR * (d + 0.1))); tk = tone(2600, 0.04, 130) * 0.3
        for k in range(1, int(d / 0.5) + 1): s = int(SR * 0.5 * k); y = tk if k % 2 else tk * 0.7; y = y[:len(x) - s]; x[s:s + len(y)] += y
        return x
    if name == "crack": t = T(0.45); return band(RNG.standard_normal(len(t)), 1200, 7000) * np.exp(-16 * t) * (0.5 + 0.5 * (np.sin(2 * np.pi * 31 * t) > 0)) * 0.9 + np.sin(2 * np.pi * 90 * t) * np.exp(-14 * t) * 0.7
    if name == "flutter":
        t = T(max(0.2, d)); return band(RNG.standard_normal(len(t)), 900, 5200) * (0.5 + 0.5 * np.sin(2 * np.pi * 24 * t)) ** 3 * np.minimum(1, (len(t) / SR - t) / 0.12) * 0.4
    if name == "thud": t = T(0.32); return np.sin(2 * np.pi * (62 * t + 50 * (1 - np.exp(-30 * t)) / 30)) * np.exp(-13 * t) * 0.85 + low(RNG.standard_normal(len(t)), 700) * np.exp(-34 * t) * 0.7
    if name == "sparkle":
        x = np.zeros(int(SR * 0.8))
        for k, f in enumerate((2093, 2637, 3136, 4186, 3520)): y = tone(f, 0.4, 11) * 0.09; s = int(SR * 0.055 * k); x[s:s + len(y)] += y
        return x
    if name == "latch": x = np.pad(fx("clunk", 0) * 0.9, (0, int(SR * 0.12))); c = fx("click", 0) * 0.5; s = int(SR * 0.07); x[s:s + len(c)] += c; return x
    if name == "strike": return np.concatenate([whoosh(0.16, 900, 5200) * 0.6, fx("tap", 0)])
    if name == "buzz":  # a phone on a wooden counter, twice
        t = T(0.2); y = (np.sin(2 * np.pi * 165 * t) + 0.5 * np.sign(np.sin(2 * np.pi * 82 * t))) * np.sin(np.pi * t / 0.2) ** 0.5 * 0.22; return np.concatenate([y, np.zeros(int(SR * 0.08)), y])
    if name == "typing":
        x = np.zeros(int(SR * 1.35))
        for k in range(15): y = fx("click", 0) * RNG.uniform(0.25, 0.5); s = int(SR * (0.08 * k + RNG.uniform(0, 0.03))); x[s:s + len(y)] += y
        return x
    if name == "steps":
        x = np.zeros(int(SR * 1.2))
        for k in range(5): y = fx("tap", 0) * (0.8 - 0.12 * k); s = int(SR * 0.21 * k); x[s:s + len(y)] += y
        return x
    if name == "coins":
        x = np.zeros(int(SR * 1.7))
        for k in range(26):
            s = int(SR * (0.02 + 1.1 * RNG.random() ** 1.4)); y = (tone(RNG.choice([2093, 2637, 3136, 3520, 4186]), 0.3, 15) + 0.5 * tone(5274, 0.3, 24)) * 0.13 * RNG.uniform(0.4, 1); x[s:s + len(y)] += y
        return x + np.pad(fx("hit", 0) * 0.8, (0, len(x) - int(SR * 0.5)))
    raise KeyError(name)


def loudness(x):
    """Integrated loudness in LUFS (ITU-R BS.1770)."""
    y = lfilter([1.53512485958697, -2.69169618940638, 1.19839281085285], [1, -1.69065929318241, 0.73248077421585], x, axis=0)
    y = lfilter([1, -2, 1], [1, -1.99004745483398, 0.99007225036621], y, axis=0)
    n, h = int(0.4 * SR), int(0.1 * SR)
    p = np.array([(y[i:i + n] ** 2).mean(0).sum() for i in range(0, len(y) - n, h)]); L = -0.691 + 10 * np.log10(p + 1e-12)
    g = p[L > -70]; g = g[-0.691 + 10 * np.log10(g) > -0.691 + 10 * np.log10(g.mean()) - 10]
    return -0.691 + 10 * np.log10(g.mean())


def mix(job, voice, sounds, quiet=None, target=-14.0, stop=None, peak=0.89):
    n = int(voice["seconds"] * SR)
    v, sr = read_wav(open(os.path.join(job, "voice.wav"), "rb").read())
    v = resample_poly(v, SR // 100, sr // 100)[:n]; v = np.pad(v, (0, n - len(v)))
    v = sosfilt(butter(2, 80, "high", fs=SR, output="sos"), v); v *= 0.12 / np.sqrt((v[np.abs(v) > 0.01] ** 2).mean())
    m = load(os.path.join(job, "music.wav")); m = m[:n] if len(m) >= n else np.pad(m, ((0, n - len(m)), (0, 0)))
    m *= 0.12 / np.sqrt((m ** 2).mean())
    if quiet:  # the drums and highs drop out for this stretch and come back after it
        t = np.arange(n) / SR; k = np.clip(np.minimum((t - quiet[0]) / 0.25, (quiet[1] - t) / 0.06), 0, 1)[:, None]
        m = m * (1 - k) + low(m, 420) * 1.15 * k
    if stop: t = np.arange(n) / SR; m = m * (1 - np.clip(np.minimum((t - stop[0]) / 0.03, (stop[1] - t) / 0.02), 0, 1))[:, None]  # the band stops dead and comes back
    env = np.sqrt(np.convolve(v ** 2, np.ones(2400) / 2400, "same")); env = maximum_filter1d(env, int(0.36 * SR))  # the music stays down in the short pauses between sentences instead of jumping up in each
    talk = lfilter([0.0002], [1, -0.9998], np.clip(env / 0.05, 0, 1))
    m -= 0.45 * sosfilt(butter(1, [900, 4000], "band", fs=SR, output="sos"), m, axis=0) * talk[:, None]  # room for the consonants
    m *= (0.38 - 0.27 * talk)[:, None]  # 0.18 under the voice until round 10: a soft line ("Three slow breaths") was buried
    down = np.ones(n)
    for l in (l for s in voice["scenes"] for l in s["lines"]):  # and every line is at least UNDER dB above the music, however soft it is said
        a, b = int(l["start"] * SR), min(n, int(l["end"] * SR)); x = v[a:b]; gap = 20 * np.log10(np.sqrt((x[np.abs(x) > 0.01] ** 2).mean()) / (np.sqrt((m[a:b] ** 2).mean()) + 1e-9)) if (np.abs(x) > 0.01).any() else 99
        down[max(0, a - int(0.1 * SR)):b + int(0.05 * SR)] = min(1, 10 ** ((gap - UNDER) / 20))
    w = int(0.12 * SR); m *= np.convolve(np.pad(down, w, "edge"), np.ones(w) / w, "same")[w:-w][:, None]
    out = v[:, None] + m
    e = np.zeros(n)
    for name, f, d in sounds:
        x = fx(name, d); s = int(f / 30 * SR) - (int(0.16 * SR) if name in ("whoosh", "sweep") else 0); x = x[max(0, -s):]; s = max(0, s); x = x[:max(0, n - s)]; e[s:s + len(x)] += x
    out += (e * 0.17)[:, None]  # 0.24 until round 9: the hits partly covered the idea words
    fade = int(0.35 * SR); out[-fade:] *= np.linspace(1, 0, fade)[:, None]
    for _ in range(2):
        out *= 10 ** ((target - loudness(out)) / 20); k = min(0.7, peak - 0.19)
        out = np.where(np.abs(out) > k, np.sign(out) * (k + (peak - k) * np.tanh((np.abs(out) - k) / (peak - k))), out)
    return out, loudness(out)


def file_peak(path):
    """The loudest sample of the finished file in dBFS: AAC adds up to 1.5 dB to what went in."""
    import av
    with av.open(path) as c: return 20 * np.log10(max(float(np.abs(f.to_ndarray()).max()) for f in c.decode(audio=0)) + 1e-9)


def mux(video, sound, path):
    import av
    from fractions import Fraction
    i, o = av.open(video), av.open(path, "w", options={"movflags": "+faststart"})
    vs = o.add_stream_from_template(i.streams.video[0]); a = o.add_stream("aac", rate=SR); a.layout = "stereo"; a.bit_rate = 192000
    for p in i.demux(video=0):
        if p.dts is not None: p.stream = vs; o.mux(p)
    x = sound.astype(np.float32).T
    for k in range(0, x.shape[1], 1024):
        f = av.AudioFrame.from_ndarray(np.ascontiguousarray(x[:, k:k + 1024]), format="fltp", layout="stereo"); f.sample_rate, f.pts, f.time_base = SR, k, Fraction(1, SR)
        for p in a.encode(f): o.mux(p)
    for p in a.encode(): o.mux(p)
    o.close(); i.close()
