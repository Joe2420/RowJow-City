import actions as A


def test_clip_length_is_4k_plus_1_and_capped():
    assert A.length(1.0) == 33 and A.length(2.0) == 49 and A.length(9) == 73
    assert all((A.length(s) - 1) / 24 >= s for s in (1.5, 2.2, 2.7))  # never shorter than the shot (28 Dec: 4 frames shown twice)
    assert all((A.length(s) - 1) % 4 == 0 for s in (0.3, 1.7, 2.2, 3.1))


def test_prompts_put_the_character_in_the_set_and_name_the_move():
    char = {"name": "Rex", "look": "Rex, a neon-green cartoon raptor"}
    s = {"set_prompt": "A scene, nobody in it, no text: a village path with ferns."}
    a = {"start": "He walks toward the camera.", "move": "He hops once.", "camera": "The camera pulls back."}
    p = A.picture_prompt(char, s, a)
    assert "neon-green" in p and "village path" in p and "nobody" not in p
    m = A.move_prompt(char, a)
    assert "hops once" in m and "pulls back" in m


def _draw(seed):
    import io
    from PIL import Image
    b = io.BytesIO(); Image.new("RGB", (8, 14), (seed, 0, 0)).save(b, "PNG"); return b.getvalue()


def _asker(views):
    """views: per picture (seen, missed). The describe call has an image, the check call has none."""
    it = iter(views); cur = {}
    def ask(img, q):
        if img is not None: cur["v"] = next(it); return cur["v"][0]
        return {"missed": cur["v"][1], "all_met": not cur["v"][1]}
    return ask


CLEAN = {"pose": "standing", "mouth": "closed", "arms": "low", "body": "clean"}
PLAN = {"start": "He stands by the window, both paws resting flat on the windowsill.", "move": "He breathes.", "energy": "calm", "seed": 3}


def test_the_picture_that_meets_the_plan_is_kept(tmp_path):
    from PIL import Image
    freed = []
    ask = _asker([(CLEAN, ["paws on the sill (he stands on it)"]), (CLEAN, []), ({**CLEAN, "mouth": "open"}, ["mouth closed"])])
    pic = str(tmp_path / "action_4.png")
    k, met = A.best_start({"name": "Koda"}, {"set_prompt": "a room"}, PLAN, pic, 3, ask=ask, draw=_draw, free=lambda: freed.append(1))
    assert (k, met) == (1, True) and freed == [1] and Image.open(pic).getpixel((0, 0))[0] == 13
    assert (tmp_path / "action_4.other0.png").exists()


def test_when_nothing_fits_three_more_are_drawn_then_it_warns(tmp_path, capsys):
    wrong = (CLEAN, ["paws on the sill (he stands on it)"])
    pic = str(tmp_path / "action_4.png")
    k, met = A.best_start({"name": "Koda"}, {"set_prompt": "a room"}, PLAN, pic, 3, ask=_asker([wrong] * 6), draw=_draw, free=lambda: None)
    assert met is False and (tmp_path / "action_4.other5.png").exists()
    assert "WARNING" in capsys.readouterr().out


def test_a_calm_start_needs_a_closed_mouth():
    calm = {"energy": "calm"}
    assert A.start_score({"missed": [], "mouth": "closed", "arms": "low"}, calm) > A.start_score({"missed": [], "mouth": "open", "arms": "raised"}, calm)
    assert A.start_score({"missed": [], "mouth": "open"}, calm) > A.start_score({"missed": ["paws", "eyes"], "mouth": "closed", "arms": "low"}, calm)
