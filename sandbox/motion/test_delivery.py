"""python test_delivery.py: the rules for how a line may end (joe, 22 Dec 2026: "sounds more like a question than an important fact")."""
import os, sys
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from delivery import KINDS, kinds, score
from prosody import ending

BASE = {"st": 7.0, "rate": 4.5, "range": 9, "rise": -2.0, "end": -4.0, "key_st": 2.0, "key_db": 2.0, "key_turn": -4.0, "db": -20, "colour": []}


def best(kind, *takes): return min(range(len(takes)), key=lambda i: score({**BASE, **takes[i]}, kind, None, 0))


def test_a_rising_end_never_beats_a_falling_one():
    # The second take is better in everything but its ending.
    for kind in KINDS:
        if kind != "question": assert best(kind, {"end": -3.5, "rate": 3.6, "range": 4}, {"end": 1.6, "rate": KINDS[kind]["rate"]}) == 0, kind
    assert best("question", {"end": -4.0, "rise": -4.0}, {"end": 4.0, "rise": 4.0}) == 1


def test_a_fact_falls_three_semitones_and_peaks_on_its_key_word():
    assert best("fact", {"end": -3.2}, {"end": -1.5}) == 0
    assert best("fact", {}, {"key_st": -2.0}) == 0 and best("fact", {}, {"key_db": -2.0}) == 0  # both higher and louder
    assert best("fact", {}, {"key_turn": 0.0}) == 0  # "forty?" is still climbing at its own end


def test_the_end_is_the_melody_after_the_last_peak():
    e = lambda *parts: (lambda st: ending(st, ~np.isnan(st)))(np.concatenate([np.full(60, 5.0)] + [np.linspace(a, b, n) for a, b, n in parts]))
    assert e((5, 0, 40)) < -3 and e((5, 9, 40)) > 2
    assert e((15, 15, 12), (4, 13, 24)) > 5  # Rex's "Do it now": falls, but then lifts at the very end
    assert e((14, 14, 15), (4, -3, 14)) < -8 and e((14, 14, 6), (14, 9, 7)) < -2  # a steep last fall is not a lift
    assert e((7, 14, 14), (14, 9, 20)) < -3  # Rex's "Now.": a short word climbs to its peak first and then falls


def test_a_scene_can_ask_for_a_fact():
    sc = {"heading": "x", "emotion": "playful", "narration": "One more video, you said. That was *forty* videos ago.", "delivery": [None, "fact"]}
    assert kinds({"scenes": [sc]}) == [["hook", "fact"]]


if __name__ == "__main__":
    for k, f in list(globals().items()):
        if k.startswith("test_"): f(); print("ok", k)
