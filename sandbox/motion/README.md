# Motion studio

One 20 to 25 second vertical video from a script and a shot plan, all on this PC. It replaces AI-video backgrounds and big character movement (joe, 22 Dec 2026).

    python make.py <repo>/videos/motion/<name>      # the folder holds script.json and plan.json
    python make.py <folder> --redo clips,music      # run finished steps again

Use ComfyUI's Python (`AI\ComfyUI_windows_portable\python_embeded\python.exe`): it already has torch, transformers, Pillow, SciPy and PyAV.

| Step | Made with | File |
|---|---|---|
| voice | Qwen3-TTS on 8005, one sentence at a time (Chatterbox on 8004 if it is down); see below | `voice.py`, `delivery.py`, `prosody.py` |
| poses, sets | Z-Image-Turbo in ComfyUI: the character on a plain backdrop, each set with nobody in it | `pictures.py` |
| cutouts | BiRefNet (MIT), ComfyUI's own background-removal node | `pictures.py` |
| clips | Wan 2.2 5B with the FastWan LoRA (Apache-2.0), 576x832, 33 frames, 4 steps: arms and paws only. A clip whose head moves over 5% or whose colours shift is dropped and the still is used. Poses with `nudge` need no video model: a paw or a book moves as one solid piece | `clips.py` |
| plates | Depth Anything V2 Small (Apache-2.0) and a slow 2.5D camera move | `bake.py` |
| props | Blender EEVEE, `../blender/props.py`, see-through; kept in `videos/motion/props` and reused | `bake.py` |
| music, sound | ACE-Step on 8002, sound effects made in code, music held under the voice, -14 LUFS | `sound.py` |
| edit | Remotion, `../editor/src/motion/Motion.tsx`, image `rowjow-editor:motion` | `film.py` |

`plan.json` times everything by spoken word: `"at": 5` is word 5 of that scene (from 0), `99` is the end of the shot.

## The voice

joe chose the sound of round 5 (22 Dec 2026: "the sound of the old voice is better"). So the voice is fixed and only the delivery varies:

- One description per character (`VOICES` in `delivery.py`), the scene's mood and at most a few words for the kind of line. Long directions ("low, deep, slow") change the voice itself. So does Praat, which is gone: no pitch shifting at all.
- `voices/koda.json` is the voice print of round 5 and `voices/rex.json` that of Rex's round-3 video (middle pitch and average colour). A take that sounds unlike it loses points. Make one with `prosody.py --print <job folder> voices/<name>.json` (the Qwen server's Python).
- Kinds: hook, fact, worry, question, advice, plain, punch, cta. The kind decides which take wins, the pause before the line and its loudness. `"delivery": [null, "worry", null]` overrules the guess.
- fact: an important fact, said with certainty (joe on round 7's "forty videos ago": "sounds more like a question than an important fact"). The last 400 ms fall at least 3 semitones, and the key word is the highest and loudest word and comes down again before it ends. Name it in `delivery`; it is never guessed. Give the fact its own sentence: after a "..." the voice tends to lift it like a question.
- No line may end going up, except a question: such a take only wins if every take does it. `python test_delivery.py` checks these rules.
- `takes/approved.json` (`{"sentence": take}`) keeps takes joe liked, or that you picked by their pitch curve, when another line of the same video is fixed.
- `{"kind": "plain", "gap": 0.6}` sets the silence before one line. `music_stop_scene` in the plan stops the music in the silence before that scene.
- worry: hushed and sinking at the end, just under half a second of silence before it. Keep the pause between sentences 1 and 2 longer than any pause inside sentence 1, or they sound like one.
- 6 takes a sentence (12 for worry and fact), more if the best is weak; takes are kept, so a second run only makes what changed.
- A line slower than its kind should be is hurried by at most 10%.

## Making the ideas pop

`"keys"` in a scene names the idea word of every sentence; `!` marks the scene's main idea: `["forty!", "wasn't", "thumb!"]`. Without it the starred words are used.

- Every idea word: accent colour (`pop` in the palette), springs in when said, punch-in on the character, a soft tap, a little louder than its line. Props that are already there bump.
- The main idea also: stands alone and bigger, rays and a shock wave behind the character, a deeper hit, a short held breath before it. One per scene, or nothing stands out.
- Hang the matching prop on that word in the plan. `icon` has arrow, infinity, next and ticket; `word` does short text (`drop`: it falls in and bounces). `note`, `pile` (`gone`: flies away to one note), `boulder` and `shatter` (`hit`: lands or breaks), `stopwatch`, `checks` (`stops`) and `sparks` came with Rex.
- `"tense": 0.55` on a shot makes it colder and darker (the worried line).
- The voice step lists every idea word with its pitch and loudness against the rest of its line; WEAK means it does not stand out.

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
Rex (25 s, 9 poses, 16 new props) took about 22 minutes, half of it his voice.
The gestures are the slow part: give `gesture` to one pose per scene to stay near 20 minutes. Look at the clips: the drift check does not see a stray hand.
Look at a new video's poses before the clips are made: `--stop clips`, then set each `nudge` in the plan.
Examples: `reference/2026-12-22/koda-fact.json` and `rex-two-minutes.json`, each with its `.plan.json`.
