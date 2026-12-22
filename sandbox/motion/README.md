# Motion studio

One 20 to 25 second vertical video from a script and a shot plan, all on this PC. It replaces AI-video backgrounds and big character movement (joe, 22 Dec 2026).

    python make.py <repo>/videos/motion/<name>      # the folder holds script.json and plan.json
    python make.py <folder> --redo clips,music      # run finished steps again

Use ComfyUI's Python (`AI\ComfyUI_windows_portable\python_embeded\python.exe`): it already has torch, transformers, Pillow, SciPy and PyAV.

| Step | Made with | File |
|---|---|---|
| voice | Qwen3-TTS on 8005, one sentence at a time (Chatterbox on 8004 if it is down); see below | `voice.py`, `delivery.py`, `prosody.py`, `shape.py` |
| poses, sets | Z-Image-Turbo in ComfyUI: the character on a plain backdrop, each set with nobody in it | `pictures.py` |
| cutouts | BiRefNet (MIT), ComfyUI's own background-removal node | `pictures.py` |
| clips | Wan 2.2 5B with the FastWan LoRA (Apache-2.0), 576x832, 33 frames, 4 steps: arms and paws only. A clip whose head moves over 5% or whose colours shift is dropped and the still is used. Poses with `nudge` need no video model: a paw or a book moves as one solid piece | `clips.py` |
| plates | Depth Anything V2 Small (Apache-2.0) and a slow 2.5D camera move | `bake.py` |
| props | Blender EEVEE, `../blender/props.py`, see-through; kept in `videos/motion/props` and reused | `bake.py` |
| music, sound | ACE-Step on 8002, sound effects made in code, music held under the voice, -14 LUFS | `sound.py` |
| edit | Remotion, `../editor/src/motion/Motion.tsx`, image `rowjow-editor:motion` | `film.py` |

`plan.json` times everything by spoken word: `"at": 5` is word 5 of that scene (from 0), `99` is the end of the shot.

## The voice

joe, 22 Dec 2026: "same frequency and feeling" for advice and questions. So each sentence gets a kind from its place, punctuation and words (`delivery.py`): hook, question, advice, plain, punch or cta. The kind sets the spoken direction, the pitch and speed to aim for, the pause before the line and its loudness. A scene can overrule it: `"delivery": [null, {"kind": "hook", "say": "First bored, then a joyful shout."}, null]`.

- Two takes a sentence, two more if the best one is weak. Best = every word understood, then pitch, speed and ending closest to the aim (librosa's pyin, run in the Qwen server's Python).
- A misheard word now counts even when the number of words is right.
- Praat then moves pitch (2 semitones at most) and length (15% at most) the last bit. It lives apart in `AI\prosody\.venv`: `uv pip install praat-parselmouth numpy`.
- All takes and numbers: `takes/report.json` in the job folder.
- Short, concrete directions about pitch and speed work ("low, deep, slow"); describing a personality does not.
- Write a real question with a question mark: "That maybe is the hook." cannot rise.

## Hands, faces and phones

- A thumbs up never goes through the video model (it became a fist): give that pose `nudge`, not `gesture`.
- `"face": {"pose", "box"}` marks the face in one pose; it is found in the others, and props in front move aside or shrink to keep it free. Coins fly around it.
- The picture model likes to put a real logo on the back of a phone, also when told not to. Look at every phone; `extra` adds a sentence to a pose's prompt.

Traps on the 6 GB card:
- Wan's normal decode at 704x1024 hung ComfyUI for over 10 minutes. Keep the tiled decode and the small size.
- One graphics-card job at a time: Blender next to a busy ComfyUI is many times slower.
- The similar "Turbo" LoRA for Wan 5B is non-commercial, so it is not used.
- After a change in `sandbox/editor`: `docker build -t rowjow-editor:motion sandbox/editor`.

Measured on 22 Dec 2026 (24 s video, 9 poses, 5 sets, 10 props): voice 137 s, poses 230 s, sets 163 s, cut-outs 17 s, nine gesture clips 1186 s (first settings; now about 60 s a clip plus about 22 s to cut it out), props 125 s, music 42 s, edit 34 s, sound 2 s. The backgrounds run on the processor.
The gestures are the slow part: give `gesture` to one pose per scene to stay near 20 minutes. Look at the clips: the drift check does not see a stray hand.
Example: `reference/2026-12-22/koda-voice.json` and `koda-voice.plan.json`.
