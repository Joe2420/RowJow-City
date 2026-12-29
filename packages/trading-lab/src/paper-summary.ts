import { DEFAULT_RULES } from "./score.js";

/**
 * Per-symbol summary of closed paper trades, in plain code (no model).
 * The Paper Trader reviews the short table instead of every trade.
 */

/** One closed paper trade. Minimal on purpose so trading-lab stays independent of the API
 * (from the API's PositionRow: symbol, direction, entry, stop, exit_price). */
export interface ClosedPaperTrade {
  symbol: string;
  side: "long" | "short";
  entry: number;
  stop: number;
  exit: number;
}

export interface PaperSymbolRow {
  symbol: string;
  trades: number;
  wins: number;
  /** wins / trades, rounded to 3 decimals. */
  winRate: number;
  /** Average R over trades with a non-zero risk, rounded to 2 decimals; null when none had risk. */
  avgR: number | null;
  /** Trades whose entry equals the stop: counted in trades and wins, left out of avgR. */
  zeroRisk: number;
  /** Fewer trades than the threshold: mostly luck. */
  smallSample: boolean;
}

/** Same threshold the Lab uses before it judges a setup. */
export const PAPER_SMALL_SAMPLE = DEFAULT_RULES.minTrades;

const valid = (t: ClosedPaperTrade) =>
  typeof t.symbol === "string" && t.symbol.trim().length > 0 && (t.side === "long" || t.side === "short") &&
  [t.entry, t.stop, t.exit].every((x) => typeof x === "number" && Number.isFinite(x) && x > 0);

/** R of one paper trade, as the desk computes it; null when entry equals stop (no risk). */
export function paperTradeR(t: ClosedPaperTrade): number | null {
  const risk = Math.abs(t.entry - t.stop);
  if (risk === 0) return null;
  const sign = t.side === "long" ? 1 : -1;
  return Math.round(((sign * (t.exit - t.entry)) / risk) * 1000) / 1000;
}

/** Per-symbol rows, most trades first, then by symbol. Malformed trades are skipped. */
export function summarizePaperTrades(trades: readonly ClosedPaperTrade[], smallSample: number = PAPER_SMALL_SAMPLE): PaperSymbolRow[] {
  const groups = new Map<string, { trades: number; wins: number; rs: number[]; zeroRisk: number }>();
  for (const t of trades) {
    if (!valid(t)) continue;
    const symbol = t.symbol.trim().toUpperCase();
    const g = groups.get(symbol) ?? groups.set(symbol, { trades: 0, wins: 0, rs: [], zeroRisk: 0 }).get(symbol)!;
    g.trades++;
    const sign = t.side === "long" ? 1 : -1;
    if (sign * (t.exit - t.entry) > 0) g.wins++;
    const r = paperTradeR(t);
    if (r === null) g.zeroRisk++;
    else g.rs.push(r);
  }
  const out: PaperSymbolRow[] = [];
  for (const [symbol, g] of groups) {
    out.push({
      symbol,
      trades: g.trades,
      wins: g.wins,
      winRate: Math.round((g.wins / g.trades) * 1000) / 1000,
      avgR: g.rs.length ? Math.round((g.rs.reduce((a, b) => a + b, 0) / g.rs.length) * 100) / 100 : null,
      zeroRisk: g.zeroRisk,
      smallSample: g.trades < smallSample,
    });
  }
  return out.sort((a, b) => b.trades - a.trades || a.symbol.localeCompare(b.symbol));
}

/** A short markdown table a review task can cite directly. */
export function formatPaperSummary(rows: readonly PaperSymbolRow[], smallSample: number = PAPER_SMALL_SAMPLE): string {
  if (!rows.length) return "No closed paper trades yet.";
  const lines = [
    "| Symbol | Trades | Wins | Win rate | Avg R | Small sample |",
    "| --- | --- | --- | --- | --- | --- |",
    ...rows.map((r) => `| ${r.symbol} | ${r.trades} | ${r.wins} | ${Math.round(r.winRate * 100)}% | ${r.avgR === null ? "n/a" : r.avgR.toFixed(2)} | ${r.smallSample ? "yes" : "no"} |`),
    "",
    `Small sample = fewer than ${smallSample} closed trades; treat those rows as luck.`,
  ];
  const zero = rows.reduce((s, r) => s + r.zeroRisk, 0);
  if (zero) lines.push(`Zero-risk trades left out of Avg R: ${zero}.`);
  return lines.join("\n");
}
