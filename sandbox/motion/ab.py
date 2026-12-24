"""One sound file to compare openings: `ab.py <out.wav> <job folder> <job folder> ...` plays the first scene of each finished voice track, with 0.9 s of silence between them."""
import json, os, sys
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from voice import read_wav, write_wav

parts = []
for job in sys.argv[2:]:
    x, sr = read_wav(open(os.path.join(job, "voice.wav"), "rb").read()); l = json.load(open(os.path.join(job, "voice.json"), encoding="utf8"))["scenes"][0]["lines"]
    y = x[:int((l[-1]["end"] + 0.12) * sr)].copy(); f = int(0.03 * sr); y[-f:] *= np.linspace(1, 0, f); parts += [y * 0.12 / np.sqrt((y[np.abs(y) > 0.01] ** 2).mean()), np.zeros(int(0.9 * sr), np.float32)]
write_wav(sys.argv[1], np.concatenate(parts[:-1]), sr)
print(sys.argv[1], round(sum(map(len, parts[:-1])) / sr, 1), "s")
