"""python -m pytest test_autoplan.py: the shot plan the Town writes by itself."""
import json, os
import autoplan


def bare():
    return {"title": "t", "scenes": [{"heading": "a", "narration": "Tired every morning?"},
                                     {"heading": "b", "narration": "Before coffee, drink one glass of *water*. Your body waited all night."},
                                     {"heading": "c", "narration": "Comment WATER if you try it!"}]}


def test_rules_stage_a_bare_script_when_no_model_answers(monkeypatch):
    monkeypatch.setattr(autoplan, "ask_model", lambda p: (_ for _ in ()).throw(OSError("down")))
    s = autoplan.stage(bare(), log=lambda *_: None)
    assert [x["emotion"] for x in s["scenes"]] == ["curious", "playful", "warm"]
    assert s["scenes"][1]["keys"] == ["water"] and s["scenes"][2]["keys"] == ["WATER"]
    assert all(x["shots"] and x["set"] for x in s["scenes"])


def test_a_model_answer_is_used_and_props_come_from_the_library(monkeypatch):
    monkeypatch.setattr(autoplan, "MOVING", 0)  # props of still shots only
    got = {"scenes": [{"emotion": "curious", "set": "a bedroom", "keys": ["morning"], "shots": [{"gesture": "Rex yawns and rubs his eyes", "prop": "a ringing clock"}]},
                      {"emotion": "calm", "set": "a kitchen", "keys": ["water"], "shots": [{"gesture": "holds up a glass", "prop": "sparks"}, {"gesture": "nods", "prop": "a sticky note"}]},
                      {"emotion": "nonsense", "set": "a hall", "keys": ["nothing-said"], "shots": []}]}
    monkeypatch.setattr(autoplan, "ask_model", lambda p: got)
    s = autoplan.stage(bare(), log=lambda *_: None); p = autoplan.check(autoplan.plan(s), s)
    assert [x["props"][0]["prop"] for x in p["shots"]] == ["clock", "glass", "note", "glass"]  # what is said wins: "drink one glass of water" shows the glass, whatever the model imagined
    assert p["poses"][0]["pose"].startswith("He raises one open hand") and p["poses"][1]["pose"] == "He holds up a glass." + autoplan.EYES  # only hands can move in a still
    assert s["scenes"][2]["emotion"] == "warm" and s["scenes"][2]["keys"] == ["WATER"]  # a bad answer falls back to the rules
    assert set(p["versions"]) == {"rex", "koda"} and len(p["versions"]["koda"]["sets"]) == 3


def test_every_prop_waits_for_its_shot_and_pops_on_its_word(monkeypatch):
    monkeypatch.setattr(autoplan, "MOVING", 0)  # props of still shots only
    monkeypatch.setattr(autoplan, "ask_model", lambda p: {})
    s = autoplan.stage(bare(), log=lambda *_: None); p = autoplan.check(autoplan.plan(s), s)
    w = p["shots"][1]["props"][0]
    assert w["prop"] == "glass" and w["when"] == {"at": 6} and w["run"] == 0.7  # the glass fills on "water", word 6 (from 0) of scene 2
    assert p["shots"][0]["props"][0]["prop"] == "word"  # "morning" alone is no sunrise


def test_a_prop_we_do_not_have_becomes_the_idea_word(monkeypatch):
    got = {"scenes": [{"emotion": "calm", "set": "a room", "keys": ["focus"], "shots": [{"gesture": "nods", "prop": "a unicorn"}]}]}
    monkeypatch.setattr(autoplan, "ask_model", lambda p: got)
    s = autoplan.stage({"title": "t", "scenes": [{"heading": "a", "narration": "Pick one thing and *focus* on it."}]}, log=lambda *_: None); p = autoplan.check(autoplan.plan(s), s)
    w = p["shots"][0]["props"][0]
    assert w["prop"] == "word" and w["text"] == "FOCUS" and w["at"] == 4


def test_write_fills_in_the_script_and_puts_the_plan_next_to_it(tmp_path, monkeypatch):
    monkeypatch.setattr(autoplan, "ask_model", lambda p: {})
    f = tmp_path / "x.json"; f.write_text(json.dumps(bare()))
    out = autoplan.write(str(f), log=lambda *_: None)
    assert os.path.exists(out) and json.loads(f.read_text())["versions"] == ["rex", "koda"]


def test_a_long_line_gets_a_second_shot(monkeypatch):
    monkeypatch.setattr(autoplan, "ask_model", lambda p: {})
    s = autoplan.stage(bare(), log=lambda *_: None)
    assert len(s["scenes"][1]["shots"]) == 2 and len(s["scenes"][0]["shots"]) == 1  # "Tired every morning?" is too short to cut


def test_the_vision_model_places_the_nudge(tmp_path):
    from PIL import Image
    import clips
    Image.new("RGBA", (832, 1216), (200, 80, 40, 255)).save(tmp_path / "cut_p1.png")
    moves, found = clips.find_paw(str(tmp_path), "p1", ask=lambda img: {"x": 0.7, "y": 0.6, "size": 0.3})
    assert found and moves[0]["x"] == 0.7 and moves[0]["r"] == 0.22 and moves[0]["turn"] == -5
    moves, found = clips.find_paw(str(tmp_path), "p1", ask=lambda img: {"x": 0.5, "y": 0.05})  # on the head: not a hand
    assert not found and moves[0]["x"] == 0.3


def test_a_few_shots_really_move_but_not_the_opening_or_the_call_to_action(monkeypatch):
    got = {"scenes": [{"emotion": "curious", "set": "a bedroom", "keys": ["morning"], "shots": [{"gesture": "Rex yawns and rubs his eyes", "prop": ""}, {"gesture": "Rex stretches and gets out of bed", "prop": ""}]},
                      {"emotion": "calm", "set": "a kitchen", "keys": ["water"], "shots": [{"gesture": "walks to the sink and fills a glass", "prop": ""}, {"gesture": "drinks the glass in one go", "prop": "sparks"}]},
                      {"emotion": "warm", "set": "a hall", "keys": ["WATER"], "shots": [{"gesture": "waves at the camera", "prop": ""}]}]}
    monkeypatch.setattr(autoplan, "ask_model", lambda p: got)
    s = autoplan.stage(bare(), log=lambda *_: None); p = autoplan.check(autoplan.plan(s), s)
    moving = [i for i, x in enumerate(p["shots"]) if "action" in x]
    assert 0 not in moving and all(p["shots"][i]["scene"] != 2 for i in moving) and 1 <= len(moving) <= 3
    a = p["shots"][moving[0]]["action"]
    assert "with his whole body" in a["move"] and a["start"].startswith("He is in the middle of it")
    assert all(q["prop"] == "word" for i in moving for q in p["shots"][i]["props"])
