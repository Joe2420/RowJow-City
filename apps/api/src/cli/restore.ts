import { existsSync } from "node:fs";
import pg from "pg";
import { loadConfig } from "../config.js";
import { loadDotEnv } from "../env.js";
import { pgTool, withDatabase } from "./pgtools.js";

// Restores a backup into a SEPARATE database and checks it. It never touches
// the live database: switching over is a deliberate, manual owner step.
//   pnpm db:restore <file.dump> [target_db_name]
loadDotEnv();
const config = loadConfig();
const [file, target = "rowjow_restore_check"] = process.argv.slice(2);
const live = new URL(config.DATABASE_URL).pathname.slice(1);
if (!file || !existsSync(file)) {
  console.error("Usage: pnpm db:restore <backup.dump> [target_db_name]");
  process.exit(1);
}
if (target === live || !/^[a-z_][a-z0-9_]*$/.test(target)) {
  console.error(`Refusing to restore into "${target}". Pick a new database name, not the live one.`);
  process.exit(1);
}

await pgTool("dropdb", ["--if-exists", target], config.DATABASE_URL);
await pgTool("createdb", [target], config.DATABASE_URL);
await pgTool("pg_restore", ["--no-owner", "--exit-on-error", "-d", target], config.DATABASE_URL, { stdinFile: file });

const client = new pg.Client({ connectionString: withDatabase(config.DATABASE_URL, target) });
await client.connect();
try {
  const events = await client.query<{ n: string }>("SELECT count(*) AS n FROM audit_events");
  const broken = await client.query("SELECT seq_no, problem FROM audit_verify()");
  const migrations = await client.query<{ n: string }>("SELECT count(*) AS n FROM schema_migrations");
  console.log(`Restored into ${target}: ${migrations.rows[0]!.n} migrations, ${events.rows[0]!.n} audit events.`);
  if (broken.rowCount) {
    console.error("Audit chain check FAILED:", broken.rows[0]);
    process.exitCode = 2;
  } else {
    console.log("Audit chain check passed.");
  }
} finally {
  await client.end();
}
