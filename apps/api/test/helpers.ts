import { noPublisher } from "../src/channel/buffer.js";
import { noChannelWriter } from "../src/channel/texts.js";
import { noDrafter } from "../src/department-draft.js";
import { noLocal } from "../src/gateway/local.js";
import { noMotion } from "../src/media/motion.js";
import { noMusicMaker } from "../src/media/music.js";
import { noWriter } from "../src/media/writer.js";
import { noStudio } from "../src/media/studio.js";
import { noOsv } from "../src/engineering/deps.js";
import { noSemgrep } from "../src/engineering/scan.js";
import pg from "pg";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { disabledPrices } from "../src/paper/prices.js";
import { hashPassword } from "../src/auth.js";
import { loadConfig, type Config } from "../src/config.js";
import { createPool, type Db } from "../src/db.js";
import { migrate } from "../src/migrate.js";
import type { AgentRuntime } from "../src/runtime/index.js";
import type { AppDeps } from "../src/app.js";

export const OWNER_URL = process.env.TEST_DATABASE_URL ?? "postgres://rowjow:test@127.0.0.1:5433/rowjow_test";
export const APP_URL = process.env.TEST_APP_DATABASE_URL ?? "postgres://rowjow_app:test-app-password@127.0.0.1:5433/rowjow_test";
export const OWNER = { username: "joe", password: "correct horse battery staple" };

export interface TestCtx {
  app: FastifyInstance;
  db: Db;
  ownerDb: pg.Client;
  config: Config;
  close: () => Promise<void>;
}

/** Fresh schema, all migrations, one owner, and an app connected as the least-privilege role. */
/** Tests run as if in the month's last hour, so the day's share of the budget is the whole cap and no test depends on the date. */
const monthsLastHour = () => { const n = new Date(); return new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth() + 1, 0, 23)); };

export async function setup(stopFile = `/tmp/rowjow-test-stop-${process.pid}`, opts: { runtime?: AgentRuntime } & Partial<Pick<AppDeps, "model" | "local" | "clock" | "search" | "fetchPage" | "sandbox" | "semgrep" | "osv" | "workspaces" | "voice" | "renderer" | "mediaDir" | "footage" | "music" | "writer" | "studio" | "motion" | "publisher" | "channelWriter" | "gpuIdle" | "prices" | "backups" | "keeper" | "drafter">> = {}): Promise<TestCtx> {
  const ownerDb = new pg.Client({ connectionString: OWNER_URL });
  await ownerDb.connect();
  await ownerDb.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
  await migrate(OWNER_URL, APP_URL);
  await ownerDb.query("INSERT INTO owners (username, password_hash) VALUES ($1, $2)", [OWNER.username, await hashPassword(OWNER.password)]);

  const config = loadConfig({
    NODE_ENV: "test",
    DATABASE_URL: OWNER_URL,
    APP_DATABASE_URL: APP_URL,
    STOP_FILE: stopFile,
  });
  const db = createPool(APP_URL);
  const app = await buildApp({ config, db, prices: disabledPrices, semgrep: noSemgrep, osv: noOsv, music: noMusicMaker, writer: noWriter, studio: noStudio, motion: noMotion, publisher: noPublisher, channelWriter: noChannelWriter, gpuIdle: async () => true, drafter: noDrafter, local: noLocal, clock: monthsLastHour, ...opts });
  return {
    app,
    db,
    ownerDb,
    config,
    close: async () => {
      await app.close();
      await db.end();
      await ownerDb.end();
    },
  };
}

export async function login(app: FastifyInstance): Promise<string> {
  const res = await app.inject({ method: "POST", url: "/auth/login", payload: OWNER });
  if (res.statusCode !== 200) throw new Error(`login failed: ${res.statusCode} ${res.body}`);
  const cookie = res.cookies.find((c) => c.name === "rj_session");
  return `rj_session=${cookie!.value}`;
}

export async function lastAudit(ownerDb: pg.Client): Promise<Record<string, unknown>> {
  const res = await ownerDb.query("SELECT * FROM audit_events ORDER BY seq_no DESC LIMIT 1");
  return res.rows[0];
}
