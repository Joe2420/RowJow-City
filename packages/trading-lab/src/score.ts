import type { LossPattern, Playbook, SetupScore, Trade, Verdict } from "./types.js";

export interface LabRules {
  /** Trades a setup needs before it can be kept or dumped. Fewer = still testing (small samples are mostly luck). */
  minTrades: number;
  /** How many of the latest trades count as "recent". */
  recentWindow: number;
  /** Loss memory: a pattern is avoided after this many losses ... */
  avoidAfterLosses: number;
  /** ... when at least this share of its trades lost. */
  avoidLossRate: number;
}

export const DEFAULT_RULES: LabRules = { minTrades: 20, recentWindow: 10, avoidAfterLosses: 3, avoidLossRate: 0.7 };

export const setupIndicators = (t: Trade) => [...new Set(t.indicators)].sort().join(" + ");

function byClose(a: Trade, b: Trade) {
  return Date.parse(a.closedAt) - Date.parse(b.closedAt) || a.id.localeCompare(b.id);
}

/** De-duplicates by id (the feed can resend a trade after an edit; the latest copy wins). */
export function mergeTrades(old: readonly Trade[], fresh: readonly Trade[]): Trade[] {
  const m = new Map(old.map((t) => [t.id, t]));
  for (const t of fresh) m.set(t.id, t);
  return [...m.values()].sort(byClose);
}

export function scoreSetups(trades: readonly Trade[], rules: LabRules = DEFAULT_RULES): SetupScore[] {
  const groups = new Map<string, Trade[]>();
  for (const t of [...trades].sort(byClose)) {
    const k = `${t.asset}\u0000${setupIndicators(t)}`;
    (groups.get(k) ?? groups.set(k, []).get(k)!).push(t);
  }
  const out: SetupScore[] = [];
  for (const [k, list] of groups) {
    const [asset, indicators] = k.split("\u0000") as [string, string];
    const useR = list.every((t) => t.r !== null);
    const val = (t: Trade) => (useR ? t.r! : t.pnl);
    const mean = (xs: Trade[]) => (xs.length ? xs.reduce((s, t) => s + val(t), 0) / xs.length : 0);
    const wins = list.filter((t) => t.outcome === "win").length;
    const losses = list.filter((t) => t.outcome === "loss").length;
    const expectancy = mean(list);
    const recentExpectancy = mean(list.slice(-rules.recentWindow));
    let verdict: Verdict;
    let reason: string;
    if (list.length < rules.minTrades) {
      verdict = "testing"; reason = `${list.length} of ${rules.minTrades} trades needed`;
    } else if (expectancy > 0 && recentExpectancy > 0) {
      verdict = "keep"; reason = "profitable overall and recently";
    } else if (expectancy > 0) {
      verdict = "testing"; reason = `profitable overall but losing over the last ${rules.recentWindow}`;
    } else {
      verdict = "dump"; reason = "losing on average";
    }
    out.push({ asset, indicators, trades: list.length, wins, losses, winRate: list.length ? wins / list.length : 0, expectancy, recentExpectancy, unit: useR ? "R" : "pnl", verdict, reason });
  }
  return out.sort((a, b) => b.expectancy - a.expectancy || b.trades - a.trades);
}

const patternKey = (t: Pick<Trade, "asset" | "direction" | "timeframe" | "session"> & { indicators: string }) =>
  [t.asset, t.indicators, t.direction, t.timeframe ?? "*", t.session ?? "*"].join("\u0000");

/** Loss memory: exact conditions (asset, indicators, direction, timeframe, session) that keep losing. */
export function lossMemory(trades: readonly Trade[], rules: LabRules = DEFAULT_RULES): LossPattern[] {
  const m = new Map<string, LossPattern>();
  for (const t of [...trades].sort(byClose)) {
    const indicators = setupIndicators(t);
    const k = patternKey({ ...t, indicators });
    const p = m.get(k) ?? { asset: t.asset, indicators, direction: t.direction, timeframe: t.timeframe, session: t.session, trades: 0, losses: 0, lastLossAt: "" };
    p.trades++;
    if (t.outcome === "loss") { p.losses++; p.lastLossAt = t.closedAt; }
    m.set(k, p);
  }
  return [...m.values()]
    .filter((p) => p.losses >= rules.avoidAfterLosses && p.losses / p.trades >= rules.avoidLossRate)
    .sort((a, b) => b.losses - a.losses);
}

export interface Signal { asset: string; indicators: string[]; direction: "long" | "short"; timeframe?: string | null; session?: string | null }

/** What the bot should do with a new signal, given the playbook. */
export function checkSignal(signal: Signal, playbook: Playbook): { allow: boolean; reason: string } {
  const indicators = [...new Set(signal.indicators)].sort().join(" + ");
  const asset = signal.asset.toUpperCase();
  const k = patternKey({ asset, indicators, direction: signal.direction, timeframe: signal.timeframe ?? null, session: signal.session ?? null });
  if (playbook.avoid.some((p) => patternKey(p) === k)) return { allow: false, reason: "matches a remembered losing pattern" };
  if (playbook.dump.some((s) => s.asset === asset && s.indicators === indicators)) return { allow: false, reason: "setup was dumped" };
  if (playbook.keep.some((s) => s.asset === asset && s.indicators === indicators)) return { allow: true, reason: "kept setup" };
  return { allow: true, reason: "still testing" };
}

export function buildPlaybook(trades: readonly Trade[], now: Date, rules: LabRules = DEFAULT_RULES): Playbook {
  const scores = scoreSetups(trades, rules);
  return {
    generatedAt: now.toISOString(),
    tradesSeen: trades.length,
    keep: scores.filter((s) => s.verdict === "keep"),
    testing: scores.filter((s) => s.verdict === "testing"),
    dump: scores.filter((s) => s.verdict === "dump"),
    avoid: lossMemory(trades, rules),
  };
}

/** What changed since the last playbook, for the audit log. */
export function diffPlaybooks(prev: Playbook | null, next: Playbook): Array<{ asset: string; indicators: string; from: Verdict | "new"; to: Verdict }> {
  const was = new Map<string, Verdict>();
  if (prev) for (const v of ["keep", "testing", "dump"] as const) for (const s of prev[v]) was.set(`${s.asset}|${s.indicators}`, v);
  const out: Array<{ asset: string; indicators: string; from: Verdict | "new"; to: Verdict }> = [];
  for (const v of ["keep", "testing", "dump"] as const)
    for (const s of next[v]) {
      const from = was.get(`${s.asset}|${s.indicators}`) ?? "new";
      if (from !== v) out.push({ asset: s.asset, indicators: s.indicators, from, to: v });
    }
  return out;
}
