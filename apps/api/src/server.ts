import { loadDotEnv } from "./env.js";
import { buildApp } from "./app.js";
import { loadConfig } from "./config.js";
import { createPool } from "./db.js";
import { settleOpen } from "./paper/desk.js";
import { BybitPrices } from "./paper/prices.js";
import { autopilotTick } from "./autopilot.js";
import { runLab } from "./lab.js";

loadDotEnv();
const config = loadConfig();
const db = createPool(config.APP_DATABASE_URL);
const app = await buildApp({ config, db });

if (config.API_HOST !== "127.0.0.1" && config.API_HOST !== "localhost" && config.API_HOST !== "::1") {
  app.log.warn(`API_HOST is ${config.API_HOST}: the Town API should listen on localhost only until a hosted deployment is approved.`);
}

await app.listen({ host: config.API_HOST, port: config.API_PORT });

// The Townhall autopilot: once a minute, decide what the Townhall may decide and keep departments busy.
let ticking = false;
const autopilot = setInterval(() => {
  if (ticking) return;
  ticking = true;
  autopilotTick(db, config.STOP_FILE, config.USD_PER_EUR)
    .then((r) => { if (r.approved.length || r.calledMeeting || r.closedMeeting || r.idleTasks.length || r.completed.length) app.log.info({ autopilot: r }, "townhall autopilot"); })
    .catch((err) => app.log.error(err, "townhall autopilot failed"))
    .finally(() => { ticking = false; });
}, 60_000);

// Trading OS paper desk: close paper trades that hit their stop or target. Paper only; no broker.
let settleTimer: NodeJS.Timeout | null = null;
if (config.PAPER === "on") {
  const prices = new BybitPrices(config.PAPER_PRICES_URL);
  let busy = false;
  settleTimer = setInterval(() => {
    if (busy) return;
    busy = true;
    settleOpen(db, prices, config.STOP_FILE)
      .then((r) => { if (r.closed) app.log.info(`paper desk: closed ${r.closed} paper trade(s)`); })
      .catch((e) => app.log.warn(`paper desk: ${(e as Error).message}`))
      .finally(() => { busy = false; });
  }, 60_000);
}

// Trading Lab: read new trades and rebuild the playbook on its own (joe, 16 Dec 2026: "constantly check").
// Needs TRADES_FEED_URL and TRADES_FEED_TOKEN; LAB_EVERY_MINUTES=0 turns it off. No model calls, never trades.
let labTimer: NodeJS.Timeout | null = null;
const feedUrl = process.env.TRADES_FEED_URL ?? "";
const feedToken = process.env.TRADES_FEED_TOKEN ?? "";
const labEvery = Number(process.env.LAB_EVERY_MINUTES ?? "60");
if (feedUrl && feedToken && Number.isFinite(labEvery) && labEvery > 0) {
  const push = process.env.PLAYBOOK_PUSH_URL && process.env.PLAYBOOK_PUSH_TOKEN ? { url: process.env.PLAYBOOK_PUSH_URL, token: process.env.PLAYBOOK_PUSH_TOKEN } : undefined;
  let labBusy = false;
  const labPass = () => {
    if (labBusy) return;
    labBusy = true;
    runLab(db, { feedUrl, feedToken, stopFile: config.STOP_FILE, ...(push ? { push } : {}) })
      .then((r) => {
        if (!r.ran) app.log.info(`trading lab: did not run (${r.reason})`);
        else if (!r.unchanged) app.log.info(`trading lab: ${r.newTrades} new trade(s), ${r.changes.length} change(s)${r.readiness?.length ? `; ${r.readiness.join("; ")}` : ""}${r.pushed && r.pushed !== "off" ? `; playbook to the bot: ${r.pushed}` : ""}`);
      })
      .catch((e) => app.log.warn(`trading lab: ${(e as Error).message}`))
      .finally(() => { labBusy = false; });
  };
  setTimeout(labPass, 30_000);
  labTimer = setInterval(labPass, Math.max(5, labEvery) * 60_000);
}

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, async () => {
    clearInterval(autopilot);
    if (labTimer) clearInterval(labTimer);
    if (settleTimer) clearInterval(settleTimer);
    await app.close();
    await db.end();
    process.exit(0);
  });
}
