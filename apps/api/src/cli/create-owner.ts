import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import pg from "pg";
import { recordAudit } from "../audit.js";
import { hashPassword } from "../auth.js";
import { loadConfig } from "../config.js";
import { loadDotEnv } from "../env.js";
import { explainDbError } from "./db-hint.js";

// Creates the single owner account. Run once, at the keyboard, on joe's PC.
loadDotEnv();
const config = loadConfig();
const client = new pg.Client({ connectionString: config.DATABASE_URL });
await client.connect().catch(explainDbError);
const rl = createInterface({ input: stdin, output: stdout });
const username = (await rl.question("Owner username: ")).trim();
const password = process.env.ROWJOW_OWNER_PASSWORD ?? (await rl.question("Owner password (min 14 characters): "));
rl.close();
if (!username || password.length < 14) {
  console.error("A username and a password of at least 14 characters are required.");
  await client.end();
  process.exit(1);
}
try {
  const res = await client.query<{ id: string }>("INSERT INTO owners (username, password_hash) VALUES ($1, $2) RETURNING id", [
    username,
    await hashPassword(password),
  ]);
  await recordAudit(client, { actorType: "system", action: "owner.create", targetType: "owner", targetId: res.rows[0]!.id, args: { username }, outcome: "succeeded" });
  console.log("Owner created.");
} catch (err) {
  console.error((err as { code?: string }).code === "23505" ? "An owner already exists. v1 allows exactly one." : err);
  process.exitCode = 1;
} finally {
  await client.end();
}
