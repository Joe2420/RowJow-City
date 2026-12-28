# Operations (joe's PC)

## First-time setup

1. Install Node 22 or newer, Git and Docker Desktop (WSL2 backend): `winget install Docker.DockerDesktop`, restart, open Docker Desktop once. Then `corepack enable` to get pnpm.
2. `git clone https://github.com/Joe2420/RowJow-City` into `C:\Users\joe24\Desktop\VsCodium\RowjowCIty`.
3. Copy `.env.example` to `.env` and set two different long random passwords.
4. `pnpm install`
5. `pnpm db:up` (starts Postgres in Docker, localhost only)
6. `pnpm db:migrate`
7. `pnpm owner:create` (asks for username and password; once only)
8. `pnpm dev`, then open http://127.0.0.1:5173 and log in. (The Town API itself is on http://127.0.0.1:4100; `GET /health` returns `{"ok":true}`.) Without WebGL the console opens in its 2D view.

## Everyday

| Task | Command |
| --- | --- |
| Start the Town and keep it running | Open `Start the Town.cmd` in the project folder. It starts Docker, the database and the Town without a window, and starts the Town again when it crashes. Log: `.rowjow/town.log`. `pnpm town` does the same in a window you can see; closing that window stops the Town. |
| Stop it for a game | In the Town: **Settings**, "Stop the Town for now", for 1 to 8 hours or until you start it. `Start the Town.cmd` starts it sooner. Docker keeps running. |
| Stop it (always before an update) | `Stop the Town.cmd` or `pnpm town:stop`. Ending only the Town's own processes is not enough: it would start them again. |
| Start by itself when you sign in to Windows | `pnpm autostart on`, `pnpm autostart status`, `pnpm autostart off`. Run `on` once more after moving the project folder. |
| All checks | `pnpm check` (Postgres must be running; tests use `TEST_DATABASE_URL`) |
| Backup | `pnpm db:backup` → `backups/rowjow-<time>.dump` |
| Automatic backups | Once a day while the Town runs → `backups/rowjow-auto-<time>.dump`, the newest 14 are kept (`BACKUP_EVERY_HOURS`, 0 = off). They are on the same disk: copy one to another disk or the cloud now and then. |
| Test a restore | `pnpm db:restore backups/<file>.dump` → restores into `rowjow_restore_check` and verifies the audit chain. Never overwrites the live database. |
| Emergency stop without the app | `pnpm stop on "reason"`, `pnpm stop status`, `pnpm stop off` |
| Emergency stop in the app | `POST /api/system/stop {"reason": "..."}`; clear with `POST /api/system/stop/clear {"reason": "..."}` |
| Verify audit log | `GET /api/audit/verify` |

Running tests locally: create a database `rowjow_test` and set `TEST_DATABASE_URL` and `TEST_APP_DATABASE_URL` (see `apps/api/test/helpers.ts`). Tests wipe that database; never point them at `rowjow`.

## Agent runtime (Paperclip) and the sandbox

Phase 3 adopted Paperclip under five conditions ([DECISIONS/0003](DECISIONS/0003-paperclip-pilot-result.md)). Until it is set up on your PC, leave `PAPERCLIP_URL` empty: the Town runs without it and the emergency stop still works.

- Every agent run goes through `sandbox/run-in-sandbox.sh` (no network, read-only, no capabilities, memory and process limits).
- Emergency stop, in order of preference: the **Stop** button in the Town (`POST /api/system/stop`), then `pnpm stop` (writes the stop file). The launcher checks the stop file every second, even when the Town API and Paperclip are down, and gives each run 10 seconds to save state.
- Clearing the stop reopens the Paperclip company but never resumes agents. Resume each one on purpose.
- The launcher reads `ROWJOW_STOP_FILE`. Point it at the same file as the API's `STOP_FILE`, so one `pnpm stop` halts both.

## Research & Strategy (Phase 5)

One-time:

1. In `.env`, set `ANTHROPIC_API_KEY` (from https://console.anthropic.com; never paste it in chat). Set a USD 15 monthly limit in the Anthropic Console as well.
2. `pnpm search:up` starts SearXNG on http://127.0.0.1:8888 (localhost only). Keep `SEARXNG_URL=http://127.0.0.1:8888` in `.env`.
3. Restart `pnpm dev` so the API reads the new settings.
4. `pnpm agents:setup` staffs Research & Strategy with a Research Lead, a Researcher and an Auditor and writes their tokens to `.rowjow/agents.json`. Running it again keeps the agents and issues new tokens, also for agents hired in the console (`.rowjow/department-agents.json`).

Each research task:

1. In the console, add a task for Research and Strategy, press "Mark ready", then "Assign" to the Researcher.
2. That's all: `pnpm dev` also runs the agent watcher, so the Researcher starts within a few seconds and the Auditor reviews as soon as the report is in. The agents work at the same time, each on one task; the Chief of Staff prepares a Townhall once nobody else has work left. The `[agents]` lines in the `pnpm dev` window show what they do and what it costs. (With `AGENTS_AUTO=off` in `.env`, run `pnpm agents:run` by hand instead.)
   - If a task cannot be done (for example no usable sources), it is parked as **blocked** with the reason shown in the console. Press "Mark ready" to send it back and assign it again.
   - During an emergency stop, a kill switch or when the monthly cap is reached, the watcher waits and checks again every minute; nothing is parked.
3. Click the task to read the report, the auditor's verdict, the pages read and the cost. If the Auditor accepted it, nothing is needed from you: the next Townhall turns it into next steps and marks it done ("Mark done now" does that by hand). Archiving it before then is fine too; it still goes to the Townhall within a week.
   - Not happy with the answer (in review, accepted, or even completed)? Write what is wrong in "Not happy with this answer?" and press "Send back to redo": the same agent works on it again and reads your notes. Or press "Reject answer" to drop it; a rejected task can later be marked ready again or archived. Only you can do this. Follow-up work the Townhall already made from a completed answer is not undone.

PDFs: the Researcher can now read reports, papers and filings, not only web pages. The built-in reader (pdf.js) gives plain text page by page. For tables and layout, start Docling once with `pnpm docling:up` (about 4.4 GB to download, runs on the CPU, one PDF at a time) and set `DOCLING_URL=http://127.0.0.1:5001` in `.env`; if Docling is down, the built-in reader takes over. PDFs up to 20 MB are read.

Office files: the Researcher also reads Word (.docx), PowerPoint (.pptx) and Excel (.xlsx) links. Headings, lists and tables come through as Markdown, slides come with their speaker notes, and each sheet becomes a table (first 200 rows, 30 columns). Old .doc, .ppt and .xls files are not read. Nothing to install.

Cheaper and cleaner: the plan and the source picking run on the cheap model (`AGENT_MODEL_LIGHT`, Haiku by default, about a fortieth of the price); the report and the review stay on the main model. Pages are read with Mozilla Readability (the Firefox Reader View engine), so the Researcher gets the article itself without menus, cookie banners or sidebars.

Prompt checks: `pnpm eval:research` (uses the API key directly, well under USD 1).

## Video and Media (Phase 7)

One-time, after updating: `pnpm db:migrate`, `pnpm agents:setup` (hires the Media Lead and the Producer), then `pnpm media:up`. That starts the voice service (Kokoro, about 2 GB to download the first time) and builds the small FFmpeg image. Restart `pnpm dev`. Docker Desktop must be running.

Each video:

0. Once: open Video and Media in the town and press **Research what goes viral now**. The Researcher writes a style guide; after the Auditor approves it the Producer follows it.

1. Approve a Townhall proposal sent to Video and Media, or add a task there yourself ("Make a 90-second video explaining the backtesting report"). A task made from a report gets that report as its source. Mark it ready and assign it to the Producer.
2. The task shows each step: writing the script, recording each scene, rendering. Videos are vertical 9:16 shorts for Instagram, YouTube Shorts, TikTok and X unless the task asks for a longer landscape one. A one-minute video takes a few minutes on the CPU.
3. The Auditor checks the script against the report. Then open the task to watch the video, read the script and the post drafts for each platform, and download the MP4 and captions.
4. Nothing is published. If you post it somewhere, that is your own step.

Every video is also saved on your PC in the `videos` folder inside RowjowCIty (`videos/<task id>/v<n>/video.mp4`, with `captions.srt`). That folder is never committed to GitHub.

If a task is blocked with "voice service did not answer", run `pnpm media:up` and send the task back to ready.

### The channel: videos that post themselves (DECISIONS/0033)

Open Video and Media, tab **Channel**. It shows what goes out when, with Watch, Change and Cancel.

One-time setup: connect TikTok at [buffer.com](https://buffer.com) (the free plan is enough), make an API key at `publish.buffer.com/settings/api` that may read and write posts and assets, put it in `.env` as `BUFFER_API_KEY`, and restart the Town. "Check the connection" says whether it works. For YouTube Shorts, connect the YouTube channel in Buffer too and tick it under "Where and when".

`pnpm channel:add <folder>` plans finished videos from a folder with a `posts.json`. Running it again adds nothing twice.

`pnpm channel:swap "<title>" <file.mp4>` puts a newer version of a planned video in its place, with the same words and date. Keep the Town running: it takes the old version back from Buffer first.

### Captions for your own clips (faster-whisper, optional)

For videos you film or voice yourself (narrated Town videos already have word timings from Kokoro):

- One-time: `pnpm whisper:up` starts speech-to-text on your PC (faster-whisper on the CPU, port 127.0.0.1:8001). The first clip downloads the model, about 500 MB.
- `pnpm media:captions videos/my-clip.mp4` (add `en` or `de` to fix the language) writes `my-clip.srt` next to the clip, ready to upload with it to YouTube, TikTok or Instagram, and `my-clip.words.json` with each word's timing in milliseconds for word-by-word captions.
- It runs on the CPU, so expect roughly real time for the small model. One clip at a time; the model leaves memory a minute after the last clip. `docker compose stop whisper` stops it. No model credits.

### A video from your own script (free, no model call)

In the console, open **Video and Media** and use **Video from your own script**. Write one block per scene, with a blank line between blocks. The first line is the text on screen and the next lines are what the voice says (at least 20 characters). A line like `footage: city at night, sad man` picks the clips for each part of the scene in turn; without one, each part is searched from the words said then, with money words turned into things a camera can film (risk becomes dice, losses a stressed man), and Pixabay clips are ranked by how well their tags fit. Put `*stars*` around words to make them big on screen; numbers and strong words (never, stop, lose, money...) are made big anyway. Pick a voice and a music mood, then **Make the video**. The Town makes a finished Video and Media task and renders it at once, exactly as for the Producer: Pixabay footage, beat cuts, captions, the quality score and the voice-only copy. Every video now has bold captions (Montserrat Black and Anton, SIL Open Font License, shipped in apps/api/assets/fonts) that pop in, each scene's heading as a title, a slow push, pull or drift on every shot, a white flash and whoosh into each scene, a small shake and pop on strong words, and a hit on the first frame. It takes a few minutes on the PC. No model call, nothing posted, and no Townhall item, since there is no report to discuss. The video then shows on that task, and its results can be typed into the Video Lab like any other video.

### Pictures and music (free, on Kaggle)

Videos get a picture behind every scene and background music, made with free open models on Kaggle's free GPU (your GTX 960 is too small for them). Nothing heavy runs on your PC: it only copies the files in and runs FFmpeg as before. You need a free [Kaggle](https://www.kaggle.com) account; GPU sessions are about 30 hours a week.

One-time, after updating: `pnpm db:migrate` (adds 0016_media_look), then restart `pnpm dev`. No new install.

**Music library (once).** On Kaggle, create a notebook from `sandbox/media/kaggle/rowjow-music.ipynb` (File → Import Notebook), turn on a GPU and Internet, and Run All. Download `rowjow-music.zip` from Output and unzip it into `videos/music/`. Listen and delete any track you don't like. A track's file name starts with its mood (`calm_01.wav`, `tense_06.wav`...). The Producer picks a mood for each video, and the Town picks the same track from that mood every time it renders that video. If a mood has no track, the video has no music. Music: ACE-Step 1.5, MIT.

**Pictures (per video).** The Producer now also writes a picture description for each scene (same model call as the script, no extra cost). On the finished task, under **Pictures and music**:

1. **Download the picture prompts** (`rowjow-pictures-<id>.json`).
2. On Kaggle, import `sandbox/media/kaggle/rowjow-pictures.ipynb`, turn on a GPU and Internet, add the JSON as an input (Add Input → Upload), and Run All. Several JSON files can go in one run.
3. Download `rowjow-pictures.zip` from Output and unzip it into `videos/pictures/`. Each video's pictures then sit in `videos/pictures/<task id>/scene_1.png`, `scene_2.png`... You can also put your own PNG or JPG there under those names.
4. Press **Render again with pictures and music**. The Town voices and renders the same script as a new version, using the pictures and music it finds. No model call. The new version plays right there.

Every render, with or without music, is levelled to about -14 LUFS, the loudness TikTok, YouTube and Instagram play at. Music fades in and out and drops under the voice while someone speaks. Pictures are slightly darkened so the text stays readable, and drift slowly. Files that are not real pictures or audio (checked by their bytes, not their names) are ignored. Pictures: FLUX.2 [klein] 4B, Apache-2.0 (the 9B models are non-commercial and are not used).

**Beats.** The music notebook also finds each track's beats with librosa (ISC) and writes them into the `.json` beside the track. Keep the two together: the Town then makes each scene end on a beat, so the cuts land with the music. A track without its `.json` still plays, with even pauses.

**Charts.** When the source report has real figures (2 to 8 comparable numbers), the Producer can turn up to two scenes into an animated bar or line chart in place of bullet points. Manim (Community Edition, MIT) draws them in its own container with no network, from the numbers only: the drawing code is the Town's fixed template. After updating, run `pnpm media:up` once more. It pulls the Manim image (about 530 MB, pinned by digest). Each chart takes well under a minute on the CPU. If Manim isn't there or fails, the video still renders, with the scene's points instead of the chart, and the task log says so.

The two notebooks have not been run on Kaggle by the Town yet. If one fails, send the error and it gets fixed.

## Finance and Operations (Phase 7)

One-time, after updating: `pnpm agents:setup` (hires the Finance Lead and the Finance Analyst), then restart `pnpm dev`. No migration.

Open Finance and Operations in the town and press **Write this month's finance report**. The Finance Analyst explains the month in plain words: money per department (actual and forecast kept apart), model spend against the USD cap and its pace, the costliest tasks, and paper results (never income). The Auditor checks the numbers against the Town's own figures, which are added at the end of the report. Nothing is booked, spent or moved.

## Trading OS paper desk (Phase 7)

One-time, after updating: `pnpm db:migrate`, `pnpm agents:setup` (hires the Desk Lead and the Paper Trader), then restart `pnpm dev`.

1. Open Trading OS in the town and press **Ask the desk for paper trades**. The Paper Trader reads the Lab's latest playbook and the live prices, and proposes up to 3 paper trades. The Town opens only the ones that pass its rules (see DECISIONS/0007).
2. The Auditor reviews the hand-in. The trades are already open on paper.
3. The Town closes each trade by itself, at the stop, at the target or after 48 hours. The panel shows open trades with their live result, closed trades, the totals, and whether the Lab's playbook would have helped the bot. **Close** ends a paper trade at the live price.

Nothing is sent to a broker, and results are paper (never income). If the Lab has no playbook yet, the desk hands in "nothing to test". `PAPER=off` in `.env` turns the desk off.

### Trading Lab breakdowns (DuckDB)

`pnpm lab explore` reads the trades the Lab has stored (run `pnpm lab run` first) and shows results by hour and weekday (Luxembourg time), long or short, timeframe, session, account, bot or manual, and how long trades were held, plus each setup's worst drawdown and longest losing run. Groups under 20 trades are marked "few": don't act on them yet. It also saves `.rowjow/lab/trades.parquet`, which opens in DuckDB, Python or Excel Power Query.

`pnpm lab sql "SELECT setup, count(*), avg(r) FROM trades GROUP BY 1 ORDER BY 3 DESC"` answers your own question over the same `trades` table (columns: id, asset, direction, opened_at, closed_at, pnl, r, outcome, setup, indicators, timeframe, session, account, source, hour_local, weekday_local, hold_minutes). It can only read: no files, no network, nothing is written back. No model calls.

## Software and Engineering (Phase 7)

One-time: run `pnpm agents:setup` again (it hires the Engineering Lead and the Engineer), then restart `pnpm dev`. Docker Desktop must be running: the Engineer's checks run in containers. The first task downloads the `node:24-bookworm-slim` image and the packages once (a minute or two); later tasks reuse them.

Each engineering task:

1. Add a task for Software and Engineering (or approve a Townhall proposal sent there), press "Mark ready", then "Assign" to the Engineer. Keep it small and concrete, for example "Show the task count on the Townhall label".
2. The Engineer starts on its own. The `[agents]` lines show the files it reads and each check (typecheck and tests) passing or failing. Its copy of the code lives in `.rowjow/work/<task id>`, never in your own checkout.
3. The Auditor reviews the patch. Open the task to read the summary, the checks and the full patch. Files marked "changes the Town's own controls" deserve a careful look.
   - The Town scans every change itself, for free, on the lines it adds, before the Auditor reads it:
     - **Secretlint** finds keys and tokens. They block the hand-in, are hidden in the report, and block the push.
     - **Semgrep** (in a container with no network) checks the Town's own rules in `sandbox/semgrep/town-rules.yml`: shell commands built from variables, `eval`, TLS checks turned off, SQL built from values, touching the audit log, raw HTML, weak hashes, guessable tokens. "Error" findings block like a failed check and block the push; warnings are listed for the Auditor and you. Once: `pnpm scan:up` downloads the image (it also downloads on first use).
     - **Biome** lints the changed lines with the Town's own settings (`apps/api/biome-town.json`; a `biome.json` the Engineer writes is ignored). Errors go back to the Engineer to fix; warnings are listed.
     - **Page check** (`web:pages`, when the change touches the console in `apps/web`): the Town builds the console and opens the login page, the console and the town in a real browser (Chromium, through Playwright) with a stand-in Town API. JavaScript errors, files that fail to load and new serious accessibility problems (axe-core) fail the check and go back to the Engineer. Problems the app already had are listed in `sandbox/pages/axe-baseline.json`. The script and that list are the Town's own copies, so the Engineer can't loosen them. One-time: `pnpm pages:up` downloads the browser image (about 2 GB). `SANDBOX_PAGES_IMAGE=` (empty) in `.env` turns the check off.
     - **OSV.dev** (the free vulnerability database behind OSV-Scanner) checks every package version the change adds to `pnpm-lock.yaml`. Only package names and versions are sent, never code. Critical and high advisories block the hand-in and the push; lower ones are listed with links. Set `OSV_URL=` (empty) in `.env` to turn it off.
     - The Engineer gets these findings back and fixes them before handing in, within its usual 2 fix rounds.
4. If you like it, press **Push branch to GitHub**. That creates the `agent/...` branch on GitHub and gives you a link to open a pull request. Nothing is merged until you merge it yourself.

## Townhall (Phase 6)

One-time: run `pnpm agents:setup` again after updating. It hires the Chief of Staff and gives the Auditor the right to record dissent at the Townhall. It keeps the other agents and issues new keys; restart `pnpm dev` afterwards.

Each Townhall:

1. In the console (or by clicking the Townhall in the town), press **Call a Townhall**. The agenda is built from what happened since the last one: money spent, each department's work, and every approved report not discussed yet.
2. The Chief of Staff writes proposals within a minute or so, then the Auditor reviews them. Both run on their own, like research tasks, and show in the `[agents]` lines. A Townhall costs a few cents.
3. Read each proposal and any dissent, then **Approve**, **Reject** or **Later**. An approved "Do" proposal becomes a task in that department and its agent starts on it. A "Decide" proposal, or one that needs an approval gate, becomes a proposed task you move on yourself.
4. Press **Close the meeting**. The minutes stay under "Past Townhalls".


## Seeing what each agent run cost (Langfuse, optional)

Off by default, because it needs about 4 GB of RAM while it runs. Turn it on when you want to look at runs, and off again afterwards.

- `pnpm langfuse:up`, then restart `pnpm dev`. The first start downloads a few GB and takes a few minutes. Open http://127.0.0.1:3300 and sign in with the login in `.rowjow/langfuse/compose.env` (made for you on the first start; keep it private).
- Every model call then shows up under its task: the step (plan, pick sources, write report, review...), the model, tokens, cost in USD, time taken, the prompt and the answer. Calls the light model declined are marked. Sessions group a task's calls, so you can see which step eats the money.
- `pnpm langfuse:down`, then restart `pnpm dev`, stops it. The data is kept for next time.
- If Langfuse is down while the Town is set to send, calls go on as normal and the traces are dropped. The Town's own cost records (Money page, budgets) never depend on Langfuse.
