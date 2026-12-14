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
  /** Self-hosted SearXNG for web search, e.g. http://127.0.0.1:8888. Empty = no search. */
  SEARXNG_URL: z.string().url().optional().or(z.literal("").transform(() => undefined)),
  /** Only used to compare a USD model cost against EUR budgets. An estimate, not an exchange feed. */
  USD_PER_EUR: z.coerce.number().min(0.5).max(2).default(1.1),
  /** The Town sandbox launcher, as a path on the machine Paperclip runs on. */
  PAPERCLIP_SANDBOX_COMMAND: z.string().default("/opt/rowjow/sandbox/run-in-sandbox.sh"),
});

export type Config = z.infer<typeof Env> & { allowedOrigins: string[] };

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = Env.parse(env);
  return { ...parsed, allowedOrigins: parsed.ALLOWED_ORIGINS.split(",").map((s) => s.trim()).filter(Boolean) };
}
