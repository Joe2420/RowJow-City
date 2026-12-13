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
});

export type Config = z.infer<typeof Env> & { allowedOrigins: string[] };

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = Env.parse(env);
  return { ...parsed, allowedOrigins: parsed.ALLOWED_ORIGINS.split(",").map((s) => s.trim()).filter(Boolean) };
}
