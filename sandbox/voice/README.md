# Expressive voice (Chatterbox) on the owner's PC

Windows, NVIDIA GPU. From this folder:

```
uv venv --python 3.11 .venv
.venv\Scripts\activate
uv pip install torch==2.6.0 torchaudio==2.6.0 --index-url https://download.pytorch.org/whl/cu124
uv pip install chatterbox-tts fastapi uvicorn
python server.py
```

Then set `EXPRESSIVE_VOICE_URL=http://127.0.0.1:8004` in the Town's `.env`. Licence: MIT. Use only the
built-in voice, or a voice the owner owns or has written consent for.
