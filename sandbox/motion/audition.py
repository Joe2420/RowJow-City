"""Several wordings of one scene, tried with one voice before one is chosen (joe on round 11: "the habits start is a bit iffy").
  python audition.py <script.json> <wordings.json> --look rex --out <folder>       reads every wording 8 times, with all the checks of voice.py
  python audition.py ... --use C --job <job folder>                                puts that wording's scene into a finished job; its other lines stay
wordings.json: {"scene": 0, "wordings": {"A": {"narration", "delivery", "keys", "plain"?: true (without the lexicon)}}}"""
import argparse, json, os, shutil, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import pronounce, voice


def read(p): return json.load(open(p, encoding="utf8"))


def variant(script, look, scene, w):
    s = {**script, "look": look, "scenes": [dict(x) for x in script["scenes"]]}; s["scenes"][scene].update({k: v for k, v in w.items() if k != "plain"}); return s


def main():
    a = argparse.ArgumentParser(); a.add_argument("script"); a.add_argument("wordings"); a.add_argument("--look", default="rex"); a.add_argument("--out", required=True)
    a.add_argument("--only", default=""); a.add_argument("--takes", type=int, default=8); a.add_argument("--use", default=""); a.add_argument("--job", default=""); a = a.parse_args()
    spec, script = read(a.wordings), read(a.script); n = spec["scene"]
    if a.use:
        s = variant(script, a.look, n, spec["wordings"][a.use]); d = os.path.join(a.job, "takes"); rep = os.path.join(d, "report.json"); new = read(os.path.join(a.out, a.use, "takes", "report.json"))
        for l in new:
            l["scene"] = n
            for t in [l["best"], *l.get("takes", []), *l.get("solo", [])]:
                f = os.path.basename(t["file"]); shutil.copy(os.path.join(a.out, a.use, "takes", f), os.path.join(d, f"{n}_{f.split('_', 1)[1]}")); t["file"] = os.path.join(d, f"{n}_{f.split('_', 1)[1]}")
            l["file"] = os.path.join(a.job, f"line_{n}_{l['n']}.wav")
        old = read(rep)
        for l in old: l["file"] = os.path.join(a.job, os.path.basename(l["file"])); l["best"]["file"] = os.path.join(d, os.path.basename(l["best"]["file"]))
        rows = [l for l in old if l["scene"] < n] + new + [l for l in old if l["scene"] > n]
        json.dump(rows, open(rep, "w", encoding="utf8"), indent=1, ensure_ascii=False); json.dump(s, open(os.path.join(a.job, "script.json"), "w", encoding="utf8"), indent=1, ensure_ascii=False)
        voice.assemble(s, a.job); words, bad, _, weak = voice.listen_twice(a.job); print("not clear:", list(bad.values()), "weak:", [w["word"] for w in weak]); return
    for k, w in spec["wordings"].items():
        if a.only and k not in a.only.split(","): continue
        job = os.path.join(a.out, k); os.makedirs(job, exist_ok=True); s = variant(script, a.look, n, w); s["scenes"] = [s["scenes"][n]]; print(f"== {k}: {w['narration']}", flush=True)
        voice.respell = (lambda text, look: pronounce.respell(text, look, {})) if w.get("plain") else pronounce.respell
        voice.record(s, job, takes=a.takes, most=a.takes); voice.assemble(s, job)


if __name__ == "__main__": main()
