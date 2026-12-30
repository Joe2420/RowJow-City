import path from "node:path";
import { recordAudit } from "./audit.js";
import { autoBackup } from "./auto-backup.js";
import { pgTool } from "./cli/pgtools.js";
import { loadDotEnv } from "./env.js";
import { buildApp } from "./app.js";
import { loadConfig } from "./config.js";
import { createPool } from "./db.js";
import { settleOpen } from "./paper/desk.js";
import { BybitPrices } from "./paper/prices.js";
import { releaseHolds } from "./budgets.js";
import { autopilotTick } from "./autopilot.js";
import { scheduleTick } from "./repeats.js";
import { bookFixedCosts } from "./fixed-costs.js";
import { judgeLessons } from "./lessons.js";
import { weedMemories } from "./memory.js";
import { applyResearchResults } from "./project-fill.js";
import { checkStopRules } from "./projects.js";
import { runLab } from "./lab.js";
import { lockPath, townLock } from "./town-up.js";
import { runBacktestAgent } from "./backtest.js";
import { runTrendStudy } from "./media/videolab.js";

loadDotEnv();
const config = loadConfig();
const db = createPool(config.APP_DATABASE_URL);
const backups = {
  dir: path.resolve(config.BACKUP_DIR ?? "../../backups"), everyHours: config.BACKUP_EVERY_HOURS,
  dump: (file: string) => pgTool("pg_dump", ["-Fc", "--no-owner", new URL(config.DATABASE_URL).pathname.slice(1)], config.DATABASE_URL, { stdoutFile: file }),
};
// `pnpm town` started this program, unless it was `pnpm dev`; it is the one that can stop everything and start it again.
const keeper = await townLock(lockPath(path.resolve("../..")));
const app = await buildApp({ config, db, backups, keeper: { running: () => keeper.running(), stop: (hours) => (hours ? keeper.askToPause(hours) : keeper.askToStop()) } });

if (config.API_HOST !== "127.0.0.1" && config.API_HOST !== "localhost" && config.API_HOST !== "::1") {
  app.log.warn(`API_HOST is ${config.API_HOST}: the Town API should listen on localhost only until a hosted deployment is approved.`);
}

// Money still held for model calls that were cut off when the Town last stopped is free again.
await releaseHolds(db).then((n) => { if (n) app.log.info(`released the holds of cut-off model calls on ${n} budget(s)`); }).catch((e) => app.log.warn(`budget holds: ${(e as Error).message}`));

await app.listen({ host: config.API_HOST, port: config.API_PORT });

// The Townhall autopilot: once a minute, decide what the Townhall may decide and keep departments busy.
let ticking = false;
const autopilot = setInterval(() => {
  if (ticking) return;
  ticking = true;
  // First what the owner planned: repeating tasks, and tasks that waited for another one. If it fails, the autopilot still runs.
  scheduleTick(db, config.STOP_FILE)
    .then((r) => { if (r.started.length || r.released.length) app.log.info({ schedule: r }, "planned tasks started"); }, (err) => app.log.error(err, "planned tasks failed"))
    // Bills that are due today, before anything reads the month's money.
    .then(() => bookFixedCosts(db))
    .then((r) => { if (r.length) app.log.info({ booked: r }, "fixed costs booked"); }, (err) => app.log.error(err, "booking fixed costs failed"))
    .then(() => autopilotTick(db, config.STOP_FILE, config.USD_PER_EUR))
    .then((r) => { if (r.approved.length || r.calledMeeting || r.closedMeeting || r.idleTasks.length || r.completed.length || r.projectSteps.length || r.ideaResearched || r.secondTries.length || r.setAside.length) app.log.info({ autopilot: r }, "townhall autopilot"); })
    // Projects whose stop rule is hit are paused (a kill switch on the project); the owner resumes or kills them.
    .then(() => checkStopRules(db, config.USD_PER_EUR))
    .then((paused) => { if (paused.length) app.log.warn({ paused }, "projects paused by their stop rule"); })
    // Accepted research fills in empty project plans and moves researched ideas on (no model calls).
    .then(() => applyResearchResults(db))
    .then((r) => { if (r.filled.length || r.ideas.length || r.dropped.length || r.proposed.length) app.log.info({ research: r }, "research results applied"); })
    // Lessons from sent-back work: start, keep or drop them by results (no model calls).
    .then(() => judgeLessons(db))
    .then((r) => { if (r.started.length || r.kept.length || r.dropped.length) app.log.info({ lessons: r }, "agent lessons judged"); })
    // Memories that keep going with sent-back work are dropped (no model calls).
    .then(() => weedMemories(db))
    .then((dropped) => { if (dropped.length) app.log.info({ dropped }, "agent memories dropped"); })
    .catch((err) => app.log.error(err, "townhall autopilot failed"))
    .finally(() => { ticking = false; });
}, 60_000);

// Calls sent at half price: fetch and book the answers that are in.
let settling = false;
const halfPrice = setInterval(() => {
  if (settling) return;
  settling = true;
  app.settleBatches()
    .then((r) => { if (r.ready || r.failed) app.log.info({ halfPrice: r }, "answers at half price came in"); }, (e) => app.log.warn(`half price: ${(e as Error).message}`))
    .finally(() => { settling = false; });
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

// Trading village: the three backtest agents (strategy hunter, indicator tester, critic) run every BACKTEST_EVERY_HOURS, side by side.
// Light (a few thousand candles, plain arithmetic), no model calls, never trades.
let backtestTimer: NodeJS.Timeout | null = null;
if (config.PAPER === "on" && config.BACKTEST_EVERY_HOURS > 0) {
  const prices = new BybitPrices(config.PAPER_PRICES_URL);
  let busy = false;
  const due = async () => {
    const last = (await db.query<{ at: Date | null }>("SELECT max(created_at) AS at FROM backtest_batches WHERE source = 'agent'")).rows[0]?.at;
    return !last || Date.now() - new Date(last).getTime() >= config.BACKTEST_EVERY_HOURS * 3_600_000;
  };
  const pass = () => {
    if (busy) return;
    busy = true;
    due()
      .then(async (yes) => {
        if (!yes) return;
        const r = await runBacktestAgent(db, prices, { stopFile: config.STOP_FILE });
        if (!r.ran) app.log.info(`backtest agent: did not run (${r.reason})`);
        else app.log.info(`backtest crew: tested ${r.markets.length} market(s), ${r.decisions.filter((d) => d.agent !== "critic").length} strateg${r.decisions.length === 1 ? "y" : "ies"}; ${r.decisions.filter((d) => d.agent !== "critic" && d.before !== d.after).length} changed status; critic reviewed ${r.critic?.reviewed ?? 0}, broke ${r.critic?.broken ?? 0}${r.failed.length ? `; failed: ${r.failed.join("; ")}` : ""}`);
      })
      .catch((e) => app.log.warn(`backtest agent: ${(e as Error).message}`))
      .finally(() => { busy = false; });
  };
  setTimeout(pass, 180_000).unref();
  backtestTimer = setInterval(pass, 30 * 60_000);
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
  // Once a day (and on the first pass) re-read the whole feed, so trades the app corrected later are picked up.
  let lastFullRead = 0;
  const labPass = () => {
    if (labBusy) return;
    labBusy = true;
    const full = Date.now() - lastFullRead >= 24 * 3600_000;
    runLab(db, { feedUrl, feedToken, stopFile: config.STOP_FILE, full, ...(push ? { push } : {}) })
      .then((r) => {
        if (r.ran && full) lastFullRead = Date.now();
        if (!r.ran) app.log.info(`trading lab: did not run (${r.reason})`);
        else if (!r.unchanged) app.log.info(`trading lab: ${r.newTrades} new trade(s), ${r.changes.length} change(s)${r.readiness?.length ? `; ${r.readiness.join("; ")}` : ""}${r.pushed && r.pushed !== "off" ? `; playbook to the bot: ${r.pushed}` : ""}`);
      })
      .catch((e) => app.log.warn(`trading lab: ${(e as Error).message}`))
      .finally(() => { labBusy = false; });
  };
  setTimeout(labPass, 30_000);
  labTimer = setInterval(labPass, Math.max(5, labEvery) * 60_000);
}

// Video Lab: a trend study once a week when a YouTube key is set (metadata only, no model calls, nothing posted).
let studyTimer: NodeJS.Timeout | null = null;
const ytKey = process.env.YOUTUBE_API_KEY ?? "";
if (ytKey) {
  const studyIfDue = async () => {
    const last = (await db.query<{ at: Date | null }>("SELECT max(created_at) AS at FROM media_trend_studies")).rows[0]?.at;
    if (last && Date.now() - new Date(last).getTime() < 7 * 86_400_000) return;
    const r = await runTrendStudy(db, { apiKey: ytKey, stopFile: config.STOP_FILE, calledBy: "system:video-lab" });
    app.log.info(r.ran ? `video lab: studied ${r.videos} shorts` : `video lab: no study (${r.reason})`);
  };
  const tick = () => { studyIfDue().catch((e) => app.log.warn(`video lab: ${(e as Error).message.replace(/key=[^&\s]+/g, "key=…")}`)); };
  setTimeout(tick, 60_000);
  studyTimer = setInterval(tick, 6 * 3_600_000);
}

// The channel desk: makes, plans and posts the channel's videos (joe, 26 Dec 2026). Posting needs BUFFER_API_KEY.
let channelBusy = false;
const channelRound = () => {
  if (channelBusy) return;
  channelBusy = true;
  app.channelPass()
    .then((r) => { if (r.queued || r.handedOver || r.tookBack || r.posted || r.results || r.making) app.log.info({ channel: r }, "channel desk"); })
    .catch((e) => app.log.error(e, "channel desk failed"))
    .finally(() => { channelBusy = false; });
};
setTimeout(channelRound, 90_000).unref();
const channelTimer = setInterval(channelRound, 5 * 60_000);

// A database backup once a day while the Town runs (no model calls). A failure is logged and tried again in an hour.
let backupTimer: NodeJS.Timeout | null = null;
if (config.BACKUP_EVERY_HOURS > 0) {
  let busy = false;
  const backup = () => {
    if (busy) return;
    busy = true;
    autoBackup(backups)
      .then(async (r) => {
        if (!r.file) return;
        app.log.info(`backup written: ${r.file} (${r.bytes} bytes)`);
        await recordAudit(db, { actorType: "system", action: "backup.run", args: { file: path.basename(r.file), bytes: r.bytes }, outcome: "succeeded" });
      })
      .catch(async (e) => {
        app.log.warn(`backup failed: ${(e as Error).message}`);
        await recordAudit(db, { actorType: "system", action: "backup.run", args: { error: (e as Error).message.slice(0, 300) }, outcome: "failed" }).catch(() => {});
      })
      .finally(() => { busy = false; });
  };
  setTimeout(backup, 120_000).unref();
  backupTimer = setInterval(backup, 3_600_000);
}

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, async () => {
    clearInterval(autopilot);
    clearInterval(halfPrice);
    if (labTimer) clearInterval(labTimer);
    if (backtestTimer) clearInterval(backtestTimer);
    if (studyTimer) clearInterval(studyTimer);
    if (settleTimer) clearInterval(settleTimer);
    clearInterval(channelTimer);
    if (backupTimer) clearInterval(backupTimer);
    await app.close();
    await db.end();
    process.exit(0);
  });
}
