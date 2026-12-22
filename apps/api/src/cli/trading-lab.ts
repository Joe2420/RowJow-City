import { readTradesFeed, type Trade } from "@rowjow/trading-lab";
import { openTradeDb } from "@rowjow/trading-lab/explore";
import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { loadConfig } from "../config.js";
import { createPool } from "../db.js";
import { loadDotEnv } from "../env.js";
import { runLab } from "../lab.js";
import { explainDbError } from "./db-hint.js";

//   pnpm lab check   reads the trades feed and prints a summary (no database needed)
//   pnpm lab run     one Lab pass: store new trades, publish a new playbook, log the changes
//   pnpm lab run --full   the same, but re-read the whole feed so corrected older trades replace stored ones
//   pnpm lab explore results by hour, weekday, direction, timeframe, session, account and holding
//                    time, plus each setup's worst drawdown; saves .rowjow/lab/trades.parquet
//   pnpm lab sql "SELECT ..."  your own question over the `trades` table (read-only)
// explore and sql read the trades the Lab already stored (run `pnpm lab run` first); they use DuckDB.
// Needs TRADES_FEED_URL and TRADES_FEED_TOKEN in .env. The token is never printed.
loadDotEnv();
const url = process.env.TRADES_FEED_URL ?? "";
const token = process.env.TRADES_FEED_TOKEN ?? "";
const cmd = process.argv[2] ?? "check";
if ((cmd === "check" || cmd === "run") && (!url || !token)) {
  console.error("Add TRADES_FEED_URL and TRADES_FEED_TOKEN to .env first.");
  process.exit(1);
}
const pct = (x: number) => `${Math.round(x * 100)}%`;

if (cmd === "check") {
  const res = await readTradesFeed({ url, token }, null).catch((e: Error) => {
    console.error(`Trades feed failed: ${e.message}${/401|403/.test(e.message) ? " (the token in .env does not match the secret in Lovable)" : ""}`);
    process.exit(1);
  });
  const t = res.trades;
  console.log(`Trades feed OK: ${t.length} trades read, ${res.skipped} skipped.`);
  if (res.skipped) {
    console.log("  Skipped because:");
    for (const [why, k] of Object.entries(res.skipReasons).sort((a, b) => b[1] - a[1]).slice(0, 12)) console.log(`    ${k}  ${why}`);
  }
  if (t.length) {
    const count = (f: (x: (typeof t)[number]) => string) => Object.entries(t.reduce<Record<string, number>>((m, x) => ((m[f(x)] = (m[f(x)] ?? 0) + 1), m), {})).map(([k, v]) => `${k} ${v}`).join(", ");
    console.log(`  From ${t[0]!.closedAt} to ${t.at(-1)!.closedAt}`);
    console.log(`  Accounts: ${count((x) => x.account ?? "none")}`);
    console.log(`  Bot accounts: ${count((x) => (x.source === "bot" ? x.account ?? "none" : "manual"))}`);
    console.log(`  Bot or manual: ${count((x) => x.source)}`);
    console.log(`  Win rate: ${pct(t.filter((x) => x.outcome === "win").length / t.length)}, with R: ${t.filter((x) => x.r !== null).length}`);
  }
} else if (cmd === "run") {
  const config = loadConfig();
  const db = createPool(config.APP_DATABASE_URL);
  try {
    const push = process.env.PLAYBOOK_PUSH_URL && process.env.PLAYBOOK_PUSH_TOKEN ? { url: process.env.PLAYBOOK_PUSH_URL, token: process.env.PLAYBOOK_PUSH_TOKEN } : undefined;
    const full = process.argv.includes("--full");
    const r = await runLab(db, { feedUrl: url, feedToken: token, stopFile: config.STOP_FILE, full, ...(push ? { push } : {}) }).catch(explainDbError);
    if (!r.ran) console.log(`Trading Lab did not run: ${r.reason}.`);
    else {
      console.log(`Trading Lab: ${r.newTrades} new trades, ${r.tradesSeen} in total. Keep ${r.playbook.keep.length}, testing ${r.playbook.testing.length}, dump ${r.playbook.dump.length}, avoid ${r.playbook.avoid.length}.`);
      const line = (s: { asset: string; indicators: string; trades: number; winRate: number; expectancy: number; unit: string; verdict: string; reason: string }) =>
        `${s.verdict.padEnd(7)} ${s.asset === "ALL" ? "" : `${s.asset} `}${s.indicators}: ${s.trades} trades, win ${pct(s.winRate)}, ${s.expectancy.toFixed(2)} ${s.unit}/trade (${s.reason})`;
      // Grouped the way joe reads it: each indicator, then the coins it trades.
      const perCoin = [...r.playbook.keep, ...r.playbook.testing, ...r.playbook.dump];
      for (const f of r.playbook.families ?? []) {
        console.log(line(f));
        const tl = r.playbook.timeline?.[f.indicators];
        if (tl?.length) {
          console.log("    version timeline (in version order, each compared with the one before):");
          for (const v of tl) {
            const d = v.vsPrevious === null ? "" : ` (${v.vsPrevious >= 0 ? "+" : ""}${v.vsPrevious.toFixed(2)} vs previous)`;
            console.log(`      ${v.firstTradeAt.slice(0, 10)}  ${v.version.padEnd(14)} ${String(v.trades).padStart(4)} trades  ${v.expectancy.toFixed(2)} ${v.unit}/trade  ${v.trend.toUpperCase()}${d}${v.bestSoFar ? "  <- best with enough trades" : ""}`);
          }
        }
        for (const v of (r.playbook.versions ?? []).filter((v) => v.indicators.startsWith(`${f.indicators} `))) console.log(`    version ${line(v)}`);
        const coins = perCoin.filter((s) => s.indicators === f.indicators).sort((x, y) => y.expectancy - x.expectancy);
        for (const s of coins.slice(0, 12)) console.log(`      ${line(s)}`);
        if (coins.length > 12) console.log(`      ...and ${coins.length - 12} more coins`);
      }
      const rs = r.playbook.research;
      if (rs) {
        const sign = (x: number | null) => (x === null ? "n/a" : `${x >= 0 ? "+" : ""}${x.toFixed(2)} R`);
        console.log("\nReady for a tiny real account? (advice only; switching is your call in the app)");
        const shown = rs.readiness.filter((x) => x.status !== "not_yet").slice(0, 15);
        if (!shown.length) console.log("  Nothing has passed the backtest bars yet. Closest:");
        for (const x of (shown.length ? shown : rs.readiness.slice(0, 5)))
          console.log(`  ${x.status.replace("_", " ").toUpperCase().padEnd(15)} ${x.bot}${x.asset === "ALL" ? " (all coins)" : ` on ${x.asset}`}: ${x.stats.trades} trades, ${sign(x.stats.expectancy)}/trade, unseen ${sign(x.checkExp)}, PF ${x.stats.profitFactor?.toFixed(2) ?? "n/a"}, worst drawdown ${x.stats.maxDrawdownR.toFixed(1)} R, ${x.stats.worstLosingRun} losses in a row. ${x.reasons.join("; ")}`);
        console.log("\nFilters tried (picked on older trades, checked on the newest 30%):");
        if (!rs.filters.length) console.log("  None worth trying yet.");
        for (const f of rs.filters.slice(0, 15))
          console.log(`  ${f.result.replace("_", " ").toUpperCase().padEnd(9)} ${f.family}: ${f.filter} (keeps ${pct(f.keeps)}) unseen ${sign(f.checkExp)} vs ${sign(f.checkExpWithout)} without, over ${f.checkTrades} trades`);
      }
      if (r.unchanged) console.log("No new or changed trades since the last run; the playbook stands.");
      if (r.readiness?.length) console.log(`Readiness changes: ${r.readiness.join("; ")}`);
      if (r.pushed && r.pushed !== "off") console.log(`Playbook sent to the bot: ${r.pushed}.`);
      console.log(`${r.changes.length} change(s) since the last run, logged in the audit log.`);
    }
  } finally {
    await db.end();
  }
} else if (cmd === "explore" || cmd === "sql") {
  const config = loadConfig();
  const db = createPool(config.APP_DATABASE_URL);
  let trades: Trade[];
  try {
    trades = (await db.query<{ trade: Trade }>("SELECT trade FROM trading_lab_trades ORDER BY closed_at").catch(explainDbError)).rows.map((r) => r.trade);
  } finally {
    await db.end();
  }
  if (!trades.length) {
    console.log("The Lab has no trades stored yet. Run `pnpm lab run` first.");
    process.exit(0);
  }
  let root = process.cwd();
  while (!existsSync(path.join(root, "pnpm-workspace.yaml")) && path.dirname(root) !== root) root = path.dirname(root);
  const dir = path.join(root, ".rowjow", "lab");
  mkdirSync(dir, { recursive: true });
  const parquetPath = path.join(dir, "trades.parquet");
  const tdb = await openTradeDb(trades, { parquetPath: cmd === "explore" ? parquetPath : undefined });
  try {
    if (cmd === "sql") {
      const sql = process.argv.slice(3).join(" ");
      if (!sql.trim()) {
        console.error('Usage: pnpm lab sql "SELECT setup, count(*), avg(r) FROM trades GROUP BY 1 ORDER BY 3 DESC"');
        console.error("Columns: " + "id, asset, direction, opened_at, closed_at, pnl, r, outcome, setup, indicators, timeframe, session, account, source, hour_local, weekday_local, hold_minutes");
        process.exit(1);
      }
      const rows = await tdb.query(sql).catch((e: Error) => {
        console.error(e.message);
        process.exit(1);
      });
      console.table(rows);
    } else {
      const r2 = (x: number | null) => (x === null ? "  -  " : `${x >= 0 ? "+" : ""}${x.toFixed(2)}`);
      console.log(`${tdb.trades} trades. Avg R and total R count only trades that have an R result; fewer than 20 trades is marked "few".`);
      for (const b of await tdb.breakdowns()) {
        console.log(`\n${b.title}`);
        for (const row of b.rows) {
          console.log(`  ${row.group.padEnd(16)} ${String(row.trades).padStart(5)} trades  win ${pct(row.winRate).padStart(4)}  avg ${r2(row.avgR)} R  total ${r2(row.totalR)} R  pnl ${row.pnl.toFixed(0)}${row.trades < 20 ? "  (few)" : ""}`);
        }
      }
      const risk = await tdb.setupRisk(20);
      if (risk.length) {
        console.log("\nWorst drawdown per setup (20+ trades with R), deepest first");
        for (const x of risk.slice(0, 15)) {
          console.log(`  ${x.setup.slice(0, 40).padEnd(40)} ${String(x.trades).padStart(5)} trades  total ${r2(x.totalR)} R  drawdown -${x.maxDrawdownR.toFixed(2)} R  worst run ${x.worstLosingStreak} losses`);
        }
      }
      console.log(`\nSaved ${path.relative(process.cwd(), parquetPath)} (opens in DuckDB, Excel Power Query, Python and most data tools).`);
      console.log('Ask your own question: pnpm lab sql "SELECT asset, count(*), avg(r) FROM trades GROUP BY 1 ORDER BY 3 DESC"');
    }
  } finally {
    tdb.close();
  }
} else {
  console.error("Usage: pnpm lab check | run | explore | sql \"SELECT ...\"");
  process.exit(1);
}
