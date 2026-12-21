"""
Expressive narration for the Town's videos (joe, 21 Dec 2026: "so it feels more like he gives more
emotion to what he is saying, not bland"). Chatterbox TTS (MIT, Resemble AI) on the owner's GPU,
with its exaggeration control. Only its built-in voice or voices the owner owns or has consent for.

Run (from this folder, in its own venv):  python server.py   ->  http://127.0.0.1:8004
POST /tts {"text": "...", "exaggeration": 0.6, "cfg_weight": 0.4, "temperature": 0.8, "seed": 7}  -> audio/wav
     optional "voice": "rex" speaks in a saved narrator voice (PUT /voices/rex with a WAV, GET /voices lists them)
GET  /health
The model loads on the first request and is freed after 5 idle minutes, so the GPU is free for other jobs.
"""
import io, os, re, threading, time
import torch, torchaudio
from fastapi import FastAPI, Request
from fastapi.responses import Response, JSONResponse
from pydantic import BaseModel, Field
import uvicorn

app = FastAPI()
_model = None
_last = 0.0
_lock = threading.Lock()


class Ask(BaseModel):
    text: str = Field(min_length=1, max_length=1200)
    exaggeration: float = Field(0.6, ge=0.25, le=2.0)
    cfg_weight: float = Field(0.4, ge=0.0, le=1.0)
    temperature: float = Field(0.8, ge=0.05, le=2.0)
    seed: int = 0
    # A narrator voice saved with PUT /voices/<name> (a synthetic reference clip); empty = the built-in voice.
    voice: str = Field("", pattern=r"^[a-z0-9_]{0,32}$")


def model():
    global _model
    if _model is None:
        from chatterbox.tts import ChatterboxTTS
        _model = ChatterboxTTS.from_pretrained(device="cuda" if torch.cuda.is_available() else "cpu")
    return _model


def _reaper():
    global _model
    while True:
        time.sleep(30)
        with _lock:
            if _model is not None and time.time() - _last > 300:
                _model = None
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
    return out or [text.strip()]


def trim(w, sr, floor_db=-42.0, keep=0.04):
    """Cuts leading and trailing silence, keeping 40 ms either side."""
    x = w.squeeze(0)
    frame = int(sr * 0.01)
    if x.numel() < frame * 4:
        return w
    e = x[: (x.numel() // frame) * frame].reshape(-1, frame).pow(2).mean(dim=1).clamp_min(1e-10).log10() * 10
    loud = (e > floor_db).nonzero()
    if loud.numel() == 0:
        return w
    a = max(0, int(loud[0]) * frame - int(sr * keep))
    b = min(x.numel(), (int(loud[-1]) + 1) * frame + int(sr * keep))
    return w[:, a:b]


@app.post("/free")
def free():
    """Frees the graphics card at once (the Town calls this before drawing pictures)."""
    global _model
    with _lock:
        _model = None
        if torch.cuda.is_available():
            torch.cuda.empty_cache()
    return {"ok": True}


VOICES = os.path.join(os.path.dirname(os.path.abspath(__file__)), "voices")


@app.get("/voices")
def voices():
    os.makedirs(VOICES, exist_ok=True)
    return {"voices": sorted(f[:-4] for f in os.listdir(VOICES) if f.endswith(".wav"))}


@app.put("/voices/{name}")
async def put_voice(name: str, request: Request):
    """Saves a reference clip (5-20 s WAV) for a narrator voice. Only synthetic voices or voices
    the owner owns or has consent for: the Town sends clips made by its own Kokoro voices."""
    if not re.fullmatch(r"[a-z0-9_]{1,32}", name):
        return JSONResponse({"error": "bad name"}, status_code=400)
    data = await request.body()
    if len(data) < 1000 or len(data) > 8_000_000 or data[:4] != b"RIFF":
        return JSONResponse({"error": "send a WAV file under 8 MB"}, status_code=400)
    os.makedirs(VOICES, exist_ok=True)
    with open(os.path.join(VOICES, name + ".wav"), "wb") as f:
        f.write(data)
    return {"ok": True}


@app.get("/health")
def health():
    return {"ok": True, "loaded": _model is not None, "cuda": torch.cuda.is_available()}


@app.post("/tts")
def tts(a: Ask):
    global _last
    with _lock:
        m = model()
        parts_end = []
        if a.seed:
            torch.manual_seed(a.seed)
        # One sentence at a time: Chatterbox slurs and invents words on long inputs. Each sentence
        # is trimmed of its own silence and joined with a short breath; "!" lines get a bit more energy.
        parts = []
        for k, sent in enumerate(sentences(a.text)):
            if a.seed:
                torch.manual_seed(a.seed + k)
            ex = min(2.0, a.exaggeration + (0.15 if sent.endswith("!") else 0.0))
            ref = os.path.join(VOICES, a.voice + ".wav") if a.voice else ""
            kw = {"audio_prompt_path": ref} if ref and os.path.exists(ref) else {}
            w = trim(m.generate(sent, exaggeration=ex, cfg_weight=a.cfg_weight, temperature=a.temperature, **kw), m.sr)
            # A take far longer than the words need is a runaway (babble or a stuck sound, more likely at high
            # exaggeration): say it again with another seed, a little calmer, and keep the shorter take.
            limit = 1.5 + 0.65 * len(sent.split())
            if w.shape[1] / m.sr > limit:
                torch.manual_seed((a.seed or 7) + 100 + k)
                w2 = trim(m.generate(sent, exaggeration=max(0.25, ex - 0.3), cfg_weight=a.cfg_weight, temperature=a.temperature, **kw), m.sr)
                if w2.shape[1] < w.shape[1]:
                    w = w2
            if parts:
                gap = 0.32 if parts_end[-1] in "!?" else 0.2
                parts.append(torch.zeros(1, int(m.sr * gap)))
            parts.append(w.cpu())
            parts_end.append(sent[-1])
        wav = torch.cat(parts, dim=1)
        _last = time.time()
    buf = io.BytesIO()
    torchaudio.save(buf, wav.cpu(), m.sr, format="wav")
    return Response(buf.getvalue(), media_type="audio/wav")


if __name__ == "__main__":
    threading.Thread(target=_reaper, daemon=True).start()
    uvicorn.run(app, host="127.0.0.1", port=8004)
