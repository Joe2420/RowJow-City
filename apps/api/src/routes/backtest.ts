import { ema, atr, type Bar, type Playbook } from "@rowjow/trading-lab";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import type { AppDeps } from "../app.js";
import { requireOwner } from "../auth.js";
import { BACKTEST_AGENT, backtestCrew, runBacktestAgent, runBatch } from "../backtest.js";
import { LIBRARY_PASS, libraryView } from "../strategy-library.js";
import { symbolFor } from "../paper/engine.js";
import { allStats, openPositions, shadow } from "../paper/desk.js";
import { PriceError } from "../paper/prices.js";
import { tradingDesk, tradingFloor } from "../trading-desk.js";

/**
 * Owner-only views of the Trading village: the backtest agent's runs for the
 * trading screen, and one status board that shows how the village's houses
 * feed each other. Read only, except "run a backtest now", which only reads
 * public market data. Nothing here can trade.
 */

const Uuid = z.object({ id: z.string().uuid() });
const RunBody = z.object({
  symbol: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{2,24}(USDT|USDC)$/, "a USDT or USDC pair, e.g. BTCUSDT"),
  intervalMin: z.union([z.literal(5), z.literal(15), z.literal(30), z.literal(60), z.literal(240)]),
});

type HouseStatus = "working" | "idle" | "attention";
interface House { name: string; status: HouseStatus; headline: string; lines: string[] }

const signed = (x: number, d = 2) => `${x >= 0 ? "+" : ""}${x.toFixed(d)}`;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** "5 min ago", "3 h ago", "2 days ago". */
export function ago(d: Date, now = Date.now()): string {
  const m = Math.max(0, Math.round((now - d.getTime()) / 60_000));
  if (m < 60) return `${m} min ago`;
  if (m < 48 * 60) return `${Math.round(m / 60)} h ago`;
  return `${Math.round(m / 1440)} days ago`;
}

/** Trend or chop from candles: price against its 200-candle average, and how far it moves per candle. */
export function marketRegime(bars: readonly Bar[]): { regime: "uptrend" | "downtrend" | "range"; atrPct: number; vsTrendPct: number } | null {
  if (bars.length < 220) return null;
  const e = ema(bars.map((b) => b.c), 200);
  const a = atr(bars, 14);
  const i = bars.length - 1;
  const last = bars[i]!.c;
  const trend = e[i]!;
  const slope = (trend - e[i - 20]!) / trend;
  const vs = (last - trend) / trend;
  const regime = vs > 0.01 && slope > 0.002 ? "uptrend" : vs < -0.01 && slope < -0.002 ? "downtrend" : "range";
  return { regime, atrPct: Math.round(((a[i] ?? 0) / last) * 10000) / 100, vsTrendPct: Math.round(vs * 10000) / 100 };
}

export function backtestRoutes({ config, db, prices }: AppDeps): FastifyPluginAsync {
  let busy = false;
  return async (app) => {
    app.addHook("preHandler", requireOwner(db));

    // The agent's recent batches, each with its strategies ranked (no candles).
    app.get("/trading/backtests", async () => {
      const batches = await db.query(
        `SELECT b.id, b.created_at, b.source, b.agent, b.symbol, b.interval_min, b.reason, b.family, b.from_t, b.to_t, b.bars,
                coalesce(json_agg(json_build_object('id', r.id, 'rank', r.rank, 'strategy', r.strategy, 'name', r.name, 'verdict', r.verdict,
                  'reason', r.reason, 'params', r.params, 'description', r.description, 'inSample', r.in_sample, 'outOfSample', r.out_sample, 'stats', r.stats) ORDER BY r.rank)
                  FILTER (WHERE r.id IS NOT NULL), '[]') AS runs
           FROM backtest_batches b LEFT JOIN backtest_runs r ON r.batch_id = b.id
          GROUP BY b.id ORDER BY b.created_at DESC LIMIT 40`,
      );
      return { enabled: prices.enabled, running: busy || backtestCrew().busy, crew: backtestCrew().members, agent: { ...BACKTEST_AGENT, bars: LIBRARY_PASS.bars }, everyHours: config.BACKTEST_EVERY_HOURS, batches: batches.rows };
    });

    // One batch for the trading screen: candles, and every strategy's trades, equity and chart lines.
    app.get("/trading/backtests/:id", async (req, reply) => {
      const { id } = Uuid.parse(req.params);
      const b = await db.query("SELECT id, created_at, source, symbol, interval_min, reason, family, from_t, to_t, bars, candles FROM backtest_batches WHERE id = $1", [id]);
      if (!b.rowCount) return reply.code(404).send({ error: "no_backtest" });
      const runs = await db.query(
        `SELECT id, rank, strategy, name, params, description, verdict, reason, in_sample AS "inSample", out_sample AS "outOfSample", stats, trades, equity, overlays, tried
           FROM backtest_runs WHERE batch_id = $1 ORDER BY rank`, [id]);
      return { ...b.rows[0], runs: runs.rows };
    });

    // Test every strategy on one market now (reads public candles only).
    app.post("/trading/backtests", async (req, reply) => {
      const body = RunBody.parse(req.body);
      if (!prices.enabled) return reply.code(424).send({ error: "paper_off", detail: "Market data is switched off (PAPER=off)." });
      if (busy) return reply.code(409).send({ error: "backtest_running" });
      busy = true;
      try {
        const r = await runBatch(db, prices, { symbol: body.symbol, intervalMin: body.intervalMin, family: null, reason: "You asked for this market." }, "owner");
        return reply.code(201).send({ batchId: r.batchId, bars: r.bars, best: r.tests[0] ? { strategy: r.tests[0].strategy, verdict: r.tests[0].verdict } : null });
      } catch (e) {
        const code = e instanceof PriceError ? e.code : "backtest_failed";
        return reply.code(424).send({ error: code, detail: (e as Error).message });
      } finally { busy = false; }
    });

    // Let the agent do a pass over the Lab's markets now.
    app.post("/trading/backtests/agent", async (_req, reply) => {
      if (busy || backtestCrew().busy) return reply.code(409).send({ error: "backtest_running" });
      busy = true;
      try {
        const r = await runBacktestAgent(db, prices, { stopFile: config.STOP_FILE });
        if (!r.ran) return reply.code(409).send({ error: "not_run", detail: r.reason });
        return reply.code(201).send({
          batches: r.markets.map((b) => ({ batchId: b.batchId, symbol: b.symbol, intervalMin: b.intervalMin, role: b.role })),
          changed: r.decisions.filter((d) => d.before !== d.after), tested: r.decisions.length, failed: r.failed,
        });
      } finally { busy = false; }
    });

    // The live desk: what each village agent is doing, beside one trade log and the latest activity.
    app.get("/trading/desk", async () => tradingDesk(db, { backtestBusy: busy || backtestCrew().busy, crew: backtestCrew().members, backtestEveryHours: config.BACKTEST_EVERY_HOURS, pricesOn: prices.enabled }));
    // The walk-in trading floor: the same desk, plus a price ticker, the trade of the day and a news wall.
    app.get("/trading/floor", async () => tradingFloor(db, { backtestBusy: busy || backtestCrew().busy, crew: backtestCrew().members, backtestEveryHours: config.BACKTEST_EVERY_HOURS, pricesOn: prices.enabled }));

    // The strategy library: every strategy the agent tried, its status and why.
    app.get("/trading/library", async () => libraryView(db));

    // How the village's houses are doing and what each hands to the next.
    app.get("/trading/village", async () => {
      const pbRow = (await db.query<{ created_at: Date; playbook: Playbook }>("SELECT created_at, playbook FROM trading_lab_playbooks ORDER BY id DESC LIMIT 1")).rows[0];
      const pb = pbRow?.playbook ?? null;
      const tradesRow = (await db.query<{ n: string; bots: string; last: Date | null; accounts: string }>(
        `SELECT count(*) AS n, count(*) FILTER (WHERE trade->>'source' = 'bot') AS bots, max(closed_at) AS last,
                count(DISTINCT trade->>'account') FILTER (WHERE trade->>'account' IS NOT NULL) AS accounts FROM trading_lab_trades`)).rows[0]!;
      const latest = await db.query<{ id: string; created_at: Date; symbol: string; interval_min: number; family: string | null; candles: Array<[number, number, number, number, number]>; best: { name: string; verdict: string; out: { netR: number; trades: number } } | null }>(
        `SELECT DISTINCT ON (b.symbol, b.interval_min) b.id, b.created_at, b.symbol, b.interval_min, b.family, b.candles,
                (SELECT json_build_object('name', r.name, 'verdict', r.verdict, 'out', r.out_sample) FROM backtest_runs r WHERE r.batch_id = b.id ORDER BY r.rank LIMIT 1) AS best
           FROM backtest_batches b ORDER BY b.symbol, b.interval_min, b.created_at DESC LIMIT 12`);
      const batchCount = Number((await db.query<{ n: string }>("SELECT count(*) AS n FROM backtest_batches")).rows[0]!.n);
      const open = await openPositions(db);
      const desk = await allStats(db);
      const sh = await shadow(db);

      const nTrades = Number(tradesRow.n);
      const journal: House = {
        name: "Trade Journal",
        status: nTrades ? "working" : "idle",
        headline: nTrades ? `${nTrades} trades stored` : "Waiting for the trades feed",
        lines: nTrades ? [`${tradesRow.bots} by the bots, ${nTrades - Number(tradesRow.bots)} by hand`, plural(Number(tradesRow.accounts), "account"), `last trade ${tradesRow.last ? ago(tradesRow.last) : "none"}`] : ["Set TRADES_FEED_URL and TRADES_FEED_TOKEN in .env."],
      };
      // What Backtesting hands back: does a simple rule beat the bots on the same coin and candles?
      const vsBots = latest.rows.flatMap((r) => {
        const setup = pb && r.family ? [...pb.keep, ...pb.testing].find((x) => x.indicators === r.family && symbolFor(x.asset) === r.symbol) : undefined;
        const bestRun = r.best;
        if (!setup || setup.unit !== "R" || !bestRun || bestRun.out.trades === 0) return [];
        const rule = bestRun.out.netR / bestRun.out.trades;
        return [`${r.symbol}: bots ${signed(setup.expectancy)}R/trade vs ${bestRun.name} ${signed(rule)}R unseen${rule > setup.expectancy && bestRun.verdict === "promising" ? " (worth a look)" : ""}`];
      });
      const bestFamily = pb?.families?.filter((f) => f.verdict === "keep").sort((a, b) => b.expectancy - a.expectancy)[0];
      const lab: House = {
        name: "Trading Lab",
        status: pb ? "working" : "idle",
        headline: pb ? `Keep ${pb.keep.length} · testing ${pb.testing.length} · dump ${pb.dump.length}` : "No playbook yet",
        lines: pb ? [
          bestFamily ? `best indicator: ${bestFamily.indicators} ${signed(bestFamily.expectancy)} ${bestFamily.unit}/trade` : "no indicator on keep yet",
          `${pb.research?.readiness.filter((r) => r.status === "ready").length ?? 0} bots ready for a tiny real account`,
          ...vsBots.slice(0, 2),
          `playbook updated ${ago(pbRow!.created_at)}`,
        ] : ["Runs every hour once the trades feed is set."],
      };
      const best = latest.rows.filter((r) => r.best).sort((a, b) => (b.best!.out.netR - a.best!.out.netR));
      const promising = latest.rows.filter((r) => r.best?.verdict === "promising");
      const lastRun = latest.rows.reduce<Date | null>((m, r) => (!m || r.created_at > m ? r.created_at : m), null);
      const library = await libraryView(db);
      const approvedNames = library.strategies.filter((x) => x.status === "approved");
      const yours = library.strategies.filter((x) => x.kind === "indicator");
      const backtesting: House = {
        name: "Backtesting",
        status: !prices.enabled ? "idle" : busy ? "working" : approvedNames.length || promising.length ? "working" : batchCount ? "attention" : "idle",
        headline: library.strategies.length
          ? `${library.counts.approved} approved · ${library.counts.testing} testing · ${library.counts.rejected + library.counts.retired} rejected`
          : batchCount ? `${promising.length} of ${latest.rows.length} markets have a promising strategy` : "No backtests yet",
        lines: [
          ...approvedNames.slice(0, 2).map((x) => `approved: ${x.name}${x.kind === "indicator" ? " (yours)" : ""}`),
          yours.length ? `your indicators: ${yours.filter((x) => x.status === "approved").length} worth including, ${yours.filter((x) => x.status === "rejected" || x.status === "retired").length} not, ${yours.filter((x) => x.status === "testing").length} undecided` : "",
          ...best.slice(0, approvedNames.length ? 1 : 3).map((r) => `${r.symbol} ${r.interval_min}m: ${r.best!.name} ${signed(r.best!.out.netR, 1)}R unseen (${r.best!.verdict.replace(/_/g, " ")})`),
          lastRun ? `last pass ${ago(lastRun)}` : prices.enabled ? "first pass starts shortly after the Town starts" : "market data is off (PAPER=off)",
        ].filter(Boolean),
      };
      const regimes = latest.rows.map((r) => ({ symbol: r.symbol, intervalMin: r.interval_min, ...marketRegime(r.candles.map(([t, o, h, l, c]) => ({ t, o, h, l, c }))) })).filter((r) => "regime" in r && r.regime);
      const intel: House = {
        name: "Market Intel",
        status: regimes.length ? "working" : "idle",
        headline: regimes.length ? `${regimes.filter((r) => r.regime === "range").length} of ${regimes.length} markets are ranging` : "Waiting for the backtest agent's candles",
        lines: regimes.slice(0, 4).map((r) => `${r.symbol} ${r.intervalMin}m: ${r.regime}, moves ${r.atrPct}% a candle`),
      };
      const discipline: House = {
        name: "Discipline Desk",
        status: pb?.avoid.length ? "working" : "idle",
        headline: pb ? `${plural(pb.avoid.length, "losing pattern")} blocked · ${plural(pb.dump.length, "setup")} dumped` : "No rules yet",
        lines: (pb?.avoid ?? []).slice(0, 3).map((a) => `skip ${a.asset} ${a.direction} on ${a.indicators}${a.session ? ` in ${a.session}` : ""} (${a.losses} of ${a.trades} lost)`),
      };
      const steps = Object.entries(pb?.timeline ?? {}).map(([family, tl]) => ({ family, last: tl.at(-1), best: tl.find((v) => v.bestSoFar) }));
      const academy: House = {
        name: "Trading Academy",
        status: steps.length ? "working" : "idle",
        headline: steps.length ? `${steps.length} indicators, ${steps.reduce((a, s) => a + (pb!.timeline![s.family]!.length), 0)} versions compared` : "No versions to compare yet",
        lines: steps.slice(0, 3).map((s) => `${s.family}: newest ${s.last?.version ?? "?"} is ${s.last?.trend.replace(/_/g, " ")}${s.best ? `; best so far ${s.best.version}` : ""}`),
      };
      const paper: House = {
        name: "Paper desk",
        status: open.length ? "working" : "idle",
        headline: `${open.length} open · ${desk.trades} closed ${signed(desk.totalR)}R`,
        lines: [sh.trades ? `playbook on the bot's trades: allowed ${signed(sh.followedResult)}, skipped ${signed(sh.skippedResult)} ${sh.unit}` : "no bot trades since the first playbook"],
      };
      return {
        houses: [journal, lab, backtesting, intel, discipline, academy, paper],
        // What each house hands to the next, in the order the work flows.
        flow: [
          { from: "Trade Journal", to: "Trading Lab", what: `${nTrades} closed trades` },
          { from: "Trading Lab", to: "Backtesting", what: "the coins and candle lengths the bots trade" },
          { from: "Backtesting", to: "Market Intel", what: "fresh candles, read as trend or range" },
          { from: "Backtesting", to: "Trading Lab", what: "which strategies are approved, and which of your indicators are worth including" },
          { from: "Trading Lab", to: "Discipline Desk", what: "losing patterns to block" },
          { from: "Trading Lab", to: "Trading Academy", what: "every version compared with the last" },
          { from: "Trading Lab", to: "Paper desk", what: "kept setups to test on live prices" },
        ],
      };
    });
  };
}
