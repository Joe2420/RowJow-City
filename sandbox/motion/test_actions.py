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


def test_the_best_start_picture_is_kept(tmp_path):
    import io
    from PIL import Image
    def draw(seed):
        b = io.BytesIO(); Image.new("RGB", (8, 14), (seed, 0, 0)).save(b, "PNG"); return b.getvalue()
    answers = iter([{"match": 2, "mouth": "open", "arms": "raised", "body": "clean"},
                    {"match": 5, "mouth": "closed", "arms": "low", "body": "clean"},
                    {"match": 5, "mouth": "closed", "arms": "low", "body": "broken"}])
    freed = []
    a = {"start": "He rests both paws on the windowsill.", "move": "He breathes.", "energy": "calm", "seed": 3}
    pic = str(tmp_path / "action_4.png")
    k = A.best_start({"name": "Koda", "look": "Koda"}, {"set_prompt": "a room"}, a, pic, 3, ask=lambda img, q: next(answers), draw=draw, free=lambda: freed.append(1))
    assert k == 1 and freed == [1] and Image.open(pic).getpixel((0, 0))[0] == 13
    assert (tmp_path / "action_4.other0.png").exists()


def test_a_calm_start_needs_a_closed_mouth():
    calm = {"energy": "calm"}
    assert A.start_score({"match": 4, "mouth": "closed", "arms": "low"}, calm) > A.start_score({"match": 5, "mouth": "open", "arms": "raised"}, calm)
