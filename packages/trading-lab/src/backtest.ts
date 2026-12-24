/**
 * The Backtesting house's engine: replays historical candles through a
 * strategy, bar by bar, the way a careful trader would have traded it. Pure
 * and deterministic: no I/O, no model, no broker. The Town runs it on public
 * market data and shows every position it would have held.
 *
 * Fills are deliberately unflattering:
 * - a signal is read on a bar's close and filled at the next bar's open;
 * - when one bar touches both the stop and the target, the stop wins;
 * - every fill pays a taker fee plus slippage.
 */

export interface Bar { t: number; o: number; h: number; l: number; c: number }

export const BACKTEST_RULES = {
  startEquity: 10_000,
  /** Share of equity risked per trade (1R). */
  riskPct: 0.01,
  /** Taker fee per side (Bybit linear perpetuals) and slippage per side, as fractions of price. */
  feePct: 0.00055,
  slipPct: 0.0002,
  /** Share of the window used to pick parameters; the rest is the out-of-sample check. */
  inSample: 0.7,
  minTradesForVerdict: 8,
  /** Fewer unseen trades than this is too little to judge. */
  minOutOfSampleTrades: 6,
} as const;

export type Side = "long" | "short";
export type Series = Array<number | null>;

export interface StrategyParams { [k: string]: number }

export interface Strategy {
  id: string;
  name: string;
  /** One line a trader understands, with the parameters filled in. */
  describe(p: StrategyParams): string;
  /** Parameter sets the agent tries. The first is the default. */
  grid: StrategyParams[];
  /** Lines drawn on the chart (same length as the bars). */
  overlays(bars: readonly Bar[], p: StrategyParams): Record<string, Series>;
  /** Signal on the close of bar i, or null. Uses only bars up to i. */
  signal(i: number, bars: readonly Bar[], o: Record<string, Series>, p: StrategyParams): Side | null;
  /** Stop distance in ATRs and reward-to-risk for the target. */
  stopAtr: (p: StrategyParams) => number;
  rr: (p: StrategyParams) => number;
  /** Bars after which an open trade is closed at the next open. */
  maxBars: (p: StrategyParams) => number;
}

// --- Indicators -------------------------------------------------------------

export function ema(values: readonly number[], n: number): Series {
  const out: Series = new Array(values.length).fill(null);
  const k = 2 / (n + 1);
  let prev: number | null = null;
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[i]!;
    if (prev === null) {
      sum += v;
      if (i === n - 1) { prev = sum / n; out[i] = prev; }
      continue;
    }
    prev = v * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

/** Wilder's RSI. */
export function rsi(values: readonly number[], n: number): Series {
  const out: Series = new Array(values.length).fill(null);
  let gain = 0;
  let loss = 0;
  for (let i = 1; i < values.length; i++) {
    const d = values[i]! - values[i - 1]!;
    const g = Math.max(0, d);
    const l = Math.max(0, -d);
    if (i <= n) {
      gain += g; loss += l;
      if (i === n) { gain /= n; loss /= n; out[i] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss); }
      continue;
    }
    gain = (gain * (n - 1) + g) / n;
    loss = (loss * (n - 1) + l) / n;
    out[i] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
  }
  return out;
}

/** Wilder's average true range. */
export function atr(bars: readonly Bar[], n: number): Series {
  const out: Series = new Array(bars.length).fill(null);
  let prev: number | null = null;
  let sum = 0;
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i]!;
    const tr = i === 0 ? b.h - b.l : Math.max(b.h - b.l, Math.abs(b.h - bars[i - 1]!.c), Math.abs(b.l - bars[i - 1]!.c));
    if (prev === null) {
      sum += tr;
      if (i === n - 1) { prev = sum / n; out[i] = prev; }
      continue;
    }
    prev = (prev * (n - 1) + tr) / n;
    out[i] = prev;
  }
  return out;
}

/** Highest high and lowest low of the n bars before bar i (bar i excluded). */
export function donchian(bars: readonly Bar[], n: number): { upper: Series; lower: Series } {
  const upper: Series = new Array(bars.length).fill(null);
  const lower: Series = new Array(bars.length).fill(null);
  for (let i = n; i < bars.length; i++) {
    let hi = -Infinity;
    let lo = Infinity;
    for (let j = i - n; j < i; j++) { hi = Math.max(hi, bars[j]!.h); lo = Math.min(lo, bars[j]!.l); }
    upper[i] = hi;
    lower[i] = lo;
  }
  return { upper, lower };
}

const closes = (bars: readonly Bar[]) => bars.map((b) => b.c);
const crossedUp = (a: Series, b: Series, i: number) => i > 0 && a[i] != null && b[i] != null && a[i - 1] != null && b[i - 1] != null && a[i - 1]! <= b[i - 1]! && a[i]! > b[i]!;
const crossedDown = (a: Series, b: Series, i: number) => crossedUp(b, a, i);

// --- Strategies ---------------------------------------------------------------

export const STRATEGIES: readonly Strategy[] = [
  {
    id: "ema-trend",
    name: "EMA trend",
    describe: (p) => `Long when EMA ${p.fast} crosses above EMA ${p.slow}, short on the cross below. Stop ${p.stop} ATR, target ${p.rr}R.`,
    grid: [
      { fast: 9, slow: 21, stop: 1.5, rr: 2 },
      { fast: 12, slow: 26, stop: 2, rr: 2 },
      { fast: 20, slow: 50, stop: 2, rr: 3 },
      { fast: 9, slow: 50, stop: 1.5, rr: 2.5 },
    ],
    overlays: (bars, p) => ({ [`EMA ${p.fast}`]: ema(closes(bars), p.fast!), [`EMA ${p.slow}`]: ema(closes(bars), p.slow!) }),
    signal: (i, _bars, o, p) => {
      const f = o[`EMA ${p.fast}`]!;
      const s = o[`EMA ${p.slow}`]!;
      return crossedUp(f, s, i) ? "long" : crossedDown(f, s, i) ? "short" : null;
    },
    stopAtr: (p) => p.stop!,
    rr: (p) => p.rr!,
    maxBars: () => 96,
  },
  {
    id: "rsi-pullback",
    name: "RSI pullback",
    describe: (p) => `In an uptrend (price above EMA ${p.trend}) buy when RSI ${p.len} dips under ${p.low}; in a downtrend sell above ${100 - p.low!}. Stop ${p.stop} ATR, target ${p.rr}R.`,
    grid: [
      { len: 14, low: 30, trend: 200, stop: 1.5, rr: 1.5 },
      { len: 14, low: 35, trend: 100, stop: 1.5, rr: 2 },
      { len: 7, low: 25, trend: 200, stop: 1, rr: 2 },
      { len: 7, low: 30, trend: 50, stop: 1.5, rr: 1.5 },
    ],
    overlays: (bars, p) => ({ [`EMA ${p.trend}`]: ema(closes(bars), p.trend!), RSI: rsi(closes(bars), p.len!) }),
    signal: (i, bars, o, p) => {
      const tr = o[`EMA ${p.trend}`]![i];
      const r = o.RSI![i];
      const rPrev = o.RSI![i - 1];
      if (tr == null || r == null || rPrev == null) return null;
      const c = bars[i]!.c;
      if (c > tr && rPrev >= p.low! && r < p.low!) return "long";
      if (c < tr && rPrev <= 100 - p.low! && r > 100 - p.low!) return "short";
      return null;
    },
    stopAtr: (p) => p.stop!,
    rr: (p) => p.rr!,
    maxBars: () => 48,
  },
  {
    id: "breakout",
    name: "Range breakout",
    describe: (p) => `Long on a close above the ${p.len}-bar high, short on a close below the ${p.len}-bar low. Stop ${p.stop} ATR, target ${p.rr}R.`,
    grid: [
      { len: 20, stop: 2, rr: 2 },
      { len: 55, stop: 2, rr: 3 },
      { len: 34, stop: 1.5, rr: 2.5 },
      { len: 20, stop: 1, rr: 3 },
    ],
    overlays: (bars, p) => {
      const d = donchian(bars, p.len!);
      return { [`${p.len}-bar high`]: d.upper, [`${p.len}-bar low`]: d.lower };
    },
    signal: (i, bars, o, p) => {
      const hi = o[`${p.len}-bar high`]![i];
      const lo = o[`${p.len}-bar low`]![i];
      if (hi == null || lo == null) return null;
      const c = bars[i]!.c;
      const prev = bars[i - 1]!.c;
      const hiPrev = o[`${p.len}-bar high`]![i - 1];
      const loPrev = o[`${p.len}-bar low`]![i - 1];
      if (c > hi && (hiPrev == null || prev <= hiPrev)) return "long";
      if (c < lo && (loPrev == null || prev >= loPrev)) return "short";
      return null;
    },
    stopAtr: (p) => p.stop!,
    rr: (p) => p.rr!,
    maxBars: () => 120,
  },
];

export function strategyById(id: string): Strategy | undefined {
  return STRATEGIES.find((s) => s.id === id);
}

// --- Simulation -------------------------------------------------------------

export interface BacktestTrade {
  n: number;
  side: Side;
  /** Bar indexes and times (ms) of the fill. */
  entryBar: number; entryT: number; entry: number;
  exitBar: number; exitT: number; exit: number;
  stop: number; target: number;
  /** Position size in coins and the dollars risked (1R) at entry. */
  qty: number; riskUsd: number;
  reason: "stop" | "target" | "time" | "end";
  feesUsd: number;
  pnlUsd: number;
  /** Result in R after fees. */
  r: number;
  bars: number;
  /** Equity after the trade closed. */
  equityAfter: number;
  /** Lowest and highest open result while the trade was open, in R. */
  maeR: number; mfeR: number;
  /** True when the trade opened in the out-of-sample part of the window. */
  oos: boolean;
}

export interface BacktestStats {
  trades: number; wins: number; losses: number; winRate: number;
  netR: number; avgR: number; profitFactor: number | null;
  netUsd: number; returnPct: number; maxDrawdownPct: number;
  /** Per-bar Sharpe ratio, annualised from the bar length. */
  sharpe: number | null;
  avgBars: number; exposurePct: number; longestLosingStreak: number;
  longs: number; shorts: number; feesUsd: number;
}

export interface BacktestResult {
  strategy: string;
  params: StrategyParams;
  description: string;
  trades: BacktestTrade[];
  /** Mark-to-market equity at each bar's close. */
  equity: number[];
  overlays: Record<string, Series>;
  stats: BacktestStats;
}

const round = (x: number, d = 2) => Math.round(x * 10 ** d) / 10 ** d;

/**
 * Replays bars[from..to) with one position at a time. Indicators are computed
 * on the whole array so the first bars of a slice are warmed up, but a signal
 * on bar i only looks at bars up to i.
 */
export function runBacktest(
  bars: readonly Bar[], strategy: Strategy, params: StrategyParams,
  opts: { from?: number; to?: number; oosFrom?: number; intervalMin?: number } = {},
): BacktestResult {
  const from = Math.max(1, opts.from ?? 1);
  const to = Math.min(bars.length, opts.to ?? bars.length);
  const oosFrom = opts.oosFrom ?? Infinity;
  const R = BACKTEST_RULES;
  const overlays = strategy.overlays(bars, params);
  const atrs = atr(bars, 14);
  const trades: BacktestTrade[] = [];
  const equity: number[] = new Array(bars.length).fill(R.startEquity);
  let cash = R.startEquity;
  let pos: { side: Side; entryBar: number; entry: number; stop: number; target: number; qty: number; riskUsd: number; fees: number; mae: number; mfe: number } | null = null;
  let pending: Side | null = null;
  let barsInMarket = 0;
  const cost = R.feePct + R.slipPct;

  const close = (i: number, rawExit: number, reason: BacktestTrade["reason"], t: number) => {
    const p = pos!;
    const sign = p.side === "long" ? 1 : -1;
    // Slippage always works against the trade.
    const exit = rawExit * (1 - sign * R.slipPct);
    const fees = p.fees + exit * p.qty * R.feePct;
    const gross = sign * (exit - p.entry) * p.qty;
    const pnl = gross - fees;
    cash += pnl;
    trades.push({
      n: trades.length + 1, side: p.side, entryBar: p.entryBar, entryT: bars[p.entryBar]!.t, entry: round(p.entry, 8),
      exitBar: i, exitT: t, exit: round(exit, 8), stop: round(p.stop, 8), target: round(p.target, 8),
      qty: round(p.qty, 8), riskUsd: round(p.riskUsd), reason, feesUsd: round(fees), pnlUsd: round(pnl), r: round(pnl / p.riskUsd, 3),
      bars: i - p.entryBar + 1, equityAfter: round(cash), maeR: round(p.mae, 2), mfeR: round(p.mfe, 2), oos: p.entryBar >= oosFrom,
    });
    pos = null;
  };

  for (let i = from; i < to; i++) {
    const b = bars[i]!;
    // 1. Fill yesterday's signal at this bar's open.
    if (pending && !pos) {
      const a = atrs[i - 1];
      if (a && a > 0) {
        const sign = pending === "long" ? 1 : -1;
        const entry = b.o * (1 + sign * R.slipPct);
        const dist = a * strategy.stopAtr(params);
        const stop = entry - sign * dist;
        const target = entry + sign * dist * strategy.rr(params);
        const riskUsd = cash * R.riskPct;
        // Size so that a stop-out (plus both fees) loses about 1R.
        const qty = riskUsd / (dist + entry * cost * 2);
        if (qty > 0 && Number.isFinite(qty)) pos = { side: pending, entryBar: i, entry, stop, target, qty, riskUsd, fees: entry * qty * R.feePct, mae: 0, mfe: 0 };
      }
    }
    pending = null;
    // 2. Manage the open position inside this bar.
    if (pos) {
      barsInMarket++;
      const p = pos;
      const long = p.side === "long";
      const risk = Math.abs(p.entry - p.stop);
      p.mae = Math.min(p.mae, ((long ? b.l - p.entry : p.entry - b.h) / risk));
      p.mfe = Math.max(p.mfe, ((long ? b.h - p.entry : p.entry - b.l) / risk));
      const stopHit = long ? b.l <= p.stop : b.h >= p.stop;
      const targetHit = long ? b.h >= p.target : b.l <= p.target;
      const gapStop = long ? b.o <= p.stop : b.o >= p.stop;
      if (stopHit) close(i, gapStop ? b.o : p.stop, "stop", b.t);
      else if (targetHit) close(i, p.target, "target", b.t);
      else if (i - p.entryBar + 1 >= strategy.maxBars(params)) close(i, b.c, "time", b.t);
    }
    // 3. Read a new signal on this bar's close (only when flat, and not on the last bar).
    if (!pos && i < to - 1) pending = strategy.signal(i, bars, overlays, params);
    // 4. Mark to market.
    if (pos) {
      const sign = pos.side === "long" ? 1 : -1;
      equity[i] = round(cash + sign * (b.c - pos.entry) * pos.qty - pos.fees);
    } else equity[i] = round(cash);
  }
  if (pos) close(to - 1, bars[to - 1]!.c, "end", bars[to - 1]!.t);
  if (to - 1 >= 0) equity[to - 1] = round(cash);
  for (let i = to; i < bars.length; i++) equity[i] = round(cash);
  for (let i = 0; i < from; i++) equity[i] = R.startEquity;

  return {
    strategy: strategy.id, params, description: strategy.describe(params), trades, equity, overlays,
    stats: backtestStats(trades, equity.slice(from - 1, to), barsInMarket, to - from, opts.intervalMin ?? 60),
  };
}

export function backtestStats(trades: readonly BacktestTrade[], equity: readonly number[], barsInMarket: number, totalBars: number, intervalMin: number): BacktestStats {
  const R = BACKTEST_RULES;
  const wins = trades.filter((t) => t.r > 0);
  const losses = trades.filter((t) => t.r <= 0);
  const grossWin = wins.reduce((a, t) => a + t.pnlUsd, 0);
  const grossLoss = -losses.reduce((a, t) => a + t.pnlUsd, 0);
  const netR = trades.reduce((a, t) => a + t.r, 0);
  let peak = equity[0] ?? R.startEquity;
  let maxDd = 0;
  const rets: number[] = [];
  for (let i = 0; i < equity.length; i++) {
    const e = equity[i]!;
    peak = Math.max(peak, e);
    maxDd = Math.max(maxDd, peak > 0 ? (peak - e) / peak : 0);
    if (i > 0 && equity[i - 1]! > 0) rets.push(e / equity[i - 1]! - 1);
  }
  const mean = rets.length ? rets.reduce((a, b) => a + b, 0) / rets.length : 0;
  const sd = rets.length > 1 ? Math.sqrt(rets.reduce((a, b) => a + (b - mean) ** 2, 0) / (rets.length - 1)) : 0;
  const barsPerYear = (365 * 24 * 60) / intervalMin;
  let streak = 0;
  let longest = 0;
  for (const t of trades) { streak = t.r <= 0 ? streak + 1 : 0; longest = Math.max(longest, streak); }
  const end = equity.at(-1) ?? R.startEquity;
  const start = equity[0] ?? R.startEquity;
  return {
    trades: trades.length, wins: wins.length, losses: losses.length,
    winRate: trades.length ? round(wins.length / trades.length, 3) : 0,
    netR: round(netR), avgR: trades.length ? round(netR / trades.length, 3) : 0,
    profitFactor: grossLoss > 0 ? round(grossWin / grossLoss) : grossWin > 0 ? null : 0,
    netUsd: round(end - start), returnPct: round(((end - start) / start) * 100), maxDrawdownPct: round(maxDd * 100),
    sharpe: sd > 0 ? round((mean / sd) * Math.sqrt(barsPerYear)) : null,
    avgBars: trades.length ? round(trades.reduce((a, t) => a + t.bars, 0) / trades.length, 1) : 0,
    exposurePct: totalBars ? round((barsInMarket / totalBars) * 100, 1) : 0,
    longestLosingStreak: longest,
    longs: trades.filter((t) => t.side === "long").length, shorts: trades.filter((t) => t.side === "short").length,
    feesUsd: round(trades.reduce((a, t) => a + t.feesUsd, 0)),
  };
}

export type BacktestVerdict = "promising" | "mixed" | "overfit" | "losing" | "too_few_trades";

export interface StrategyTest {
  strategy: string;
  name: string;
  /** Parameters picked on the in-sample part only. */
  params: StrategyParams;
  description: string;
  inSample: BacktestStats;
  outOfSample: BacktestStats;
  verdict: BacktestVerdict;
  reason: string;
  /** The picked parameters replayed over the whole window, for the trading screen. */
  full: BacktestResult;
  /** Every parameter set tried, with its in-sample result. */
  tried: Array<{ params: StrategyParams; netR: number; trades: number }>;
}

/**
 * The agent's honest test of one strategy: pick parameters on the first 70%
 * of the window only, then judge them on the last 30% they never saw.
 */
export function testStrategy(bars: readonly Bar[], strategy: Strategy, intervalMin: number): StrategyTest {
  const R = BACKTEST_RULES;
  const split = Math.floor(bars.length * R.inSample);
  const tried = strategy.grid.map((params) => {
    const r = runBacktest(bars, strategy, params, { to: split, intervalMin });
    return { params, netR: r.stats.netR, trades: r.stats.trades, stats: r.stats };
  });
  // Best in-sample result among sets with enough trades; ties go to the earlier (simpler) set.
  const enough = tried.filter((t) => t.trades >= R.minTradesForVerdict);
  const best = (enough.length ? enough : tried).reduce((a, b) => (b.netR > a.netR ? b : a));
  const oos = runBacktest(bars, strategy, best.params, { from: split, intervalMin });
  const full = runBacktest(bars, strategy, best.params, { oosFrom: split, intervalMin });
  const ins = best.stats;
  const out = oos.stats;
  let verdict: BacktestVerdict;
  let reason: string;
  if (out.trades < R.minOutOfSampleTrades || ins.trades < R.minTradesForVerdict) {
    verdict = "too_few_trades";
    reason = `Only ${ins.trades} trades to learn from and ${out.trades} to check; needs more history.`;
  } else if (out.netR > 0 && ins.netR <= 0) {
    // Picked as the best of its settings and still lost while learning: a win on the unseen part is luck until repeated.
    verdict = "mixed";
    reason = `Lost on the learning part (${ins.netR}R) but made +${out.netR}R on the unseen part: not consistent yet.`;
  } else if (out.netR > 0 && (out.profitFactor === null || out.profitFactor >= 1.1)) {
    verdict = "promising";
    reason = `Kept making money on data it never saw: ${out.netR >= 0 ? "+" : ""}${out.netR}R over ${out.trades} trades.`;
  } else if (ins.netR > 0) {
    verdict = "overfit";
    const unseen = out.netR > 0
      ? `barely made money on the unseen part (+${out.netR}R, profit factor ${out.profitFactor}, under 1.1)`
      : `lost on the unseen part (${out.netR}R)`;
    reason = `Looked good on the learning part (+${ins.netR}R) but ${unseen}.`;
  } else {
    verdict = "losing";
    reason = `Lost money on both parts (${ins.netR}R, then ${out.netR}R).`;
  }
  return {
    strategy: strategy.id, name: strategy.name, params: best.params, description: strategy.describe(best.params),
    inSample: ins, outOfSample: out, verdict, reason, full,
    tried: tried.map((t) => ({ params: t.params, netR: t.netR, trades: t.trades })),
  };
}

const VERDICT_ORDER: Record<BacktestVerdict, number> = { promising: 0, mixed: 1, overfit: 2, too_few_trades: 3, losing: 4 };

/** Every strategy on one market, best first (promising before the rest, then by unseen result). */
export function testAll(bars: readonly Bar[], intervalMin: number, strategies: readonly Strategy[] = STRATEGIES): StrategyTest[] {
  return strategies
    .map((s) => testStrategy(bars, s, intervalMin))
    .sort((a, b) => VERDICT_ORDER[a.verdict] - VERDICT_ORDER[b.verdict] || b.outOfSample.netR - a.outOfSample.netR);
}

/** The candle length of an indicator family, from its name ("ROWJOW 30min" -> 30). */
export function familyInterval(family: string): number | null {
  const m = /\b(\d{1,3})\s*(?:min|m)\b/i.exec(family);
  if (!m) return /\b1\s*h\b/i.test(family) ? 60 : null;
  const n = Number(m[1]);
  return [1, 3, 5, 15, 30, 60, 120, 240].includes(n) ? n : null;
}
