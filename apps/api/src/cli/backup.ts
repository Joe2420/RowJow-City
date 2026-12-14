import { mkdirSync, statSync } from "node:fs";
import path from "node:path";
import { loadConfig } from "../config.js";
import { loadDotEnv } from "../env.js";
import { pgTool } from "./pgtools.js";

// Writes a compressed, point-in-time backup of the whole database.
loadDotEnv();
const config = loadConfig();
const dir = path.resolve(process.env.BACKUP_DIR ?? "../../backups");
mkdirSync(dir, { recursive: true });
const file = path.join(dir, `rowjow-${new Date().toISOString().replace(/[:.]/g, "-")}.dump`);
const dbName = new URL(config.DATABASE_URL).pathname.slice(1);
await pgTool("pg_dump", ["-Fc", "--no-owner", dbName], config.DATABASE_URL, { stdoutFile: file });
console.log(`Backup written: ${file} (${statSync(file).size} bytes)`);
