import { BACKTEST_RULES, type BacktestResult, type BacktestTrade, type Strategy } from "./backtest.js";

/**
 * The critic (joe, 30 Dec 2026: "make two more of them"). The other backtest
 * agents approve what made money; the critic's only job is to try to break
 * it, with four plain tests a sceptical trader would run:
 *
 * 1. costs: the same trades with double fees and slippage;
 * 2. luck: the result without its best trades, and how often a random
 *    reshuffle of its own trades still ends up in profit;
 * 3. another time: the same rules on the candles before the tested window;
 * 4. one candle late: every entry one candle later (only for strategies the
 *    Town can rebuild; joe's indicators use limit orders, so it is skipped).
 *
 * Pure and deterministic: no I/O, no model, no broker.
 */
export const CRITIC_RULES = {
  /** The best trades left out in the luck test: this share, and at least minDropped. */
  dropBestShare: 0.1,
  minDropped: 3,
  /** Reshuffles in the luck test, and the share that must stay profitable. */
  resamples: 1000,
  minProfitableShare: 0.9,
  /** Fewer trades than this on the older candles and that test is skipped. */
  minOlderTrades: 10,
  /** Two or more failed tests break a strategy; one is a warning. */
  breakAt: 2,
} as const;

export type CriticOutcome = "passed" | "failed" | "skipped";
export interface CriticTest { test: "costs" | "luck" | "older" | "late"; label: string; outcome: CriticOutcome; detail: string }
export interface CriticReport {
  verdict: "survived" | "warning" | "broken";
  failed: number;
  tests: CriticTest[];
  /** One line for the decision log. */
  summary: string;
}

const round = (x: number, d = 2) => Math.round(x * 10 ** d) / 10 ** d;
const sR = (x: number) => `${x >= 0 ? "+" : ""}${round(x)}R`;
const sum = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0);

/** What one trade would have lost in R if fees and slippage had been twice as high. */
export function extraCostR(t: Pick<BacktestTrade, "entry" | "exit" | "qty" | "feesUsd" | "riskUsd">): number {
  if (!(t.riskUsd > 0)) return 0;
  const slip = (t.entry + t.exit) * t.qty * BACKTEST_RULES.slipPct;
  return (t.feesUsd + slip) / t.riskUsd;
}

/** Small seeded generator, so the same trades always give the same answer. */
function rng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4_294_967_296; };
}

/** Share of resamples (drawn with replacement) whose total is above zero. */
export function profitableShare(rs: readonly number[], n: number = CRITIC_RULES.resamples, seed = 7): number {
  if (!rs.length) return 0;
  const next = rng(seed + rs.length);
  let good = 0;
  for (let k = 0; k < n; k++) {
    let total = 0;
    for (let i = 0; i < rs.length; i++) total += rs[Math.floor(next() * rs.length)]!;
    if (total > 0) good++;
  }
  return round(good / n, 3);
}

/** The same strategy, but every entry one candle later. */
export function lateStrategy(s: Strategy): Strategy {
  return { ...s, id: `${s.id}~late`, name: `${s.name} (one candle late)`, signal: (i, bars, o, p) => (i > 0 ? s.signal(i - 1, bars, o, p) : null) };
}

export interface CriticInput {
  /** The runs the approving agent judged on (all markets, learning and unseen). */
  runs: ReadonlyArray<Pick<BacktestResult, "trades">>;
  /** The same rules on the candles before that window, or null when they could not be fetched. */
  older: ReadonlyArray<Pick<BacktestResult, "trades">> | null;
  /** Entries one candle late on the same candles, or null when that can't be rebuilt. */
  late: ReadonlyArray<Pick<BacktestResult, "trades">> | null;
}

export function critique(input: CriticInput): CriticReport {
  const C = CRITIC_RULES;
  const trades = input.runs.flatMap((r) => r.trades);
  const rs = trades.map((t) => t.r);
  const total = sum(rs);
  const tests: CriticTest[] = [];

  // 1. Costs.
  const costed = sum(trades.map((t) => t.r - extraCostR(t)));
  tests.push({
    test: "costs", label: "Double costs",
    outcome: !trades.length ? "skipped" : costed > 0 ? "passed" : "failed",
    detail: trades.length ? `With twice the fees and slippage: ${sR(costed)} instead of ${sR(total)} over ${trades.length} trades.` : "No trades to check.",
  });

  // 2. Luck.
  if (trades.length < C.minDropped + 2) {
    tests.push({ test: "luck", label: "Luck", outcome: "skipped", detail: `Only ${trades.length} trades, too few to tell skill from luck.` });
  } else {
    const drop = Math.max(C.minDropped, Math.round(trades.length * C.dropBestShare));
    const without = sum([...rs].sort((a, b) => b - a).slice(drop));
    const share = profitableShare(rs);
    const ok = without > 0 && share >= C.minProfitableShare;
    tests.push({
      test: "luck", label: "Luck", outcome: ok ? "passed" : "failed",
      detail: `Without its ${drop} best trades: ${sR(without)}. Reshuffled ${C.resamples} times, ${Math.round(share * 100)}% of the reshuffles end in profit (needs ${Math.round(C.minProfitableShare * 100)}%).`,
    });
  }

  // 3. Another time.
  if (!input.older) {
    tests.push({ test: "older", label: "Older candles", outcome: "skipped", detail: "The older candles could not be fetched." });
  } else {
    const ot = input.older.flatMap((r) => r.trades);
    const oR = sum(ot.map((t) => t.r));
    tests.push({
      test: "older", label: "Older candles",
      outcome: ot.length < C.minOlderTrades ? "skipped" : oR > 0 ? "passed" : "failed",
      detail: ot.length < C.minOlderTrades ? `Only ${ot.length} trades on the older candles, too few to judge.` : `On the candles before the tested window: ${sR(oR)} over ${ot.length} trades.`,
    });
  }

  // 4. One candle late.
  if (!input.late) {
    tests.push({ test: "late", label: "One candle late", outcome: "skipped", detail: "Not rebuilt for this one (limit-order entries)." });
  } else {
    const lt = input.late.flatMap((r) => r.trades);
    const lR = sum(lt.map((t) => t.r));
    tests.push({
      test: "late", label: "One candle late", outcome: !lt.length ? "skipped" : lR > 0 ? "passed" : "failed",
      detail: lt.length ? `Entering one candle later: ${sR(lR)} over ${lt.length} trades.` : "No trades when entering late.",
    });
  }

  const failed = tests.filter((t) => t.outcome === "failed");
  const verdict = failed.length >= C.breakAt ? "broken" : failed.length ? "warning" : "survived";
  const ran = tests.filter((t) => t.outcome !== "skipped").length;
  const summary = verdict === "broken"
    ? `The critic broke it: failed ${failed.map((t) => t.label.toLowerCase()).join(" and ")}. ${failed.map((t) => t.detail).join(" ")}`
    : verdict === "warning"
      ? `The critic has a warning: failed ${failed[0]!.label.toLowerCase()} (passed ${ran - 1} of ${ran} tests). ${failed[0]!.detail}`
      : `The critic could not break it: passed ${ran} of ${ran} tests${ran < tests.length ? ` (${tests.length - ran} skipped)` : ""}.`;
  return { verdict, failed: failed.length, tests, summary };
}
