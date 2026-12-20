# Open-source register

Evaluated repositories and tools for The Town (Rowjow City). Versions are from the npm registry on 13 Dec 2026. Pin exact versions at install time and update this file with every adoption, upgrade or removal.

Decisions: **Adopt** (use as a dependency), **Adapt** (use with hardening or a wrapper), **Reference** (study or cherry-pick, not a dependency), **Defer** (revisit later), **Reject**.

Source document: [The Town: open-source register and recommendation record](https://claude.ai/artifact/9ihQaMykctFM45VAY4S4bC).

| Tool | Role in the Town | Licence | Latest release checked | Decision | Notes |
| --- | --- | --- | --- | --- | --- |
| [Paperclip](https://github.com/paperclipai/paperclip) | Control plane: org, tasks, budgets, approvals | MIT | 2026.1207.0, 8 Dec 2026 | Adapt (adopted 14 Dec 2026) | Pilot passed on 2026.1207.0 with Town-side fixes. Unsafe defaults overridden; Node 24+; ~3 GB install; 62 migrations in 3 weeks. See RD-001 and spikes/paperclip. |
| Claude Agent SDK | Agent runtime inside the app | Anthropic commercial terms (not open source) | 0.3.346, 11 Dec 2026 | Adopt | Billed through an API key. See RD-003. |
| Claude Code | Development tool and Paperclip adapter | Anthropic commercial terms | 2.1.346, 11 Dec 2026 | Adopt | Development use, not a product dependency. |
| Official Claude plugins | Skills and plugins for agents | Not checked | Not checked | Reference | Review each plugin before enabling. |
| Everything Claude Code | Skills, hooks, agent patterns | Not checked | Not checked | Reference | Cherry-pick reviewed items only; never install whole. |
| [LangGraph (JS)](https://github.com/langchain-ai/langgraph) | Multi-step department workflows | MIT | 1.8.0, 12 Dec 2026 | Adopt | Single workflow engine; Postgres checkpointer. See RD-002. |
| [Temporal](https://github.com/temporalio/temporal) | Durable execution platform | MIT | TS SDK 1.28.0, 9 Dec 2026 | Defer | Revisit at Phase 9 via the Temporal LangGraph plugin. |
| DBOS | Postgres-native durable workflows | MIT core | Not checked | Reference | Lighter fallback if LangGraph is overkill. |
| Langfuse | Traces, cost, prompt versions, evals | MIT core; enterprise parts separate (ee/ folders, not used) | v4 (main at 4.99.0), 16 Dec 2026 | In use, optional and off by default | Now part of ClickHouse; self-hosting remains supported. See RD-005. The gateway sends each model call as OTLP/JSON to /api/public/otel/v1/traces (the old /api/public/ingestion is deprecated in v4). Own trimmed compose file in sandbox/langfuse, web page on 127.0.0.1:3300 only, telemetry and sign-up off. About 4 GB RAM while running. Image tag is the major `4`: set LANGFUSE_IMAGE_TAG in .rowjow/langfuse/compose.env to pin an exact release |
| Promptfoo | Prompt regression and red-team tests | MIT | 0.128.0, 13 Dec 2026 | Adopt | Acquired by OpenAI (Mar 2026); stated to stay open source and multi-provider. |
| Context7 | Current library docs over MCP | MIT | MCP 4.9.9, 10 Dec 2026 | Adopt | Development aid; queries go to a hosted Upstash service. |
| OpenTelemetry Collector | Standard telemetry pipeline | Apache-2.0 | Not checked | Defer | Add once there is more than one service to trace. |
| [three.js](https://github.com/mrdoob/three.js) | 3D engine | MIT | 0.187.0, 30 Oct 2026 | Adopt | Pin the revision. See RD-004. |
| [React Three Fiber](https://github.com/pmndrs/react-three-fiber) | React renderer for three.js | MIT | 9.8.2, 14 Oct 2026 | Adopt | Stay on v9; v10 (WebGPU default) is beta. |
| Drei | R3F helpers: controls, labels, loaders | MIT | 10.7.9, 25 Sep 2026 | Adopt | v11 alpha not yet. |
| Zustand | Client state store | MIT | 5.1.0, 6 Nov 2026 | Adopt | Single store for 3D and 2D views. |
| React Three Postprocessing | Visual effects | MIT | 3.2.2, 21 Oct 2026 | Adopt | Behind a quality toggle only. |
| React Three Rapier | Physics | Not stated on npm | 2.2.0, 3 Nov 2025 | Defer | No release in 13 months; not needed. |
| gltf-transform / gltfjsx | GLB optimisation / component generation | MIT | 4.5.1 (Sep 2026) / 6.5.3 (Nov 2024) | Reference | gltfjsx is stale; prefer gltf-transform. |
| Docker | Agent sandboxes | Apache-2.0 (Engine) | Not checked | Adopt | Default isolation for agent runs. See RD-006. |
| E2B | Cloud code sandboxes | MIT (SDK) | 2.67.1, 30 Nov 2026 | Defer | Only if local Docker proves insufficient. |
| Playwright | End-to-end UI and workflow tests | Apache-2.0 | 1.66.0, 10 Dec 2026 | In use | The Engineer's "web:pages" check: playwright-core 1.66.0 in the official image mcr.microsoft.com/playwright:v1.66.0-noble, pinned by digest (`pnpm pages:up`, about 2 GB). No network; the Town's own script in sandbox/pages |
| axe-core | Accessibility checks in the page check | MPL-2.0 (used unmodified) | 4.14.1, 16 Dec 2026 | In use | Serious and critical problems fail the check unless listed in sandbox/pages/axe-baseline.json |
| PostgreSQL | System of record | PostgreSQL Licence | Not checked | Adopt | Shared by Paperclip, LangGraph checkpoints and Town services. See RD-007. |

## Not yet checked

Licences and activity for the official Claude plugins, Everything Claude Code, DBOS, the OpenTelemetry Collector, and current Docker and PostgreSQL releases.

## Agent tools and add-on applications (approved 13 Dec 2026)

Status: **approved by the owner, 13 Dec 2026.** Versions from PyPI and npm on 13 Dec 2026. All tools run inside Docker sandboxes with least privilege: read-only by default, writes behind the matching approval gate.

| Tool | Department and use | Licence | Latest checked | Decision | Why, or the catch |
| --- | --- | --- | --- | --- | --- |
| [GitHub MCP server](https://github.com/github/github-mcp-server) | Engineering: issues, PRs, code search | MIT | Not checked | Adopt | Official from GitHub; read-only mode and toolset limits per agent |
| [Playwright MCP](https://github.com/microsoft/playwright-mcp) | Research and QA: browse and test pages | Apache-2.0 | 0.0.87, 10 Dec 2026 | Adopt | Same engine as our tests; sandbox only |
| [MCP reference servers](https://github.com/modelcontextprotocol/servers) | All: fetch, filesystem, git, time | MIT and Apache-2.0 | 2026.12.11 | Reference | Labelled educational, not production-ready |
| Mozilla Readability + linkedom | Research: read the article on a page without menus, banners and sidebars | Apache-2.0; ISC | 0.6.0; 0.18.15, 16 Dec 2026 | Adopt (in use) | In the Town's page fetcher; falls back to the plain strip |
| Crawl4AI | Research: crawl sites into markdown | Apache-2.0 | 0.9.6, 20 Nov 2026 | Adopt | Self-hosted, permissive; respect site terms |
| Firecrawl | Research: managed crawling | AGPL-3.0 self-hosted, paid cloud | JS SDK 4.60.0 | Defer | AGPL duties; key features cloud-only |
| GPT Researcher | Research: cited multi-source reports | MIT | 0.17.0, 9 Nov 2026 | Reference | Borrow the pattern, not the framework |
| browser-use, Stagehand | Research: AI-driven browsing | MIT | 1.0.12, 4.5.0 | Defer | High prompt-injection exposure |
| pgvector | Knowledge: semantic search | PostgreSQL licence | Client 0.5.1 | Adopt | Search stays in the one database (RD-007) |
| Graphiti | Knowledge: time-aware facts with provenance | Apache-2.0 | 0.32.1, 24 Nov 2026 | Reference | Needs a graph database |
| Mem0, Letta | Agent memory, stateful agents | Apache-2.0 | 2.2.1, 0.34.12 | Reject | Overlap Paperclip and the Agent SDK |
| Docling | Intake: PDF, Word, slides, tables | MIT | 2.158.0, 10 Dec 2026 | Adopt (in use for Research PDFs) | docling-serve-cpu v1.43.0, optional (`pnpm docling:up`), local only; core of the Institutional Intelligence Intake |
| unpdf (pdf.js) | Research: built-in PDF text reader | MIT (pdf.js Apache-2.0) | 3.1.0, 16 Dec 2026 | Adopt (in use) | Text only, no rendering; the fallback when Docling is off |
| Biome | Engineering: lint the Engineer's changed lines | MIT / Apache-2.0 | 2.6.11, 16 Dec 2026 | Adopt (in use) | The Town's own settings file; the agent's is ignored |
| MarkItDown | Intake: quick file to markdown | MIT | 0.1.10, 3 Dec 2026 | Idea adopted, not the package | Python; the Town does the same in-process for .docx/.pptx/.xlsx (apps/api/src/gateway/office.ts) |
| fflate | Research: unzips Word, PowerPoint and Excel files | MIT | 0.8.4, 16 Dec 2026 | Adopt (in use) | Only the text parts are unpacked, capped at 30 MB each and 80 MB in all |
| Semgrep CE | Engineering: scan agent-written code | LGPL-2.1 engine | 1.189.0, 9 Dec 2026 | Adopt (in use) | Official image pinned by digest, no network; only the Town's own rules (`sandbox/semgrep/town-rules.yml`), so no rule-pack licence applies |
| Gitleaks | Engineering: block committed secrets | MIT | Not checked | Adopt | Pre-commit and CI |
| Secretlint (`@secretlint/core` + recommended preset) | Engineering: secret scan of every code change before hand-in and push | MIT | 13.1.0, 16 Dec 2026 | Adopt (in use) | In-process on the added lines; no network; values masked |
| OSV-Scanner | Engineering: dependency vulnerabilities | Apache-2.0 | Not checked | Adopt (in use via the OSV.dev API) | The Town queries api.osv.dev (data CC-BY 4.0) for packages an Engineer adds; names and versions only; critical/high block |
| Trivy | Engineering: container scanning | Apache-2.0 | Not checked | Defer | March 2026 supply-chain compromise; pin by SHA if used |
| OpenHands, Aider | Engineering: coding agents | MIT, Apache-2.0 | 1.11.0, 0.86.2 | Reject | Duplicate Claude Code via Paperclip |
| FFmpeg, faster-whisper | Media: edit, convert, transcribe | LGPL/GPL by build; MIT | Whisper 1.2.1 | In use (faster-whisper optional) | Use an LGPL FFmpeg build. faster-whisper runs inside speaches (below) |
| speaches | Media: serves faster-whisper over an OpenAI-style API | MIT | 0.8.3-cpu, pinned by digest, 17 Dec 2026 | In use, optional (`pnpm whisper:up`) | CPU, int8, model Systran/faster-whisper-small (downloaded once, about 500 MB); UI off; 127.0.0.1:8001 only |
| ComfyUI | Media: image and video generation | GPL-3.0 | Not checked | Defer | Needs GPU; check model licences |
| FLUX.2 [klein] 4B (diffusers `Flux2KleinPipeline`) | Media: scene pictures, run on Kaggle | Apache-2.0 (4B only; 9B is non-commercial) | Hugging Face, 15 Dec 2026 | Adopt | 4-step distilled; owner runs the notebook and copies the pictures in |
| ACE-Step 1.5 | Media: instrumental music library, run once on Kaggle | MIT | GitHub, 15 Dec 2026 | Adopt | Python 3.11-3.12; owner listens before use |
| librosa | Media: beat times for each music track (in the Kaggle music notebook) | ISC | 15 Dec 2026 | Adopt | Runs on Kaggle only; the Town reads the beat list |
| Manim Community Edition | Media: animated bar and line chart scenes | MIT | v0.22.1 image, 27 Oct 2026 | Adopt | Official image pinned by digest; no network; the Town's own template, data only |
| Remotion | Media: the creator edit (animated hook, highlighted captions, counters, transitions) over the cut footage | Remotion License: free for an individual or a company of up to 3 people, commercial use allowed; a bigger company needs a paid licence | 4.0.550, 20 Dec 2026 | Adopt (joe chose it, 20 Dec 2026) | Own image `rowjow-editor:1`, no network, read-only root; draws only edit.json the Town wrote |
| Ollama + Qwen3 8B | Media: free scriptwriter for topic-only videos on the owner's PC (until the January credits, then the Producer) | MIT (Ollama), Apache-2.0 (Qwen3) | qwen3:8b, 20 Dec 2026 | Adopt (joe chose it, 20 Dec 2026) | 127.0.0.1 only; JSON schema output checked by the Town; frees the GPU after each script |
| DuckDB, Polars | Trading OS: analyse CSV and exports | MIT | 2.0.1, 2.2.0 | DuckDB in use; Polars not needed | `@duckdb/node-api` 2.0.1-r.1 in packages/trading-lab (`pnpm lab explore`, `pnpm lab sql`). In memory, file and network access switched off after loading |
| Lightweight Charts | Trading OS: price charts | Apache-2.0 | 5.4.0, 9 Dec 2026 | In use | Paper desk charts (apps/web/src/console/PaperChart.tsx, pinned 5.4.0). TradingView attribution: logo on the chart plus a link in the caption |
| vectorbt, backtesting.py | Trading OS: backtests | Apache-2.0 + Commons Clause; AGPL-3.0 | 1.2.2, 0.6.6 | Reference | Not plain open source |
| Inspect AI, garak | Evals: agent tasks, LLM attack scans | MIT; Apache-2.0 | 0.3.297, 0.18.0 | Defer | Phase 6 to 9 if Promptfoo falls short |
| NeMo Guardrails, LLM Guard | Safety filters | Apache-2.0; MIT | 0.25.0; 0.3.16 (May 2025) | Defer | Policy lives in our backend; LLM Guard looks unmaintained |
| Infisical | Ops: secrets manager | MIT core | SDK 5.3.1 | Adopt | Decide in Phase 2 |
| LiteLLM | Ops: multi-provider model API | MIT | 1.113.4, 13 Dec 2026 | Defer | Only if non-Claude models are added |
| n8n | Ops: no-code automation | Sustainable Use Licence | 2.50.9 | Reject | Overlaps LangGraph; not open source |
| Montserrat Black + Anton fonts | Video captions and headings (apps/api/assets/fonts, copied into each render job) | SIL Open Font License 1.1 | Montserrat (JulietaUla/Montserrat master) and Anton (google/fonts main), fetched 17 Dec 2026 | Adopt | Added 17 Dec 2026 for captions with more energy |

## Per-agent toolkit

The approved per-agent free toolkit (14 Dec 2026) is in [AGENT_TOOLKIT.md](AGENT_TOOLKIT.md). Add each tool to the tables above with an exact version when it is installed.
