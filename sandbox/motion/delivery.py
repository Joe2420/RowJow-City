"""How each sentence should be said. A sentence gets a kind (hook, fact, worry, question, advice, plain, punch, cta) from its place, its punctuation and its
words. The voice itself never changes: every take uses the character's one description (round 5's; joe, 22 Dec 2026: "the sound of the old voice is
better"), plus at most a few words about the kind. The kind mainly decides which take is chosen, the pause before the line and its loudness.
A scene can overrule the guess with "delivery", one entry per sentence: a kind, null (keep the guess) or {"kind": "hook", "say": "a few words", "gap": seconds of silence before it, "speak": the line written for the voice,
used for every second take, "breath": false = no held breath before a main idea: a full stop after the idea word puts the stress on it ("Now, it's saved. For tomorrow.")}."""
import json, os, re

VOICES = {"koda": "a warm, slightly nasal young man, relaxed and playful, with a dry deadpan wit",
          # Until round 8 "fast and full of swagger": that made him hit every small word. In a test this calmer one, built like Koda's, had no misheard
          # words and fewer rising ends, at the same distance from his voice print.
          "rex": "a confident young man with a bright, slightly raspy voice, relaxed and playful, with a cheeky swagger"}
MOOD = {"playful": "playful and teasing, a smile in the voice, brisk", "serious": "serious and grounded, every word weighted, brisk",
        "calm": "calm and gentle, close to the microphone, unhurried but flowing", "warm": "warm and kind, smiling", "hyped": "hyped and quick", "excited": "excited and quick, grinning",
        "curious": "curious and a little sly", "tense": "tense and quiet, brisk"}
CALM = {"playful": "playful and teasing, a smile in the voice, natural", "serious": "serious and grounded, natural", "excited": "excited, grinning"}  # no "brisk", no "every word weighted"
MOODS = {"rex": CALM, "koda": CALM}  # Koda got Rex's in round 11 (joe: "I like the Rex pronunciation now better")
PACE = {"rex": 1.0}  # how fast he should speak against the speeds below. Round 9 had 0.88: he spoke 17% slower than Koda, with twice as many hesitations
MIDDLE = {"rex": 10.5}  # the pitch his lines keep to; Koda's comes from his voice print
SAME = {"punchline": "punch", "statement": "plain"}  # other names a script may use
# st: pitch against the voice's own middle, in semitones. rate: syllables a second. rise: how far the last 300 ms must go up; sink: how far down.
# gap: the silence before the line. pause: the longest silence kept inside it. db: loudness against the others. hush: how many dB quieter than the
# plain lines the voice itself must speak. hint: words added to the mood ("" = nothing added); the takes go through them in turn.
KINDS = {
    "hook": {"st": 1.0, "rate": 5.0, "range": 10, "gap": 0.16, "pause": 0.24, "db": 1.0, "hint": ["", "surprised", "amused disbelief on the key word"], "chatterbox": (0.95, 0.3, 0.9)},
    # An important fact: certain, the key word is the peak in pitch and loudness, and the last 400 ms fall at least 3 semitones. Named by the script, never guessed.
    "fact": {"st": 0.0, "rate": 4.5, "range": 7, "end": -3.0, "peak": True, "gap": 0.3, "pause": 0.2, "db": 1.0, "takes": 12, "hint": ["stating a hard fact, certain"], "chatterbox": (0.6, 0.55, 0.6)},
    # Worried: not a statement said lower, but hushed, tight and quick, and it sinks at the end.
    # A teasing, slightly mock-whiny line that leans on its idea word and comes down.
    "tease": {"st": 0.5, "rate": 3.6, "range": 9, "end": -3.0, "peak": True, "mood": "playful and knowing", "gap": 0.3, "pause": 0.2, "db": 0.5, "takes": 12, "hint": ["mock whining on the key word"], "chatterbox": (0.8, 0.4, 0.8)},
    "list": {"st": 0.5, "rate": 4.6, "range": 4, "gap": 0.16, "pause": 0.15, "db": 0.0, "hint": ["", "quick and light"], "chatterbox": (0.5, 0.4, 0.7)},
    "worry": {"st": 0.0, "rate": 5.2, "range": 3, "most": 9, "sink": -2.0, "hush": 2.5, "gap": 0.39, "pause": 0.14, "db": -3.0, "takes": 12, "mood": "suddenly worried", "hint": [
        "hushed and uneasy, a little too quick, the voice sinking at the end", "quiet and nervous, tense, trailing off", "concerned, almost whispering, a scared realisation", "uneasy and low, breath held, falling at the end"], "chatterbox": (0.7, 0.45, 0.8)},
    "question": {"st": 1.0, "rate": 4.6, "rise": 3.0, "range": 8, "gap": 0.2, "pause": 0.2, "db": 0.5, "hint": ["", "a curious question, the last word rises", "wondering out loud, the voice goes up at the end"], "chatterbox": (0.75, 0.35, 0.85)},
    "advice": {"st": -1.5, "rate": 4.2, "range": 5, "gap": 0.24, "pause": 0.34, "db": -0.5, "hint": ["", "a friend giving advice", "slower, reassuring"], "chatterbox": (0.35, 0.6, 0.6)},
    "plain": {"st": 0.0, "rate": 4.8, "range": 6, "gap": 0.16, "pause": 0.2, "db": 0.0, "hint": ["", "matter-of-fact", "stress on the key word"], "chatterbox": (0.5, 0.45, 0.7)},
    "punch": {"st": -1.0, "rate": 4.0, "range": 5, "fall": True, "gap": 0.42, "pause": 0.42, "db": 0.5, "hint": ["", "a dry punchline", "strong stress on the last word"], "chatterbox": (0.6, 0.55, 0.7)},
    "cta": {"st": 0.5, "rate": 4.8, "range": 8, "gap": 0.24, "pause": 0.2, "db": 0.5, "hint": ["", "inviting", "stress on the key word"], "chatterbox": (0.7, 0.4, 0.8)},
}
PRINTS = os.path.join(os.path.dirname(os.path.abspath(__file__)), "voices")


def voice_print(look):
    """The sound of the voice joe picked: its middle pitch and its average colour (made by `prosody.py --print`), or None."""
    f = os.path.join(PRINTS, look + ".json")
    return json.load(open(f, encoding="utf8")) if os.path.exists(f) else None


def unlike(m, vp):
    """How far a take's colour is from the voice print. The original's own sentences lie between 0.5 and 1.1."""
    if not vp or not m or "colour" not in m: return 0.0  # nothing said: `fails` and `score` refuse such a take
    return round((sum(((x - a) / s) ** 2 for x, a, s in zip(m["colour"], vp["colour"], vp["spread"])) / len(vp["colour"])) ** 0.5, 2)


ORDERS = "give take put set try stop start keep turn leave charge write read ask make use go get pick choose close open switch move sleep breathe remember do don't never always wait let drop delete".split()
WORRY = re.compile(r"^(that|this|it) (wasn't|isn't|weren't|was not|is not)\b|\b(something('s| is) wrong|not in control|worried|scary|uh oh)\b", re.I)
CTA = re.compile(r"^(comment|follow|subscribe|like|share|save|tag|send this|tell me|drop a|link in)\b", re.I)


def sentences(text):
    """Splits after . ! or ?, but not after "..." (a pause inside a sentence)."""
    return [s for s in re.split(r"(?<=[^.\s][.!?])\s+|(?<=[^.\s][.!?]\*)\s+", text.strip()) if s]


def lines(script):
    """Per scene, per sentence: {"text", "kind", "key": its idea words, "say": the spoken directions, one per take in turn}."""
    out = []; who = VOICES.get(script["look"], "a warm young narrator")
    for sc, row, key in zip(script["scenes"], kinds(script), keys(script)):
        given = sc.get("delivery") or [None] * len(row); part = []
        for t, k, o, w in zip(sentences(sc["narration"]), row, given, key):
            mood = KINDS[k].get("mood") or {**MOOD, **MOODS.get(script["look"], {})}.get(sc["emotion"], sc["emotion"]); own = o if isinstance(o, dict) else {}; hints = ["", own["say"], own["say"]] if own.get("say") else KINDS[k]["hint"]
            part.append({"text": t, "kind": k, "key": w, "say": [f"{who}. Delivery: {mood}{', ' + h if h else ''}." for h in hints]})
            for q in ("gap", "speak", "breath"):
                v = own[q].get(script["look"]) if isinstance(own.get(q), dict) else own.get(q)  # {"koda": ...}: for one character only
                if v is not None: part[-1][q] = v
        out.append(part)
    return out


def groups(row, most=3, words=16):
    """Neighbouring sentences that are read in one take, so the voice itself makes the rhythm between them: at most three, and not too long.
    A line with its own "gap" starts a new take. Returns [first, after the last] pairs."""
    out = []
    for i, l in enumerate(row):
        if out and i - out[-1][0] < most and "gap" not in l and sum(len(tokens(x["text"])) for x in row[out[-1][0]:i + 1]) <= words: out[-1][1] = i + 1
        else: out.append([i, i + 1])
    return out


def together(row, script, emotion):
    """The spoken directions for a take of several sentences: the mood, and in turn a few words about the flow or its last line."""
    if len(row) == 1: return row[0]["say"]
    who = VOICES.get(script["look"], "a warm young narrator"); mood = {**MOOD, **MOODS.get(script["look"], {})}.get(emotion, emotion)
    return [f"{who}. Delivery: {mood}{h}." for h in ("", ", one flowing thought", ", easy and conversational")]


# The silence the ear hears between two sentences, in seconds: a normal one, and a deliberate beat (a punchline, a worried line, a new scene).
PHRASE, BEAT = (0.14, 0.24), (0.36, 0.48)
# Scaled to each one's pace. In round 10 Koda spoke 4.6 syllables a second against Rex's 4.0 but had the longer pauses, so each of his sounded longer still.
GAPS = {"rex": 0.92, "koda": 0.84}


def pause(line, new_scene, natural=None, look=""):
    """How long the silence before a line is: what the voice itself did, kept inside the limits; the middle when it is not known. A script's own "gap" wins."""
    if "gap" in line: return line["gap"]
    lo, hi = BEAT if new_scene or KINDS[line["kind"]]["gap"] >= 0.39 else PHRASE; k = GAPS.get(look, 1.0)
    return round(max(0.12, min(hi, max(lo, (lo + hi) / 2 if natural is None else natural)) * k), 3)


def choose(scores, switch=5.0):
    """One take for a group of sentences: the one that is best as a whole. A sentence that is much better in another take may come from there (`switch`:
    what that costs, because it breaks the flow). scores: per take, one per sentence. Returns (the take of every sentence, the cost)."""
    n = len(scores[0]); alt = [min(range(len(scores)), key=lambda t: scores[t][i]) for i in range(n)]; best = None
    for t, row in enumerate(scores):
        pick = [t if row[i] <= scores[alt[i]][i] + switch else alt[i] for i in range(n)]
        cost = sum(scores[p][i] + (0 if p == t else switch) for i, p in enumerate(pick)) / n
        if best is None or cost < best[1]: best = (pick, cost)
    return best


def tokens(text):
    return text.replace("...", "... ").split()


def keys(script):
    """The idea words of every sentence: {"at": first word, "n": how many, "big": True for a scene's main idea}. The writer names them in the
    scene's "keys", one entry per sentence ("wasn't", or "forty!" for the main idea); otherwise the starred words, a number, a contrast word
    or the last long word, and the last starred line of the scene is its main idea. A shorter list than there are sentences also works: each key goes to
    the first sentence that has it, the last one is the main idea, and the other sentences do not pop ("quiet": only their stress is checked)."""
    bare = lambda w: re.sub(r"[^a-z0-9']", "", w.lower()); out = []
    for sc in script["scenes"]:
        ls = sentences(sc["narration"]); given = sc.get("keys") or [None] * len(ls); row = []; short = len(given) != len(ls)
        if short:
            spread = [None] * len(ls); main = any(g.endswith("!") for g in given)
            for j, g in enumerate(given):
                has = lambda l: f" {' '.join(bare(w) for w in g.split())} " in f" {' '.join(bare(w) for w in tokens(l))} "
                i = next((i for i, l in enumerate(ls) if spread[i] is None and has(l)), None)
                if i is None: raise ValueError(f"The key \"{g}\" is not in \"{sc['heading']}\".")
                spread[i] = g if main or j < len(given) - 1 else g + "!"
            given = spread
        star = [i for i, l in enumerate(ls) if "*" in l]
        for i, (l, g) in enumerate(zip(ls, given)):
            ws = [bare(w) for w in tokens(l)]
            if g:
                want = [bare(w) for w in g.split()]; at = next((k for k in range(len(ws)) if ws[k:k + len(want)] == want), None)
                if at is None: raise ValueError(f"The key \"{g}\" is not in \"{l}\".")
                row.append({"at": at, "n": len(want), "big": g.endswith("!")}); continue
            m = re.search(r"\*([^*]+)\*", l)
            if m: at, n = len(tokens(l[:m.start()])), min(2, len(m[1].split()))
            else:
                at = next((k for k, w in enumerate(ws) if re.search(r"^\d+$|^(never|always|nobody|nothing|everyone|not|only|zero|half|double|million|hundred)$|n't$", w)), None); n = 1
                if at is None: at = max((k for k, w in enumerate(ws) if len(w) > 2 and w not in WEAK), default=len(ws) - 1)
            row.append({"at": at, "n": n, "big": bool(star) and i == star[-1] and not short, **({"quiet": True} if short else {})})
        out.append(row)
    return out


def kinds(script):
    """One list of kinds per scene."""
    out = []
    for n, sc in enumerate(script["scenes"]):
        lines, row = sentences(sc["narration"]), []
        for i, s in enumerate(lines):
            bare = s.replace("*", ""); ws = re.findall(r"[a-z']+", bare.lower()); first = ws[1] if ws[0] in ("so", "just", "now", "then", "and") and len(ws) > 1 else ws[0]
            ends_strong = bool(re.search(r"\*\W*$", s)); last = i == len(lines) - 1
            if bare.endswith("?"): k = "question"
            elif CTA.match(bare): k = "cta"
            elif n == 0 and i == 1 and WORRY.search(bare): k = "worry"  # the unease right after the hook
            elif n == 0 and i == 0 or bare.endswith("!"): k = "hook"
            elif "..." in bare and ends_strong or last and i and (ends_strong or len(ws) <= 3): k = "punch"
            elif first in ORDERS or re.match(r"you (should|need to|can|could)\b", bare.lower()): k = "advice"
            elif row and row[-1] == "advice" and not re.search(r"\b(will|is|are|was|were|i|he|she|they|it|your)\b", bare.lower()): k = "advice"  # the list that follows a tip
            else: k = "plain"
            row.append(k)
        given = sc.get("delivery")
        if given:
            if len(given) != len(row): raise ValueError(f"Scene {n + 1} has {len(row)} sentences but {len(given)} deliveries.")
            row = [(g.get("kind") if isinstance(g, dict) else g) or k for g, k in zip(given, row)]; row = [SAME.get(k, k) for k in row]
        out.append(row)
    return out


WEAK = set("a an the that that's this these those it it's its so of to in on at for from by with as is are was were be been am do does did can could will would "
           "you your you're i i'm me my we our he she they his her their and or but if than then there there's here here's just now".split())


def small_words(text, key):
    """One entry per word: the word itself if it is a small one outside the idea, else None."""
    ws = [re.sub(r"[^a-z0-9']", "", w.lower()) for w in tokens(text)]
    return [w if w in WEAK and not key["at"] <= i < key["at"] + key["n"] else None for i, w in enumerate(ws)]


def leans_on(text, key, m):
    """Does the voice lean on a small word (that, the, it, so ...)? {"over_db", "over_st", "over"}: how much the loudest and the highest small word
    are above the line's idea word, and which word it is. Above 0 is wrong (joe, 22 Dec 2026: "the 'that' gets pronounced way more than the ending fact")."""
    if not m or not m.get("words"): return {}
    ws = small_words(text, key); mine = range(key["at"], key["at"] + key["n"]); out = {}; small = [i for i, w in enumerate(ws) if w]
    for k, name in ((0, "over_db"), (1, "over_st")):
        top = [m["words"][i][k] for i in mine if m["words"][i][k] is not None]; rest = [(m["words"][i][k], ws[i]) for i in small if m["words"][i][k] is not None]
        if top and rest: v, w = max(rest); out[name] = round(v - max(top), 2); out.setdefault("over", w)
    return out


def stands_out(m):
    """The key word is the line's peak: clearly higher or clearly louder than the rest of it."""
    return bool(m) and "key_st" in m and (m["key_st"] >= 1.0 or m["key_db"] >= 1.5)


def speed(m, kind, pace=1.0):
    """The syllables a second this line should have. A very short line is all ending, and endings are drawn out."""
    return KINDS[kind]["rate"] * pace * (0.7 if m.get("syllables", 9) <= 3 else 1.0)


CALMEST = 12.0  # semitones between the low and the high of a question or an opening. In both openings joe picked (Rex's breaths, Koda's habits) no line went over 12.2; in both he passed over they went to 15


def swallowed_start(m):
    """How many dB too soft a line's first word is: more than 6 under its middle word. Rex's "Want to work out more?" began 9 dB under; Koda's, which joe picked, did not."""
    ws = [w[0] for w in m.get("words") or []]; known = sorted(v for v in ws if v is not None)
    if len(known) < 3: return 0.0
    return 6.0 if ws[0] is None else min(6.0, max(0.0, known[len(known) // 2] - 6.0 - ws[0]))


def swallowed_words(m):
    """How many dB the softest word is too soft: more than 10 under the line's middle word. In the two videos joe liked no word was more than 7 under;
    in Rex's "Hold it for twenty seconds" (25 Dec 2026) "for" was 16 under and hardly there."""
    vs = [w[0] for w in m.get("words") or []]; known = sorted(v for v in vs if v is not None)
    return max(0.0, known[len(known) // 2] - 10.0 - known[0]) if len(known) > 2 else 0.0


def rises(kind, m):
    """A statement that goes up at its end: it sounds like a question."""
    return bool(m) and kind != "question" and m.get("end", m.get("rise", 0)) > 0.5


FADE = 6.7  # dB. Measured on 39 lines (25 Dec 2026): the three joe named were 6.9 to 15.2 dB softer on their last word than on their loudest one. In the statements he liked it was 0 in the middle case and 6.5 at most
SLIDE = 9.0  # semitones a first word may climb: 6.7 at most in the liked lines, 11.9 in Rex's "Screens"


def line_shape(words):
    """From the words of shape.py ([seconds, dB, pitch, pitch at its start, at its end] each): "fade" is how many dB the last word is under the loudest one, "slide"
    how far the first word climbs. Empty for one or two words."""
    if not words or len(words) < 3: return {}
    a, b = words[0][3:5]; return {"fade": round(max(w[1] for w in words) - words[-1][1], 2), "slide": round(b - a, 2) if a is not None and b is not None else 0.0}


def fades(kind, m):
    """The line trails off: its last word is nearly gone. A call to action may ("Comment LAZY if you'll try it"): there the word to type is the peak."""
    return bool(m) and kind != "cta" and m.get("fade", 0) > FADE


def lift(up, m, last):
    """How many dB louder the idea word may be made. If the line does not end on it (`last`), the last word must stay near: the lift took up to 1.3 dB more from it."""
    return up if last or "fade" not in m else min(up, max(0.5, FADE - 0.7 - m["fade"]))


def score(m, kind, vp, wrong, key_gap=None, level=None, pace=1.0, middle=None, opening=False):
    """0 is perfect. opening: a line of the first scene. A misheard word costs more than anything else. level: how loud the plain statements were spoken, in dB. vp: the voice print."""
    if m is None: return 999.0
    k = KINDS[kind]; p = 40.0 * wrong; rate = speed(m, kind, pace)
    far = abs(m["st"] - (middle or (vp["middle"] if vp else 6.5)) - k["st"]); p += 0.5 * far + 1.5 * max(0, far - 3)  # lines that jump from 100 to 230 Hz do not sound like one person
    p += 2.0 * abs(m["rate"] * (1.08 if m["rate"] < rate else 1) - rate) + 0.5 * max(0, k["range"] - m["range"])
    if "rise" in k: p += 2.0 * max(0, k["rise"] - m["rise"]) + 1.0 * max(0, m["rise"] - 9)  # a question goes up, but it must not squeak (Rex's "never do?" went up 12)
    if opening or kind == "question": p += 1.5 * max(0, m["range"] - CALMEST)
    if opening: p += 1.5 * swallowed_start(m)
    p += 5.0 * max(0, unlike(m, vp) - (1.1 if "hush" in k else 0.9))  # it must stay the same voice; a hushed line may differ a little more
    if "most" in k: p += 0.5 * max(0, m["range"] - k["most"])
    if "sink" in k: p += 1.0 * max(0, m["rise"] - k["sink"])
    end = m.get("end", m["rise"])
    if kind != "question" and end > 0.5: p += 25.0 + 2.0 * end  # a statement that ends going up sounds like a question: only a misheard word is worse
    if "end" in k and end > k["end"]: p += 6.0 + 2.0 * (end - k["end"])
    if k.get("peak"): p += 4.0 * (m.get("key_st", 0) < 0.5) + 4.0 * (m.get("key_db", 0) < 0.5) + 2.0 * max(0, m.get("key_turn", 0) + 2.0)
    for name, w in (("over_db", 1.5), ("over_st", 0.7)):  # a small word is never the peak of a line (a question's last word goes up, small or not)
        if m.get(name, -9) > 0 and not (kind == "question" and name == "over_st"): p += 3.0 + w * m[name]
    p += 1.5 * min(6.0, swallowed_words(m))
    if kind != "cta": p += 0.8 * max(0, m.get("fade", 0) - 3.0)
    if fades(kind, m): p += 12.0 + 2.0 * (m["fade"] - FADE)
    p += 1.5 * max(0, m.get("slide", 0) - SLIDE)
    if "hush" in k and level is not None: p += 0.7 * max(0, m["db"] - (level - k["hush"]))
    if "key_st" in m and not stands_out(m): p += 1.5
    p += 0.8 * m.get("dips", 0) + 3.0 * bool(m.get("runs_on"))  # hesitations inside the line; no silence at all before it
    if kind == "advice" and key_gap is not None and key_gap < 0.08: p += 1.5
    return round(p, 2)
