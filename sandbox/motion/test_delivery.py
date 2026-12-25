"""python test_delivery.py: the rules for how a line may end (joe, 22 Dec 2026: "sounds more like a question than an important fact")."""
import os, sys
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from delivery import KINDS, choose, groups, keys, kinds, leans_on, lines, pause, score, unlike
from pronounce import agree, fails, log, rejoin, respell, why, year
from prosody import ending
from voice import audible, last_border, lay, misheard, quiet_runs, settle, shorten_pauses, split, whole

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


def test_a_small_word_is_never_the_peak():
    line = ("That task you keep pushing to tomorrow?", {"at": 6, "n": 1}); m = lambda that, key: {"words": [that, [-20, 8], [-22, 7], [-21, 8], [-20, 8], [-24, 7], key]}
    assert leans_on(*line, m([-12, 15], [-15, 11]))["over_db"] == 3 and leans_on(*line, m([-12, 15], [-15, 11]))["over"] == "that"
    assert leans_on(*line, m([-18, 9], [-12, 14]))["over_db"] < 0
    assert best("question", {"over_db": -3.0, "over_st": -1.0, "end": 4.0, "rise": 4.0}, {"over_db": 2.0, "over_st": 3.0, "end": 4.0, "rise": 4.0}) == 0
    assert leans_on("Let it.", {"at": 0, "n": 2}, {"words": [[-12, 9], [-14, 8]]}) == {}  # here the small word is the idea


def test_a_short_key_list_finds_its_sentences():
    sc = {"heading": "x", "emotion": "playful", "narration": "That's open tabs. Emails. The dentist. That thing you said in 2014.", "keys": ["open tabs", "2014"],
          "delivery": [{"kind": "fact"}, {"kind": "list"}, {"kind": "list"}, {"kind": "punchline"}]}
    k = keys({"scenes": [sc]})[0]; assert [x.get("quiet", False) for x in k] == [False, True, True, False] and [x["big"] for x in k] == [False, False, False, True] and k[3]["at"] == 5
    assert kinds({"scenes": [sc]}) == [["fact", "list", "list", "punch"]]


SR = 24000
def tone(d, sr=SR): t = np.arange(int(sr * d)) / sr; return (0.3 * np.sin(2 * np.pi * 180 * t)).astype(np.float32)
def air(d, sr=SR): return (0.0008 * np.random.default_rng(1).standard_normal(int(sr * d))).astype(np.float32)


def test_short_sentences_are_read_in_one_take():
    row = lambda *t: [{"text": x} for x in t]
    assert groups(row("That's open tabs.", "Emails.", "The dentist.", "That thing you said in 2014.")) == [[0, 3], [3, 4]]
    assert groups(row("Stop.", "Put it down.", "Three slow breaths.")) == [[0, 3]]
    assert groups([{"text": "One."}, {"text": "Two.", "gap": 0.6}]) == [[0, 1], [1, 2]]
    import re; assert re.split(r"(?<=[.!?])\s+", whole("Stop. Put it down. Why? Now.")) == [whole("Stop. Put it down. Why? Now.")]  # the server's own cut finds nothing


def test_a_pause_stays_natural():
    assert 0.12 <= pause({"kind": "advice"}, False, 0.6, "rex") <= 0.25 and 0.12 <= pause({"kind": "list"}, False, 0.02) <= 0.25
    assert 0.33 <= pause({"kind": "punch"}, False, 0.1, "rex") <= 0.5 and 0.33 <= pause({"kind": "advice"}, True) <= 0.5
    assert pause({"kind": "advice", "gap": 0.7}, False, 0.2) == 0.7


def test_a_group_keeps_one_take_unless_a_sentence_is_bad_in_it():
    assert choose([[1, 2], [0, 4]])[0] == [0, 0]
    assert choose([[1, 45], [9, 2]])[0] == [0, 1]
    assert choose([[1, 45, 1], [30, 2, 30]])[0] == [0, 1, 0]


def test_a_take_is_cut_in_the_silence_between_its_sentences():
    x = np.concatenate([tone(0.5), air(0.3), tone(0.6)]); words = [{"start": 0.0, "end": 0.7}, {"start": 0.7, "end": 1.4}]; a, b = split(x, SR, words, [1, 1])
    assert 0.5 < a["to"] < 0.8 and a["to"] == b["from"] and abs(b["gap"] - 0.3) < 0.04 and a["gap"] is None


def test_a_skipped_sentence_gives_an_empty_piece_not_a_crash():
    x = np.concatenate([tone(0.5), air(0.3), tone(0.6)]); words = [{"start": 0.0, "end": 0.6}, {"start": 1.38, "end": 1.4}, {"start": 0.7, "end": 0.8}]; got = split(x, SR, words, [1, 1, 1])
    assert len(got) == 3 and all(0 <= g["from"] <= g["to"] <= 1.41 for g in got)


def test_the_track_has_the_wanted_silence_and_no_dead_air():
    p = lambda: np.concatenate([air(0.1), tone(0.5), air(0.1)]); x, at = lay([p(), p(), p()], [0, 0.2, 0.42], SR); q = [b - a for a, b in quiet_runs(x, SR) if a > 0.2 and b < at[-1][1]]
    assert len(q) == 2 and abs(q[0] - 0.2) < 0.03 and abs(q[1] - 0.42) < 0.03, q
    n = SR // 100; y = np.round(x * 32767)[:len(x) // n * n].reshape(-1, n); assert not (y == 0).all(1).any()


def test_a_hesitation_is_shortened_without_a_click():
    x = np.concatenate([air(0.1), tone(0.5), air(0.4), tone(0.5), air(0.1)]); y = shorten_pauses(x, SR, 0.13); r = [b - a for a, b in quiet_runs(y, SR) if a > 0.2 and b < 1.0]
    assert len(r) == 1 and abs(r[0] - 0.13) < 0.04 and abs(audible(y, SR)[0] - audible(x, SR)[0]) < 0.02, r


def test_a_misheard_word_belongs_to_its_sentence():
    assert misheard(["stop", "put", "it", "down"], ["stop", "put", "a", "down"]) == [0, 0, 1, 0] and sum(misheard(["jackpot"], ["jack", "pot"])) == 0


def test_a_word_heard_in_the_silence_goes_back_into_its_sentence():
    ws = settle([{"word": "Here's", "start": 0.1, "end": 0.4}, {"word": "the", "start": 0.4, "end": 0.95}, {"word": "fix.", "start": 1.3, "end": 1.6}], 0.1, 1.0)
    assert ws[-1]["end"] == 1.0 and all(b["end"] - b["start"] >= 0.08 for b in ws) and all(a["end"] <= b["start"] + 1e-6 for a, b in zip(ws, ws[1:])), ws


def test_a_line_can_be_written_for_one_character():
    s = {"look": "koda", "scenes": [{"narration": "One. Two.", "emotion": "calm", "delivery": [{"kind": "fact", "speak": {"koda": "One!"}}, {"kind": "fact", "speak": "Two!"}]}]}
    assert [l.get("speak") for l in lines(s)[0]] == ["One!", "Two!"]
    assert [l.get("speak") for l in lines({**s, "look": "rex"})[0]] == [None, "Two!"]


def test_a_year_and_a_tricky_word_are_respelled_for_the_voice_only():
    assert year(2014) == "twenty fourteen" and year(2005) == "two thousand five" and year(1999) == "nineteen ninety nine" and year(1905) == "nineteen oh five"
    assert respell("That thing you said in 2014.", "koda") == "That thing you said in twenty fourteen." and respell("It costs $2014 or 2,014.", "koda") == "It costs $2014 or 2,014."
    assert respell("The BAD thing, badly.", "rex", {"bad thing": "badd thing"}) == "The badd thing, badly."
    h = [{"word": w, "start": i, "end": i + 1, "probability": 0.9} for i, w in enumerate("said in twenty fourteen".split())]; got = rejoin(h, "said in 2014.")
    assert [x["word"] for x in got] == ["said", "in", "2014"] and got[-1]["end"] == 4


def test_an_unclear_word_is_flagged():
    assert why("thing", 0.3, 0.4) == "unsure" and why("another", 0.99, 0.15) == "swallowed" and why("the", 0.99, 0.08) is None and why("proud", 0.99, 0.3) is None
    soft, hard = {"word": "want", "why": "unsure"}, {"word": "bad", "why": "misheard"}
    assert agree({0: soft}, {}) == {} and agree({0: soft}, {0: soft}) == {0: soft} and agree({}, {3: hard}) == {3: hard} and agree({3: soft}, {3: hard})[3]["why"] == "misheard"


def test_a_clearer_take_must_pass_the_other_checks():
    good = {"end": -3.0, "rise": -2.0, "over_db": -3.0}
    assert not fails(good, "fact", 0.8) and fails({**good, "end": 2.0}, "fact", 0.8) and fails({**good, "over_db": 1.0}, "fact", 0.8) and fails({**good, "key_st": -10.8, "key_db": 0.0}, "fact", 0.8) and fails({**good, "runs_on": True}, "fact", 0.8) and fails(good, "fact", 1.6)
    assert fails(good, "question", 0.8) and not fails({**good, "rise": 4.0, "end": 5.0}, "question", 0.8)


def test_a_last_small_word_starts_at_the_dip():
    x = np.concatenate([tone(0.4), 0.1 * tone(0.06), tone(0.2), air(0.1)]); assert abs(last_border(x, SR, 0.0, 0.66) - 0.43) < 0.03
    assert last_border(np.concatenate([tone(0.6), air(0.1)]), SR, 0.0, 0.6) is None


def test_an_opening_has_a_calm_melody_and_a_clear_first_word():
    up = {"end": 5.0, "rise": 5.0}; words = lambda first: {"words": [[first, 5.0], [-15, 6.0], [-16, 7.0], [-14, 8.0]]}; cost = lambda m, kind="question", opening=True: score({**BASE, **up, **m}, kind, None, 0, opening=opening)
    assert cost({"range": 11.6}) < cost({"range": 14.0}) < cost({"range": 17.0})  # joe picked the flatter opening twice
    assert cost({"range": 14.0}, opening=False) > cost({"range": 11.6}, opening=False)  # every question, also later ones
    assert cost(words(-15)) == cost(words(-20)) < cost(words(-25)) and cost(words(-25), opening=False) == cost(words(-15), opening=False)  # "Want to" was 9 dB too soft
    assert cost(words(None)) > cost(words(-15))


def test_a_silent_take_has_no_voice_to_compare():
    assert unlike({"silent": True, "take": 3}, {"middle": 7, "colour": [1.0], "spread": [1.0]}) == 0.0 and fails({"silent": True}, "punch", 0.0)  # Rex's "Three." crashed the whole run


def test_an_idea_of_two_words_gets_a_caption_line_of_its_own():
    from film import captions
    w = lambda *t: [{"word": x, "start": i * 0.3, "end": i * 0.3 + 0.3, "key": k} for i, (x, k) in enumerate(t)]; got = lambda *t: [[x["text"] for x in r["words"]] for r in captions({"scenes": [{"words": w(*t)}]})]
    assert got(("Add", 0), ("two", 1), ("words.", 1)) == [["Add"], ["two", "words"]]  # all three popped right to the edge of the picture
    assert got(("is", 0), ("a", 0), ("path.", 1)) == [["is", "a", "path"]]


def test_the_log_keeps_one_line_per_video():
    import tempfile
    with tempfile.TemporaryDirectory() as d:
        f = os.path.join(d, "log.jsonl"); log("a", "rex", 10, [{"word": "bad", "why": "misheard", "heard": "bat"}], [], path=f); log("b", "koda", 10, [], [], path=f); log("a", "rex", 10, [], [], path=f)
        assert [l.count('"flagged": 0') for l in open(f, encoding="utf8")] == [1, 1]


def test_a_swallowed_small_word_and_a_rising_statement_are_faults():
    from delivery import rises, swallowed_words
    line = lambda soft: {"words": [[-15, 5.0], [-19, 5.0], [soft, None], [-13, 6.0], [-12, 6.0]]}
    assert swallowed_words(line(-31)) == 6.0 and swallowed_words(line(-22)) == 0.0 and swallowed_words({}) == 0.0  # "Hold it FOR twenty seconds"
    assert score({**BASE, **line(-31)}, "advice", None, 0) > score({**BASE, **line(-22)}, "advice", None, 0)
    assert rises("advice", {"end": 1.6}) and not rises("advice", {"end": -3.0}) and not rises("question", {"end": 6.0}) and not rises("fact", None)  # "Set a timer now" went up


def test_twenty_heard_as_digits_is_right():
    assert misheard(["every", "twenty", "minutes"], ["every", "20", "minutes"]) == [0, 0, 0] and sum(misheard(["twenty"], ["30"])) > 0


def test_a_line_that_fades_away_is_a_fault():
    from delivery import fades, line_shape
    # Seconds, dB and semitones per word (middle, start, end) as measured in 18-EYES, the three lines joe named, and in two lines he liked.
    row = lambda *db: [[0.3, d, 8.0, 8.0, 8.0] for d in db]
    rex, koda, look = line_shape(row(-2.3, 7.6, 5.4, 2.3, -3.3, -7.6)), line_shape(row(0.0, 3.0, 3.7, -2.2, 0.0, -3.2)), line_shape(row(-0.9, 3.0, 2.0, 2.7, -4.9, -2.2, 0.9, -10.8))
    typing, door = line_shape(row(-2.1, 0.0, 0.2, 4.1, -2.4)), line_shape(row(-1.6, 2.2, 1.7, -3.7, -3.1, 5.0))
    assert all(fades("fact", m) for m in (rex, koda, look)) and not fades("fact", typing) and not fades("advice", door)
    assert not fades("cta", line_shape(row(10.7, 7.3, -0.9, 0.3, -0.3, -4.3))) and not fades("fact", {}) and not fades("fact", None)  # "Comment LAZY if you'll try it."
    assert score({**BASE, **rex}, "fact", None, 0) > score({**BASE, **typing}, "fact", None, 0) + 10 and fails({"end": -3.0, "rise": -2.0, **look}, "advice", 0.8)
    assert line_shape(row(-3, 1)) == {}  # two words: too short to say


def test_a_first_word_that_slides_up_costs():
    from delivery import line_shape
    line = lambda start, end: line_shape([[0.5, 0.0, 10.0, start, end], [0.3, 2.0, 8.0, 8.0, 8.0], [0.3, 0.0, 6.0, 6.0, 5.0]])
    assert line(0.0, 11.9)["slide"] == 11.9 and line(None, None)["slide"] == 0.0  # Rex's "Screens"
    assert score({**BASE, **line(0.0, 11.9)}, "fact", None, 0) > score({**BASE, **line(2.0, 8.0)}, "fact", None, 0)


def test_the_louder_idea_does_not_bury_the_ending():
    from delivery import lift
    assert lift(3.0, {"fade": 0.0}, False) == 3.0 and lift(3.0, {"fade": 5.0}, False) == 1.0 and lift(3.0, {"fade": 9.0}, False) == 0.5 and lift(3.0, {"fade": 5.0}, True) == 3.0 and lift(3.0, {}, False) == 3.0


if __name__ == "__main__":
    for k, f in list(globals().items()):
        if k.startswith("test_"): f(); print("ok", k)
