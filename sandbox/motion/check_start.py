"""Rate start pictures that already exist, without drawing anything (a test of the vision check).
python check_start.py <plan.json> <shot number> <picture.png> [more pictures...]"""
import base64, io, json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from PIL import Image
import actions as A

plan, shot, pics = json.load(open(sys.argv[1], encoding="utf-8")), int(sys.argv[2]), sys.argv[3:]
a = plan["shots"][shot - 1]["action"]
for p in pics:
    buf = io.BytesIO(); Image.open(p).convert("RGB").resize((416, round(416 * A.H / A.W))).save(buf, "JPEG", quality=88)
    seen = A.look(base64.b64encode(buf.getvalue()).decode(), a, "Koda" if "koda" in sys.argv[1].lower() else "Rex")
    print(p, A.start_score(seen, a), "MEETS PLAN" if seen["all_met"] else "misses", json.dumps(seen), flush=True)
