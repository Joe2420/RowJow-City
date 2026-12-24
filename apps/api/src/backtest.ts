import { STRATEGIES, familyInterval, strategyById, testAll, type Bar, type Playbook, type StrategyTest } from "@rowjow/trading-lab";
import { recordAudit } from "./audit.js";
import type { Db } from "./db.js";
import { withTransaction } from "./db.js";
import { symbolFor } from "./paper/engine.js";
import type { PriceSource } from "./paper/prices.js";
import { readStop } from "./stop.js";

/**
 * The backtest agent (Backtesting house in the Trading village). It asks the
 * Trading Lab which coins and candle lengths the bots actually trade, replays
 * public market history through every strategy it knows, and stores what it
 * would have traded so the owner can watch it on the trading screen. No model
 * calls, no broker, no order. Obeys the emergency stop and the Backtesting
 * kill switch.
 */

export const BACKTEST_AGENT = {
  name: "Backtest agent",
  /** Candles per market: two pages of Bybit's public kline endpoint. */
  bars: 2000,
  /** Markets per pass, so one pass stays light on joe's PC. */
  maxTargets: 4,
} as const;

export interface Target { symbol: string; intervalMin: number; family: string | null; reason: string }

/**
 * What the agent tests: the coins and candle lengths behind the Lab's kept
 * and still-testing setups, most-traded first. Without a playbook it falls
 * back to BTC and ETH on 15-minute candles.
 */
export function pickTargets(playbook: Playbook | null, max: number = BACKTEST_AGENT.maxTargets): Target[] {
  const out: Target[] = [];
  const seen = new Set<string>();
  const setups = playbook ? [...playbook.keep, ...playbook.testing].filter((s) => s.asset !== "ALL").sort((a, b) => (a.verdict === b.verdict ? b.trades - a.trades : a.verdict === "keep" ? -1 : 1)) : [];
  for (const s of setups) {
    const symbol = symbolFor(s.asset);
    const intervalMin = familyInterval(s.indicators);
    if (!symbol || !intervalMin) continue;
    const key = `${symbol}|${intervalMin}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ symbol, intervalMin, family: s.indicators, reason: `The Lab ${s.verdict === "keep" ? "keeps" : "is testing"} ${s.indicators} on ${s.asset} (${s.trades} bot trades); does a simple strategy beat it on the same candles?` });
    if (out.length >= max) break;
  }
  if (!out.length) {
    for (const symbol of ["BTCUSDT", "ETHUSDT"]) out.push({ symbol, intervalMin: 15, family: null, reason: "No Lab setups yet, so the agent starts with the two biggest coins." });
  }
  return out;
}

/** Up to `count` closed candles, oldest first, in pages of 1000. */
export async function fetchBars(prices: PriceSource, symbol: string, intervalMin: number, count: number, now = Date.now()): Promise<Bar[]> {
  const step = intervalMin * 60_000;
  const lastClosed = Math.floor(now / step) * step - step;
  let start = lastClosed - (count - 1) * step;
  const byT = new Map<number, Bar>();
  while (start <= lastClosed && byT.size < count) {
    const page = await prices.candles(symbol, intervalMin, { start, limit: 1000 });
    if (!page.length) break;
    for (const k of page) if (k.t <= lastClosed) byT.set(k.t, k);
    const newest = page.at(-1)!.t;
    if (newest < start) break;
    start = newest + step;
  }
  return [...byT.values()].sort((a, b) => a.t - b.t).slice(-count);
}

export interface BatchResult { batchId: string; symbol: string; intervalMin: number; bars: number; tests: StrategyTest[] }

/** Tests every strategy on one market and stores the batch and its runs. */
export async function runBatch(db: Db, prices: PriceSource, target: Target, source: "agent" | "owner", opts: { strategies?: string[]; bars?: number; now?: number } = {}): Promise<BatchResult> {
  const bars = await fetchBars(prices, target.symbol, target.intervalMin, opts.bars ?? BACKTEST_AGENT.bars, opts.now);
  if (bars.length < 300) throw new Error(`Only ${bars.length} candles for ${target.symbol}; a backtest needs at least 300.`);
  const strategies = opts.strategies?.length ? opts.strategies.map((id) => strategyById(id)).filter((s) => !!s) : STRATEGIES;
  const tests = testAll(bars, target.intervalMin, strategies);
  const batchId = await withTransaction(db, async (tx) => {
    const b = await tx.query<{ id: string }>(
      `INSERT INTO backtest_batches (source, symbol, interval_min, reason, family, from_t, to_t, bars, candles)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
      [source, target.symbol, target.intervalMin, target.reason.slice(0, 400), target.family, new Date(bars[0]!.t), new Date(bars.at(-1)!.t), bars.length,
        JSON.stringify(bars.map((k) => [k.t, k.o, k.h, k.l, k.c]))],
    );
    const id = b.rows[0]!.id;
    for (const [rank, t] of tests.entries()) {
      await tx.query(
        `INSERT INTO backtest_runs (batch_id, rank, strategy, name, params, description, verdict, reason, in_sample, out_sample, stats, trades, equity, overlays, tried)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
        [id, rank, t.strategy, t.name, JSON.stringify(t.params), t.description, t.verdict, t.reason, JSON.stringify(t.inSample), JSON.stringify(t.outOfSample),
          JSON.stringify(t.full.stats), JSON.stringify(t.full.trades), JSON.stringify(t.full.equity), JSON.stringify(t.full.overlays), JSON.stringify(t.tried)],
      );
    }
    const best = tests[0];
    await recordAudit(tx, {
      actorType: source === "owner" ? "owner" : "system", action: "backtest.batch_completed", targetType: "department", targetId: null, outcome: "succeeded",
      args: { batchId: id, symbol: target.symbol, intervalMin: target.intervalMin, bars: bars.length, best: best ? { strategy: best.strategy, verdict: best.verdict, outOfSampleR: best.outOfSample.netR } : null },
    });
    return id;
  });
  return { batchId, symbol: target.symbol, intervalMin: target.intervalMin, bars: bars.length, tests };
}

export type AgentPass = { ran: false; reason: string } | { ran: true; batches: BatchResult[]; failed: string[] };

/** One pass of the backtest agent over the Lab's markets. */
export async function runBacktestAgent(db: Db, prices: PriceSource, cfg: { stopFile: string; now?: number }): Promise<AgentPass> {
  if (!prices.enabled) return { ran: false, reason: "market data is switched off (PAPER=off)" };
  const stop = await readStop(db, cfg.stopFile);
  if (stop.globalStop || stop.stopFile) return { ran: false, reason: "emergency stop is on" };
  const killed = await db.query(
    `SELECT 1 FROM kill_switches k JOIN departments d ON k.scope_type = 'department' AND k.scope_id = d.id::text
      WHERE k.active AND d.name = 'Backtesting' LIMIT 1`,
  );
  if (killed.rowCount) return { ran: false, reason: "Backtesting kill switch is on" };
  const pb = await db.query<{ playbook: Playbook }>("SELECT playbook FROM trading_lab_playbooks ORDER BY id DESC LIMIT 1");
  const batches: BatchResult[] = [];
  const failed: string[] = [];
  for (const t of pickTargets(pb.rows[0]?.playbook ?? null)) {
    try {
      batches.push(await runBatch(db, prices, t, "agent", { ...(cfg.now ? { now: cfg.now } : {}) }));
    } catch (e) {
      failed.push(`${t.symbol} ${t.intervalMin}m: ${(e as Error).message}`);
    }
  }
  return { ran: true, batches, failed };
}
