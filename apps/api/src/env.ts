import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

/**
 * Minimal .env loader (repo root .env). Never overrides real env vars.
 * Also reads .rowjow/langfuse/town.env, which `pnpm langfuse:up` writes and
 * `pnpm langfuse:down` removes, so tracing never needs an edit to .env.
 */
export function loadDotEnv(): void {
  const dirs = [process.cwd(), path.resolve(process.cwd(), ".."), path.resolve(process.cwd(), "../..")];
  const first = (rel: string) => dirs.map((d) => path.join(d, rel)).find((f) => existsSync(f));
  for (const file of [first(".env"), first(path.join(".rowjow", "langfuse", "town.env"))]) {
    if (file) readEnvFile(file);
  }
}

function readEnvFile(file: string): void {
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
    if (!m || line.trimStart().startsWith("#")) continue;
    const value = m[2]!.replace(/^(['"])(.*)\1$/, "$2");
    process.env[m[1]!] ??= value;
  }
}
