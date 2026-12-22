"""How each sentence should be said. A sentence gets a kind (hook, question, advice, plain, punch, cta) from its place, its punctuation and its
words; the kind sets the spoken direction, the pitch and speed to aim for, the pause before it and its loudness (joe, 22 Dec 2026: "same
frequency and feeling" for advice and questions). A scene can overrule the guess with "delivery", one entry per sentence:
a kind, null (keep the guess) or {"kind": "hook", "say": "its own spoken direction"}."""
import re

# st: pitch against the voice's own middle, in semitones. rate: syllables a second. rise: how far the last 300 ms must go up (or down).
# gap: the silence before the line. pause: the longest silence kept inside it. db: loudness against the others.
KINDS = {
    "hook": {"st": 3.0, "rate": 5.2, "range": 10, "gap": 0.14, "pause": 0.24, "db": 1.0, "say": [
        "Very excited and surprised, fast, bright and high energy, big ups and downs in the voice.",
        "Quick, bright and teasing, high voice, loud surprise on the key word.",
        "Hyped and fast, laughing at a friend, high pitch."], "chatterbox": (0.95, 0.3, 0.9)},
    "question": {"st": 2.5, "rate": 5.2, "rise": 4.0, "range": 8, "gap": 0.2, "pause": 0.2, "db": 0.5, "say": [
        "A curious, puzzled question. High rising intonation on the last word, as if waiting for an answer.",
        "Wondering out loud, very curious. The pitch goes up at the end.",
        "Asking a friend a real question, eyebrows up, the last word rises high."], "chatterbox": (0.75, 0.35, 0.85)},
    "advice": {"st": -4.0, "rate": 3.9, "range": 5, "gap": 0.24, "pause": 0.34, "db": -1.0, "say": [
        "Speak in a low, deep, soft voice, slowly, like a caring friend giving calm advice late at night.",
        "Low pitch, slow and warm, gentle and reassuring, close to the microphone.",
        "Deep, slow, calm and kind, giving good advice, a small pause before the last word."], "chatterbox": (0.35, 0.6, 0.6)},
    "plain": {"st": 0.0, "rate": 4.7, "range": 6, "gap": 0.14, "pause": 0.2, "db": 0.0, "say": [
        "Natural and conversational, {mood}, medium pitch, every word clear.",
        "Talking to a friend, {mood}, relaxed, clear words.",
        "A matter-of-fact remark, {mood}, normal speed."], "chatterbox": (0.5, 0.45, 0.7)},
    "punch": {"st": -2.0, "rate": 3.8, "range": 5, "fall": True, "gap": 0.42, "pause": 0.42, "db": 0.5, "say": [
        "Deadpan punchline: slow, dry and low, heavy stress on the last word, falling at the end.",
        "A dramatic reveal, slow and serious, then strong stress on the last word.",
        "Deadpan and dry, low voice, a knowing smile, the last word hits hard."], "chatterbox": (0.6, 0.55, 0.7)},
    "cta": {"st": 1.5, "rate": 4.6, "range": 8, "gap": 0.24, "pause": 0.2, "db": 0.5, "say": [
        "Friendly, bright and inviting, smiling, clear and upbeat.",
        "A cheerful invitation to a friend, warm smile in the voice, upbeat.",
        "Playful and warm, daring a friend to join in, bright voice."], "chatterbox": (0.7, 0.4, 0.8)},
}
MIDDLE = {"koda": 6.5}  # the voice's own middle in semitones above 100 Hz (koda: about 145 Hz)
MOOD = {"playful": "playful and teasing", "serious": "serious and grounded", "calm": "calm", "warm": "warm and kind", "hyped": "energetic"}
ORDERS = "give take put set try stop start keep turn leave charge write read ask make use go get pick choose close open switch move sleep breathe remember do don't never always wait let drop delete".split()
CTA = re.compile(r"^(comment|follow|subscribe|like|share|save|tag|send this|tell me|drop a|link in)\b", re.I)


def sentences(text):
    """Splits after . ! or ?, but not after "..." (a pause inside a sentence)."""
    return [s for s in re.split(r"(?<=[^.\s][.!?])\s+|(?<=[^.\s][.!?]\*)\s+", text.strip()) if s]


def lines(script):
    """Per scene, per sentence: {"text", "kind", "say": [three spoken directions]}."""
    out = []
    for sc, row in zip(script["scenes"], kinds(script)):
        own = sc.get("delivery") or [None] * len(row); mood = MOOD.get(sc["emotion"], sc["emotion"])
        out.append([{"text": t, "kind": k, "say": [o["say"]] * 3 if isinstance(o, dict) and o.get("say") else [x.format(mood=mood) for x in KINDS[k]["say"]]} for t, k, o in zip(sentences(sc["narration"]), row, own)])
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
            elif n == 0 and i == 0 or bare.endswith("!"): k = "hook"
            elif "..." in bare and ends_strong or last and i and (ends_strong or len(ws) <= 3): k = "punch"
            elif first in ORDERS or re.match(r"you (should|need to|can|could)\b", bare.lower()): k = "advice"
            elif row and row[-1] == "advice" and not re.search(r"\b(will|is|are|was|were|i|he|she|they|it|your)\b", bare.lower()): k = "advice"  # the list that follows a tip
            else: k = "plain"
            row.append(k)
        given = sc.get("delivery")
        if given:
            if len(given) != len(row): raise ValueError(f"Scene {n + 1} has {len(row)} sentences but {len(given)} deliveries.")
            row = [(g.get("kind") if isinstance(g, dict) else g) or k for g, k in zip(given, row)]
        out.append(row)
    return out


def score(m, kind, look, wrong, key_gap=None):
    """0 is perfect. A misheard word costs more than anything else."""
    if m is None: return 999.0
    k = KINDS[kind]; p = 40.0 * wrong
    p += abs(m["st"] - MIDDLE.get(look, 6.5) - k["st"]) + 1.6 * abs(m["rate"] - k["rate"]) + 0.5 * max(0, k["range"] - m["range"])
    if "rise" in k: p += 2.0 * max(0, k["rise"] - m["rise"])
    elif k.get("fall") or kind in ("advice", "plain"): p += 1.0 * max(0, m["rise"] - 0.5)
    if kind == "advice" and key_gap is not None and key_gap < 0.08: p += 1.5
    return round(p, 2)
