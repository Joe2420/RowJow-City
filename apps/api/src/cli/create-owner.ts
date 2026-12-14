import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import pg from "pg";
import { recordAudit } from "../audit.js";
import { hashPassword } from "../auth.js";
import { loadConfig } from "../config.js";
import { loadDotEnv } from "../env.js";
import { explainDbError } from "./db-hint.js";

/** Reads a line from the terminal without echoing it. */
async function askHidden(prompt: string): Promise<string> {
  stdout.write(prompt);
  stdin.setRawMode(true);
  stdin.resume();
  stdin.setEncoding("utf8");
  return new Promise((resolve, reject) => {
    let value = "";
    const onData = (chunk: string) => {
      for (const ch of chunk) {
        if (ch === "\r" || ch === "\n") {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.off("data", onData);
          stdout.write("\n");
          return resolve(value);
        }
        if (ch === "\u0003") {
          stdin.setRawMode(false);
          return reject(new Error("cancelled"));
        }
        if (ch === "\u007f" || ch === "\b") value = value.slice(0, -1);
        else value += ch;
      }
    };
    stdin.on("data", onData);
  });
}

// Creates the single owner account. Run once, at the keyboard, on joe's PC.
loadDotEnv();
const config = loadConfig();
const client = new pg.Client({ connectionString: config.DATABASE_URL });
await client.connect().catch(explainDbError);
const rl = createInterface({ input: stdin, output: stdout });
const username = (await rl.question("Owner username: ")).trim();
let password = process.env.ROWJOW_OWNER_PASSWORD;
if (password === undefined && !stdin.isTTY) password = await rl.question("Owner password (min 14 characters): ");
rl.close();
password ??= await askHidden("Owner password (min 14 characters, not shown): ");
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
