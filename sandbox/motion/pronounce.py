"""Is every word said clearly? The listener (faster-whisper) gives each word a certainty and a length. A word is flagged when it is misheard, when the
listener is unsure of it, or when it is swallowed (too short for its syllables). Also the lexicon: words the voice says badly, respelled for the voice only.
  python voice.py --words <job folder> ...     lists the flagged words of finished videos"""
import datetime, json, os, re
from delivery import WEAK, fades, stands_out
from prosody import syllables

HERE = os.path.dirname(os.path.abspath(__file__))
LOG = os.environ.get("PRONUNCIATION_LOG", os.path.join(HERE, "..", "..", "reference", "pronunciation-log.jsonl"))
# Measured on 768 words of round 10's takes: 3 in 100 are under 0.5, and 1 in 100 content words is under 0.09 s a syllable.
UNSURE, SHORT, SHORT_SMALL = 0.5, 0.085, 0.05
bare = lambda w: re.sub(r"[^a-z0-9]", "", w.lower())
ONES = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split()
TENS = "twenty thirty forty fifty sixty seventy eighty ninety".split()


def two(n): return ONES[n] if n < 20 else TENS[n // 10 - 2] + (" " + ONES[n % 10] if n % 10 else "")


def year(y):
    """2014 is "twenty fourteen", 2005 "two thousand five", 1900 "nineteen hundred"."""
    if 2000 <= y < 2010: return "two thousand" + (" " + ONES[y % 10] if y % 10 else "")
    return two(y // 100) + (" hundred" if y % 100 == 0 else " oh " + ONES[y % 100] if y % 100 < 10 else " " + two(y % 100))


def lexicon(look):
    """Respellings for one character; his own go over those for everyone. Keys may be several words ("bad thing")."""
    d = json.load(open(os.path.join(HERE, "voices", "lexicon.json"), encoding="utf8")); return {**d.get("all", {}), **d.get(look, {})}


def respell(text, look, words=None):
    """The line as the voice should read it. The captions keep the script's own spelling."""
    for k, v in (lexicon(look) if words is None else words).items(): text = re.sub(rf"(?<![\w']){re.escape(k)}(?![\w'])", v, text, flags=re.I)
    return re.sub(r"(?<![\w$€£.,])(1[1-9]\d\d|20\d\d)(?![\w%]|[.,]\d)", lambda m: year(int(m[1])), text)


def rejoin(heard, text):
    """The listener writes "twenty fourteen" where the script has 2014: that is one word, heard right."""
    want = {bare(w): year(int(bare(w))).split() for w in text.split() if re.fullmatch(r"1[1-9]\d\d|20\d\d", bare(w))}; out, i = [], 0
    while i < len(heard):
        k = next((k for k, v in want.items() if [bare(h["word"]) for h in heard[i:i + len(v)]] == v), None); n = len(want[k]) if k else 1; hs = heard[i:i + n]
        out.append({**hs[0], "word": k, "end": hs[-1]["end"], "probability": min(h.get("probability", 1) for h in hs)} if k else hs[0]); i += n
    return out


def why(word, p, seconds):
    """What is wrong with a word that was heard as written, or None."""
    if p is not None and p < UNSURE: return "unsure"
    if seconds is not None and seconds / syllables(word) < (SHORT_SMALL if re.sub(r"[^a-z']", "", word.lower()) in WEAK else SHORT): return "swallowed"


def agree(one, two):
    """Two hearings of the same words. A misheard word counts in either; an unsure or swallowed one only when both find fault with it, because the
    listener is often unsure of a first word and its times are rough. A hearing: {word number: {"word", "why", ...}}."""
    return {i: a if a["why"] == "misheard" else b for i in sorted({**one, **two}) for a, b in [(one.get(i) or two[i], two.get(i) or one[i])] if "misheard" in (a["why"], b["why"]) or i in one and i in two}


def fails(m, kind, far):
    """The checks a clearer take must still pass: the ending, the stress, a pause before it, the voice's own sound."""
    end = m.get("end", m.get("rise", 0)); return bool(m.get("silent") or m.get("wrong") or m.get("runs_on") or fades(kind, m) or m.get("track_stress") or m.get("over_db", -9) > 0 or "key_st" in m and not stands_out(m) or far > 1.3 or (min(m.get("rise", 0), end) < 1.5 if kind == "question" else end > 0.5))


def log(video, look, words, flagged, mix, weak=(), path=None, fading=()):
    """One line per finished video, so the number can be seen going down. Making the same video again replaces its line."""
    path = path or LOG; rows = [json.loads(l) for l in open(path, encoding="utf8")] if os.path.exists(path) else []
    show = lambda f: [f"{x['word']} ({x['why']}{', heard ' + x['heard'] if x.get('heard') else ''})" for x in f]
    row = {"day": datetime.date.today().isoformat(), "video": video, "look": look, "words": words, "flagged": len(flagged), "share": round(len(flagged) / max(1, words), 3), "which": show(flagged), "under_music": show(mix), "weak": [x["word"] for x in weak], "fading": list(fading)}
    rows = [r for r in rows if r["video"] != video] + [row]; os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf8", newline="\n") as o: o.writelines(json.dumps(r, ensure_ascii=False) + "\n" for r in rows)
    return row
