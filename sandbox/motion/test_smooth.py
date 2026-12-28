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
    assert out[1] == {"dir": "action/2", "n": 4, "fps": 30, "smooth": 30} and freed == [1]  # 3 frames at 24 = 2/24 s -> 1+2.5 -> 4 at 30
    assert json.load(open(d / "done.json"))["n"] == 4 and (d / "0003.webp").exists()
    monkeypatch.setattr(smooth, "_model", Half())
    assert actions.smoothed(str(tmp_path), out) == out and freed == [1]  # already smoothed: nothing to do


def test_without_the_kit_the_shots_stay(monkeypatch):
    monkeypatch.setattr(smooth, "ready", lambda: False)
    o = {1: {"dir": "action/2", "n": 3, "fps": 24}}
    assert actions.smoothed("nowhere", o) == o


def test_retime_draws_each_frame_at_its_own_moment():
    f = [np.full((4, 6, 3), v, np.uint8) for v in (0, 80, 160, 240, 240)]  # 5 frames at 24 = 1/6 s
    out = smooth.retime(f, 24, 30, Half())
    assert len(out) == 6 and out[0] is f[0] and out[-1] is f[-1]
    assert [int(x[0, 0, 0]) for x in out[:4]] == [0, 64, 128, 192]  # moments 0, 0.8, 1.6, 2.4 frames
    assert smooth.retime(f, 30, 24, Half()) == f


def test_calm_moves_ask_for_small_gestures():
    import actions
    c = {"name": "Koda"}
    assert "no presenting" in actions.move_prompt(c, {"move": "He breathes out.", "energy": "calm"})
    assert "full-body" in actions.move_prompt(c, {"move": "He walks."})
