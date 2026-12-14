import { existsSync, rmSync, writeFileSync } from "node:fs";
import { loadConfig } from "../config.js";
import { loadDotEnv } from "../env.js";

// Out-of-band emergency stop. Works when the API or database is down:
//   pnpm stop on "reason"   creates the stop file; every agent action is refused
//   pnpm stop off           removes it (the database stop, if set, still applies)
//   pnpm stop status
loadDotEnv();
const { STOP_FILE } = loadConfig({ ...process.env, DATABASE_URL: process.env.DATABASE_URL ?? "postgres://x@127.0.0.1/x", APP_DATABASE_URL: process.env.APP_DATABASE_URL ?? "postgres://x@127.0.0.1/x" });
const [cmd, ...rest] = process.argv.slice(2);
if (cmd === "on") {
  writeFileSync(STOP_FILE, JSON.stringify({ setAt: new Date().toISOString(), reason: rest.join(" ") || "no reason given" }) + "\n");
  console.log(`Emergency stop file created at ${STOP_FILE}.`);
} else if (cmd === "off") {
  if (existsSync(STOP_FILE)) rmSync(STOP_FILE);
  console.log("Emergency stop file removed. Paused tasks are not resumed automatically.");
} else {
  console.log(existsSync(STOP_FILE) ? `STOPPED (${STOP_FILE} exists)` : "Not stopped by file.");
}
