"""Shapes a finished take a little with Praat (pitch and length, the voice's colour stays): shape.py <spec.json>.
The spec is a list of {"in", "out", "shift": semitones, "stretch": times longer, "lift": semitones added over the last 300 ms}."""
import json, sys
import parselmouth
from parselmouth.praat import call

for r in json.load(open(sys.argv[1], encoding="utf8")):
    s = parselmouth.Sound(r["in"]); m = call(s, "To Manipulation", 0.01, 60, 420)
    t = call(m, "Extract pitch tier"); n = call(t, "Get number of points")
    if n:
        pts = [(call(t, "Get time from index", i), call(t, "Get value at index", i)) for i in range(1, n + 1)]; end = pts[-1][0]
        call(t, "Remove points between", s.xmin, s.xmax)
        for at, hz in pts:
            up = r.get("shift", 0) + r.get("lift", 0) * min(1, max(0, (at - end + 0.3) / 0.25)); call(t, "Add point", at, hz * 2 ** (up / 12))
        call([t, m], "Replace pitch tier")
    if abs(r.get("stretch", 1) - 1) > 0.005:
        d = call("Create DurationTier", "d", s.xmin, s.xmax); call(d, "Add point", s.xmin, r["stretch"]); call([d, m], "Replace duration tier")
    call(call(m, "Get resynthesis (overlap-add)"), "Save as WAV file", r["out"])
