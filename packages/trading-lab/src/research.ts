import type { Trade } from "./types.js";
import { indicatorFamily, indicatorVersion, NO_INDICATOR } from "./score.js";

/**
 * The Lab's research layer (joe, 16 Dec 2026: "the trading bot needs to
 * constantly check, try out filters and improve"; first money route: a tiny
 * real account for a bot that has proven itself).
 *
 * Master prompt 3.4: never call a setup good from a small or in-sample test.
 * So everything here learns on the older 70% of trades and checks on the
 * newest 30% that it never saw. Pure functions, no model calls, no orders.
 */

export interface ResearchRules {
  /** Share of trades (oldest first) used to learn; the rest checks. */
  learnShare: number;
  /** Fewest trades in the check part before out-of-sample says anything. */
  minCheckTrades: number;
  /** A filter must keep at least this many learn trades, and this share of them. */
  filterMinTrades: number;
  filterMinShare: number;
  /** A filter must beat "no filter" by this much (R per trade) on the learn part to be tried. */
  filterMinGain: number;
  /** Ready for a tiny real account: */
  readyMinTrades: number;
  readyMinCheckExp: number;
  readyMinProfitFactor: number;
  readyMaxDrawdownR: number;
  readyMaxLosingRun: number;
  /** ... then this many trades after it first qualified, still winning. */
  readyForwardTrades: number;
}

export const DEFAULT_RESEARCH: ResearchRules = {
  learnShare: 0.7, minCheckTrades: 8,
  filterMinTrades: 10, filterMinShare: 0.3, filterMinGain: 0.05,
  readyMinTrades: 40, readyMinCheckExp: 0.05, readyMinProfitFactor: 1.2, readyMaxDrawdownR: 8, readyMaxLosingRun: 7, readyForwardTrades: 20,
};

const byClose = (a: Trade, b: Trade) => Date.parse(a.closedAt) - Date.parse(b.closedAt) || a.id.localeCompare(b.id);
/** Result per trade: R when the trade has it. Research only uses trades with R, so units never mix. */
const withR = (ts: readonly Trade[]) => [...ts].filter((t) => t.r !== null && Number.isFinite(t.r)).sort(byClose);
const mean = (xs: number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0);
const r4 = (x: number) => Math.round(x * 10_000) / 10_000;

export interface RiskStats {
  trades: number;
  /** Average R per trade. */
  expectancy: number;
  winRate: number;
  /** Gross winning R / gross losing R (null with no losses). */
  profitFactor: number | null;
  /** Deepest fall from a running high of cumulative R (the high starts at 0), as a positive number of R. */
  maxDrawdownR: number;
  /** Most trades with outcome "loss" in a row; a win or breakeven ends the run. */
  worstLosingRun: number;
  totalR: number;
}

/** One definition of the risk numbers, shared by every Lab view. Trades in close order; trades without R are ignored. */
export function riskStats(trades: readonly Trade[]): RiskStats {
  const ts = withR(trades);
  let peak = 0, cum = 0, dd = 0, run = 0, worst = 0, win = 0, gw = 0, gl = 0;
  for (const t of ts) {
    const r = t.r!;
    cum += r;
    peak = Math.max(peak, cum);
    dd = Math.max(dd, peak - cum);
    if (t.outcome === "loss") { run++; worst = Math.max(worst, run); } else run = 0;
    if (r < 0) gl -= r; else if (r > 0) { win++; gw += r; }
  }
  return {
    trades: ts.length,
    expectancy: r4(ts.length ? cum / ts.length : 0),
    winRate: r4(ts.length ? win / ts.length : 0),
    profitFactor: gl > 0 ? r4(gw / gl) : null,
    maxDrawdownR: r4(dd),
    worstLosingRun: worst,
    totalR: r4(cum),
  };
}

/** Splits trades oldest-first into the part to learn from and the newest part to check on. */
export function splitLearnCheck(trades: readonly Trade[], rules: ResearchRules = DEFAULT_RESEARCH): { learn: Trade[]; check: Trade[] } {
  const ts = withR(trades);
  const cut = Math.floor(ts.length * rules.learnShare);
  return { learn: ts.slice(0, cut), check: ts.slice(cut) };
}

/** A bot is one indicator version: its id when the feed sends one, else its name ("ROWJOW 30min AI v1 · v4 rejected"). */
export function botKey(t: Trade): string {
  const names = [...new Set(t.indicators.map((i) => { const f = indicatorFamily(i, t.asset); const v = indicatorVersion(i); return v ? `${f} ${v}` : f; }))].sort().join(" + ");
  return names;
}
const familyKey = (t: Trade) => [...new Set(t.indicators.map((i) => indicatorFamily(i, t.asset)))].sort().join(" + ");

export interface OutOfSample {
  /** Bot (indicator version) name. */
  bot: string;
  asset: string;
  learnTrades: number;
  checkTrades: number;
  learnExp: number;
  checkExp: number;
  /** true: wins on trades it never learned from; false: it doesn't; null: too few trades to say. */
  holds: boolean | null;
}

/** Per bot, across coins and per coin: does what it learned still hold on the newest trades? */
export function outOfSample(trades: readonly Trade[], rules: ResearchRules = DEFAULT_RESEARCH): OutOfSample[] {
  const groups = new Map<string, Trade[]>();
  for (const t of withR(trades)) {
    const bot = botKey(t);
    if (bot === NO_INDICATOR) continue;
    for (const asset of ["ALL", t.asset]) (groups.get(`${bot}\u0000${asset}`) ?? groups.set(`${bot}\u0000${asset}`, []).get(`${bot}\u0000${asset}`)!).push(t);
  }
  const out: OutOfSample[] = [];
  for (const [k, list] of groups) {
    const [bot, asset] = k.split("\u0000") as [string, string];
    const { learn, check } = splitLearnCheck(list, rules);
    const learnExp = r4(mean(learn.map((t) => t.r!)));
    const checkExp = r4(mean(check.map((t) => t.r!)));
    const holds = check.length < rules.minCheckTrades ? null : learnExp > 0 && checkExp > 0;
    out.push({ bot, asset, learnTrades: learn.length, checkTrades: check.length, learnExp, checkExp, holds });
  }
  return out.sort((a, b) => (a.asset === "ALL" ? -1 : 0) - (b.asset === "ALL" ? -1 : 0) || b.checkExp - a.checkExp);
}

/** When a trade happened, in the sessions traders use (UTC hours). */
export function sessionOf(t: Trade): string {
  if (t.session) return t.session;
  const h = new Date(t.openedAt || t.closedAt).getUTCHours();
  return h < 7 ? "Asia" : h < 13 ? "London" : h < 21 ? "New York" : "Late";
}
const weekday = (t: Trade) => { const d = new Date(t.openedAt || t.closedAt).getUTCDay(); return d === 0 || d === 6 ? "weekend" : "weekday"; };

interface FilterDef { kind: "side" | "session" | "days"; value: string; label: string; test: (t: Trade) => boolean }
function filterDefs(list: Trade[]): FilterDef[] {
  const defs: FilterDef[] = [
    { kind: "side", value: "long", label: "longs only", test: (t) => t.direction === "long" },
    { kind: "side", value: "short", label: "shorts only", test: (t) => t.direction === "short" },
    { kind: "days", value: "weekday", label: "weekdays only", test: (t) => weekday(t) === "weekday" },
    { kind: "days", value: "weekend", label: "weekends only", test: (t) => weekday(t) === "weekend" },
  ];
  for (const s of [...new Set(list.map(sessionOf))].sort()) {
    defs.push({ kind: "session", value: s, label: `skip the ${s} session`, test: (t) => sessionOf(t) !== s });
  }
  return defs;
}

export interface FilterFinding {
  /** Indicator family ("ROWJOW 30min"), filters are tried per family across coins. */
  family: string;
  filter: string;
  kind: FilterDef["kind"];
  value: string;
  /** Share of trades the filter keeps (learn part). */
  keeps: number;
  learnExp: number;
  learnExpWithout: number;
  checkTrades: number;
  checkExp: number;
  checkExpWithout: number;
  /** helps: better on unseen trades too; no_help: only looked good on the trades it learned from; too_early: too few unseen trades. */
  result: "helps" | "no_help" | "too_early";
}

/**
 * Tries simple filters per indicator family: pick on the older 70%, keep only
 * if the newest 30% agrees. A filter that only helps in-sample is curve fitting.
 */
export function testFilters(trades: readonly Trade[], rules: ResearchRules = DEFAULT_RESEARCH): FilterFinding[] {
  const fams = new Map<string, Trade[]>();
  for (const t of withR(trades)) {
    const f = familyKey(t);
    if (f === NO_INDICATOR) continue;
    (fams.get(f) ?? fams.set(f, []).get(f)!).push(t);
  }
  const out: FilterFinding[] = [];
  for (const [family, list] of fams) {
    const { learn, check } = splitLearnCheck(list, rules);
    if (learn.length < rules.filterMinTrades) continue;
    const base = mean(learn.map((t) => t.r!));
    const baseCheck = mean(check.map((t) => t.r!));
    for (const f of filterDefs(list)) {
      const kept = learn.filter(f.test);
      if (kept.length < rules.filterMinTrades || kept.length / learn.length < rules.filterMinShare || kept.length === learn.length) continue;
      const e = mean(kept.map((t) => t.r!));
      if (e - base < rules.filterMinGain || e <= 0) continue;
      const keptCheck = check.filter(f.test);
      const ce = mean(keptCheck.map((t) => t.r!));
      const result = keptCheck.length < Math.max(4, Math.round(rules.minCheckTrades / 2)) ? "too_early" : ce > baseCheck && ce > 0 ? "helps" : "no_help";
      out.push({
        family, filter: f.label, kind: f.kind, value: f.value, keeps: r4(kept.length / learn.length),
        learnExp: r4(e), learnExpWithout: r4(base), checkTrades: keptCheck.length, checkExp: r4(ce), checkExpWithout: r4(baseCheck), result,
      });
    }
  }
  const order = { helps: 0, too_early: 1, no_help: 2 } as const;
  return out.sort((a, b) => order[a.result] - order[b.result] || (b.checkExp - b.checkExpWithout) - (a.checkExp - a.checkExpWithout));
}

export type ReadyStatus = "ready" | "forward_testing" | "failed_forward" | "not_yet";

export interface Readiness {
  bot: string;
  asset: string;
  status: ReadyStatus;
  /** Plain reasons: what passed, or what is still missing. */
  reasons: string[];
  stats: RiskStats;
  checkExp: number | null;
  /** When it first passed every backtest bar (only trades up to then were used). */
  qualifiedAt: string | null;
  forwardTrades: number;
  forwardExp: number | null;
}

/** The backtest bars, judged only on the trades given. Returns what's missing (empty = passes). */
function backtestGaps(ts: Trade[], rules: ResearchRules): { gaps: string[]; stats: RiskStats; checkExp: number | null } {
  const stats = riskStats(ts);
  const gaps: string[] = [];
  if (stats.trades < rules.readyMinTrades) gaps.push(`${stats.trades} of ${rules.readyMinTrades} trades`);
  const { learn, check } = splitLearnCheck(ts, rules);
  const checkExp = check.length ? r4(mean(check.map((t) => t.r!))) : null;
  if (check.length < rules.minCheckTrades) gaps.push("too few unseen trades to check");
  else {
    if (mean(learn.map((t) => t.r!)) <= 0) gaps.push("loses on the trades it learned from");
    if ((checkExp ?? 0) < rules.readyMinCheckExp) gaps.push(`${(checkExp ?? 0).toFixed(2)} R per trade on unseen trades (needs ${rules.readyMinCheckExp.toFixed(2)})`);
  }
  if (stats.profitFactor !== null && stats.profitFactor < rules.readyMinProfitFactor) gaps.push(`profit factor ${stats.profitFactor.toFixed(2)} (needs ${rules.readyMinProfitFactor})`);
  if (stats.maxDrawdownR > rules.readyMaxDrawdownR) gaps.push(`worst drawdown ${stats.maxDrawdownR.toFixed(1)} R (limit ${rules.readyMaxDrawdownR})`);
  if (stats.worstLosingRun > rules.readyMaxLosingRun) gaps.push(`${stats.worstLosingRun} losses in a row (limit ${rules.readyMaxLosingRun})`);
  return { gaps, stats, checkExp };
}

/**
 * Is a bot (on all coins, or on one coin) ready for a tiny real account?
 * 1. It passes every backtest bar, judged only on trades up to that moment.
 * 2. Then a forward test: the trades after that moment must also win.
 * The Lab only reports this. Switching a bot to real money is joe's decision
 * in his own app; the Town never places orders.
 */
export function readiness(trades: readonly Trade[], rules: ResearchRules = DEFAULT_RESEARCH): Readiness[] {
  const groups = new Map<string, Trade[]>();
  for (const t of withR(trades)) {
    if (t.source !== "bot") continue;
    const bot = botKey(t);
    if (bot === NO_INDICATOR) continue;
    for (const asset of ["ALL", t.asset]) (groups.get(`${bot}\u0000${asset}`) ?? groups.set(`${bot}\u0000${asset}`, []).get(`${bot}\u0000${asset}`)!).push(t);
  }
  const out: Readiness[] = [];
  for (const [k, list] of groups) {
    const [bot, asset] = k.split("\u0000") as [string, string];
    if (list.length < Math.min(10, rules.readyMinTrades)) continue;
    // The first moment it passed every bar, using only the trades up to then.
    let qualifiedIdx = -1;
    for (let i = rules.readyMinTrades - 1; i < list.length; i++) {
      if (!backtestGaps(list.slice(0, i + 1), rules).gaps.length) { qualifiedIdx = i; break; }
    }
    const now = backtestGaps(list, rules);
    if (qualifiedIdx < 0) {
      out.push({ bot, asset, status: "not_yet", reasons: now.gaps, stats: now.stats, checkExp: now.checkExp, qualifiedAt: null, forwardTrades: 0, forwardExp: null });
      continue;
    }
    const forward = list.slice(qualifiedIdx + 1);
    const fExp = forward.length ? r4(mean(forward.map((t) => t.r!))) : null;
    let status: ReadyStatus;
    const reasons: string[] = [`passed every backtest bar on ${list[qualifiedIdx]!.closedAt.slice(0, 10)}`];
    if (forward.length < rules.readyForwardTrades) {
      status = "forward_testing";
      reasons.push(`forward test: ${forward.length} of ${rules.readyForwardTrades} trades since${fExp !== null ? `, ${fExp >= 0 ? "+" : ""}${fExp.toFixed(2)} R per trade so far` : ""}`);
    } else if ((fExp ?? 0) > 0 && !now.gaps.length) {
      status = "ready";
      reasons.push(`kept winning after it qualified: ${forward.length} trades, ${fExp! >= 0 ? "+" : ""}${fExp!.toFixed(2)} R per trade`);
    } else {
      status = "failed_forward";
      reasons.push((fExp ?? 0) > 0 ? `forward test won, but now: ${now.gaps.join("; ")}` : `lost after it qualified: ${forward.length} trades, ${(fExp ?? 0).toFixed(2)} R per trade`);
    }
    out.push({ bot, asset, status, reasons, stats: now.stats, checkExp: now.checkExp, qualifiedAt: list[qualifiedIdx]!.closedAt, forwardTrades: forward.length, forwardExp: fExp });
  }
  const order: Record<ReadyStatus, number> = { ready: 0, forward_testing: 1, failed_forward: 2, not_yet: 3 };
  return out.sort((a, b) => order[a.status] - order[b.status] || b.stats.expectancy - a.stats.expectancy);
}
