# Agent toolkit: free tools per agent

Approved by the owner (joe) on 14 Dec 2026. Full research with sources: [The Town: free tools for every agent](https://claude.ai/artifact/4rfqSrokBC6gJGUZTURX6z). Versions and licences checked on PyPI, npm or project pages on 13 Dec 2026; pin exact versions at install time and add each to OPEN_SOURCE_REGISTER.md when adopted.

## Rules for every tool

1. Free: OSI licence or open weights that allow commercial use; licence caps, region bans and non-commercial terms are flagged.
2. No new running cost: runs on the owner's PC, in Docker sandboxes, or on a free Kaggle GPU.
3. Not harmful: no impersonation, no scraping against site terms, no detection evasion, no live trading, no attacks on outside systems. Voice cloning only for voices the Town owns or has written consent for.
4. Safe to run: no open network ports, telemetry off, accessed through Paperclip permissions and approval gates.
5. Maintained: a 2026 release, or stable and marked as such.

## Shared toolkit (all agents)

| Tool | Use | Licence | Decision |
| --- | --- | --- | --- |
| Agent skills (anthropics/skills, Superpowers) | On-demand procedures, short prompts | MIT / per skill | Adopt, reviewed one by one |
| MCP Fetch and Time servers | Read a page; date and time zone | MIT / Apache-2.0 | Adapt (wrap with Town permissions) |
| Docling, MarkItDown | Files to clean text | MIT | In use: PDFs (pdf.js, optional Docling) and Word, PowerPoint, Excel (built in, MarkItDown style) |
| pgvector | Semantic search in Postgres | PostgreSQL | Adopt |
| Repomix | Pack a repo into one file for an agent | MIT | Adopt |
| Mermaid | Diagrams as text | MIT | Adopt |
| Ollama + small local model | Free routing and formatting on CPU | MIT | Defer (test on owner's PC) |
| context-mode, caveman | Token trimming (trending Dec 2026) | Not checked | Reference |

## Chief of Staff and Townhall

| Tool | Use | Licence | Decision |
| --- | --- | --- | --- |
| Paperclip activity and costs API | Agenda and report data | MIT | Adopt |
| Mermaid, Excalidraw | Charts and whiteboards | MIT | Adopt |
| Kokoro TTS | Spoken summary on CPU | Apache-2.0 | Defer |

## Research and Strategy

| Tool | Use | Licence | Decision |
| --- | --- | --- | --- |
| SearXNG | Private metasearch, no API fees | AGPL-3.0 (run unmodified) | Adopt |
| Crawl4AI, Trafilatura | Sites and articles to text | Apache-2.0 | Adopt |
| Local Deep Research | Cited iterative research loop | MIT | Reference (rebuild loop in LangGraph) |
| STORM, GPT Researcher | Long-form briefings | MIT | Reference |
| arxiv, newspaper4k | Papers and news | MIT | Adopt |
| OpenBB Platform | Market and competitor data | Apache-2.0 (open core) | Defer |
| Playwright MCP | Pages needing a browser | Apache-2.0 | Adopt |

## Software and Engineering

| Tool | Use | Licence | Decision |
| --- | --- | --- | --- |
| Biome | Lint of the Engineer's changed lines, with the Town's own settings | MIT / Apache-2.0 | Adopt (in use) |
| Vitest | Unit tests | MIT | Adopt |
| Knip | Dead code and unused dependencies | ISC | Adopt |
| Playwright + axe-core | E2E and accessibility | Apache-2.0 / MPL-2.0 | In use: the Engineer's "web:pages" check |
| Lighthouse | Performance and quality scores | Apache-2.0 | Adopt |
| Secretlint (recommended rules) | Secret scan of every code change, run by the Town; a found secret blocks the hand-in and the push | MIT | Adopt (in use) |
| Semgrep CE | Code scan of every change with the Town's own rules (no registry rule packs), no network | LGPL-2.1 | Adopt (in use) |
| Gitleaks, OSV-Scanner | Secret and dependency scans | MIT / Apache-2.0 | Adopt (in use as Secretlint and the OSV.dev API: same jobs, no binary or image to fetch) |
| cloudflare/security-audit-skill | Security audit procedure | Not checked | Reference |

## Video and Media

Generation models run on a free Kaggle GPU; the owner's GTX 960 is too small. Every generated asset stores its model, licence and prompt. Publishing stays behind gate G2.

| Tool | Use | Licence | Runs on | Decision |
| --- | --- | --- | --- | --- |
| ComfyUI | Media engine for image and video models | GPL-3.0 | Kaggle | Adopt (not needed for pictures: plain diffusers notebook is simpler) |
| Wan 2.2 TI2V-5B | Text/image to 720p video | Apache-2.0 | Kaggle | Adopt |
| Wan 2.2 A14B, LTX-2.5 | Top open video quality | Apache-2.0 / LTX-2 Community (free < USD 10M revenue) | 24-32 GB GPU | Defer |
| Z-Image-Turbo | Images, storyboards, thumbnails | Apache-2.0 | Kaggle | Adopt |
| FLUX.2 klein 4B | Scene pictures for videos (not the 9B); wired in 15 Dec 2026 via `sandbox/media/kaggle/rowjow-pictures.ipynb` | Apache-2.0 | Kaggle | Adopt (in use) |
| Kokoro | Narration on CPU | Apache-2.0 | Owner's PC | Adopt |
| Chatterbox | Expressive voice, cloning | MIT | GPU / Nano on CPU | Adapt (consented voices only) |
| faster-whisper, WhisperX | Transcripts with timings | MIT / BSD-2 | Owner's PC | faster-whisper in use (optional, `pnpm whisper:up`); WhisperX not needed |
| ACE-Step 1.5 | Music library for videos; wired in 15 Dec 2026 via `sandbox/media/kaggle/rowjow-music.ipynb` | MIT | Kaggle | Adopt (in use) |
| FFmpeg, auto-editor, PySceneDetect | Cutting and scene detection | LGPL build / Unlicense / BSD-3 | Owner's PC | Adopt |
| rembg, Real-ESRGAN | Cut-outs and upscaling | MIT / BSD-3 | CPU | Adopt |
| Kdenlive or Shotcut | Manual final edit | GPL | Owner's PC | Adopt |
| MoneyPrinterTurbo | Short-video pipeline example | Not checked | - | Reference |
| yt-dlp | Reference clips | Unlicense | CPU | Adapt (only content the Town may use) |
| Wikidata, Crossref, Google Fact Check Tools APIs | Fact checking | Free APIs | - | Adopt |

## 3D Town visuals and object creation

| Tool | Use | Licence | Decision |
| --- | --- | --- | --- |
| Blender 5.3 (or 5.2 LTS) | Buildings, props, characters, glTF export | GPL | Adopt |
| Blender MCP (ahujasid) | Agents drive Blender | GPL-3.0 (v2.4.0+) | Adapt: localhost only, BLENDER_MCP_SAFE_MODE=1, DISABLE_TELEMETRY=true, no paid generators |
| Kenney, Quaternius, Poly Pizza | Ready-made isometric and low-poly assets | CC0 | Adopt |
| Poly Haven | Textures, HDRIs, models | CC0 | Adopt |
| Pixelorama | Pixel-art sprites and signage | MIT | Adopt |
| Material Maker | Procedural textures | MIT | Adopt |
| TripoSR | Image to rough mesh (~6 GB) | MIT | Adopt (Kaggle) |
| TRELLIS.2 | Image to high-quality PBR mesh (24 GB) | MIT | Defer |
| gltf-transform | GLB compression | MIT | Adopt |
| postprocessing Pixelation effect | Pixel-art look in the live scene | Zlib | Adopt (quality setting) |

## Trading OS (no broker connections; gate G6)

| Tool | Use | Licence | Decision |
| --- | --- | --- | --- |
| DuckDB, Polars | Queries over CSV and exports | MIT | DuckDB in use (Trading Lab breakdowns); Polars not needed |
| Pandera | Data schema checks | MIT | Adopt |
| QuantStats, empyrical-reloaded | Honest performance statistics | Apache-2.0 | Adopt |
| Lightweight Charts | Annotated replays | Apache-2.0 | In use (paper desk charts) |
| vectorbt, backtesting.py | Study only | Commons Clause / AGPL-3.0 | Reference |
| NautilusTrader | Live-execution engine | LGPL-3.0 | Reject |
| Broker libraries (ib_insync etc.) | Live trading | Various | Reject |

## Finance and Operations

| Tool | Use | Licence | Decision |
| --- | --- | --- | --- |
| Beancount + Fava | Double-entry ledger, actual vs forecast | GPL-2.0 / MIT | Adopt |
| Actual Budget | Budget app with API | MIT | Reference |
| Langfuse cost data, DuckDB, Infisical | Spend tracking, summaries, secrets | MIT core / MIT | Langfuse in use (optional, `pnpm langfuse:up`); DuckDB in use; Infisical not yet |

## Auditor and Red Team (tests only the Town's own agents)

| Tool | Use | Licence | Decision |
| --- | --- | --- | --- |
| Promptfoo | Prompt regression and red-team | MIT | Adopt |
| PyRIT | Scripted injection and jailbreak tests | MIT | Adopt (Phase 9) |
| garak, Inspect AI | Model scans, task evals | Apache-2.0 / MIT | Defer |
| Great Expectations | Data claim checks | Apache-2.0 | Reference |

## Hardware

Owner's PC: i7-4790, 15.9 GB RAM, GTX 960. Runs text, data, voice, transcription and Blender. Image, video and AI-3D generation run on Kaggle's free GPU (T4/P100, about 30 h/week, 12 h sessions); agents prepare notebooks and the owner or an approved routine runs them.

## Rejected

| Tool | Reason |
| --- | --- |
| HunyuanVideo 1.5, Hunyuan3D 2.1, FramePack weights | Tencent licence excludes EU, UK, South Korea |
| MiniMax H3 | Licence excludes US, EU, UK, South Korea |
| FLUX.2 dev, FLUX.2 klein 9B, Qwen-Image 2.1 | Non-commercial |
| Fish Speech S2-Pro, Coqui XTTS v2 | Research / non-commercial weights |
| ARTEX and autonomous pentest agents | Attack tooling |
| CAPTCHA solvers, stealth browsers | Break site terms |
| Mem0, Letta, Cognee | Second memory system |
| n8n | Not open source; overlaps LangGraph |
| LLM Guard | Unmaintained since May 2025 |
| LangChain Open Deep Research | Archived Aug 2026 |
| Voice cloning without consent | Impersonation |
