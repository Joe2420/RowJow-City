import safezones as S


def cap(*words):
    return {"start": 30, "end": 60, "words": [{"text": t, "at": 30, "key": k} for t, k in words]}


def test_a_caption_low_in_the_frame_reaches_under_tiktok_and_shorts_text():
    r = S.check({"fps": 30, "width": 1080, "height": 1920, "captionY": 1490, "captions": [cap(("look", 0), ("FAR", 2))]}, ["tiktok", "youtube"])
    assert not r["ok"] and r["covered"] == 1
    assert r["worst"]["tiktok bottom"] > 0 and r["worst"]["youtube bottom"] > 0


def test_a_caption_in_the_middle_is_clear_everywhere():
    r = S.check({"fps": 30, "width": 1080, "height": 1920, "captionY": 1150, "captions": [cap(("look", 0), ("far", 1))]}, list(S.ZONES))
    assert r["ok"], r


def test_a_long_caption_reaches_into_the_right_rail():
    assert "right" in S.outside(S.caption_box(cap(("screens", 0), ("all", 0), ("day", 1)), 1000), "tiktok")
