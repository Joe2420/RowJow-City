# Motion studio

One 20 to 25 second vertical video from a script and a shot plan, all on this PC. It replaces AI-video backgrounds and big character movement (joe, 22 Dec 2026).

**One video per script: Rex and Koda take turns** (joe, 26 Dec 2026: "make it Rex the first video then the second video koda", to spend less time per video; before that every script was made twice). Look which one made the last video and use `--only` with the other. Without `--only` the command still makes both:

    python make.py <repo>/reference/<date>/open-tabs.json --name 8-TABS     # 8-TABS-REX.mp4 and 8-TABS-KODA.mp4 in videos/studio-samples/<date>
    python make.py <the same> --only rex --redo clips                       # one of them again, with some steps run again
    python make.py videos/motion/<name>                                     # one job folder with its own script.json and plan.json

- The script: `"versions": ["rex", "koda"]` and `"music": {"rex": "...", "koda": "..."}`; everything else is shared.
- The plan (`open-tabs.plan.json` next to the script): poses, shots, props and camera moves are shared. `versions.rex` and `versions.koda` hold the character, the face, the sets and the colours, and may change one pose (`"poses": {"t2": {"nudge": [...]}}`) or one shot (`"shots": {"3": {"x": 400}}`). A plan without one of the two stops with a message.
- `--stop voice` needs no plan yet; `--stop clips` is the moment to look at the poses and set each `nudge`.

**From the Town** (24 Dec 2026): in Video and Media pick the look "Rex + Koda studio", give a topic or your own script, and the Town makes one video here, with Rex and Koda taking turns (joe, 26 Dec 2026; `--only rex` or `--only koda`). The free local writer writes the script from a topic; `autoplan.py` writes the shot plan (the local model picks the mood, the key words and a prop from the library per shot; plain rules when it does not answer), so `make.py --auto` needs no hand-made plan. Set `STUDIO_PYTHON` in `.env` to ComfyUI's python.exe to switch it on.

Use ComfyUI's Python (`AI\ComfyUI_windows_portable\python_embeded\python.exe`): it already has torch, transformers, Pillow, SciPy and PyAV.

| Step | Made with | File |
|---|---|---|
| voice | Qwen3-TTS on 8005, up to three sentences in one take (if it is down the run stops; `VOICE_STANDIN=1` lets Chatterbox on 8004 read instead); see below | `voice.py`, `delivery.py`, `prosody.py`, `pronounce.py` |
| poses, sets | Z-Image-Turbo in ComfyUI: the character on a plain backdrop, each set with nobody in it | `pictures.py` |
| cutouts | BiRefNet (MIT), ComfyUI's own background-removal node | `pictures.py` |
| clips | Wan 2.2 5B with the FastWan LoRA (Apache-2.0), 576x832, 33 frames, 4 steps: arms and paws only. A clip whose head moves over 5% or whose colours shift is dropped and the still is used. Poses with `nudge` need no video model: a paw or a book moves as one solid piece | `clips.py` |
| plates | Depth Anything V2 Small (Apache-2.0) and a slow 2.5D camera move | `bake.py` |
| props | Blender EEVEE, `../blender/props.py`, see-through; kept in `videos/motion/props` and reused | `bake.py` |
| music, sound | ACE-Step on 8002, sound effects made in code, music held under the voice, -14 LUFS | `sound.py` |
| edit | Remotion, `../editor/src/motion/Motion.tsx`, image `rowjow-editor:motion` | `film.py` |

`plan.json` times everything by spoken word: `"at": 5` is word 5 of that scene (from 0), `99` is the end of the shot.

## The rhythm

joe on round 9: "Rex having some pauses between phrases feels a bit off". Measured: every gap was digital silence of a fixed length, Rex's words trailed off before it, and he hesitated inside lines twice as often as Koda.

- Up to three neighbouring sentences (16 words) are read in one take, so the voice makes its own rhythm. The voice server cuts text at a full stop followed by a space and puts pure silence there; `whole` in `voice.py` hides the full stop behind an invisible character, so the server needs no change.
- Each take is cut into its sentences in the silence between them and every sentence is scored as before. One take wins for the whole group; a sentence that is bad in it may come from another take.
- A sentence that is still weak after that gets up to ten takes of its own (`solo_*`, numbers from 100); one wins only when it is clearly better. Every chosen piece is listened to alone, so no word of its neighbour is left in it.
- Between sentences the voice's own silence is kept inside limits: 0.14 to 0.24 s, and 0.36 to 0.48 s for a beat (punchline, worried line, new scene). Rex's are 8% shorter and Koda's 16% (`GAPS`, scaled to each one's speaking pace). `"gap"` in a `delivery` entry still sets one by hand. Hesitations inside a line are cut to 0.13 s (0.2 s with a comma).
- No cut is hard: lines keep some of their own air, faded into soft room tone under the whole track. The music no longer jumps up in every short pause.
- `python voice.py --rhythm <job folder> ...` prints the gaps the ear hears (24 dB under the voice) and any digital silence. Run it on an old and a new job to compare.

## The voice

joe chose the sound of round 5 (22 Dec 2026: "the sound of the old voice is better"). So the voice is fixed and only the delivery varies:

- **Small words stay small** (joe on round 8: "the 'that' gets pronounced way more than the ending fact"). `leans_on` measures every word: a take in which a small word (that, the, it, this, so, a ...; `WEAK`) is louder or higher than the idea word loses points. In the winning take a small word that is still within 4 dB of the idea word is turned down by at most 5 dB, never in a line joe approved. The finished track is checked again, also against the scene's main idea; "LEANS on" means it still does.
- Rex: until round 8 his description said "fast and full of swagger" and serious lines "every word weighted", so he hit every word. He now has a calmer description built like Koda's, speaks at Koda's pace since round 10 (`PACE`; 12% slower in round 9) and keeps his own timbre (same voice print).
- One description per character (`VOICES` in `delivery.py`), the scene's mood and at most a few words for the kind of line. Long directions ("low, deep, slow") change the voice itself. So does Praat, which is gone: no pitch shifting at all.
- `voices/koda.json` is the voice print of round 5 and `voices/rex.json` that of Rex's round-3 video (middle pitch and average colour). A take that sounds unlike it loses points. Make one with `prosody.py --print <job folder> voices/<name>.json` (the Qwen server's Python).
- Kinds: hook, fact, worry, tease (mock-whiny, leans on its idea word, falls), list (quick and light), question, advice, plain, punch (or punchline), cta. The kind decides which take wins, the pause before the line and its loudness. `"delivery": [null, "worry", null]` overrules the guess.
- fact: an important fact, said with certainty (joe on round 7's "forty videos ago": "sounds more like a question than an important fact"). The last 400 ms fall at least 3 semitones, and the key word is the highest and loudest word and comes down again before it ends. Name it in `delivery`; it is never guessed. Give the fact its own sentence: after a "..." the voice tends to lift it like a question.
- No line may end going up, except a question: such a take only wins if every take does it. `python test_delivery.py` checks these rules.
- `takes/approved.json` (`{"sentence": take}`) keeps takes joe liked, or that you picked by their pitch curve, when another line of the same video is fixed.
- `{"kind": "plain", "gap": 0.6}` sets the silence before one line. `music_stop_scene` in the plan stops the music in the silence before that scene.
- worry: hushed and sinking at the end, just under half a second of silence before it. Keep the pause between sentences 1 and 2 longer than any pause inside sentence 1, or they sound like one.
- Takes are made in rounds of five: a line stops when its best take scores 3.5 or lower, or after 15 takes (20 for fact, tease and worry). Takes are kept, so a second run only makes what changed.
- A line that stays weak can get `"speak"` in its `delivery` entry: other punctuation of the same words ("Watch the pile... shrink."), used for every second take. `{"koda": "..."}` does it for one character only. The captions keep the narration.
- A line slower than its kind should be is hurried by at most 10%.

## Every word clear

joe on round 10: "getting way better, some small pronouncing errors". `pronounce.py` flags a word when the listener mishears it, is less than 50% sure of it, or when it is swallowed (under 0.085 s a syllable, 0.05 s for a small word).

- Every chosen line is heard twice, in its take and alone; the finished track is heard per scene and as a whole. A misheard word counts in either hearing, an unsure or swallowed one only when both find fault with that word.
- A flagged phrase is said again by itself: new seeds, "a little slower, every word clear", never hurried afterwards, at most 15 takes. The take with the fewest flagged words wins if it still passes the stress, ending, pause and voice checks (`fails`).
- The listener guesses badly said words from their sentence, so a strict one hears every chosen line twice more under soft noise. A word it misses both times is `weak`; such a line gets up to 10 clearer takes. It found all the weak spots of round 10 that were known by ear. Some short words stay weak in every take.
- A line that is only unclear in the finished track is replaced too; of at most three tracks the clearest is kept.
- The stress is measured in the finished track as well: a line whose idea word does not stand out there, or where a small word is the loudest, gets another take.
- `voices/lexicon.json` respells words for the voice only (`all`, `rex`, `koda`; the captions keep the script's spelling). Years need no entry: 2014 is read as "twenty fourteen". Add a word when it keeps coming back in the log.
- `reference/pronunciation-log.jsonl` has one line per video: how many words, how many flagged and which, and what is misheard under the music. The nightly practice (`apps/api`, `pnpm studio:practice`) counts the unclear words too and takes their share times 5 off its score.
- `python voice.py --words <job folder> ...` checks finished videos. The listener is a small model that knows English well: a word it gets right can still sound a little off.
- Koda has Rex's calmer directions since round 11 (no "brisk"); his description and voice print did not change.
- The music sits at least 20 dB under every spoken line, however soft (`UNDER` in `sound.py`), and makes room for the consonants.
- A small word that is as loud as the word it leads to ("of proud") is turned down, at most 5 dB.
- The studio starts no new take while a full-screen game is in front.

## The end of a line

joe on round 18 (25 Dec 2026): Rex's "look at something far away" and both "Screens all day will do that" are "not accurate enough". Every check had passed them. Measured: the last word faded away, 7 to 15 dB under the loudest word. In the statements he liked the last word is usually the loudest one, and 6.5 dB under it at most.

- `shape.py` lays every take over four plain readings of the same words (Kokoro, port 8880), which come with exact word times. The listener's own word times are too rough: it counted part of "far" as "away". Readings are kept in `videos/motion/_readings`. Without Kokoro the run goes on and says that endings were NOT checked.
- `fades`: a last word more than 6.7 dB under the loudest (`FADE`) costs 12 points or more in a take, and gets the line another take when it happens in the finished track. The limit comes from only three bad lines, so watch it. A call to action is exempt.
- The louder idea word took up to 1.3 dB more from the ending; `lift` now holds it back when the line does not end on it.
- A first word that climbs more than 9 semitones (Rex's "Screeeens") loses points.
- A short dry line often fades when it is read alone, and commas or "..." only make it slow. Reading it between its neighbours helped Koda (1 of 16 takes faded, 8 of 14 alone) but not Rex (9 of 15), so make many takes.
- `retake.py` makes many takes of only the lines joe names, ranks them together with the old ones, and writes "candidate 1, 2, 3" for him to hear. `use` puts one in the finished job exactly as heard. Example: `reference/2026-12-25/eyes-retakes.json`. `voices/liked.json` holds what is usual in his liked lines; being far from it does not mean he dislikes a line (tested), so it only orders good takes.

## The opening line

joe on round 11: Rex's habits start is "a bit iffy". Measured: two stops inside the line (0.34 and 0.27 s), "never" was its lowest word, and the end shot up 12 semitones. All other checks had passed it.

- A stop inside the first scene's lines costs 4 points more, and a question that goes up more than 9 semitones loses points.
- joe picked Koda's habits opening over Rex's new one (24 Dec 2026). Not because of the end: Koda rises about 8 semitones there, Rex 5. In both openings joe picked (Rex's breaths, Koda's habits) no line spans more than 12.2 semitones; in the two he passed over they go to 15. Koda also says his first word as loud as the rest; Rex's "Want to" was 9 dB too soft. Koda's line has no gap, Rex's was cut in two. Two picks are few: check this again with the next ones.
- So a question or an opening that spans more than 12 semitones loses points (`CALMEST`), and so does an opening whose first word is more than 6 dB too soft. Questions aim for 4.6 syllables a second (was 5.0; Koda's was 4.62). For both characters.
- A quoted sentence inside a question goes wrong in every take ("Ever said "I can't do this"?": "I" gets lost, "this" is the loudest). End on the idea word: "Ever told yourself "I can't"?"
- In a wordings file the closing quote goes before the full stop (`"I can't do this". Sound familiar?`), or the two sentences are not seen as two.
- One sentence that is half question, half confession made him hesitate. Two sentences did not: "Want to work out more? But you never do." The question rises, "never" is the peak, the end falls.
- `audition.py` reads several wordings of one scene 8 times each and puts the chosen one into a finished job; the other lines stay as they are. Example: `reference/2026-12-24/habits-opening.wordings.json`.
- `ab.py` puts the openings of finished jobs behind each other in one sound file.
- `"breath": false` in a `delivery` entry leaves out the held breath before a main idea.
- `dumbbell` with `"when": {"at": 7}` pumps up and down from the first frame and drops dead on that word: web, spider, thud.
- `reference/choices.jsonl` keeps which character joe picked per script, with the type of script and his words. Look at it before you suggest one.

## Making the ideas pop

`"keys"` in a scene names the idea word of every sentence; `!` marks the scene's main idea: `["forty!", "wasn't", "thumb!"]`. Without it the starred words are used. A list with fewer keys than sentences also works: the last key is the main idea and the other sentences do not pop.

- Every idea word: accent colour (`pop` in the palette), springs in when said, punch-in on the character, a soft tap, a little louder than its line. Props that are already there bump.
- The main idea also: stands alone and bigger, rays and a shock wave behind the character, a deeper hit, a short held breath before it. One per scene, or nothing stands out.
- Hang the matching prop on that word in the plan. `icon` has arrow, infinity, next and ticket; `word` does short text (`drop`: it falls in and bounces). `note`, `pile` (`gone`: flies away to one note), `boulder` and `shatter` (`hit`: lands or breaks), `stopwatch`, `checks` (`stops`) and `sparks` came with Rex. `tabs` (browser tabs: `pops`, and `shuts` or `fly` into a notepad, one word per tab), `notepad` (`opens`) and the `save` icon came with the open tabs; `"cringe": 11` adds an embarrassed little sound.
- Round 10 added `dumbbell`, `shoes` (a pair that lands, or `"under": "boxes"`), `walker` (a phone on legs), `door`, `bubble` (`calm`: turns from angry red to green), `letters`, `three` (breathing rings), `ember`, the `pause` icon and `strike` on a `word`. Any prop time can hang on a word with `"when": {"at": 5}`, any sound with `"sfx": [["thud", 3]]`.
- Round 13 added `speech` (a bubble; `add` slams a word onto its end), `wall` (bricks that become a path), `footprints`, `notify` (a phone and its flood of messages), `numbers` (1 2 3), `scroll` (a to-do roll) and `snip` (scissors cut the list to three). `notepad` takes a `name` for its cover.
- When a version says other words than the script, look at the word numbers in its plan: `versions.koda.shots` moves its cues.
- `"tense": 0.55` on a shot makes it colder and darker (the worried line).
- The voice step lists every idea word with its pitch and loudness against the rest of its line; WEAK means it does not stand out.

## Hands, faces and phones

- Place each `nudge` by eye. The hand finder (`find_paw`, qwen3-vl:4b) was tried on three Rex poses on 26 Dec 2026: right hand, not the face, but 5 to 13% of the picture off, mostly too high, and 10 to 90 s per pose. `think: false` did not stop it from thinking. Koda was not tried.
- A single raised finger can look rude on a phone, and "one finger" often comes out as two. Look at it large; an open hand is safer.
- A thumbs up never goes through the video model (it became a fist): give that pose `nudge`, not `gesture`.
- Look at every gesture clip: after half a second the video model opens crossed arms and closed eyes again. `"clip_frames": 14` keeps only the good start (it then plays back and forth), or use `nudge`.
- `"keep": "all"` on a pose (someone in bed) keeps the whole picture, pillow and blanket too, instead of cutting the character out.
- `"face": {"pose", "box"}` marks the face in one pose; it is found in the others, and props in front move aside or shrink to keep it free. Coins fly around it.
- The picture model likes to put a real logo on the back of a phone, also when told not to. Look at every phone; `extra` adds a sentence to a pose's prompt.

Faster (round 13): draw the pictures of all videos in one go, then run `--stop edit` for one video while the one before it is edited (that part needs no graphics card).

Traps on the 6 GB card:
- `ENOMEM` in the editor means Windows is out of virtual memory (the music server held 50 GB): `CONCURRENCY=4` gets the edit through, as fast as 12.
- Don't choose a take only because the listener flags nothing: the pair with 0 flags for Not Yet failed the voice checks (`fails` in `pronounce.py`). One flag on a take that passes them is better.
- The music server's reserved memory grows with every day it runs (65 GB on 22 Dec 2026). Windows then ran out of virtual memory and the voice server crashed. Restart the model servers when `python` tops the list.
- Wan's normal decode at 704x1024 hung ComfyUI for over 10 minutes. Keep the tiled decode and the small size.
- One graphics-card job at a time: Blender next to a busy ComfyUI is many times slower.
- The similar "Turbo" LoRA for Wan 5B is non-commercial, so it is not used.
- After a change in `sandbox/editor`: `docker build -t rowjow-editor:motion sandbox/editor`.

Measured on 22 Dec 2026 (24 s video, 9 poses, 5 sets, 10 props): voice 137 s, poses 230 s, sets 163 s, cut-outs 17 s, nine gesture clips 1186 s (first settings; now about 60 s a clip plus about 22 s to cut it out), props 125 s, music 42 s, edit 34 s, sound 2 s. The backgrounds run on the processor.
Rex (25 s, 9 poses, 16 new props) took about 22 minutes, half of it his voice.
One video per script on 26 Dec 2026, waiting for the nightly practice not counted: Walk It Off with Rex (16 s) about 65 minutes, of which 53 for the voice (20 takes a line and clearer ones), 7 for pictures and 4 for the rest. Not Yet with Koda (12 s, old pictures but one) about 40 minutes, of which 34 for the voice.
The gestures are the slow part: give `gesture` to one pose per scene to stay near 20 minutes. Look at the clips: the drift check does not see a stray hand.
Look at a new video's poses before the clips are made: `--stop clips`, then set each `nudge` in the plan.
Examples: `reference/2026-12-22/open-tabs.json` (both characters), `koda-fact.json` and `rex-two-minutes.json`, each with its `.plan.json`.

Faster voice (measured 26 Dec 2026 on Walk It Off with Rex, RTX 3050 6 GB). The voice step took 53 minutes mostly because the voice server never gave used memory back: PyTorch kept it, it spilled past the 6 GB into slow system memory (1 GB grew to 4.8 GB), and every call got slower. `qwen_server.py` now empties that memory after each call (`tidy`). The same four calls of five takes went from 865 to 166 seconds, with the same sound byte for byte. **The copy in `C:\Users\joep0\AI\qwen-tts\server.py` needs this change and one restart.**
`VOICE_BATCH` (now 5, a full round) makes a line's missing takes in one call to `/tts_many`. With the memory fix it saves a further 10 to 50% per second of sound against one take at a time (four groups, measured in turns). More than 5 changes nothing: a round is five takes. Peak 5.8 of 6 GB in every setting, so the card is always full; no out-of-memory error. The 80 group takes per setting were as good (test over all lines: z = 0.8, no real difference; expected best score of 20 takes 9.8 against 9.7, lower is better). One take that rambles on (14.5 s instead of 4) holds up its whole batch. `VOICE_BATCH=1` makes takes one at a time as before.

## Safe zones (26 Dec 2026)
After the edit list, `safezones.py` checks every caption against where TikTok and YouTube Shorts draw their own
names, captions and buttons (`SAFE_PLATFORMS=tiktok,youtube,instagram` adds Instagram's stricter ad margins), and
writes `safezones.json` next to the video. It only reports. At the old `CAPTION_Y = 1490` the bigger caption words reached
about 140 px into TikTok's bottom text area, so since 27 Dec 2026 the default is 1330 (joe: higher if it's better for TikTok).
The numbers come from the apps' ad templates and creator guides: none publishes margins for normal posts.

## Real movement (27 Dec 2026)
joe: the character should really move, not only shake. A shot with `"action"` (see `actions.py`) is drawn as one
picture with the character inside the set, already in the moment, and Wan 2.2 5B animates the whole picture: walking,
yawning, stepping out of a door, with the camera moving. The editor shows that clip full frame; captions, props and sounds
stay. 544x960, up to 73 frames (about 3 s) per shot. After a change to `Motion.tsx` the editor image must be rebuilt.
First test: `reference/2026-12-27/walk-it-off-moving.json` (three shots of Walk It Off, captions at 1330).

## Smoother movement (RIFE)
Wan draws 24 frames a second. After all the moving shots are made, `actions.smoothed` lets ComfyUI's models go and draws an in-between frame for each pair with Practical-RIFE v4.26 (MIT), so each shot plays at 48 frames a second. The kit (smooth.py, train_log/ with flownet.pkl, model/) is not in the repository. The code is in `rife-kit/` (MIT); the weights are fetched once with `python rife-kit/get_weights.py` (checked by hash, not in git). `RIFE_KIT` points elsewhere if needed. Without it, shots stay at 24. `SMOOTH_FRAMES=1` turns it off. Shots already made are smoothed on the next run, once (done.json gets `"smooth": 2`).
