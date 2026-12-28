import json, os, numpy as np
from PIL import Image
import actions, smooth


class Half:
    """Stands in for RIFE: the plain mix of the two frames."""
    def inference(self, a, b, t, scale): return a * (1 - t) + b * t


def test_between_puts_a_frame_between_each_pair():
    f = [np.full((4, 6, 3), v, np.uint8) for v in (0, 100, 200)]
    out = smooth.between(f, 2, Half())
    assert len(out) == 5 and out[1].shape == (4, 6, 3) and int(out[1][0, 0, 0]) == 50 and out[-1] is f[-1]
    assert smooth.between(f, 1, Half()) == f


def test_shots_are_smoothed_once_after_the_clips(tmp_path, monkeypatch):
    d = tmp_path / "public" / "action" / "2"; d.mkdir(parents=True)
    for k in range(3): Image.fromarray(np.full((4, 6, 3), k * 100, np.uint8)).save(d / f"{k:04d}.webp", "WEBP", lossless=True)
    freed = []
    monkeypatch.setattr(smooth, "ready", lambda: True); monkeypatch.setattr(smooth, "_model", Half())
    monkeypatch.setattr(actions, "comfy_free", lambda: freed.append(1))
    out = actions.smoothed(str(tmp_path), {1: {"dir": "action/2", "n": 3, "fps": 24}})
    assert out[1] == {"dir": "action/2", "n": 5, "fps": 48, "smooth": 2} and freed == [1]
    assert json.load(open(d / "done.json"))["n"] == 5 and (d / "0004.webp").exists()
    monkeypatch.setattr(smooth, "_model", Half())
    assert actions.smoothed(str(tmp_path), out) == out and freed == [1]  # already smoothed: nothing to do


def test_without_the_kit_the_shots_stay(monkeypatch):
    monkeypatch.setattr(smooth, "ready", lambda: False)
    o = {1: {"dir": "action/2", "n": 3, "fps": 24}}
    assert actions.smoothed("nowhere", o) == o
