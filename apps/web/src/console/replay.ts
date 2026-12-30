import type { BtTrade } from "../api";

/**
 * What the backtest agent held and had earned at one candle of a replay.
 * Pure, so the trading screen and its tests read the same numbers.
 */

export interface OpenAt {
  trade: BtTrade;
  /** Result so far at this candle's close, before the exit fee. */
  r: number;
  usd: number;
  barsHeld: number;
  /** Worst and best result seen so far while open, in R. */
  maeR: number;
  mfeR: number;
}

export interface ReplayState {
  cursor: number;
  open: OpenAt | null;
  /** Trades closed at or before the cursor, newest first. */
  closed: BtTrade[];
  equity: number;
  peak: number;
  drawdownPct: number;
  netR: number;
  wins: number;
  winRate: number;
}

export type Candle = [number, number, number, number, number];

export function replayAt(trades: readonly BtTrade[], equity: readonly number[], candles: readonly Candle[], cursor: number, startEquity = 10_000): ReplayState {
  const c = Math.max(0, Math.min(cursor, candles.length - 1));
  const closed = trades.filter((t) => t.exitBar <= c).reverse();
  const live = trades.find((t) => t.entryBar <= c && t.exitBar > c) ?? null;
  let open: OpenAt | null = null;
  if (live) {
    const sign = live.side === "long" ? 1 : -1;
    const risk = Math.abs(live.entry - live.stop);
    let mae = 0;
    let mfe = 0;
    for (let i = live.entryBar; i <= c; i++) {
      const [, , h, l] = candles[i]!;
      mae = Math.min(mae, (sign > 0 ? l - live.entry : live.entry - h) / risk);
      mfe = Math.max(mfe, (sign > 0 ? h - live.entry : live.entry - l) / risk);
    }
    const close = candles[c]![4];
    const usd = sign * (close - live.entry) * live.qty;
    open = { trade: live, r: usd / live.riskUsd, usd, barsHeld: c - live.entryBar + 1, maeR: mae, mfeR: mfe };
  }
  let peak = startEquity;
  for (let i = 0; i <= c; i++) peak = Math.max(peak, equity[i] ?? startEquity);
  const eq = equity[c] ?? startEquity;
  const wins = closed.filter((t) => t.r > 0).length;
  return {
    cursor: c, open, closed, equity: eq, peak,
    drawdownPct: peak > 0 ? ((peak - eq) / peak) * 100 : 0,
    netR: closed.reduce((a, t) => a + t.r, 0),
    wins, winRate: closed.length ? wins / closed.length : 0,
  };
}

export interface ActivityLine { bar: number; t: number; kind: "open" | "close"; text: string; tone: "up" | "down" | "info" }

const REASON: Record<BtTrade["reason"], string> = { stop: "stopped out", target: "hit target", time: "closed on time", end: "closed at the end of the test" };

/** The agent's order log up to the cursor, newest first. */
export function activity(trades: readonly BtTrade[], cursor: number, fmt: (x: number) => string): ActivityLine[] {
  const out: ActivityLine[] = [];
  for (const t of trades) {
    if (t.entryBar <= cursor) out.push({ bar: t.entryBar, t: t.entryT, kind: "open", tone: "info", text: `#${t.n} ${t.side === "long" ? "Bought" : "Sold short"} ${fmt(t.qty)} at ${fmt(t.entry)} · stop ${fmt(t.stop)} · target ${fmt(t.target)}` });
    if (t.exitBar <= cursor) out.push({ bar: t.exitBar, t: t.exitT, kind: "close", tone: t.r > 0 ? "up" : "down", text: `#${t.n} ${REASON[t.reason]} at ${fmt(t.exit)} · ${t.r >= 0 ? "+" : ""}${t.r.toFixed(2)}R (${t.pnlUsd >= 0 ? "+" : ""}${t.pnlUsd.toFixed(2)} $)` });
  }
  return out.sort((a, b) => b.bar - a.bar || (a.kind === "close" ? -1 : 1));
}

/** A readable price for any coin, from 60,000 to 0.00001234. */
export function fmtPrice(x: number): string {
  const a = Math.abs(x);
  const d = a >= 1000 ? 2 : a >= 1 ? 4 : Math.min(8, Math.ceil(-Math.log10(a || 1)) + 3);
  return x.toLocaleString("en-US", { minimumFractionDigits: Math.min(d, 2), maximumFractionDigits: d });
}

export const intervalLabel = (m: number) => (m >= 60 ? `${m / 60}h` : `${m}m`);

/**
 * The equity curve for a run. Runs further down a market's ranking are stored
 * without one (to keep the database small), so it is rebuilt from the trades:
 * cash after each closed trade, plus the open trade marked at each close.
 */
export function equityCurve(trades: readonly BtTrade[], stored: readonly number[], candles: readonly Candle[], startEquity = 10_000): number[] {
  if (stored.length === candles.length) return stored as number[];
  const out = new Array<number>(candles.length).fill(startEquity);
  let cash = startEquity;
  let k = 0;
  const sorted = [...trades].sort((a, b) => a.entryBar - b.entryBar);
  for (let i = 0; i < candles.length; i++) {
    while (k < sorted.length && sorted[k]!.exitBar < i) { cash = sorted[k]!.equityAfter; k++; }
    const t = sorted[k];
    if (t && t.entryBar <= i && t.exitBar >= i) {
      if (t.exitBar === i) { out[i] = t.equityAfter; continue; }
      const sign = t.side === "long" ? 1 : -1;
      out[i] = Math.round((cash + sign * (candles[i]![4] - t.entry) * t.qty) * 100) / 100;
    } else out[i] = cash;
  }
  return out;
}

/** Which group a run belongs to on the trading screen. */
export function runGroup(strategy: string): "standard" | "library" | "yours" {
  return strategy.startsWith("joe:") ? "yours" : strategy.startsWith("lib:") ? "library" : "standard";
}

/** "now", "4 min ago", "3 h ago", "2 d ago"; or "in 40 min" for a time ahead. */
export function relTime(at: string, now = Date.now()): string {
  const m = Math.round((new Date(at).getTime() - now) / 60_000);
  const a = Math.abs(m);
  const t = a < 1 ? "" : a < 60 ? `${a} min` : a < 48 * 60 ? `${Math.round(a / 60)} h` : `${Math.round(a / 1440)} d`;
  if (!t) return "now";
  return m > 0 ? `in ${t}` : `${t} ago`;
}

