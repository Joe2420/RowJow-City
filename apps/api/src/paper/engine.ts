import { checkSignal, type Playbook, type SetupScore, type Trade } from "@rowjow/trading-lab";

/**
 * The paper trading desk (Trading OS, Phase 7). Pure rules, no I/O: which
 * paper trades may be opened, when an open one closes, and how the desk and
 * the Lab's playbook are doing. Nothing here can reach a broker; prices come
 * from public market data and every result is paper.
 */

export interface Candle { t: number; o: number; h: number; l: number; c: number }

export const DESK_RULES = {
  /** Paper risk per trade, so results add up in R and in a fixed dollar amount. */
  riskUsd: 100,
  maxOpen: 5,
  perTask: 3,
  minRR: 1,
  maxRR: 5,
  /** Stop distance from entry, as a fraction of the price. */
  minStop: 0.002,
  maxStop: 0.1,
  maxHoldHours: 48,
} as const;

export interface Idea { asset: string; direction: "long" | "short"; indicators: string; stop: number; target: number; thesis: string }

/** The exchange symbol for a journal asset, e.g. "btc/usdt" -> "BTCUSDT". Null when it is not a USDT or USDC pair. */
export function symbolFor(asset: string): string | null {
  const s = asset.toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/PERP$/, "");
  return /^[A-Z0-9]{2,24}(USDT|USDC)$/.test(s) ? s : null;
}

/** Setups the desk may test: kept or still-testing setups on one coin that are not losing. */
export function candidateSetups(playbook: Playbook | null): SetupScore[] {
  if (!playbook) return [];
  const dumped = new Set(playbook.dump.map((s) => `${s.asset}|${s.indicators}`));
  return [...playbook.keep, ...playbook.testing]
    .filter((s) => s.asset !== "ALL" && symbolFor(s.asset) && !dumped.has(`${s.asset}|${s.indicators}`))
    .filter((s) => s.verdict === "keep" || s.expectancy >= 0)
    .sort((a, b) => (a.verdict === b.verdict ? b.expectancy - a.expectancy : a.verdict === "keep" ? -1 : 1));
}

export function checkIdea(idea: Idea, price: number, playbook: Playbook | null, open: { assets: ReadonlySet<string>; count: number }): string[] {
  const problems: string[] = [];
  const asset = idea.asset.toUpperCase();
  const setup = candidateSetups(playbook).find((s) => s.asset === asset && s.indicators === idea.indicators);
  if (!setup) problems.push(`${asset} "${idea.indicators}" is not a kept or promising setup in the Lab's playbook.`);
  if (playbook?.avoid.some((p) => p.asset === asset && p.indicators === idea.indicators && p.direction === idea.direction)) {
    problems.push(`${asset} ${idea.direction} on "${idea.indicators}" matches a remembered losing pattern.`);
  }
  if (!(price > 0)) problems.push(`No live price for ${asset}.`);
  else {
    const long = idea.direction === "long";
    if (long ? !(idea.stop < price && price < idea.target) : !(idea.target < price && price < idea.stop)) {
      problems.push(`For a ${idea.direction} at ${price}, the stop must be ${long ? "below" : "above"} and the target ${long ? "above" : "below"} the price.`);
    } else {
      const risk = Math.abs(price - idea.stop);
      const rr = Math.abs(idea.target - price) / risk;
      if (risk / price < DESK_RULES.minStop || risk / price > DESK_RULES.maxStop) problems.push(`The stop is ${((risk / price) * 100).toFixed(2)}% away; it must be between ${DESK_RULES.minStop * 100}% and ${DESK_RULES.maxStop * 100}%.`);
      if (rr < DESK_RULES.minRR || rr > DESK_RULES.maxRR) problems.push(`Reward to risk is ${rr.toFixed(2)}; it must be between ${DESK_RULES.minRR} and ${DESK_RULES.maxRR}.`);
    }
  }
  if (open.assets.has(asset)) problems.push(`There is already an open paper trade on ${asset}.`);
  if (open.count >= DESK_RULES.maxOpen) problems.push(`The desk already has ${DESK_RULES.maxOpen} open paper trades.`);
  return problems;
}

export interface OpenPosition { direction: "long" | "short"; entry: number; stop: number; target: number; openedAt: Date; holdUntil: Date }
export interface Close { exitPrice: number; reason: "stop" | "target" | "time"; closedAt: Date; r: number }

export function resultR(p: Pick<OpenPosition, "direction" | "entry" | "stop">, exit: number): number {
  const sign = p.direction === "long" ? 1 : -1;
  return Math.round(((sign * (exit - p.entry)) / Math.abs(p.entry - p.stop)) * 1000) / 1000;
}

/**
 * Whether an open paper trade has closed, from candles in time order. Only
 * candles that start after the trade opened count. When one candle touches
 * both the stop and the target, the stop wins: the desk assumes the worse
 * fill, so paper results are not flattered.
 */
export function settle(p: OpenPosition, candles: readonly Candle[], stepMs: number, now: Date): Close | null {
  const long = p.direction === "long";
  let last: Candle | null = null;
  for (const k of candles) {
    if (k.t < p.openedAt.getTime()) continue;
    if (k.t >= p.holdUntil.getTime()) break;
    if (k.t + stepMs > now.getTime()) break; // still forming
    const stopHit = long ? k.l <= p.stop : k.h >= p.stop;
    const targetHit = long ? k.h >= p.target : k.l <= p.target;
    const at = new Date(k.t + stepMs);
    if (stopHit) return { exitPrice: p.stop, reason: "stop", closedAt: at, r: resultR(p, p.stop) };
    if (targetHit) return { exitPrice: p.target, reason: "target", closedAt: at, r: resultR(p, p.target) };
    last = k;
  }
  if (now >= p.holdUntil && last) return { exitPrice: last.c, reason: "time", closedAt: p.holdUntil, r: resultR(p, last.c) };
  return null;
}

export interface DeskStats { trades: number; wins: number; losses: number; winRate: number; totalR: number; avgR: number; pnlUsd: number }

export function deskStats(rs: readonly number[]): DeskStats {
  const wins = rs.filter((r) => r > 0).length;
  const losses = rs.filter((r) => r < 0).length;
  const totalR = Math.round(rs.reduce((a, b) => a + b, 0) * 100) / 100;
  return {
    trades: rs.length, wins, losses,
    winRate: rs.length ? Math.round((wins / rs.length) * 1000) / 1000 : 0,
    totalR,
    avgR: rs.length ? Math.round((totalR / rs.length) * 100) / 100 : 0,
    pnlUsd: Math.round(totalR * DESK_RULES.riskUsd * 100) / 100,
  };
}

export interface Shadow { trades: number; followed: number; skipped: number; unit: "R" | "pnl"; allResult: number; followedResult: number; skippedResult: number }

/**
 * The playbook's forward test: for every bot trade opened after the Lab
 * published its first playbook, would the playbook in force at that moment
 * have let the bot take it? Compares "every trade" with "only the trades the
 * playbook allowed". Uses only trades the bot took on its own, so it costs
 * nothing and touches nothing.
 */
export function playbookShadow(trades: readonly Trade[], playbooks: ReadonlyArray<{ createdAt: Date; playbook: Playbook }>): Shadow {
  const books = [...playbooks].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  const first = books[0];
  const out: Shadow = { trades: 0, followed: 0, skipped: 0, unit: "R", allResult: 0, followedResult: 0, skippedResult: 0 };
  if (!first) return out;
  const later = trades.filter((t) => t.source === "bot" && new Date(t.openedAt) >= first.createdAt);
  out.unit = later.length && later.every((t) => t.r !== null) ? "R" : "pnl";
  for (const t of later) {
    const opened = new Date(t.openedAt).getTime();
    let book = first;
    for (const b of books) if (b.createdAt.getTime() <= opened) book = b;
    const v = out.unit === "R" ? (t.r ?? 0) : t.pnl;
    const allow = checkSignal({ asset: t.asset, indicators: t.indicators, direction: t.direction, timeframe: t.timeframe, session: t.session }, book.playbook).allow;
    out.trades++;
    out.allResult += v;
    if (allow) { out.followed++; out.followedResult += v; } else { out.skipped++; out.skippedResult += v; }
  }
  const round = (x: number) => Math.round(x * 100) / 100;
  return { ...out, allResult: round(out.allResult), followedResult: round(out.followedResult), skippedResult: round(out.skippedResult) };
}
