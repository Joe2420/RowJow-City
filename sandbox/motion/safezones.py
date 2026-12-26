"""Where the apps draw their own buttons, names and captions over a vertical video, so our words stay out of it.

None of the apps publishes margins for normal posts. These come from their ad templates and creator guides
(Dec 2026) on a 1080x1920 frame: top, bottom, left, right in pixels. Instagram's is the strictest (14% top,
35% bottom, 6% sides, from its ad guide). The check only reports; moving the captions is joe's call.
"""
import os

ZONES = {
    "tiktok": (220, 480, 60, 120),     # the right rail holds like, comment, share
    "youtube": (150, 400, 48, 192),    # Shorts: title and channel at the bottom, buttons on the right
    "instagram": (269, 672, 65, 65),   # 14% / 35% / 6% of 1920 and 1080
}
# Where the channel posts now (TikTok first, then YouTube Shorts). Instagram can be added: SAFE_PLATFORMS=tiktok,youtube,instagram
PLATFORMS = [s.strip() for s in os.environ.get("SAFE_PLATFORMS", "tiktok,youtube").split(",") if s.strip() in ZONES]
TIMES = [1, 1.32, 1.8]  # a word's size by its "key", as Motion.tsx draws it


def caption_box(c, y, w=1080):
    """The caption on the screen (left, top, right, bottom), sized the way Motion.tsx sizes it, at its biggest pop."""
    chars = sum(len(x["text"]) * TIMES[x["key"]] for x in c["words"]) + (len(c["words"]) - 1) * 0.65
    size = min(104, (880 if any(x["key"] == 2 for x in c["words"]) else 930) / max(chars * 0.74, 1))
    tall = size * max(TIMES[x["key"]] for x in c["words"]) * (1.15 if any(x["key"] for x in c["words"]) else 1)
    wide = chars * size * 0.74
    return (w - wide) / 2, y - tall / 2, (w + wide) / 2, y + tall / 2


def outside(box, platform, w=1080, h=1920):
    """How far a box reaches into one app's covered border, in pixels per side (empty when it is clear)."""
    t, b, l, r = ZONES[platform]; L, T, R, B = box; out = {}
    if T < t: out["top"] = round(t - T)
    if B > h - b: out["bottom"] = round(B - (h - b))
    if L < l: out["left"] = round(l - L)
    if R > w - r: out["right"] = round(R - (w - r))
    return out


def check(edit, platforms=None):
    """Every caption in the edit list against each app's covered border. Returns a short report (never raises)."""
    platforms = platforms or PLATFORMS; w, h = edit.get("width", 1080), edit.get("height", 1920)
    rows = []
    for c in edit.get("captions", []):
        box = caption_box(c, edit["captionY"], w)
        hits = {p: o for p in platforms if (o := outside(box, p, w, h))}
        if hits: rows.append({"at": round(c["start"] / edit.get("fps", 30), 2), "text": " ".join(x["text"] for x in c["words"]), "into": hits})
    worst = {}
    for r in rows:
        for p, o in r["into"].items():
            for side, px in o.items(): worst[f"{p} {side}"] = max(worst.get(f"{p} {side}", 0), px)
    return {"ok": not rows, "platforms": platforms, "captions": len(edit.get("captions", [])), "covered": len(rows), "worst": worst, "rows": rows[:12]}


def line(r):
    """One line for the run log."""
    if r["ok"]: return f"safe zones: all {r['captions']} captions clear of {', '.join(r['platforms'])}"
    return f"safe zones: {r['covered']} of {r['captions']} captions reach under the app's own text or buttons ({', '.join(f'{k} {v} px' for k, v in r['worst'].items())})"
