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

# Second expressive voice (Qwen3-TTS) on the owner's PC

`qwen_server.py`, port 8005, Apache-2.0. It takes a spoken-delivery note (`instruct`) with each line. In its own Python 3.12 venv:

```
uv pip install torch==2.6.0 torchaudio==2.6.0 --index-url https://download.pytorch.org/whl/cu124
uv pip install qwen-tts fastapi uvicorn soundfile
```

Download `Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice` (4.5 GB), point `QWEN_TTS_CUSTOM` at the folder, run
`python qwen_server.py`, and set `EXPRESSIVE_VOICE_URL=http://127.0.0.1:8005`. Set it back to port 8004 for Chatterbox.

Bake-off on an RTX 3050 6 GB, 21 Dec 2026 (`apps/api/evals/voice.eval.ts`, 6 lines each): word error 1.7% (only
contractions) at 9.5 s a line for Qwen3-TTS; 0.8% at 6.4 s a line for Chatterbox.
