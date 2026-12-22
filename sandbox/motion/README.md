# Motion studio

One 20 to 25 second vertical video from a script and a shot plan, all on this PC. It replaces AI-video backgrounds and big character movement (joe, 22 Dec 2026).

    python make.py <repo>/videos/motion/<name>      # the folder holds script.json and plan.json
    python make.py <folder> --redo clips,music      # run finished steps again

Use ComfyUI's Python (`AI\ComfyUI_windows_portable\python_embeded\python.exe`): it already has torch, transformers, Pillow, SciPy and PyAV.

| Step | Made with | File |
|---|---|---|
| voice | Qwen3-TTS on 8005, word times from faster-whisper on 8001; pace raised by 12% at most to hit 24 s | `voice.py` |
| poses, sets | Z-Image-Turbo in ComfyUI: the character on a plain backdrop, each set with nobody in it | `pictures.py` |
| cutouts | BiRefNet (MIT), ComfyUI's own background-removal node | `pictures.py` |
| clips | Wan 2.2 5B with the FastWan LoRA (Apache-2.0), 576x832, 33 frames, 4 steps: arms and paws only. A clip whose head moves over 5% or whose colours shift is dropped and the still is used | `clips.py` |
| plates | Depth Anything V2 Small (Apache-2.0) and a slow 2.5D camera move | `bake.py` |
| props | Blender EEVEE, `../blender/props.py`, see-through; kept in `videos/motion/props` and reused | `bake.py` |
| music, sound | ACE-Step on 8002, sound effects made in code, music held under the voice, -14 LUFS | `sound.py` |
| edit | Remotion, `../editor/src/motion/Motion.tsx`, image `rowjow-editor:motion` | `film.py` |

`plan.json` times everything by spoken word: `"at": 5` is word 5 of that scene (from 0), `99` is the end of the shot.

Traps on the 6 GB card:
- Wan's normal decode at 704x1024 hung ComfyUI for over 10 minutes. Keep the tiled decode and the small size.
- One graphics-card job at a time: Blender next to a busy ComfyUI is many times slower.
- The similar "Turbo" LoRA for Wan 5B is non-commercial, so it is not used.
- After a change in `sandbox/editor`: `docker build -t rowjow-editor:motion sandbox/editor`.
