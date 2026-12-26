"""
A second expressive narrator for the Town's videos: Qwen3-TTS (Apache-2.0, Alibaba Qwen team) on the
owner's GPU. Unlike Chatterbox it takes a spoken-delivery description ("instruct"), so each line can be
told HOW to be said (joe, 21 Dec 2026: "more emotion to saying what he is saying, not bland").

Run (from this folder, in its own Python 3.12 venv with `pip install qwen-tts`):  python qwen_server.py  ->  http://127.0.0.1:8005
POST /tts {"text": "...", "instruct": "Energetic, hyped, punchy delivery.", "voice": "rex", "seed": 7}  -> audio/wav
     "speaker": a built-in voice (Ryan, Aiden, Vivian, Serena, ...) wins over "voice";
     "voice": rex | koda | vexa picks the character's built-in speaker;
     "speaker": "design" uses the VoiceDesign model, which builds the voice from the instruct text alone.
     exaggeration / cfg_weight / temperature are accepted for the same interface as server.py; temperature is used.
GET  /health     POST /free (frees the graphics card at once)
The model loads on the first request and is freed after 5 idle minutes, so the GPU is free for other jobs.
"""
import io, os, re, threading, time
import numpy as np
import soundfile as sf
import torch
from fastapi import FastAPI
from fastapi.responses import Response
from pydantic import BaseModel, Field
import uvicorn

app = FastAPI()
_models = {}
_last = 0.0
_lock = threading.Lock()

CUSTOM = os.environ.get("QWEN_TTS_CUSTOM", "Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice")
DESIGN = os.environ.get("QWEN_TTS_DESIGN", "Qwen/Qwen3-TTS-12Hz-1.7B-VoiceDesign")
# The Town's characters on built-in speakers (the README's English voices are Ryan and Aiden).
# The Town also names each narrator by its Chatterbox reference voice, so those names map to the same speakers.
CHARACTER_SPEAKERS = {"rex": "Ryan", "koda": "Aiden", "vexa": "Vivian", "am_puck": "Ryan", "am_onyx": "Aiden", "af_nova": "Vivian"}


class Ask(BaseModel):
    text: str = Field(min_length=1, max_length=1200)
    instruct: str = Field("", max_length=600)
    speaker: str = Field("", pattern=r"^[A-Za-z_]{0,32}$")
    voice: str = Field("", pattern=r"^[a-z0-9_]{0,32}$")
    exaggeration: float = Field(0.6, ge=0.0, le=2.0)
    cfg_weight: float = Field(0.4, ge=0.0, le=1.0)
    temperature: float = Field(0.8, ge=0.05, le=2.0)
    seed: int = 0


def model(name):
    if name not in _models:
        # One model on a 6 GB card at a time.
        _models.clear()
        if torch.cuda.is_available():
            torch.cuda.empty_cache()
        from qwen_tts import Qwen3TTSModel
        try:
            import flash_attn  # noqa: F401
            attn = "flash_attention_2"
        except ImportError:
            attn = "sdpa"
        _models[name] = Qwen3TTSModel.from_pretrained(name, device_map="cuda:0" if torch.cuda.is_available() else "cpu", dtype=torch.bfloat16, attn_implementation=attn)
    return _models[name]


def tidy():
    """Gives the memory of a finished call back to the card. PyTorch keeps it otherwise, and calls of ever new lengths then pile up past the 6 GB into
    slow system memory (26 Dec: 1 GB grew to 4.8 GB in 16 batches, and a batch went from 60 to over 200 seconds)."""
    if torch.cuda.is_available():
        torch.cuda.empty_cache()


def _reaper():
    while True:
        time.sleep(30)
        with _lock:
            if _models and time.time() - _last > 300:
                _models.clear()
                if torch.cuda.is_available():
                    torch.cuda.empty_cache()


def sentences(text):
    """Sentences, with very short ones (under 4 words) glued to the next so the voice keeps its flow."""
    raw = [p.strip() for p in re.split(r"(?<=[.!?])\s+", text.strip()) if p.strip()]
    out = []
    for p in raw:
        if out and len(out[-1].split()) < 4:
            out[-1] = out[-1] + " " + p
        else:
            out.append(p)
    return out


def trim(w, sr, floor_db=-42.0, keep=0.04):
    """Cuts leading and trailing silence, keeping a few milliseconds."""
    if len(w) == 0:
        return w
    floor = 10 ** (floor_db / 20) * max(1e-6, float(np.max(np.abs(w))))
    loud = np.where(np.abs(w) > floor)[0]
    if len(loud) == 0:
        return w
    pad = int(sr * keep)
    return w[max(0, loud[0] - pad): min(len(w), loud[-1] + pad)]


@app.post("/free")
def free():
    with _lock:
        _models.clear()
        if torch.cuda.is_available():
            torch.cuda.empty_cache()
    return {"ok": True}


@app.get("/health")
def health():
    return {"ok": True, "loaded": list(_models), "cuda": torch.cuda.is_available()}


@app.get("/voices")
def voices():
    return {"voices": sorted(CHARACTER_SPEAKERS)}


@app.post("/tts")
def tts(a: Ask):
    global _last
    design = a.speaker.lower() == "design"
    named = "" if design else a.speaker
    speaker = CHARACTER_SPEAKERS.get(named) or named or CHARACTER_SPEAKERS.get(a.voice, "Ryan")
    instruct = a.instruct.strip()
    with _lock:
        m = model(DESIGN if design else CUSTOM)
        parts, ends, sr = [], [], 24000
        for k, sent in enumerate(sentences(a.text)):
            if a.seed:
                torch.manual_seed(a.seed + k)
            # "!" lines get a little more push.
            ins = instruct + (" Extra energy on this line!" if sent.endswith("!") and instruct else "")
            kw = dict(text=sent, language="English", do_sample=True, temperature=a.temperature)
            if design:
                wavs, sr = m.generate_voice_design(instruct=ins or "A clear, warm, expressive male narrator.", **kw)
            else:
                wavs, sr = m.generate_custom_voice(speaker=speaker, instruct=ins, **kw)
            w = trim(np.asarray(wavs[0], dtype=np.float32).reshape(-1), sr)
            if parts:
                parts.append(np.zeros(int(sr * (0.32 if ends[-1] in "!?" else 0.2)), dtype=np.float32))
            parts.append(w)
            ends.append(sent[-1])
        wav = np.concatenate(parts)
        _last = time.time()
        tidy()
    buf = io.BytesIO()
    sf.write(buf, wav, sr, format="WAV", subtype="PCM_16")
    return Response(buf.getvalue(), media_type="audio/wav")


class Many(BaseModel):
    items: list[dict] = Field(min_length=1, max_length=16)  # each {"text", "instruct"}
    voice: str = Field("", pattern=r"^[a-z0-9_]{0,32}$")
    temperature: float = Field(0.8, ge=0.05, le=2.0)
    seed: int = 0
    batch: int = Field(4, ge=1, le=16)


@app.post("/tts_many")
def tts_many(a: Many):
    """Several takes in one go (26 Dec: one take at a time left the card mostly waiting; the voice was 53 of a video's 65 minutes).
    Every sentence of every take goes through generate_custom_voice together, `batch` at a time, and each take is put back together
    as /tts does. Answers {"wavs": [base64 WAV, ...]} in the order of items."""
    import base64
    global _last
    speaker = CHARACTER_SPEAKERS.get(a.voice, "Ryan")
    flat = [(i, sent, (it.get("instruct") or "").strip()) for i, it in enumerate(a.items) for sent in sentences(str(it.get("text", ""))[:1200])]
    got, sr = [], 24000
    with _lock:
        m = model(CUSTOM)
        if a.seed:
            torch.manual_seed(a.seed)
        for k in range(0, len(flat), a.batch):
            part = flat[k:k + a.batch]
            ins = [x[2] + (" Extra energy on this line!" if x[1].endswith("!") and x[2] else "") for x in part]
            wavs, sr = m.generate_custom_voice(text=[x[1] for x in part], speaker=[speaker] * len(part), instruct=ins, language=["English"] * len(part), do_sample=True, temperature=a.temperature)
            got += [trim(np.asarray(w, dtype=np.float32).reshape(-1), sr) for w in wavs]
            tidy()
        _last = time.time()
    out = []
    for i in range(len(a.items)):
        parts, last = [], ""
        for (j, sent, _), w in zip(flat, got):
            if j != i: continue
            if parts: parts.append(np.zeros(int(sr * (0.32 if last in "!?" else 0.2)), dtype=np.float32))
            parts.append(w); last = sent[-1]
        buf = io.BytesIO(); sf.write(buf, np.concatenate(parts) if parts else np.zeros(sr // 10, np.float32), sr, format="WAV", subtype="PCM_16"); out.append(base64.b64encode(buf.getvalue()).decode())
    return {"wavs": out}


if __name__ == "__main__":
    threading.Thread(target=_reaper, daemon=True).start()
    uvicorn.run(app, host="127.0.0.1", port=int(os.environ.get("PORT", "8005")))
