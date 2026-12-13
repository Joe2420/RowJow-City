import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

/** Minimal .env loader for the CLIs (repo root .env). Never overrides real env vars. */
export function loadDotEnv(): void {
  for (const dir of [process.cwd(), path.resolve(process.cwd(), ".."), path.resolve(process.cwd(), "../..")]) {
    const file = path.join(dir, ".env");
    if (!existsSync(file)) continue;
    for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
      const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
      if (!m || line.trimStart().startsWith("#")) continue;
      const value = m[2]!.replace(/^(['"])(.*)\1$/, "$2");
      process.env[m[1]!] ??= value;
    }
    return;
  }
}
