"""
The motion studio: short videos from a script and a shot plan, all on this PC. Every script is made twice, with Rex and with Koda, so joe can choose.
  python make.py <repo>/reference/<date>/<name>.json --name 8-TABS     (with <name>.plan.json next to it) makes 8-TABS-REX.mp4 and 8-TABS-KODA.mp4
  python make.py <job folder with script.json and plan.json> [--redo step,step]     makes one of them again
Steps (a finished step is kept; name it after --redo to run it again): voice, poses, sets, cutouts, clips, plates, actions, props, music, edit, sound.
One graphics-card job at a time; every step's seconds go to times.json. 3D props are kept in videos/motion/props and reused.
"""
import argparse, hashlib, json, os, re, shutil, subprocess, sys, time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import FPS, Times, comfy_free

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, "..", ".."))
BLENDER = os.environ.get("BLENDER", r"C:\Users\joep0\AI\blender\5.3.1\blender.exe")
IMAGE = os.environ.get("MOTION_EDITOR_IMAGE", "rowjow-editor:motion")


def read(p): return json.load(open(p, encoding="utf8"))


def fresh(d):
    shutil.rmtree(d, ignore_errors=True); os.makedirs(d)
    return d


def characters(plan, job, redo):
    """public/char/<pose>/0000.webp ...: the gesture clip if the pose has a good one, else the still."""
    import clips
    from PIL import Image
    notes, todo = {}, []
    for p in plan["poses"]:
        done = os.path.join(job, "public", "char", p["id"], "done.json")
        if os.path.exists(done) and not redo: notes[p["id"]] = read(done)
        else: todo.append(p)
    # All clips first and all cut-outs after, so the card loads each model once.
    for p in todo:
        info = notes[p["id"]] = {"n": 1, "fps": clips.CLIP_FPS}
        if not p.get("nudge") and not p.get("gesture"):  # nobody placed a nudge (the Town's own plans): the vision model finds the hand, so it still moves
            p["nudge"], found = clips.find_paw(job, p["id"]); info["auto_nudge"] = found
        if p.get("nudge") or not p.get("gesture"): continue
        t = time.time(); moved, shift = clips.drift(clips.clip(job, p["id"], p["gesture"], p.get("clip_seed", 7)))
        info.update(moved=round(moved, 3), shift=round(float(shift), 1), used=bool(moved <= 0.05 and shift <= 9))
        print(f"  {p['id']}: {time.time() - t:.0f} s, head moved {moved:.1%}, colours {shift:.1f}: {'used' if info['used'] else 'NOT used, the still stands in'}", flush=True)
    for p in todo:
        d, info = fresh(os.path.join(job, "public", "char", p["id"])), notes[p["id"]]
        frames = clips.cut(job, p["id"], p.get("clip_frames"), p.get("keep") == "all") if info.get("used") else clips.nudge(job, p["id"], p["nudge"]) if p.get("nudge") else [Image.open(os.path.join(job, f"cut_{p['id']}.png"))]
        info["n"] = len(frames)
        for i, im in enumerate(frames): im.save(os.path.join(d, f"{i:04d}.webp"), "WEBP", quality=92, method=1)
        with open(os.path.join(d, "done.json"), "w") as o: json.dump(info, o)
    return notes


def plates(plan, voice, job):
    import bake
    files = [os.path.join(job, f"set_{s['id']}.png") for s in plan["sets"]]
    d = bake.depth_maps(files); out = []
    for i, (f, s) in enumerate(zip(files, voice["scenes"])):
        a, b = max(0, round(s["start"] * FPS) - 3), round(s["end"] * FPS)
        bake.plate(f, d[f], b - a + 6, os.path.join(job, "public", f"plate_{i}.mp4"), plan["moves"][i])
        out.append({"file": f"plate_{i}.mp4", "from": a})
    json.dump(out, open(os.path.join(job, "plates.json"), "w"))


def props(orders, job, library):
    """Renders what the library does not have yet, in one Blender run."""
    import bake
    code = b"".join(open(f, "rb").read() for f in (os.path.join(REPO, "sandbox", "blender", "props.py"), bake.__file__))
    todo, want = [], {}
    for o in orders:
        spec = {k: v for k, v in o.items() if k != "id"}
        want[o["id"]] = h = f"{o['prop']}-{hashlib.sha1(code + json.dumps(spec, sort_keys=True).encode()).hexdigest()[:12]}"
        if not os.path.exists(os.path.join(library, h, "done")): todo.append({**o, "id": h})
    if todo:
        raw = fresh(os.path.join(job, "blender")); spec = os.path.join(job, "blender.json"); json.dump(todo, open(spec, "w"))
        r = subprocess.run([BLENDER, "-b", "--factory-startup", "-P", os.path.join(REPO, "sandbox", "blender", "props.py"), "--", spec, raw], capture_output=True, text=True, errors="replace")
        print("\n".join("  " + l for l in (r.stdout + r.stderr).splitlines() if l.startswith("PROP") or "Error" in l or "File \"" in l), flush=True)
        for o in todo:
            n = bake.glow_props(os.path.join(raw, o["id"]), fresh(os.path.join(library, o["id"])))
            if n < round(o["seconds"] * FPS): raise RuntimeError(f"Blender made {n} pictures of {o['id']}, too few.")
            open(os.path.join(library, o["id"], "done"), "w").close()
    for k, h in want.items():
        d = os.path.join(job, "public", "props", k); shutil.rmtree(d, ignore_errors=True); shutil.copytree(os.path.join(library, h), d)
    print(f"  {len(todo)} rendered, {len(orders) - len(todo)} from the library", flush=True)


def edit(job):
    """Draws the film in the editor container (no network)."""
    f = os.path.join(job, "public", "fonts"); os.makedirs(f, exist_ok=True)
    shutil.copy(os.path.join(REPO, "apps", "api", "assets", "fonts", "Montserrat-Black.ttf"), f)
    r = subprocess.run(["docker", "run", "--rm", "--network", "none", "--cap-drop", "ALL", "--shm-size", "2g", "-e", "COMPOSITION=Motion", "-e", f"CONCURRENCY={os.environ.get('CONCURRENCY', '12')}", "-v", f"{os.path.join(job, 'public')}:/job", IMAGE, "node", "render.mjs"], capture_output=True, text=True, errors="replace")
    if r.returncode: raise RuntimeError("The editor failed: " + (r.stdout + r.stderr)[-1500:])


WHO = ("rex", "koda")  # joe, 22 Dec 2026: "always have two versions to choose from"


def version(script, plan, who):
    """One character's script and plan. "music" may name a brief per character. In the plan, versions.<who> holds the character, the face, the sets, the
    colours and what differs per pose or shot (merged by pose id and by shot number); the poses, shots, props and camera moves are shared."""
    out = {k: v for k, v in script.items() if k not in ("versions", "music")}; tune = script.get("music"); out["look"] = who
    out["music_brief"] = tune[who] if isinstance(tune, dict) else script.get("music_brief") or tune
    if plan is None: return out, None
    own = plan.get("versions", {}).get(who)
    if own is None: raise SystemExit(f"The plan has no \"{who}\" version. Every script gets both: {', '.join(WHO)}.")
    p = {k: v for k, v in plan.items() if k != "versions"}; p.update({k: v for k, v in own.items() if k not in ("poses", "shots")})
    p["poses"] = [{**x, **own.get("poses", {}).get(x["id"], {})} for x in plan["poses"]]
    p["shots"] = [{**x, **own.get("shots", {}).get(str(i + 1), {})} for i, x in enumerate(plan["shots"])]
    return out, p


def both(a):
    """The script with every character, one after the other (one graphics card)."""
    src = os.path.abspath(a.job); f = src[:-5] + ".plan.json"
    if a.auto and not os.path.exists(f): import autoplan; autoplan.write(src)  # the Town's own videos: no hand-made plan
    script = read(src); plan = read(f) if os.path.exists(f) else None
    todo = [w for w in script.get("versions") or WHO if not a.only or w in a.only.split(",")]; name = a.name or os.path.basename(src)[:-5]
    if plan is None and a.stop != "voice": raise SystemExit(f"{f} is missing.")
    if not a.only and set(todo) != set(WHO): raise SystemExit("A script is made with both characters; use --only to make one of them again.")
    for who, (s, p) in [(w, version(script, plan, w)) for w in todo]:  # both are checked before the first one starts
        job = os.path.join(a.out, "motion", f"{os.path.basename(src)[:-5]}-{who}"); os.makedirs(job, exist_ok=True); print(f"==== {who}: {job}", flush=True)
        json.dump(s, open(os.path.join(job, "script.json"), "w", encoding="utf8"), indent=1, ensure_ascii=False)
        if p: json.dump(p, open(os.path.join(job, "plan.json"), "w", encoding="utf8"), indent=1, ensure_ascii=False)
        one(job, set(a.redo.split(",")), a.stop, f"{name}-{who.upper()}")
        if not a.stop:
            d = os.path.join(a.out, "studio-samples", os.path.basename(os.path.dirname(src))); os.makedirs(d, exist_ok=True); f = os.path.join(d, f"{name}-{who.upper()}.mp4")
            shutil.copy(os.path.join(job, "video.mp4"), f); print("video:", f, flush=True)


def main():
    a = argparse.ArgumentParser(); a.add_argument("job"); a.add_argument("--redo", default=""); a.add_argument("--stop", default="")
    a.add_argument("--only", default=""); a.add_argument("--name", default=""); a.add_argument("--auto", action="store_true"); a.add_argument("--out", default=os.path.join(REPO, "videos"))
    a = a.parse_args(); both(a) if a.job.endswith(".json") else one(os.path.abspath(a.job), set(a.redo.split(",")), a.stop)


def one(job, redo, stop, name=""):
    os.makedirs(os.path.join(job, "public"), exist_ok=True)
    library = os.path.abspath(os.path.join(job, "..", "props")); os.makedirs(library, exist_ok=True)
    script, T = read(os.path.join(job, "script.json")), Times(os.path.join(job, "times.json"))
    p = lambda *x: os.path.join(job, *x)
    need = lambda step, *files: step in redo or not all(os.path.exists(p(f)) for f in files)
    import film, pictures, sound
    import voice as speech
    if need("voice", "voice.json"): comfy_free(); T.run("voice", lambda: speech.make(script, job))
    if stop == "voice": return  # time to write the plan
    voice, plan = read(p("voice.json")), read(p("plan.json")); ids = [x["id"] for x in plan["poses"]]
    if need("poses", *[f"pose_{i}.png" for i in ids]): T.run("pictures of the character", lambda: pictures.poses(plan, job, ids if "poses" in redo else None))
    if need("sets", *[f"set_{s['id']}.png" for s in plan["sets"]]): T.run("pictures of the sets", lambda: pictures.sets(plan, job, [s["id"] for s in plan["sets"]] if "sets" in redo else None))
    if need("cutouts", *[f"cut_{i}.png" for i in ids]): T.run("cut-outs", lambda: pictures.cutouts(plan, job, ids if "cutouts" in redo else None))
    if stop == "clips": return  # time to look at the poses and place each `nudge`
    if need("clips", *[os.path.join("public", "char", i, "done.json") for i in ids]): T.run("arm gestures", lambda: characters(plan, job, "clips" in redo))
    notes = {i: read(p("public", "char", i, "done.json")) for i in ids}
    comfy_free(); time.sleep(2)
    if need("plates", "plates.json"): T.run("moving backgrounds", lambda: plates(plan, voice, job))
    chars = {i: {"dir": f"char/{i}", "n": notes[i]["n"], "fps": notes[i]["fps"]} for i in ids}
    import clips
    faces = clips.faces(job, plan) if plan.get("face") else {}
    acts = {}
    if any(s.get("action") for s in plan["shots"]):
        import actions; comfy_free(); time.sleep(2)
        acts = T.run("real movement", lambda: actions.make(plan, voice, job, "actions" in redo))
    made, orders, sounds = film.build(plan, voice, job, chars, read(p("plates.json")), faces, acts)
    import safezones; z = safezones.check(made); json.dump(z, open(p("safezones.json"), "w", encoding="utf8"), indent=1); print("  " + safezones.line(z), flush=True)
    T.run("3D props", lambda: props(orders, job, library))
    if faces: film.clear_faces(made, job)
    if need("music", "music.wav"): T.run("music", lambda: sound.music(script["music_brief"], voice["seconds"], p("music.wav"), int((re.search(r"(\d+) bpm", script["music_brief"]) or [0, 80])[1])))
    if stop == "edit": return
    T.run("editing", lambda: edit(job))
    def finish():
        q = plan.get("music_quiet_scene"); s = voice["scenes"][q] if q is not None else None
        q = plan.get("music_stop_scene"); k = voice["scenes"][q] if q else None  # the silence before this scene's first word
        for top in (0.89, 0.82, 0.76, 0.7, 0.64):  # lower until the finished file itself stays at -1 dBFS or under
            x, lufs = sound.mix(job, voice, sounds, (s["start"], s["end"]) if s else None, stop=(voice["scenes"][q - 1]["lines"][-1]["end"], k["words"][0]["start"]) if k else None, peak=top)
            sound.mux(p("public", "picture.mp4"), x, p("video.mp4")); loudest = sound.file_peak(p("video.mp4"))
            if loudest <= -1: break
        else: raise RuntimeError(f"The sound still peaks at {loudest:.1f} dBFS.")
        print(f"  {lufs:.1f} LUFS, peak {loudest:.1f} dBFS")
    T.run("sound", finish)
    def words():
        import pronounce
        from delivery import fades
        n, bad, mix, weak = speech.listen_twice(job, p("video.mp4")); r = pronounce.log(name or os.path.basename(job), script["look"], n, [f for b in bad.values() for f in b.values()], mix, weak, fading=[l["text"] for s in voice["scenes"] for l in s["lines"] if fades(l["kind"], l["measured"])])
        print(f"  {r['flagged']} of {n} words not clear: {r['which']}; misheard under the music: {r['under_music']}; weak: {r['weak']}; fading away: {r['fading']}", flush=True)
    T.run("listening to the video", words)
    print("total", round(sum(T.rows.values()) / 60, 1), "min;", p("video.mp4"))


if __name__ == "__main__":
    main()
