import base64, json
import voice


def test_say_many_sends_every_take_in_one_call(monkeypatch):
    sent = []
    def fake(url, body=None, **k):
        sent.append((url, body)); return json.dumps({"wavs": [base64.b64encode(f"w{i}".encode()).decode() for i in range(len(body["items"]))]}).encode()
    monkeypatch.setattr(voice, "http", fake); monkeypatch.setattr(voice, "wait_for_player", lambda: None); monkeypatch.setattr(voice, "BATCH", 4)
    row = [{"text": "Try this *instead*.", "kind": "advice", "speak": "Try this, instead."}]
    got = voice.say_many(row, ["calm", "warm"], [0, 1, 2], "rex", 10)
    assert got == [b"w0", b"w1", b"w2"] and len(sent) == 1 and sent[0][0].endswith("/tts_many")
    items = sent[0][1]["items"]
    assert [i["instruct"] for i in items] == ["calm", "warm", "calm"]  # the same directions say() gives takes 0, 1, 2
    assert "instead" in items[0]["text"] and items[1]["text"] != items[0]["text"]  # odd takes read the "speak" version


def test_say_many_falls_back_when_the_server_is_old(monkeypatch):
    def fake(url, body=None, **k): raise OSError("404")
    monkeypatch.setattr(voice, "http", fake); monkeypatch.setattr(voice, "wait_for_player", lambda: None)
    assert voice.say_many([{"text": "Hi.", "kind": "plain"}], ["calm"], [0, 1], "koda", 1) is None
