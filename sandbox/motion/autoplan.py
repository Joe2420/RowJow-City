"""The shot plan without a person: a script in, <script>.plan.json out, so the Town can make a video by itself (joe, 24 Dec 2026:
"can this now be created in my town locally?").

Until now every plan was written by hand: poses, sets, props and their timing. This writes one from the script alone:

- A scene that lacks a set, shots, an emotion or idea words is first staged by the local model (Ollama, free). If it is not there or
  answers badly, plain rules stage it: one shot per scene, the starred words as ideas, the emotion guessed from the punctuation.
- Each shot becomes a pose of the character, each scene a set in the character's own world, with colours for the scene's emotion.
- Each shot gets one 3D prop from the library in ../blender/props.py, picked from the words of its "prop" line. A prop needs no
  more than a text, a colour and spoken-word times, which this fills in. Anything it can't match becomes a big 3D word with the
  scene's idea: that always works.
- Characters hold their pose (no arm clips: they take the card 2-3 minutes each). The camera moves and punches in on idea words.

    python autoplan.py <repo>/reference/<date>/<name>.json            writes <name>.plan.json next to it (and fills in the script)
"""
import json, os, re, sys, urllib.request

OLLAMA = os.environ.get("OLLAMA_URL", "http://127.0.0.1:11434")
MODEL = os.environ.get("STAGE_MODEL") or os.environ.get("OLLAMA_MODEL", "qwen3:8b")
WHO = ("rex", "koda")
# joe, 27 Dec 2026: "include real movements". This many shots per video really move (actions.py); 0 turns it off.
MOVING = int(os.environ.get("MOVING_SHOTS", 3))
CAMERAS = ["The camera slowly pushes in.", "The camera slowly pulls back as he comes closer.", "The camera tracks smoothly beside him."]

CHARACTERS = {
    "rex": {"name": "Rex", "look": "Rex, a neon-green cartoon raptor dinosaur with a big rounded head, huge yellow eyes and small white teeth, wearing a plain open black bomber jacket and a thick gold chain", "parts": "both arms and both hands"},
    "koda": {"name": "Koda", "look": "Koda, a chunky cartoon red panda with thin round glasses with clear lenses and big dark brown eyes, a plain backwards orange cap, a plain purple hoodie and orange-red fur with cream cheeks"},
}
# Each character's own world: the same scene happens in Rex's stone-age house or in Koda's cosy flat.
WORLD = {
    "rex": "inside a friendly prehistoric cartoon stone cave house, chunky stone and wood furniture, big ferns",
    "koda": "inside a cosy modern cartoon flat, soft furniture, plants, warm lamps",
}
# Light and colours per emotion: (pose light, backdrop, set light, palette).
MOODS = {
    "curious": ("soft dusk window light and a violet rim light", "dark violet", "at dusk, violet and amber light", {"accent": "#8b5cff", "accent2": "#ffb52e", "dark": "#1a0f36", "pop": "#ffc93a"}),
    "playful": ("a warm soft spotlight and a pink rim light", "warm plum", "in the evening, plum and pink light", {"accent": "#ff4d8d", "accent2": "#ffd23a", "dark": "#33102c", "pop": "#ffe04a"}),
    "tense": ("hard red light from the side and a dark red rim light", "deep crimson", "at night, red and dark blue light", {"accent": "#ff4d5e", "accent2": "#3f6bff", "dark": "#2a0b12", "pop": "#ff7a7a"}),
    "serious": ("cool blue light from above and a cyan rim light", "deep navy", "at night, cool blue light", {"accent": "#3f6bff", "accent2": "#38e1ff", "dark": "#0b1533", "pop": "#7ad7ff"}),
    "calm": ("warm golden light from behind and a soft orange rim light", "warm brown", "in soft warm lamp light, amber and brown", {"accent": "#ffb52e", "accent2": "#ff7a3c", "dark": "#3a1d0a", "pop": "#ffd25e"}),
    "excited": ("bright sunny light and a yellow rim light", "sunny orange", "in bright sunlight, yellow and orange", {"accent": "#ff9a2e", "accent2": "#ffe04a", "dark": "#3a1a05", "pop": "#fff06a"}),
    "warm": ("fresh golden morning sunlight and a soft peach rim light", "warm peach", "in the morning, golden sunlight, peach and gold light", {"accent": "#2ed3c6", "accent2": "#ff7a3c", "dark": "#43240c", "pop": "#5ff0df"}),
}
EMOTIONS = tuple(MOODS)
MOVES = [{"x": 0.05, "push": 0.1}, {"x": -0.04, "push": 0.12}, {"y": 0.02, "push": 0.16}, {"x": 0.04, "push": 0.09}, {"y": -0.02, "push": 0.11}]
TOP = {"size": [1080, 620], "height": 6.2, "x": 540, "y": 330, "lead": 0.1}  # the space above the head

# The props a plan can use without hand work: the words that call each, and how to fill it in. "hit" is the shot's idea word.
LIBRARY = [
    (("phone", "notification", "feed", "scroll through", "buzz", "screen"), lambda t, a, hit, pal: {"prop": "notify", **TOP, "at": a, "until": 99, "sfx": [["buzz", a + 0.5]]}),
    (("speech bubble", "says", "bubble"), lambda t, a, hit, pal: {"prop": "speech", **TOP, "at": a, "until": 99, "text": t[:16]}),
    (("chat", "message", "text message"), lambda t, a, hit, pal: {"prop": "bubble", **TOP, "at": a, "until": 99, "text": t[:10]}),
    (("sticky note", "note"), lambda t, a, hit, pal: {"prop": "note", "text": t[:10], "at": a, "until": 99, "size": [620, 560], "height": 7.0, "color": pal["accent2"], "x": 250, "y": 330, "side": -1}),
    (("notepad", "notebook", "paper", "list", "writes"), lambda t, a, hit, pal: {"prop": "notepad", "at": a, "until": 99, "opens": hit, "size": [620, 640], "height": 8.4, "x": 540, "y": 330}),
    (("stopwatch", "timer", "minutes", "seconds"), lambda t, a, hit, pal: {"prop": "stopwatch", "at": a, "until": 99, "size": [620, 620], "height": 7.6, "color": pal["accent2"], "color2": pal["accent"], "x": 540, "y": 340}),
    (("clock", "time", "late"), lambda t, a, hit, pal: {"prop": "clock", "at": a, "until": 99, "size": [560, 560], "height": 5.7, "color": "#a9c8ff", "color2": pal["accent2"], "x": 760, "y": 400}),
    (("check", "tick", "done", "complete"), lambda t, a, hit, pal: {"prop": "checks", "at": a, "until": 99, "stops": sorted({a, hit}), "size": [760, 440], "height": 4.4, "x": 540, "y": 340}),
    (("coin", "money", "jackpot", "reward", "win"), lambda t, a, hit, pal: {"prop": "coins", "at": hit, "until": 99, "size": [1080, 1920], "height": 10, "seconds": 2.2, "x": 540, "y": 960}),
    (("spark", "burst", "firework", "celebrat"), lambda t, a, hit, pal: {"prop": "sparks", "at": hit, "until": 99, "size": [1080, 900], "height": 9, "color": pal["pop"], "color2": pal["accent2"], "x": 540, "y": 350, "layer": "back"}),
    (("dumbbell", "gym", "work out", "workout", "exercise"), lambda t, a, hit, pal: {"prop": "dumbbell", **TOP, "at": a, "until": 99, "color": pal["accent"], "color2": pal["accent2"]}),
    (("door",), lambda t, a, hit, pal: {"prop": "door", "at": a, "until": 99, "size": [620, 640], "height": 6.4, "x": 540, "y": 330, "when": {"at": hit}, "lead": 0.1, "sfx": [["latch", hit]]}),
    (("wall", "blocked", "barrier"), lambda t, a, hit, pal: {"prop": "wall", **TOP, "at": a, "until": 99, "when": {"at": hit}, "sfx": [["crack", hit]]}),
    (("footprint", "path", "steps", "walk"), lambda t, a, hit, pal: {"prop": "footprints", **TOP, "at": a, "until": 99, "when": {"run": hit + 2}, "sfx": [["steps", a + 0.2]]}),
    (("scissors", "cut", "snip"), lambda t, a, hit, pal: {"prop": "snip", **TOP, "at": a, "until": 99, "when": {"at": hit}, "sfx": [["click", hit]]}),
    (("scroll", "long list", "to do", "to-do"), lambda t, a, hit, pal: {"prop": "scroll", **TOP, "at": a, "until": 99, "when": {"run": hit}, "sfx": [["flutter", a + 0.3]]}),
    (("boulder", "rock", "heavy", "weight"), lambda t, a, hit, pal: {"prop": "boulder", "text": t[:8], "at": a, "until": 99, "hit": hit, "size": [860, 620], "height": 6.4, "x": 540, "y": 310}),
    (("shatter", "crack", "break"), lambda t, a, hit, pal: {"prop": "shatter", "text": t[:9], "at": a, "until": 99, "hit": hit, "size": [1080, 620], "height": 6, "fit": 8.8, "color": "#ffffff", "color2": pal["accent"], "x": 540, "y": 360}),
    (("glass", "water", "drink", "hydrat"), lambda t, a, hit, pal: {"prop": "glass", "at": a, "until": 99, "size": [560, 660], "height": 6.6, "x": 540, "y": 330, "when": {"at": hit}, "run": 0.7, "lead": 0.1, "sfx": [["swish", a + 0.3]], **({} if re.search(r"water|drink|glass|hydrat", t, re.I) else {"fill": 0})}),
    (("droplet", "drop", "thirst", "dry", "rain"), lambda t, a, hit, pal: {"prop": "droplet", "at": a, "until": 99, "size": [600, 700], "height": 7.4, "x": 540, "y": 330, "when": {"at": hit}, "sfx": [["tap", hit]]}),
    (("sunrise", "sun", "dawn", "new day"), lambda t, a, hit, pal: {"prop": "sunrise", "at": a, "until": 99, "size": [900, 760], "height": 7.6, "x": 540, "y": 345, "when": {"run": hit + 1}, "lead": 0.1, "sfx": [["sparkle", hit]]}),
    (("ember", "anger", "angry", "fire", "flame"), lambda t, a, hit, pal: {"prop": "ember", "at": a, "until": 99, "size": [700, 640], "height": 6.6, "x": 540, "y": 330, "when": {"at": a + 0.8, "end": hit + 1}, "lead": 0.1}),
]


def word(text, a, pal):
    """The fallback that always works: the idea as a big 3D word."""
    t = text.upper()[:14]
    return {"prop": "word", "text": t, "at": a, "until": 99, "size": [1040, 440], "height": 4.2, "fit": 8.6, "tall": 4.2, "color": pal["pop"], "color2": pal["accent"], "x": 540, "y": 365}


def words(narration):
    return re.sub(r"\*", "", narration).split()


def starred(narration):
    return [m.strip() for m in re.findall(r"\*([^*]+)\*", narration)]


def guess_emotion(sc, i, n):
    t = sc["narration"]
    if i == n - 1: return "warm"
    if i == 0 and t.rstrip().endswith("?"): return "curious"
    if "!" in t: return "excited"
    return "playful" if i % 2 else "calm"


def ask_model(prompt):
    body = json.dumps({"model": MODEL, "prompt": prompt, "stream": False, "format": "json", "think": False, "keep_alive": 0, "options": {"temperature": 0.4}}).encode()
    req = urllib.request.Request(f"{OLLAMA}/api/generate", data=body, headers={"content-type": "application/json"})
    with urllib.request.urlopen(req, timeout=300) as r:
        return json.loads(json.loads(r.read())["response"])


STAGE = """You stage a 20-second vertical cartoon video. A cartoon character (a small dinosaur or a red panda) says the lines below.
For EACH scene give: "emotion" (one of: {emotions}), "set" (one sentence: the room and what is in it, nobody in it, no text),
"keys" (one or two words from that scene's line that carry the idea), and "shots": one or two shots, each with
"gesture" (what the character does with face and hands while standing still, one sentence, no walking, no jumping) and
"prop" (one simple 3D object that pops up above the character's head and shows the idea, for example: a phone, a sticky note,
a notepad, a stopwatch, a clock, check marks, coins, sparks, a dumbbell, a door, a wall, footprints, scissors, a scroll, a boulder,
a glass of water, a water drop, a sunrise, a chat bubble, an angry ember). Choose ONLY from that list: anything else becomes a plain word.
Answer as JSON: {{"scenes": [{{"emotion": "...", "set": "...", "keys": ["..."], "shots": [{{"gesture": "...", "prop": "..."}}]}}]}}

The lines:
{lines}"""


def stage(script, log=print):
    """Fills in what a scene lacks. The local model first; plain rules for anything still missing."""
    sc = script["scenes"]; need = any(not s.get(k) for s in sc for k in ("emotion", "set", "shots", "keys"))
    got = []
    if need:
        try:
            got = ask_model(STAGE.format(emotions=", ".join(EMOTIONS), lines="\n".join(f"{i + 1}. {s['narration']}" for i, s in enumerate(sc))))["scenes"]
            if len(got) != len(sc): raise ValueError(f"{len(got)} scenes for {len(sc)}")
            log(f"  staged by {MODEL}")
        except Exception as e:  # no model, or a bad answer: the rules below stage it
            log(f"  the local model could not stage it ({str(e)[:80]}), so plain rules did"); got = []
    for i, s in enumerate(sc):
        g = got[i] if i < len(got) and isinstance(got[i], dict) else {}
        if s.get("emotion") not in EMOTIONS: s["emotion"] = g.get("emotion") if g.get("emotion") in EMOTIONS else guess_emotion(s, i, len(sc))
        if not s.get("set"): s["set"] = str(g.get("set") or "a simple room with a window and plants")[:240]
        ws = [w.lower().strip(".,!?\"'") for w in words(s["narration"])]
        if not s.get("keys"):
            k = starred(s["narration"]) or [x for x in (g.get("keys") or []) if isinstance(x, str) and x.lower().split()[0] in ws]
            caps = [w.strip(".,!?\"'") for w in words(s["narration"]) if len(w.strip(".,!?\"'")) > 2 and w.strip(".,!?\"'").isupper()]
            s["keys"] = (k or caps or [max(ws, key=len)])[:2]
        if not s.get("shots"):
            sh = [x for x in (g.get("shots") or []) if isinstance(x, dict) and x.get("gesture")][:2]
            s["shots"] = sh or [{"gesture": "looks into the camera with a friendly, knowing smile", "prop": ""}]
            if len(s["shots"]) == 1 and len(ws) > 6:  # a cut mid-line keeps it alive (the hand-made plans had about two shots a scene)
                s["shots"].append({"gesture": SECOND[i % len(SECOND)], "prop": ""})
        for x in s["shots"]: x.setdefault("camera", "medium close-up"); x.setdefault("prop", "")
    directions(script)
    return script


SAYS = {"question": ("question", "curious, light, rising at the end"), "hook": ("hook", "confident and bright, falling"), "plain": ("fact", "calm and certain, falling"),
        "advice": ("advice", "warm and steady, falling"), "punch": ("punchline", "short beat before it, warm and certain, falling"), "cta": ("cta", "friendly, falling")}


def directions(script):
    """How each sentence is said, written like the hand-made scripts joe liked (round 11 on): a kind, falling at the end unless it asks,
    and the one word to lean on, so the voice never stresses "that" or "will" (25 Dec: the plan-free videos had none, and joe heard it)."""
    import delivery
    for sc, row in zip(script["scenes"], delivery.kinds(script)):
        if sc.get("delivery"): continue
        keys = [k.lower() for k in sc.get("keys") or []] + [k.lower() for k in starred(sc["narration"])]; out = []
        for line, kind in zip(delivery.sentences(sc["narration"]), row):
            ws = [w.strip(".,!?\"'*") for w in line.split()]; low = [w.lower() for w in ws]
            lean = next((w for w, l in zip(ws, low) if any(l == k.split()[0] for k in keys)), None) or max((w for w, l in zip(ws, low) if l not in SMALL), key=len, default="")
            if kind not in SAYS: out.append(None); continue
            name, say = SAYS[kind]; out.append({"kind": name, "say": say + (f", stress on {lean}" if lean and len(ws) > 2 else "")})
        sc["delivery"] = out


def sh_talk(sh):
    return sh.get("gesture") in SECOND and not sh.get("prop")


SMALL = set("a an the and or but so to of in on at for with your you yours my me i it its is are was be will can do does this that these those then than out up all every some any one now just more most very".split())


# A second shot when a scene has only one: hands that talk, each easy to move with a nudge.
SECOND = ["raises one open hand at chest height, palm up, explaining with a warm smile",
          "points one finger towards the camera with a confident, friendly look",
          "taps one finger on his temple with a knowing smile",
          "holds both hands up at chest height, palms out, with raised eyebrows"]


def key_index(ws, key):
    """The spoken word of an idea: its first word's index in the scene."""
    first = key.lower().split()[0].strip(".,!?\"'")
    for i, w in enumerate(ws):
        if w.lower().strip(".,!?\"'*") == first: return i
    return max(0, len(ws) - 1)


HANDS = re.compile(r"\b(hand|hands|paw|paws|finger|fingers|thumb|thumbs|palm|palms|arm|arms|wave|waves|waving|points?|pointing|holds?|holding|claps?|fist|taps?|tapping|shrugs?|counts?)\b", re.I)
EYES = " Both eyes are wide open and bright, looking straight at the camera, with a clear, lively expression."


def hands_first(gesture, i):
    """Only a hand or paw can move in a still (a nudge), so a gesture of the head or the eyes becomes one of the hands."""
    return gesture if HANDS.search(gesture or "") else SECOND[i % len(SECOND)]


def he(gesture, name):
    """A pose text for one still picture: what the hands do, and always both eyes open on the camera (a "blink" or "wink" in a still
    becomes one half-shut eye for the whole shot)."""
    g = re.sub(rf"^\s*({name}|the character|he|she|they)\s+", "", gesture.strip(), flags=re.I).rstrip(".")
    g = re.sub(r",?\s*(and\s+)?(slowly\s+)?(blink|blinks|blinking|winks?|winking|closes? (his|her|its|their) eyes|eyes? (half[- ])?closed)[^,.]*", "", g, flags=re.I).strip(" ,")
    g = re.sub(r"\btheir\b", "his", re.sub(r"\bthey\b", "he", g, flags=re.I), flags=re.I)
    g = f"He {g[0].lower() + g[1:]}." if g else "He looks into the camera with a friendly smile."
    return g + EYES


def pick(prop, text, a, hit, pal, said=""):
    """said: the words of the shot. What is said wins over what the model imagined (it once gave "eyes tired" a glass of water)."""
    low = prop.lower()
    for where in (text.lower(), said.lower()):
        for calls, make in LIBRARY:
            if any(re.search(rf"\b{re.escape(c)}" + (r"(s|es)?\b" if len(c) <= 5 else ""), where) for c in calls): return make(text, a, hit, pal)  # "win" is not "window"
    for calls, make in LIBRARY:
        if any(c in low for c in calls): return make(text, a, hit, pal)
    return word(text, hit, pal)  # it pops on its own word


def plan(script):
    poses, shots, palettes, sets = [], [], [], {w: [] for w in WHO}
    for i, sc in enumerate(script["scenes"]):
        light, backdrop, set_light, pal = MOODS.get(sc["emotion"], MOODS["calm"]); palettes.append(pal)
        for w in WHO: sets[w].append({"id": f"s{i + 1}", "set_prompt": f"A scene {WORLD[w]}: {sc['set'].rstrip('.')}, {set_light}.", "seed": 5})
        ws = words(sc["narration"]); n = len(sc["shots"]); keys = sc["keys"]
        talk = n == 2 and sh_talk(sc["shots"][1])  # an added talking shot: cut after the idea word, so its prop gets its moment
        ends = [j + 1 for j, w in enumerate(ws[:-1]) if w.rstrip("\"'*)").endswith((".", "!", "?"))]  # a cut at the end of a sentence reads best
        even = lambda k: min(ends, key=lambda e: abs(e - len(ws) * k / n)) if ends else round(len(ws) * k / n)
        cuts = [0, min(len(ws) - 2, max(even(1), key_index(ws, keys[0]) + 2))] if talk else [0] + sorted({even(k) for k in range(1, n)})
        if len(cuts) < n: sc["shots"] = sc["shots"][:len(cuts)]; n = len(cuts)
        for k, sh in enumerate(sc["shots"]):
            pid = f"p{len(poses) + 1}"; a = cuts[k]
            key = keys[min(k, len(keys) - 1)]; hit = max(a, key_index(ws, key))
            if k + 1 < n: hit = max(a, min(hit, cuts[k + 1] - 1))  # inside its own shot
            poses.append({"id": pid, "pose": he(hands_first(sh["gesture"], len(poses)), "rex|koda"), "light": light, "backdrop": backdrop, "seed": 7})
            end = cuts[k + 1] if k + 1 < n else len(ws); said = " ".join(ws[a:end])
            if k >= len(keys):  # a shot past the scene's idea words shows its own idea: its longest real word
                own = [(j, w.strip(".,!?\"'")) for j, w in enumerate(ws[a:end], a) if w.strip(".,!?\"'").lower() not in SMALL]
                if own: hit, key = max(own, key=lambda q: len(q[1])); key = key
            props = [pick(sh.get("prop", ""), key, a, max(a, hit), pal, said)]
            shots.append({"pose": pid, "scene": i, "at": a, "props": props, "scale": 1.05, "y": 305})
    moving(script, shots)
    return {"poses": poses, "moves": [MOVES[i % len(MOVES)] for i in range(len(script["scenes"]))], "shots": shots, "music_quiet_scene": None,
            "versions": {w: {"character": CHARACTERS[w], "sets": sets[w], "palettes": palettes} for w in WHO}, "auto": True}


def moving(script, shots, most=None):
    """Up to MOVING shots get real movement: the gesture as the model wrote it (a yawn, a walk), not cut down to the hands.
    Never the opening shot (the face sells the hook) nor the last scene (the call to action looks at the camera); second shots of a scene first.
    Nothing syncs the mouth in a moving shot, so he is seen from the side with his mouth closed (29 Dec, joe on Koda's mouth)."""
    most = MOVING if most is None else most; last = len(script["scenes"]) - 1
    seen = {}; pool = []
    for j, s in enumerate(shots):
        k = seen.get(s["scene"], 0); seen[s["scene"]] = k + 1
        if j and s["scene"] != last: pool.append((k == 0, j, k))
    for n, (_, j, k) in enumerate(sorted(pool)[:most]):
        s = shots[j]; g = script["scenes"][s["scene"]]["shots"][k].get("gesture") or ""
        if not g.strip(): continue
        move = re.sub(r"^\s*(rex|koda|the character|he|she|they)\s+", "", g.strip(), flags=re.I).rstrip(".")
        s["action"] = {"start": f"He is in the middle of it: he {move[0].lower() + move[1:]}, seen from the side, not facing the camera, mouth closed.", "move": f"He {move[0].lower() + move[1:]}, with his whole body.", "camera": CAMERAS[n % len(CAMERAS)], "seed": 3}
        s["props"] = [q for q in s["props"] if q["prop"] == "word"]


def check(p, script):
    """The rules make.py and film.py rely on; raises on the first broken one."""
    for i, s in enumerate(p["shots"]):
        n = len(words(script["scenes"][s["scene"]]["narration"]))
        if not 0 <= s["at"] < n: raise ValueError(f"shot {i + 1} starts at word {s['at']} of {n}")
        for q in s["props"]:
            if q["at"] < s["at"]: raise ValueError(f"shot {i + 1}: a prop before its shot")
    if len(p["moves"]) != len(script["scenes"]): raise ValueError("one camera move per scene")
    return p


def write(path, log=print):
    script = json.load(open(path, encoding="utf8"))
    script.setdefault("versions", list(WHO))
    stage(script, log)
    p = check(plan(script), script)
    json.dump(script, open(path, "w", encoding="utf8"), indent=1, ensure_ascii=False)
    out = path[:-5] + ".plan.json"
    json.dump(p, open(out, "w", encoding="utf8"), indent=1, ensure_ascii=False)
    log(f"  plan: {len(p['poses'])} poses, {len(p['shots'])} shots, props {', '.join(s['props'][0]['prop'] if s['props'] else '-' for s in p['shots'])}")
    return out


if __name__ == "__main__":
    write(os.path.abspath(sys.argv[1]))
