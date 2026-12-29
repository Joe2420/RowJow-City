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
    it = iter(views)
    return lambda img, q: next(it)


CLEAN = {"pose": "standing", "mouth": "closed", "arms": "low", "body": "clean"}
PLAN = {"start": "He sits in an armchair by the window, mouth closed, looking out at the hills.", "move": "He breathes.", "energy": "calm", "seed": 3,
        "expect": {"pose": "sitting", "mouth": "closed", "looks_at": ["window", "hills", "outside"]}}
SITS = {**CLEAN, "pose": "sitting", "looks_at": "out of the window"}


def test_the_picture_that_meets_the_plan_is_kept(tmp_path):
    from PIL import Image
    freed = []
    pic = str(tmp_path / "action_4.png")
    k, met = A.best_start({"name": "Koda"}, {"set_prompt": "a room"}, PLAN, pic, 3, ask=_asker([CLEAN, {**SITS, "looks_at": "forward"}, SITS]),
                          draw=_draw, free=lambda: freed.append(1))
    assert (k, met) == (1, True) and freed == [1] and Image.open(pic).getpixel((0, 0))[0] == 13  # gaze is only a note
    assert (tmp_path / "action_4.other0.png").exists()


def test_when_nothing_fits_three_more_are_drawn_then_it_warns(tmp_path, capsys):
    pic = str(tmp_path / "action_4.png")
    k, met = A.best_start({"name": "Koda"}, {"set_prompt": "a room"}, PLAN, pic, 3, ask=_asker([CLEAN] * 6), draw=_draw, free=lambda: None)
    assert met is False and (tmp_path / "action_4.other5.png").exists()
    assert "simplify" in capsys.readouterr().out


def test_a_failed_check_draws_no_more(tmp_path, capsys):
    pic = str(tmp_path / "action_4.png")
    k, met = A.best_start({"name": "Koda"}, {"set_prompt": "a room"}, PLAN, pic, 3, ask=_asker([{}] * 3), draw=_draw, free=lambda: None)
    assert (k, met) == (0, False) and not (tmp_path / "action_4.other3.png").exists()
    assert "check failed" in capsys.readouterr().out


def test_what_to_expect_is_read_from_the_start_sentence():
    assert A.expected({"start": "He sits in a cosy armchair, mouth closed, looking out."}) == {"pose": "sitting", "mouth": "closed"}
    assert A.expected({"start": "He stands by the window, eyes gently closed, mouth closed."}) == {"pose": "standing", "mouth": "closed", "eyes": "closed"}


def test_a_calm_start_needs_a_closed_mouth():
    calm = {"energy": "calm"}
    assert A.start_score({"missed": [], "mouth": "closed", "arms": "low"}, calm) > A.start_score({"missed": [], "mouth": "open", "arms": "raised"}, calm)
    assert A.start_score({"missed": [], "mouth": "open"}, calm) > A.start_score({"missed": ["paws", "eyes"], "mouth": "closed", "arms": "low"}, calm)


def test_arms_by_his_sides_count_as_low():
    calm = {"energy": "calm"}
    assert A.start_score({"missed": [], "arms": "by his sides"}, calm) == A.start_score({"missed": [], "arms": "low"}, calm)
