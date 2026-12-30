import { availableParallelism } from "node:os";
import { langfuseTracer, noTracer, type Tracer } from "./gateway/trace.js";
import cookie from "@fastify/cookie";
import Fastify, { type FastifyInstance } from "fastify";
import { ZodError } from "zod";
import { recordAudit } from "./audit.js";
import { resolvePrincipal } from "./auth.js";
import type { Config } from "./config.js";
import type { Db } from "./db.js";
import { agentRoutes } from "./routes/agent.js";
import { authRoutes } from "./routes/auth.js";
import { ownerRoutes } from "./routes/owner.js";
import { moneyRoutes } from "./routes/money.js";
import { labRoutes } from "./routes/lab.js";
import { backtestRoutes } from "./routes/backtest.js";
import { videoLabRoutes } from "./routes/videolab.js";
import { channelRoutes } from "./routes/channel.js";
import { bufferPublisher, noPublisher, type Publisher } from "./channel/buffer.js";
import { gpuIdle, pcUnused } from "./channel/plan.js";
import { noChannelWriter, ollamaChannelWriter, type ChannelWriter } from "./channel/texts.js";
import { settleBatches } from "./half-price.js";
import { channelPass, type Pass } from "./channel/desk.js";
import { autopilotRoutes } from "./routes/autopilot.js";
import { taskRoutes, agentTaskRoutes } from "./routes/tasks.js";
import { eventRoutes, EventHub } from "./routes/events.js";
import { runtimeFromConfig, type AgentRuntime } from "./runtime/index.js";
import { AnthropicModel, disabledModel, type ModelClient } from "./gateway/model.js";
import { noLocal, ollamaModel, type LocalModel } from "./gateway/local.js";
import { builtinPdfReader, doclingReader } from "./gateway/pdf.js";
import { SearxngSearch, disabledSearch, safeFetch, type SearchClient } from "./gateway/web.js";
import { gatewayRoutes } from "./routes/gateway.js";
import { townhallRoutes, agentTownhallRoutes } from "./routes/townhall.js";
import { agentCodeRoutes, ownerCodeRoutes } from "./routes/code.js";
import { agentMediaRoutes, ownerMediaRoutes } from "./routes/media.js";
import { agentPaperRoutes, ownerPaperRoutes } from "./routes/paper.js";
import { agentFinanceRoutes, ownerFinanceRoutes } from "./routes/finance.js";
import { BybitPrices, disabledPrices, type PriceSource } from "./paper/prices.js";
import { DockerRenderer, disabledRenderer, type Renderer } from "./media/render.js";
import { departmentRoutes } from "./routes/departments.js";
import type { Dump } from "./auto-backup.js";
import { settingsRoutes } from "./routes/settings.js";
import { taskNoteRoutes } from "./routes/task-notes.js";
import { searchRoutes } from "./routes/search.js";
import { agentProfileRoutes } from "./routes/agent-profile.js";
import { instructionRoutes } from "./routes/instructions.js";
import { knowledgeRoutes } from "./routes/knowledge.js";
import { repeatRoutes } from "./routes/repeats.js";
import { lessonRoutes } from "./routes/lessons.js";
import { memoryRoutes } from "./routes/memory.js";
import { projectRoutes } from "./routes/projects.js";
import { noFootage, PexelsFootage, PixabayFootage, type FootageSource } from "./media/footage.js";
import { aceStepMaker, noMusicMaker, type MusicMaker } from "./media/music.js";
import { readChampion } from "./media/practice.js";
import { noWriter, type ScriptWriter } from "./media/writer.js";
import { roomWriter } from "./media/room.js";
import { noDrafter, ollamaDrafter, type DepartmentDrafter } from "./department-draft.js";
import { noStudio, studioKit, type StudioKit } from "./media/studio.js";
import { motionStudio, noMotion, type MotionStudio } from "./media/motion.js";
import { KokoroVoice, disabledVoice, type Voice } from "./media/voice.js";
import { DockerSandbox, disabledSandbox, type Sandbox } from "./engineering/sandbox.js";
import { dockerSemgrep, noSemgrep, type SemgrepRunner } from "./engineering/scan.js";
import { noOsv, osvClient, type OsvLookup } from "./engineering/deps.js";
import { Workspaces } from "./engineering/workspace.js";
import { existsSync } from "node:fs";
import path from "node:path";

declare module "fastify" {
  interface FastifyInstance {
    /** One round of the channel desk (server.ts runs it on a timer). */
    channelPass(): Promise<Pass>;
    /** Fetches the answers to calls that were sent at half price (server.ts does it once a minute). */
    settleBatches(): Promise<{ ready: number; failed: number }>;
  }
}

export interface AppDeps {
  config: Config;
  db: Db;
  runtime: AgentRuntime;
  events: EventHub;
  model: ModelClient;
  /** The free local model for the first try of basic work (noLocal when off). */
  local: LocalModel;
  /** The time, for the daily pace of paid calls (tests set it). */
  clock: () => Date;
  search: SearchClient;
  fetchPage: typeof safeFetch;
  /** Software and Engineering: per-task repository workspaces, or null when there is no repository. */
  workspaces: Workspaces | null;
  sandbox: Sandbox;
  /** The Town's Semgrep scan of an Engineer's changes. */
  semgrep: SemgrepRunner;
  /** Known-vulnerability lookup for packages an Engineer adds (OSV.dev). */
  osv: OsvLookup;
  /** Optional Langfuse tracing of model calls (noTracer when off). */
  tracer: Tracer;
  /** Video and Media: narration, rendering, and where renders are kept. */
  voice: Voice;
  renderer: Renderer;
  mediaDir: string;
  /** Real stock footage for the fast-cut edit (Pixabay or Pexels), or none. */
  footage: FootageSource;
  /** A fresh music track per video (ACE-Step on the owner's PC), or none. */
  music: MusicMaker;
  /** Writes a script from a topic (Ollama on the owner's PC), or none. */
  writer: ScriptWriter;
  studio: StudioKit;
  /** The motion studio: Rex and Koda versions of a script, made on the owner's PC (sandbox/motion). */
  motion: MotionStudio;
  /** The channel desk: the posting service (Buffer), the free writer of titles and topics, and whether the graphics card is free. */
  publisher: Publisher;
  channelWriter: ChannelWriter;
  gpuIdle: () => Promise<boolean>;
  /** Nobody at the PC: no input for a while and no full-screen game (by-day catch-up of channel videos). */
  pcUnused: () => Promise<boolean>;
  /** Trading OS paper desk: public market prices (read only). */
  prices: PriceSource;
  /** Drafts a department from a sentence (the free local model). */
  drafter: DepartmentDrafter;
  /** Where backups are kept and how one is made (null: this process makes none). */
  backups: { dir: string; everyHours: number; dump: Dump } | null;
  /** The program that started the Town and keeps it running (`pnpm town`); null when it can't be reached from here. */
  keeper: { running(): Promise<boolean>; /** For some hours, or until the owner starts it (null). */ stop(hours: number | null): Promise<unknown> } | null;
}

/** The repository this API runs from, found by walking up from the working folder. */
function findRepo(): string | null {
  let dir = process.cwd();
  while (path.dirname(dir) !== dir) {
    if (existsSync(path.join(dir, "pnpm-workspace.yaml")) && existsSync(path.join(dir, ".git"))) return dir;
    dir = path.dirname(dir);
  }
  return null;
}

export async function buildApp(input: {
  config: Config; db: Db; runtime?: AgentRuntime; events?: EventHub; model?: ModelClient; local?: LocalModel; clock?: () => Date; search?: SearchClient; fetchPage?: typeof safeFetch;
  workspaces?: Workspaces | null; sandbox?: Sandbox; semgrep?: SemgrepRunner; osv?: OsvLookup; tracer?: Tracer; voice?: Voice; renderer?: Renderer; mediaDir?: string; footage?: FootageSource; music?: MusicMaker; writer?: ScriptWriter; studio?: StudioKit; motion?: MotionStudio; publisher?: Publisher; channelWriter?: ChannelWriter; gpuIdle?: () => Promise<boolean>; pcUnused?: () => Promise<boolean>; prices?: PriceSource; drafter?: DepartmentDrafter; backups?: AppDeps["backups"]; keeper?: AppDeps["keeper"];
  /** Told about every route as it is added (the security test sweeps over them). */
  onRoute?: (route: { method: string; url: string }) => void;
}): Promise<FastifyInstance> {
  const { config, db } = input;
  const runtime = input.runtime ?? runtimeFromConfig(config);
  const events = input.events ?? new EventHub(config.APP_DATABASE_URL, db);
  const model = input.model ?? (config.ANTHROPIC_API_KEY ? new AnthropicModel(config.AGENT_MODEL, config.ANTHROPIC_API_KEY) : disabledModel);
  const search = input.search ?? (config.SEARXNG_URL ? new SearxngSearch(config.SEARXNG_URL) : disabledSearch);
  const repo = config.ENGINEERING_REPO ?? findRepo();
  const workspaces = input.workspaces !== undefined ? input.workspaces
    : repo ? new Workspaces(repo, config.WORKSPACES_DIR ?? path.join(repo, ".rowjow", "work"), config.ENGINEERING_BASE) : null;
  const sandbox = input.sandbox ?? (config.SANDBOX === "docker"
    ? new DockerSandbox(config.SANDBOX_IMAGE, config.STOP_FILE, {
      network: config.SANDBOX_PREPARE_NETWORK,
      env: config.SANDBOX_PREPARE_PROXY ? { HTTPS_PROXY: config.SANDBOX_PREPARE_PROXY, https_proxy: config.SANDBOX_PREPARE_PROXY } : {},
      caFile: config.SANDBOX_CA_FILE,
    }, undefined, undefined, config.SANDBOX_PAGES_IMAGE)
    : disabledSandbox);
  const media = config.MEDIA === "docker";
  const voice = input.voice ?? (media ? new KokoroVoice(config.VOICE_URL) : disabledVoice);
  const renderer = input.renderer ?? (media ? new DockerRenderer(config.MEDIA_IMAGE, config.STOP_FILE, undefined, config.MEDIA_MANIM_IMAGE, config.MEDIA_EDITOR_IMAGE) : disabledRenderer);
  const mediaDir = input.mediaDir ?? config.MEDIA_DIR ?? path.join(repo ?? process.cwd(), "videos");
  const footage = input.footage ?? (!media ? noFootage
    : config.PIXABAY_API_KEY ? new PixabayFootage(config.PIXABAY_API_KEY, path.join(mediaDir, "footage"))
    : config.PEXELS_API_KEY ? new PexelsFootage(config.PEXELS_API_KEY, path.join(mediaDir, "footage")) : noFootage);
  const prices = input.prices ?? (config.PAPER === "on" ? new BybitPrices(config.PAPER_PRICES_URL) : disabledPrices);
  const semgrep = input.semgrep ?? (config.SANDBOX === "docker" && config.SEMGREP_IMAGE ? dockerSemgrep(config.SEMGREP_IMAGE, config.STOP_FILE) : noSemgrep);
  const osv = input.osv ?? (config.OSV_URL ? osvClient(config.OSV_URL) : noOsv);
  const tracer = input.tracer ?? (config.LANGFUSE_URL && config.LANGFUSE_PUBLIC_KEY && config.LANGFUSE_SECRET_KEY
    ? langfuseTracer({ url: config.LANGFUSE_URL, publicKey: config.LANGFUSE_PUBLIC_KEY, secretKey: config.LANGFUSE_SECRET_KEY })
    : noTracer);
  const music = input.music ?? (media && config.MUSIC_URL ? aceStepMaker(config.MUSIC_URL) : noMusicMaker);
  const writer = input.writer ?? (media && config.OLLAMA_URL ? roomWriter(config.OLLAMA_URL, config.WRITER_MODEL, config.OLLAMA_MODEL) : noWriter);
  const studio = input.studio ?? (media ? studioKit(config, () => readChampion(mediaDir)) : noStudio);
  const motion = input.motion ?? (media ? motionStudio({ python: config.STUDIO_PYTHON, repo: repo ?? process.cwd() }) : noMotion);
  const publisher = input.publisher ?? (config.BUFFER_API_KEY ? bufferPublisher(config.BUFFER_API_KEY) : noPublisher);
  const channelWriter = input.channelWriter ?? (media && config.OLLAMA_URL ? ollamaChannelWriter(config.OLLAMA_URL, config.OLLAMA_MODEL) : noChannelWriter);
  const drafter = input.drafter ?? (config.OLLAMA_URL ? ollamaDrafter(config.OLLAMA_URL, config.OLLAMA_MODEL) : noDrafter);
  const local = input.local ?? (config.AGENT_LOCAL === "on" && config.OLLAMA_URL ? ollamaModel(config.OLLAMA_URL, config.OLLAMA_MODEL, {
      comfyUrl: config.COMFY_URL,
      ...(config.LOCAL_PROCESSOR_FREE_GB ? { processor: { minFreeGb: config.LOCAL_PROCESSOR_FREE_GB, threads: Math.max(2, Math.min(8, Math.floor(availableParallelism() / 3))) } } : {}),
    }) : noLocal);
  const deps: AppDeps = { config, db, runtime, events, model, local, clock: input.clock ?? (() => new Date()), search, fetchPage: input.fetchPage ?? ((url: string) => safeFetch(url, { readPdf: config.DOCLING_URL ? doclingReader(config.DOCLING_URL) : builtinPdfReader })), workspaces, sandbox, semgrep, osv, tracer, voice, renderer, mediaDir, footage, music, writer, studio, motion, publisher, channelWriter, gpuIdle: input.gpuIdle ?? (() => gpuIdle()), pcUnused: input.pcUnused ?? (() => pcUnused()), prices, drafter, backups: input.backups ?? null, keeper: input.keeper ?? null };
  const app = Fastify({
    logger: config.NODE_ENV === "test" ? false : { level: "info", redact: ["req.headers.authorization", "req.headers.cookie"] },
    bodyLimit: 256 * 1024,
    trustProxy: false,
  });

  if (input.onRoute) {
    const tell = input.onRoute;
    app.addHook("onRoute", (r) => { for (const method of [r.method].flat()) tell({ method, url: r.url }); });
  }

  // JSON bodies only: a browser on another site cannot send JSON without a CORS preflight, which we never answer.
  app.removeContentTypeParser("text/plain");

  await app.register(cookie);
  app.decorateRequest("principal", null);

  // Refuse cross-site requests to state-changing routes.
  app.addHook("onRequest", async (req, reply) => {
    const origin = req.headers.origin;
    if (req.method !== "GET" && req.method !== "HEAD" && origin && !config.allowedOrigins.includes(origin)) {
      await recordAudit(db, {
        actorType: "anonymous",
        action: "api.cross_origin",
        targetType: "route",
        targetId: `${req.method} ${req.url}`,
        args: { origin },
        outcome: "refused",
      });
      return reply.code(403).send({ error: "origin_not_allowed" });
    }
    req.principal = await resolvePrincipal(db, req);
  });

  app.addHook("onSend", async (_req, reply, payload) => {
    reply.header("x-content-type-options", "nosniff");
    reply.header("x-frame-options", "DENY");
    reply.header("referrer-policy", "no-referrer");
    reply.header("cache-control", "no-store");
    return payload;
  });

  app.setErrorHandler(async (err, req, reply) => {
    if (err instanceof ZodError) return reply.code(400).send({ error: "invalid_request", issues: err.issues });
    const status = (err as { statusCode?: number }).statusCode ?? 500;
    if (status >= 500) req.log.error(err);
    return reply.code(status).send({ error: status >= 500 ? "internal_error" : (err as Error).message });
  });

  app.get("/health", async () => ({ ok: true }));

  await app.register(authRoutes(deps), { prefix: "/auth" });
  await app.register(ownerRoutes(deps), { prefix: "/api" });
  await app.register(moneyRoutes(deps), { prefix: "/api" });
  await app.register(projectRoutes(deps), { prefix: "/api" });
  await app.register(departmentRoutes(deps), { prefix: "/api" });
  await app.register(lessonRoutes(deps), { prefix: "/api" });
  await app.register(memoryRoutes(deps), { prefix: "/api" });
  await app.register(knowledgeRoutes(deps), { prefix: "/api" });
  await app.register(repeatRoutes(deps), { prefix: "/api" });
  await app.register(agentProfileRoutes(deps), { prefix: "/api" });
  await app.register(instructionRoutes(deps), { prefix: "/api" });
  await app.register(searchRoutes(deps), { prefix: "/api" });
  await app.register(taskNoteRoutes(deps), { prefix: "/api" });
  await app.register(settingsRoutes(deps), { prefix: "/api" });
  await app.register(labRoutes(deps), { prefix: "/api" });
  await app.register(backtestRoutes(deps), { prefix: "/api" });
  await app.register(videoLabRoutes(deps), { prefix: "/api" });
  await app.register(channelRoutes(deps), { prefix: "/api" });
  await app.register(autopilotRoutes(deps), { prefix: "/api" });
  await app.register(taskRoutes(deps), { prefix: "/api" });
  await app.register(eventRoutes(deps), { prefix: "/api" });
  await app.register(agentRoutes(deps), { prefix: "/agent" });
  await app.register(agentTaskRoutes(deps), { prefix: "/agent" });
  await app.register(gatewayRoutes(deps), { prefix: "/agent" });
  await app.register(townhallRoutes(deps), { prefix: "/api" });
  await app.register(agentTownhallRoutes(deps), { prefix: "/agent" });
  await app.register(agentCodeRoutes(deps), { prefix: "/agent" });
  await app.register(ownerCodeRoutes(deps), { prefix: "/api" });
  await app.register(agentMediaRoutes(deps), { prefix: "/agent" });
  await app.register(ownerMediaRoutes(deps), { prefix: "/api" });
  await app.register(agentPaperRoutes(deps), { prefix: "/agent" });
  await app.register(ownerPaperRoutes(deps), { prefix: "/api" });
  await app.register(agentFinanceRoutes(deps), { prefix: "/agent" });
  await app.register(ownerFinanceRoutes(deps), { prefix: "/api" });

  app.decorate("settleBatches", () => settleBatches(db, model, config.USD_PER_EUR));
  app.decorate("channelPass", () => channelPass(deps, new Date(), (what, e) => app.log.warn(`channel desk: ${what}${e ? ` (${(e as Error).message})` : ""}`)));

  app.addHook("onClose", async () => {
    await events.close();
  });

  return app;
}
