"""
Expressive narration for the Town's videos (joe, 21 Dec 2026: "so it feels more like he gives more
emotion to what he is saying, not bland"). Chatterbox TTS (MIT, Resemble AI) on the owner's GPU,
with its exaggeration control. Only its built-in voice or voices the owner owns or has consent for.

Run (from this folder, in its own venv):  python server.py   ->  http://127.0.0.1:8004
POST /tts {"text": "...", "exaggeration": 0.6, "cfg_weight": 0.4, "temperature": 0.8, "seed": 7}  -> audio/wav
GET  /health
The model loads on the first request and is freed after 5 idle minutes, so the GPU is free for other jobs.
"""
import io, threading, time
import torch, torchaudio
from fastapi import FastAPI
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


@app.get("/health")
def health():
    return {"ok": True, "loaded": _model is not None, "cuda": torch.cuda.is_available()}


@app.post("/tts")
def tts(a: Ask):
    global _last
    with _lock:
        m = model()
        if a.seed:
            torch.manual_seed(a.seed)
        wav = m.generate(a.text, exaggeration=a.exaggeration, cfg_weight=a.cfg_weight, temperature=a.temperature)
        _last = time.time()
    buf = io.BytesIO()
    torchaudio.save(buf, wav.cpu(), m.sr, format="wav")
    return Response(buf.getvalue(), media_type="audio/wav")


if __name__ == "__main__":
    threading.Thread(target=_reaper, daemon=True).start()
    uvicorn.run(app, host="127.0.0.1", port=8004)
