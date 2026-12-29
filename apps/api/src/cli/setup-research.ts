import { chmodSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import pg from "pg";
import { loadConfig } from "../config.js";
import { renewStaffKeys, staffKeysFile } from "../departments.js";
import { loadDotEnv } from "../env.js";
import { setupResearchDepartment } from "../setup-research.js";
import { explainDbError } from "./db-hint.js";

// pnpm agents:setup — staffs Research & Strategy and saves the agents' tokens
// to .rowjow/agents.json (git-ignored, readable only by you). The worker reads it.
loadDotEnv();
const config = loadConfig();
const client = new pg.Client({ connectionString: config.DATABASE_URL });
await client.connect().catch(explainDbError);

let root = process.cwd();
while (!existsSync(path.join(root, "pnpm-workspace.yaml")) && path.dirname(root) !== root) root = path.dirname(root);

try {
  await client.query("BEGIN");
  const r = await setupResearchDepartment(client, Number(process.env.ENGINEERS) || 2);
  const hired = await renewStaffKeys(client, staffKeysFile(config.STAFF_KEYS_FILE));
  await client.query("COMMIT");
  const dir = path.join(root, ".rowjow");
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "agents.json");
  writeFileSync(file, JSON.stringify({ apiUrl: `http://${config.API_HOST}:${config.API_PORT}`, ...r.agents }, null, 2), { mode: 0o600 });
  try { chmodSync(file, 0o600); } catch { /* Windows ignores POSIX modes */ }
  for (const a of Object.values(r.agents)) console.log(`${a.created ? "Hired" : "Kept"} ${a.name}.`);
  for (const name of hired) console.log(`Kept ${name} (hired in the console).`);
  console.log(`Agent keys saved to ${path.relative(process.cwd(), file)} (keep it private; it is git-ignored).`);
} catch (e) {
  await client.query("ROLLBACK").catch(() => {});
  console.error((e as Error).message);
  process.exitCode = 1;
} finally {
  await client.end();
}
