import { z } from "zod";

const Env = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  /** Owner connection: runs migrations, backups and restores. */
  DATABASE_URL: z.string().url(),
  /** Least-privilege connection the API uses at runtime. */
  APP_DATABASE_URL: z.string().url(),
  API_HOST: z.string().default("127.0.0.1"),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(4100),
  /** Browser origins allowed to call owner routes. */
  ALLOWED_ORIGINS: z.string().default("http://127.0.0.1:5173,http://localhost:5173"),
  /** Out-of-band emergency stop: if this file exists, every agent action is refused. */
  STOP_FILE: z.string().default(".rowjow-stop"),
  SESSION_HOURS: z.coerce.number().int().min(1).max(24 * 30).default(12),
  /** Paperclip agent runtime (RD-001). Leave PAPERCLIP_URL empty to run without it. */
  PAPERCLIP_URL: z.string().url().optional().or(z.literal("").transform(() => undefined)),
  PAPERCLIP_BOARD_KEY: z.string().optional(),
  PAPERCLIP_COMPANY_ID: z.string().uuid().optional().or(z.literal("").transform(() => undefined)),
  /** Model calls go through the Town API only; agents never see this key. Empty = no model calls. */
  ANTHROPIC_API_KEY: z.string().optional().or(z.literal("").transform(() => undefined)),
  /** The model the Town uses for agent work (MODEL_AND_COST_POLICY). */
  AGENT_MODEL: z.string().default("claude-opus-5-5"),
  /**
   * A cheaper model for simple, structured steps (see LIGHT_PURPOSES in routes/gateway.ts),
   * e.g. a research plan or picking sources. Empty = every step uses AGENT_MODEL.
   */
  AGENT_MODEL_LIGHT: z.string().default("claude-haiku-5-5"),
  /**
   * The model for reviews: the Auditor's verdicts on reports, code, videos, paper trades and finance,
   * and its Townhall audit (see REVIEW_PURPOSES in routes/gateway.ts). joe chose this split on
   * 20 Dec 2026: checklist work on Sonnet 5.5 at half the Opus price; writing stays on AGENT_MODEL.
   * Empty = reviews use AGENT_MODEL too.
   */
  AGENT_MODEL_REVIEW: z.string().default("claude-sonnet-5-5"),
  /**
   * The stronger model for redos of hard work: code the Auditor sent back is written again on it
   * (see HARD_PURPOSES in routes/gateway.ts). About twice the Opus price, so it is used only where
   * the main model already fell short. Empty = redos stay on AGENT_MODEL.
   */
  AGENT_MODEL_STRONG: z.string().default("claude-fable-5-2"),
  /**
   * The free local model (OLLAMA_URL / OLLAMA_MODEL) does the first try of basic work: research plans,
   * picking sources, research reports and finance reports (LOCAL_FIRST_PURPOSES). "off" = Claude does it.
   */
  AGENT_LOCAL: z.enum(["on", "off"]).default("on"),
  /** Let the local model also write first drafts of reports (off: qwen3:8b reports were poor in a real test). */
  AGENT_LOCAL_WRITING: z.enum(["on", "off"]).default("off"),
  /**
   * While a video renders on the graphics card, the local model works on the processor instead when this many GB
   * of memory are free (qwen3:8b takes about 6). 0 = it waits for the card.
   */
  LOCAL_PROCESSOR_FREE_GB: z.coerce.number().min(0).default(9),
  /**
   * Spread paid model calls over the month (joe, 25 Dec 2026: the budget "needs to last longer than 1 week").
   * on: a paid call waits once the month's spending and holds pass the day's share (budgetPace). off: only the monthly cap.
   */
  DAILY_PACE: z.enum(["on", "off"]).default("on"),
  /** Self-hosted SearXNG for web search, e.g. http://127.0.0.1:8888. Empty = no search. */
  SEARXNG_URL: z.string().url().optional().or(z.literal("").transform(() => undefined)),
  /**
   * Optional local docling-serve (`pnpm docling:up`, http://127.0.0.1:5001) for PDFs with tables
   * and layout. Empty = PDFs are read with the built-in pdf.js reader.
   */
  DOCLING_URL: z.string().url().optional().or(z.literal("").transform(() => undefined)),
  /**
   * Per-task ceiling on paid and outbound gateway calls (model, search, fetch), counted since
   * the owner last moved the task. A task that hits it is refused and parked for the owner,
   * so one stuck task can never drain the monthly budget. Auditor reviews are never refused.
   */
  TASK_MAX_CALLS: z.coerce.number().int().min(5).max(1000).default(40),
  /** Per-task ceiling on model spend in USD, counted the same way. */
  TASK_MAX_USD: z.coerce.number().min(0.05).max(100).default(2),
  /** Only used to compare a USD model cost against EUR budgets. An estimate, not an exchange feed. */
  USD_PER_EUR: z.coerce.number().min(0.5).max(2).default(1.1),
  /** The Town sandbox launcher, as a path on the machine Paperclip runs on. */
  PAPERCLIP_SANDBOX_COMMAND: z.string().default("/opt/rowjow/sandbox/run-in-sandbox.sh"),
  /** Software and Engineering (Phase 7): the repository the Engineer works on. Empty = this checkout. */
  ENGINEERING_REPO: z.string().optional().or(z.literal("").transform(() => undefined)),
  /** The commit every new workspace starts from. */
  ENGINEERING_BASE: z.string().default("origin/main"),
  /** Keys of agents hired in the console. Empty = .rowjow/department-agents.json inside the repository (git-ignored). */
  /** Hours between automatic database backups while the Town runs (0 = off), and where they go. */
  BACKUP_EVERY_HOURS: z.coerce.number().min(0).max(24 * 30).default(24),
  BACKUP_DIR: z.string().optional().or(z.literal("").transform(() => undefined)),
  STAFF_KEYS_FILE: z.string().optional().or(z.literal("").transform(() => undefined)),
  /** Where workspaces live. Empty = .rowjow/work inside the repository (git-ignored). */
  WORKSPACES_DIR: z.string().optional().or(z.literal("").transform(() => undefined)),
  /** "docker" runs the Engineer's checks in a locked-down container; "off" disables checks. */
  SANDBOX: z.enum(["docker", "off"]).default("docker"),
  SANDBOX_IMAGE: z.string().default("node:24-bookworm-slim"),
  /** Playwright's image for the Engineer's "web:pages" check (pinned; `pnpm pages:up` pulls it). Empty = that check is off. */
  SANDBOX_PAGES_IMAGE: z.string().default("mcr.microsoft.com/playwright:v1.66.0-noble@sha256:34fd38488e4367bb217f88795119f8f07eb2822ee8684d7f24d3430945319bbe"),
  /**
   * Semgrep CE (LGPL-2.1), official image pinned by digest, for the Town's own code rules
   * (sandbox/semgrep/town-rules.yml). Runs with no network. Empty = no Semgrep scan.
   */
  /** OSV.dev API for known vulnerabilities in packages an Engineer adds (names and versions only). Empty = off. */
  /** Optional Langfuse run tracing (off unless all three are set; `pnpm langfuse:up` writes them to .rowjow/langfuse/town.env). */
  LANGFUSE_URL: z.string().url().optional().or(z.literal("").transform(() => undefined)),
  LANGFUSE_PUBLIC_KEY: z.string().optional(),
  LANGFUSE_SECRET_KEY: z.string().optional(),
  OSV_URL: z.string().url().optional().or(z.literal("").transform(() => undefined)).default("https://api.osv.dev"),
  SEMGREP_IMAGE: z.string().default("semgrep/semgrep:1.189.0@sha256:2408c330d17e5454690bb878ecbe48161ca20dca131c763128f0dc4b01e27d40"),
  /** Only for the package download step on machines behind a local proxy (not needed on joe's PC). */
  SANDBOX_PREPARE_NETWORK: z.string().optional().or(z.literal("").transform(() => undefined)),
  SANDBOX_PREPARE_PROXY: z.string().optional().or(z.literal("").transform(() => undefined)),
  SANDBOX_CA_FILE: z.string().optional().or(z.literal("").transform(() => undefined)),
  /** Video and Media (Phase 7): "docker" voices with Kokoro and renders with FFmpeg in a container; "off" disables it. */
  MEDIA: z.enum(["docker", "off"]).default("docker"),
  /** Optional speech-to-text (faster-whisper via speaches, `pnpm whisper:up`) for captions and word timings. */
  WHISPER_URL: z.string().url().default("http://127.0.0.1:8001"),
  WHISPER_MODEL: z.string().default("Systran/faster-whisper-small"),
  VOICE_URL: z.string().url().default("http://127.0.0.1:8880"),
  MEDIA_IMAGE: z.string().default("rowjow-media:1"),
  /** Free scriptwriter for topic-only videos: Ollama on this PC (joe's choice until the January credits). Empty = off. */
  OLLAMA_URL: z.string().url().optional().or(z.literal("").transform(() => undefined)).default("http://127.0.0.1:11434"),
  OLLAMA_MODEL: z.string().default("qwen3:8b"),
  /** The bigger local scriptwriter when installed (Qwen3 30B-A3B: only 3B active, runs on GPU + RAM). */
  WRITER_MODEL: z.string().default("qwen3:30b"),
  // The owner's model studio (21 Dec): ComfyUI pictures (Z-Image-Turbo) and the Chatterbox voice with emotion.
  JUDGE_MODEL: z.string().default("qwen3-vl:4b"), // Apache-2.0; qwen2.5vl:3b is non-commercial only
  COMFY_URL: z.string().url().optional().or(z.literal("").transform(() => undefined)).default("http://127.0.0.1:8188"),
  COMFY_UNET: z.string().default("z_image_turbo_int8_convrot.safetensors"),
  COMFY_CLIP: z.string().default("qwen_3_4b_fp8_mixed.safetensors"),
  /** Image-to-video: path of a ComfyUI API-format workflow JSON with {{IMAGE}} {{PROMPT}} {{SEED}} {{FRAMES}} placeholders; empty = still pictures. */
  COMFY_CLIP_WORKFLOW: z.string().optional().or(z.literal("").transform(() => undefined)),
  COMFY_CLIP_FRAMES: z.coerce.number().int().min(9).max(161).default(49),
  COMFY_CLIP_FPS: z.coerce.number().int().min(8).max(60).default(24),
  COMFY_VAE: z.string().default("ae.safetensors"),
  EXPRESSIVE_VOICE_URL: z.string().url().optional().or(z.literal("").transform(() => undefined)).default("http://127.0.0.1:8004"),
  /** ACE-Step 1.5 API on this PC (`uv run acestep-api --port 8002`): a fresh track per video. Empty = library only. */
  MUSIC_URL: z.string().url().optional().or(z.literal("").transform(() => undefined)).default("http://127.0.0.1:8002"),
  /** The creator edit (Remotion, `pnpm editor:build`). Empty = plain FFmpeg captions only. If the image is missing, the plain edit is used. */
  MEDIA_EDITOR_IMAGE: z.string().default("rowjow-editor:1"),
  /** Manim Community Edition (MIT) for animated chart scenes, pinned by digest. Empty = no charts. */
  MEDIA_MANIM_IMAGE: z.string().default("manimcommunity/manim:v0.22.1@sha256:af29da8765a26ab1f9f1d61d401e95d50520753634ed8e343fd5c05283a459e7"),
  /** The motion studio (sandbox/motion, Rex and Koda): the Python that runs it, ComfyUI's own on the owner's PC
   * (...\\ComfyUI_windows_portable\\python_embeded\\python.exe). Empty = the "studio" look is off. */
  STUDIO_PYTHON: z.string().default(""),
  /** Where renders are kept. Empty = the videos folder inside the repository (git-ignored). */
  MEDIA_DIR: z.string().optional().or(z.literal("").transform(() => undefined)),
  /** Free Pixabay API key for real stock footage in videos (pixabay.com/api/docs). Used first when set. */
  PIXABAY_API_KEY: z.string().optional().or(z.literal("").transform(() => undefined)),
  /** Free Pexels API key, the other footage source (pexels.com/api; new keys paused since Dec 2026). Neither key = picture-and-text videos. */
  PEXELS_API_KEY: z.string().optional().or(z.literal("").transform(() => undefined)),
  /** Buffer (buffer.com), the service that posts the channel's videos to TikTok and YouTube. Its API key; empty = nothing is posted. */
  BUFFER_API_KEY: z.string().trim().optional().transform((k) => k || undefined),
  /** Trading OS paper desk: "on" prices paper trades from public market data; "off" disables it. Paper only, never a broker. */
  PAPER: z.enum(["on", "off"]).default("on"),
  /** Public market data (no key, read only). */
  PAPER_PRICES_URL: z.string().url().default("https://api.bybit.com"),
  /** Trading village: how often the backtest agent replays the Lab's markets (public candles, no model calls). 0 = off. */
  BACKTEST_EVERY_HOURS: z.coerce.number().min(0).max(168).default(12),
});

export type Config = z.infer<typeof Env> & { allowedOrigins: string[] };

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = Env.parse(env);
  return { ...parsed, allowedOrigins: parsed.ALLOWED_ORIGINS.split(",").map((s) => s.trim()).filter(Boolean) };
}
