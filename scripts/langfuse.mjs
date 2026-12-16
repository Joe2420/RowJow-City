// Optional Langfuse run tracing for the Town (off by default).
//   pnpm langfuse:up    first time: makes secrets in .rowjow/langfuse/compose.env,
//                       starts Langfuse (about 4 GB RAM) and writes the Town's
//                       keys to .rowjow/langfuse/town.env. Restart `pnpm dev` after.
//   pnpm langfuse:down  stops Langfuse (keeps its data) and removes town.env,
//                       so the Town stops sending. Restart `pnpm dev` after.
// Your login for http://127.0.0.1:3300 is in .rowjow/langfuse/compose.env.
// Nothing here touches .env.
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dir = path.join(root, ".rowjow", "langfuse");
const composeEnv = path.join(dir, "compose.env");
const townEnv = path.join(dir, "town.env");
const composeFile = path.join(root, "sandbox", "langfuse", "docker-compose.yml");
const cmd = process.argv[2] ?? "up";

const hex = (n) => randomBytes(n).toString("hex");
const write = (file, text) => {
  writeFileSync(file, text, { mode: 0o600 });
  try { chmodSync(file, 0o600); } catch { /* Windows ignores POSIX modes */ }
};
const readEnv = (file) => Object.fromEntries(readFileSync(file, "utf8").split(/\r?\n/).map((l) => /^([A-Z0-9_]+)=(.*)$/.exec(l)).filter(Boolean).map((m) => [m[1], m[2]]));
const compose = (...args) => {
  const r = spawnSync("docker", ["compose", "-f", composeFile, "--env-file", composeEnv, ...args], { stdio: "inherit" });
  if (r.status !== 0) process.exit(r.status ?? 1);
};

if (cmd === "up") {
  mkdirSync(dir, { recursive: true });
  if (!existsSync(composeEnv)) {
    write(composeEnv, [
      "# Made by `pnpm langfuse:up`. Private: keep out of git and chat.",
      `POSTGRES_PASSWORD=${hex(16)}`, `CLICKHOUSE_PASSWORD=${hex(16)}`, `MINIO_ROOT_PASSWORD=${hex(16)}`, `REDIS_AUTH=${hex(16)}`,
      `SALT=${hex(16)}`, `ENCRYPTION_KEY=${hex(32)}`, `NEXTAUTH_SECRET=${hex(32)}`,
      `LANGFUSE_PUBLIC_KEY=pk-lf-${hex(12)}`, `LANGFUSE_SECRET_KEY=sk-lf-${hex(16)}`,
      "# Sign in at http://127.0.0.1:3300 with:",
      "LANGFUSE_LOGIN_EMAIL=owner@rowjow.local", `LANGFUSE_LOGIN_PASSWORD=${hex(10)}`, "",
    ].join("\n"));
    console.log("Made new Langfuse secrets in .rowjow/langfuse/compose.env.");
  }
  compose("up", "-d");
  const e = readEnv(composeEnv);
  write(townEnv, ["# Made by `pnpm langfuse:up`; removed by `pnpm langfuse:down`.", "LANGFUSE_URL=http://127.0.0.1:3300", `LANGFUSE_PUBLIC_KEY=${e.LANGFUSE_PUBLIC_KEY}`, `LANGFUSE_SECRET_KEY=${e.LANGFUSE_SECRET_KEY}`, ""].join("\n"));
  console.log("Langfuse is starting on http://127.0.0.1:3300 (the first start takes a few minutes).");
  console.log("Your login is in .rowjow/langfuse/compose.env. Restart `pnpm dev` so the Town starts sending runs.");
} else if (cmd === "down") {
  rmSync(townEnv, { force: true });
  if (existsSync(composeEnv)) compose("stop");
  console.log("Langfuse stopped (its data is kept). Restart `pnpm dev` so the Town stops sending runs.");
} else {
  console.error("Usage: pnpm langfuse:up | pnpm langfuse:down");
  process.exit(1);
}
