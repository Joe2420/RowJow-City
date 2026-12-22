"""
The motion studio: one short video from a script and a shot plan, all on this PC.
  python make.py <job folder with script.json and plan.json> [--redo step,step]
Steps (a finished step is kept; name it after --redo to run it again): voice, poses, sets, cutouts, clips, plates, props, music, edit, sound.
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
        if p.get("nudge") or not p.get("gesture"): continue
        t = time.time(); moved, shift = clips.drift(clips.clip(job, p["id"], p["gesture"], p.get("clip_seed", 7)))
        info.update(moved=round(moved, 3), shift=round(float(shift), 1), used=bool(moved <= 0.05 and shift <= 9))
        print(f"  {p['id']}: {time.time() - t:.0f} s, head moved {moved:.1%}, colours {shift:.1f}: {'used' if info['used'] else 'NOT used, the still stands in'}", flush=True)
    for p in todo:
        d, info = fresh(os.path.join(job, "public", "char", p["id"])), notes[p["id"]]
        frames = clips.cut(job, p["id"], p.get("clip_frames")) if info.get("used") else clips.nudge(job, p["id"], p["nudge"]) if p.get("nudge") else [Image.open(os.path.join(job, f"cut_{p['id']}.png"))]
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


def main():
    a = argparse.ArgumentParser(); a.add_argument("job"); a.add_argument("--redo", default=""); a.add_argument("--stop", default="")
    a = a.parse_args(); job = os.path.abspath(a.job); redo = set(a.redo.split(","))
    os.makedirs(os.path.join(job, "public"), exist_ok=True)
    library = os.path.abspath(os.path.join(job, "..", "props")); os.makedirs(library, exist_ok=True)
    script, plan, T = read(os.path.join(job, "script.json")), read(os.path.join(job, "plan.json")), Times(os.path.join(job, "times.json"))
    p = lambda *x: os.path.join(job, *x)
    need = lambda step, *files: step in redo or not all(os.path.exists(p(f)) for f in files)
    ids = [x["id"] for x in plan["poses"]]
    import film, pictures, sound
    import voice as speech
    if need("voice", "voice.json"): comfy_free(); T.run("voice", lambda: speech.make(script, job))
    voice = read(p("voice.json"))
    if need("poses", *[f"pose_{i}.png" for i in ids]): T.run("pictures of the character", lambda: pictures.poses(plan, job, ids if "poses" in redo else None))
    if need("sets", *[f"set_{s['id']}.png" for s in plan["sets"]]): T.run("pictures of the sets", lambda: pictures.sets(plan, job, [s["id"] for s in plan["sets"]] if "sets" in redo else None))
    if need("cutouts", *[f"cut_{i}.png" for i in ids]): T.run("cut-outs", lambda: pictures.cutouts(plan, job, ids if "cutouts" in redo else None))
    if a.stop == "clips": return  # time to look at the poses and place each `nudge`
    if need("clips", *[os.path.join("public", "char", i, "done.json") for i in ids]): T.run("arm gestures", lambda: characters(plan, job, "clips" in redo))
    notes = {i: read(p("public", "char", i, "done.json")) for i in ids}
    comfy_free(); time.sleep(2)
    if need("plates", "plates.json"): T.run("moving backgrounds", lambda: plates(plan, voice, job))
    chars = {i: {"dir": f"char/{i}", "n": notes[i]["n"], "fps": notes[i]["fps"]} for i in ids}
    import clips
    faces = clips.faces(job, plan) if plan.get("face") else {}
    made, orders, sounds = film.build(plan, voice, job, chars, read(p("plates.json")), faces)
    T.run("3D props", lambda: props(orders, job, library))
    if faces: film.clear_faces(made, job)
    if need("music", "music.wav"): T.run("music", lambda: sound.music(script["music_brief"], voice["seconds"], p("music.wav"), int((re.search(r"(\d+) bpm", script["music_brief"]) or [0, 80])[1])))
    if a.stop == "edit": return
    T.run("editing", lambda: edit(job))
    def finish():
        q = plan.get("music_quiet_scene"); s = voice["scenes"][q] if q is not None else None
        q = plan.get("music_stop_scene"); k = voice["scenes"][q] if q else None  # the silence before this scene's first word
        x, lufs = sound.mix(job, voice, sounds, (s["start"], s["end"]) if s else None, stop=(voice["scenes"][q - 1]["lines"][-1]["end"], k["words"][0]["start"]) if k else None)
        sound.mux(p("public", "picture.mp4"), x, p("video.mp4")); print(f"  {lufs:.1f} LUFS")
    T.run("sound", finish)
    print("total", round(sum(T.rows.values()) / 60, 1), "min;", p("video.mp4"))


if __name__ == "__main__":
    main()
