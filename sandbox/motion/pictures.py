"""Step 2: the stills. One picture of Koda per pose on a plain backdrop (cut out with BiRefNet), and each scene's set with nobody in it."""
import io, json, os
import numpy as np
from PIL import Image
from common import comfy_run, comfy_upload, matte, zimage

FILM = "High-budget stylized 3D animated feature film render, soft fur detail, subsurface scattering, crisp focus, rich cinematic colour"


def save(path, data):
    with open(path, "wb") as o:
        o.write(data)


def pose_prompt(char, shot):
    return (f"Front view, waist-up portrait of {char['look']}. {shot['pose']} The body faces the camera and the whole head, {char.get('parts', 'cap, both ears, both arms and both paws')} are fully inside the frame with empty space above the head and at both sides; the waist touches the bottom edge. "
            f"{shot.get('extra', '')}"
            f"Lit by {shot['light']}. Plain empty smooth {shot['backdrop']} studio backdrop, nothing else in the picture. No text, no letters. {FILM}.")


def set_prompt(s):
    return (f"{s['set_prompt']} Nobody is there: no people, no animals, no characters. Eye-level wide view into the depth of the room, things close to the camera at the left and right edges, the middle open and free. "
            f"No text, no letters, no numbers, no clock. {FILM}, volumetric light, vertical 9:16.")


def cut_out(rgb, mask):
    """RGBA with the edge colours pulled from inside the character, so no backdrop colour shows as a rim."""
    from scipy.ndimage import distance_transform_edt
    a = np.asarray(mask.convert("L"), np.float32) / 255
    a = np.clip((a - 0.06) / 0.88, 0, 1)
    x = np.asarray(rgb.convert("RGB"))
    solid = a > 0.96
    idx = distance_transform_edt(~solid, return_distances=False, return_indices=True)
    near = x[idx[0], idx[1]]
    k = np.clip((a - 0.5) * 2, 0, 1)[..., None]
    return Image.fromarray(np.dstack([(x * k + near * (1 - k)).astype(np.uint8), (a * 255).astype(np.uint8)]), "RGBA")


def whole(rgb):
    """For a pose with "keep": "all" (someone in bed): nothing is cut away, the picture only fades out at its top and a little at its sides."""
    x = np.asarray(rgb.convert("RGB")); h, w = x.shape[:2]; up = np.clip(np.arange(h) / (h * 0.2), 0, 1)[:, None]; side = np.clip((np.minimum(np.arange(w), np.arange(w)[::-1]) + 1) / (w * 0.03), 0, 1)[None]
    a = up * up * (3 - 2 * up) * side; return Image.fromarray(np.dstack([x, (a * 255).astype(np.uint8)]), "RGBA")


def poses(plan, job, only=None):
    names = []
    for sh in plan["poses"]:
        f = os.path.join(job, f"pose_{sh['id']}.png")
        if (only and sh["id"] not in only) or (not only and os.path.exists(f)):
            continue
        save(f, comfy_run(zimage(pose_prompt(plan["character"], sh), 832, 1216, sh.get("seed", 7)))[0])
        names.append(sh["id"])
    return names


def cutouts(plan, job, only=None):
    ids = [s["id"] for s in plan["poses"] if (only and s["id"] in only) or (not only and not os.path.exists(os.path.join(job, f"cut_{s['id']}.png")))]
    for i in [s["id"] for s in plan["poses"] if s["id"] in ids and s.get("keep") == "all"]:
        whole(Image.open(os.path.join(job, f"pose_{i}.png"))).save(os.path.join(job, f"cut_{i}.png")); ids.remove(i)
    if not ids:
        return
    up = [comfy_upload(open(os.path.join(job, f"pose_{i}.png"), "rb").read(), f"motion_pose_{i}.png") for i in ids]
    for i, m in zip(ids, comfy_run(matte(up))):
        cut_out(Image.open(os.path.join(job, f"pose_{i}.png")), Image.open(io.BytesIO(m))).save(os.path.join(job, f"cut_{i}.png"))


def sets(plan, job, only=None):
    for s in plan["sets"]:
        f = os.path.join(job, f"set_{s['id']}.png")
        if (only and s["id"] not in only) or (not only and os.path.exists(f)):
            continue
        save(f, comfy_run(zimage(set_prompt(s), 864, 1536, s.get("seed", 5)))[0])
