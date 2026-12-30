import { randomUUID } from "node:crypto";
import {
  BACKTEST_RULES, CATALOG, aggregate, checkStrategy, familyInterval, isIndicatorRules, judge, matchEntries, proposeCandidates,
  recipeStrategy, replayRules, splitStats, testAll, timeframeMinutes, validRecipe,
  type Aggregate, type Bar, type BacktestResult, type BacktestStats, type BacktestVerdict, type Decision, type EntryMatch,
  type IndicatorRules, type LibraryEntry, type LibraryStatus, type Playbook, type Recipe, type Series, type Trade,
} from "@rowjow/trading-lab";
import { critique, lateStrategy, type CriticReport } from "@rowjow/trading-lab";
import { recordAudit } from "./audit.js";
import { fetchBars, pickTargets, type Target } from "./backtest.js";
import type { Db } from "./db.js";
import { withTransaction } from "./db.js";
import { symbolFor } from "./paper/engine.js";
import type { PriceSource } from "./paper/prices.js";

/**
 * The strategy library pass (DECISIONS/0024). Each pass of the backtest agent:
 * 1. tests every approved strategy again on fresh candles (and retires the ones that stopped working),
 * 2. keeps testing the undecided ones and adds new candidates (catalog, mutations, random combinations),
 * 3. replays joe's own indicators from the rules the journal app sends, on the coins his bots trade,
 *    and checks how many of the bots' real entries the copy finds before judging them,
 * 4. confirms anything that looks good on hold-out markets no choice was made on.
 * Everything is simulated on public candles. No model, no broker, no order;
 * approved means approved for simulation and the trading screen, nothing more.
 */
export const LIBRARY_PASS = {
  /** Candles per market (about 14 days on 5m, 42 on 15m). */
  bars: 4000,
  /** New candidates per pass. */
  newCandidates: 6,
  /** Caps so one pass stays light on joe's PC. */
  maxApproved: 12,
  maxTesting: 10,
  maxIndicators: 16,
  /** Coins per indicator: the ones its bots traded most (first real pass: 2 left most trades unchecked). */
  coinsPerIndicator: 4,
  /** Runs per market that keep their full equity curve and chart lines. */
  detailedRuns: 4,
  holdoutPool: ["BTCUSDT", "ETHUSDT", "SOLUSDT", "XRPUSDT", "BNBUSDT", "DOGEUSDT"],
  holdoutMarkets: 2,
  holdoutInterval: 15,
  /** An indicator copy must find this share of the bots' real entries before its verdict counts. */
  minEntryMatch: 0.4,
  minRealEntriesToCompare: 5,
  /**
   * A copy that trades more than this many times as often as the bot over the
   * same stretch still differs from the bot (second real pass: one copy took
   * 443 trades where the bots took 30), so its result isn't the bot's. The
   * setup score only sizes trades, it never skips them (joe, 25 Dec).
   */
  maxCopyPerReal: 3,
} as const;

interface LibRow { key: string; name: string; kind: "recipe" | "indicator"; recipe: unknown; origin: string; source: string | null; parent_key: string | null; status: LibraryStatus | null; checks: number; broken_at: Date | null }

async function loadLibrary(db: Db): Promise<LibRow[]> {
  const r = await db.query<LibRow>(
    `SELECT l.key, l.name, l.kind, l.recipe, l.origin, l.source, l.parent_key,
            (SELECT c.status_after FROM strategy_checks c WHERE c.key = l.key ORDER BY c.created_at DESC LIMIT 1) AS status,
            (SELECT count(*)::int FROM strategy_checks c WHERE c.key = l.key) AS checks,
            (SELECT max(c.created_at) FROM strategy_checks c WHERE c.key = l.key AND c.agent = 'critic' AND c.evidence->'critic'->>'verdict' = 'broken') AS broken_at
       FROM strategy_library l ORDER BY l.created_at`,
  );
  return r.rows;
}

/** Markets nothing is picked on: big coins the selection markets don't use. */
export function holdoutTargets(selection: readonly Target[]): Target[] {
  const used = new Set(selection.map((t) => t.symbol));
  return LIBRARY_PASS.holdoutPool.filter((s) => !used.has(s)).slice(0, LIBRARY_PASS.holdoutMarkets)
    .map((symbol) => ({ symbol, intervalMin: LIBRARY_PASS.holdoutInterval, family: null, reason: "Hold-out market: nothing is picked here, it only confirms what looked good elsewhere." }));
}

/** Open interest per candle (carried forward), or null when the source has none. */
export async function oiSeries(prices: PriceSource, symbol: string, intervalMin: number, bars: readonly Bar[]): Promise<Series | null> {
  if (!prices.openInterest || !bars.length) return null;
  try {
    const pts = await prices.openInterest(symbol, intervalMin, { start: bars[0]!.t, end: bars.at(-1)!.t });
    if (pts.length < bars.length / 4) return null;
    const out: Series = new Array(bars.length).fill(null);
    let k = 0;
    let last: number | null = null;
    for (let i = 0; i < bars.length; i++) {
      while (k < pts.length && pts[k]!.t <= bars[i]!.t) last = pts[k++]!.oi;
      out[i] = last;
    }
    return out;
  } catch {
    return null;
  }
}

/** A per-market verdict for a fixed strategy (no parameter picking). */
export function marketVerdict(learn: BacktestStats, unseen: BacktestStats): { verdict: BacktestVerdict; reason: string } {
  const R = BACKTEST_RULES;
  const s = (x: number) => `${x >= 0 ? "+" : ""}${x}R`;
  if (unseen.trades < R.minOutOfSampleTrades || learn.trades < R.minTradesForVerdict) return { verdict: "too_few_trades", reason: `Only ${learn.trades} learning and ${unseen.trades} unseen trades on this market.` };
  if (learn.netR > 0 && unseen.netR > 0 && (unseen.profitFactor === null || unseen.profitFactor >= 1.1)) return { verdict: "promising", reason: `Made money on both parts: ${s(learn.netR)}, then ${s(unseen.netR)} unseen.` };
  if (learn.netR <= 0 && unseen.netR > 0) return { verdict: "mixed", reason: `Lost while learning (${s(learn.netR)}), won on the unseen part (${s(unseen.netR)}).` };
  if (learn.netR > 0) return { verdict: "overfit", reason: `Made ${s(learn.netR)} while learning but only ${s(unseen.netR)} on the unseen part.` };
  return { verdict: "losing", reason: `Lost on both parts (${s(learn.netR)}, then ${s(unseen.netR)}).` };
}

interface Run {
  strategy: string; name: string; params: unknown; description: string;
  verdict: BacktestVerdict; reason: string; learn: BacktestStats; unseen: BacktestStats; full: BacktestResult; tried: unknown[];
  /** Keep the equity curve and chart lines (top runs and joe's indicators). */
  detailed?: boolean;
}

interface Market { target: Target; bars: Bar[]; runs: Run[]; role: "selection" | "holdout" | "indicator" }

/** What judge() and the trading screen need about a strategy after this pass. */
interface Verdict { key: string; before: LibraryStatus; decision: Decision; evidence: Record<string, unknown> }

/** Joe's indicator: its own rule, because it is judged on its own coins and its copy must match the real bot. */
export function judgeIndicator(before: LibraryStatus, sel: Aggregate, match: EntryMatch): Decision {
  const L = LIBRARY_PASS;
  const base = judge("testing", 0, sel, null);
  const matchText = match.rate === null ? "no real bot entries inside the tested window to compare with" : `the copy found ${match.matched} of ${match.real} real bot entries (${Math.round(match.rate * 100)}%)`;
  // Without enough real entries the copy can't be checked, so neither verdict would be about your indicator.
  if (match.real < L.minRealEntriesToCompare) {
    return { status: before === "approved" ? "approved" : "testing", reason: `No verdict yet: ${matchText}, and at least ${L.minRealEntriesToCompare} are needed to check the copy. ${base.reason}` };
  }
  const perReal = match.real ? match.copyInSpan / match.real : 0;
  // The bots usually ran for days while the copy covers months: set both side by side over the bots' own days.
  const sameDays = ` Over the days your bots traded, the copy made ${fmtR(match.copyInSpanR)} over ${match.copyInSpan} trades and your bots ${fmtR(match.realR)} over ${match.real}.`;
  if (perReal > L.maxCopyPerReal) {
    return { status: before === "approved" ? "approved" : "testing", reason: `Verdict held back: ${matchText}, but the copy trades ${perReal.toFixed(1)} times as often as your bots over the same days, so the copy still trades differently from your bots (for example the trade judge, or rules the feed doesn't send). The result would be about the copy, not your indicator.${sameDays} ${base.reason}` };
  }
  if ((match.rate ?? 0) < L.minEntryMatch) {
    return { status: before === "approved" ? "approved" : "testing", reason: `Verdict held back: ${matchText}, so the result would be about the Town's copy, not your indicator.${sameDays} ${base.reason}` };
  }
  if (base.status === "approved" || (base.status === "testing" && sel.learnR > 0 && sel.unseenR > 0 && sel.unseenTrades >= 20)) {
    return { status: "approved", reason: `Worth including: ${base.reason.replace(/^[^:]*: /, "")} ${cap(matchText)}.${sameDays}` };
  }
  if (base.status === "rejected") return { status: before === "approved" ? "retired" : "rejected", reason: `Not worth including on these candles: ${base.reason.replace(/^[^:]*: /, "")} ${cap(matchText)}.${sameDays}` };
  return { status: before === "approved" ? "approved" : "testing", reason: `${base.reason} ${cap(matchText)}.${sameDays}` };
}
const fmtR = (r: number) => `${r > 0 ? "+" : ""}${r.toFixed(2)}R`;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

const shortHash = (s: string) => { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0; return h.toString(36); };

export interface LibraryPassResult {
  passId: string;
  markets: Array<{ symbol: string; intervalMin: number; role: string; batchId: string; agent?: CrewAgent }>;
  decisions: Array<{ key: string; name: string; before: LibraryStatus; after: LibraryStatus; reason: string; agent?: CrewAgent }>;
  failed: string[];
  /** What the critic did with this pass's approvals. */
  critic?: { reviewed: number; broken: number; warnings: number };
}

/**
 * The backtest crew (joe, 30 Dec 2026: three backtest agents, working in
 * parallel; DECISIONS/0046). The strategy hunter and the indicator tester
 * split the old single agent's work; the critic tries to break whatever
 * either of them approves, starting on each approval as it comes in.
 */
export type CrewAgent = "strategies" | "indicators" | "critic";
export const CREW: Record<CrewAgent, { name: string; job: string }> = {
  strategies: { name: "Strategy hunter", job: "Finds new strategies, tests them and re-checks the approved ones" },
  indicators: { name: "Indicator tester", job: "Replays your ROWJOW indicators on the coins your bots trade" },
  critic: { name: "Critic", job: "Tries to break everything the other two approve" },
};
export const CREW_RULES = {
  /** Candle downloads at once for the whole crew, so Bybit's rate limit holds. */
  maxDownloads: 2,
  /** Approvals the critic looks at per pass, and markets per approval. */
  maxReviews: 16,
  marketsPerReview: 4,
  /** An indicator the critic broke is not approved again for this long. */
  criticCooldownDays: 7,
} as const;

export interface CrewHooks {
  /** What an agent is doing right now, for the trading floor. */
  status?(agent: CrewAgent, doing: string, state?: "working" | "waiting" | "done"): void;
}

/** One approval handed to the critic. */
interface CriticItem {
  key: string; name: string; kind: "recipe" | "indicator"; from: CrewAgent; approvedReason: string;
  markets: Array<{ target: Target; bars: Bar[]; full: BacktestResult }>;
  rerun(bars: Bar[], target: Target): Promise<BacktestResult>;
  late: ((bars: Bar[], target: Target) => BacktestResult) | null;
  /** Resolves once the approving check is saved, so the critic's check comes after it. */
  stored: Promise<boolean>;
}

/** Candles shared by the crew: each market downloaded once, a few downloads at a time. */
export class SharedCandles {
  private readonly cache = new Map<string, Promise<Bar[]>>();
  private active = 0;
  private readonly waiting: Array<() => void> = [];
  readonly prices: PriceSource;
  constructor(prices: PriceSource, private readonly now: number | undefined, private readonly max: number = CREW_RULES.maxDownloads) {
    const slot = <T>(fn: () => Promise<T>) => this.slot(fn);
    // Every request to the price source goes through the same few slots.
    this.prices = {
      enabled: prices.enabled,
      candles: (s, i, o) => slot(() => prices.candles(s, i, o)),
      ...(prices.openInterest ? { openInterest: (s: string, i: number, o: { start: number; end: number }) => slot(() => prices.openInterest!(s, i, o)) } : {}),
    } as PriceSource;
  }
  private async slot<T>(fn: () => Promise<T>): Promise<T> {
    if (this.active >= this.max) await new Promise<void>((r) => this.waiting.push(r));
    this.active++;
    try { return await fn(); } finally { this.active--; this.waiting.shift()?.(); }
  }
  /** The latest `count` candles, or the `count` before `before` (ms) for the critic's older window. */
  get(symbol: string, intervalMin: number, count: number, before?: number): Promise<Bar[]> {
    const k = `${symbol}|${intervalMin}|${count}|${before ?? "now"}`;
    let p = this.cache.get(k);
    if (!p) {
      p = fetchBars(this.prices, symbol, intervalMin, count, before ?? this.now).then((bars) => {
        if (bars.length < 300) throw new Error(`only ${bars.length} candles`);
        return bars;
      });
      this.cache.set(k, p);
    }
    return p;
  }
}

/** Lets the other agents run between two heavy steps. */
const breathe = () => new Promise<void>((r) => setImmediate(r));

interface PassContext {
  passId: string; now?: number; pb: Playbook | null; lib: LibRow[];
  statusOf: Map<string, LibraryStatus>; checksOf: Map<string, number>; brokenAt: Map<string, number>;
  candles: SharedCandles; hooks: CrewHooks; toCritic(item: CriticItem): void;
}

interface AgentRun { agent: CrewAgent; markets: LibraryPassResult["markets"]; verdicts: Verdict[]; names: Map<string, string>; failed: string[] }

/** A deferred promise: the agent resolves it once its checks are saved. */
function deferred<T>(): { promise: Promise<T>; resolve(v: T): void } {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

/** Bars for an agent's market, noting a failure instead of throwing. */
async function marketFor(ctx: PassContext, markets: Map<string, Market>, failed: string[], target: Target, role: Market["role"]): Promise<Market | null> {
  const k = `${target.symbol}|${target.intervalMin}`;
  if (markets.has(k)) return markets.get(k)!;
  try {
    const bars = await ctx.candles.get(target.symbol, target.intervalMin, LIBRARY_PASS.bars);
    const m: Market = { target, bars, runs: [], role };
    markets.set(k, m);
    return m;
  } catch (e) {
    failed.push(`${target.symbol} ${target.intervalMin}m: ${(e as Error).message}`);
    return null;
  }
}

/** The strategy hunter: standard strategies, the library, new candidates, hold-out markets. */
async function huntStrategies(db: Db, ctx: PassContext): Promise<AgentRun> {
  const say = (d: string) => ctx.hooks.status?.("strategies", d);
  const failed: string[] = [];
  const recipes = ctx.lib.filter((r) => r.kind === "recipe" && validRecipe(r.recipe));
  const approved = recipes.filter((r) => ctx.statusOf.get(r.key) === "approved").slice(0, LIBRARY_PASS.maxApproved);
  const testing = recipes.filter((r) => ctx.statusOf.get(r.key) === "testing").slice(0, LIBRARY_PASS.maxTesting);
  const toEntry = (r: LibRow): LibraryEntry => ({ key: r.key, name: r.name, recipe: r.recipe as Recipe, origin: r.origin as LibraryEntry["origin"], source: r.source, parentKey: r.parent_key });
  const fresh = proposeCandidates({
    known: new Set(ctx.lib.map((r) => r.key)),
    parents: [...approved, ...testing].map(toEntry),
    count: LIBRARY_PASS.newCandidates,
    seed: ctx.lib.length * 7919 + (ctx.now ?? Date.now()) % 100_000,
  });
  const runSet: LibraryEntry[] = [...approved.map(toEntry), ...testing.map(toEntry), ...fresh];
  const selection = pickTargets(ctx.pb);
  const holdout = holdoutTargets(selection);
  const markets = new Map<string, Market>();

  // 1. Selection markets: the standard strategies plus every library recipe.
  const selChecks = new Map<string, Array<{ symbol: string; intervalMin: number; target: Target; bars: Bar[]; full: BacktestResult; learn: BacktestStats; unseen: BacktestStats }>>();
  for (const [i, t] of selection.entries()) {
    say(`Testing ${runSet.length} strategies on ${t.symbol.replace(/USDT$/, "")} ${t.intervalMin}m (market ${i + 1} of ${selection.length})`);
    const m = await marketFor(ctx, markets, failed, t, "selection");
    if (!m) continue;
    for (const s of testAll(m.bars, t.intervalMin)) {
      m.runs.push({ strategy: s.strategy, name: s.name, params: s.params, description: s.description, verdict: s.verdict, reason: s.reason, learn: s.inSample, unseen: s.outOfSample, full: s.full, tried: s.tried });
    }
    for (const e of runSet) {
      const c = checkStrategy(m.bars, recipeStrategy(e.recipe, e.key), t.symbol, t.intervalMin);
      (selChecks.get(e.key) ?? selChecks.set(e.key, []).get(e.key)!).push({ ...c, target: t, bars: m.bars });
      const v = marketVerdict(c.learn, c.unseen);
      m.runs.push({ strategy: `lib:${e.key}`, name: e.name, params: e.recipe, description: c.full.description, ...v, learn: c.learn, unseen: c.unseen, full: c.full, tried: [] });
    }
    await breathe();
  }

  // 2. Hold-out markets: only for strategies that passed selection or are approved.
  const passedSelection = runSet.filter((e) => {
    const a = aggregate(selChecks.get(e.key) ?? []);
    return ctx.statusOf.get(e.key) === "approved" || judge("testing", 0, a, null).status !== "rejected" && a.learnR > 0 && a.unseenR > 0;
  });
  const holdChecks = new Map<string, Array<{ target: Target; bars: Bar[]; full: BacktestResult }>>();
  if (passedSelection.length) {
    for (const t of holdout) {
      say(`Confirming ${passedSelection.length} good-looking strateg${passedSelection.length === 1 ? "y" : "ies"} on the hold-out market ${t.symbol.replace(/USDT$/, "")}`);
      const m = await marketFor(ctx, markets, failed, t, "holdout");
      if (!m) continue;
      for (const e of passedSelection) {
        const c = checkStrategy(m.bars, recipeStrategy(e.recipe, e.key), t.symbol, t.intervalMin);
        (holdChecks.get(e.key) ?? holdChecks.set(e.key, []).get(e.key)!).push({ target: t, bars: m.bars, full: c.full });
        const v = marketVerdict(c.learn, c.unseen);
        m.runs.push({ strategy: `lib:${e.key}`, name: e.name, params: e.recipe, description: c.full.description, ...v, reason: `Hold-out check. ${v.reason}`, learn: c.learn, unseen: c.unseen, full: c.full, tried: [] });
      }
      await breathe();
    }
  }

  // 3. Decisions; approvals go to the critic straight away.
  const verdicts: Verdict[] = [];
  const saved = deferred<boolean>();
  for (const e of runSet) {
    const sc = selChecks.get(e.key) ?? [];
    if (!sc.length) continue;
    const sel = aggregate(sc);
    const hc = holdChecks.get(e.key);
    const hold = hc && hc.length ? aggregate(hc) : null;
    const before = ctx.statusOf.get(e.key) ?? "testing";
    const decision = judge(before, ctx.checksOf.get(e.key) ?? 0, sel, hold);
    verdicts.push({
      key: e.key, before, decision,
      evidence: {
        selection: sel, holdout: hold,
        markets: sc.map((c) => ({ symbol: c.symbol, intervalMin: c.intervalMin, learn: { trades: c.learn.trades, netR: c.learn.netR }, unseen: { trades: c.unseen.trades, netR: c.unseen.netR, profitFactor: c.unseen.profitFactor } })),
      },
    });
    if (decision.status === "approved") {
      const strat = recipeStrategy(e.recipe, e.key);
      ctx.toCritic({
        key: e.key, name: e.name, kind: "recipe", from: "strategies", approvedReason: decision.reason,
        markets: [...sc, ...(hc ?? [])].map((c) => ({ target: c.target, bars: c.bars, full: c.full })),
        rerun: async (bars, t) => checkStrategy(bars, strat, t.symbol, t.intervalMin).full,
        late: (bars, t) => checkStrategy(bars, lateStrategy(strat), t.symbol, t.intervalMin).full,
        stored: saved.promise,
      });
    }
  }
  say("Saving what it found");
  try {
    const out = await storeRun(db, ctx, "strategies", markets, verdicts, fresh, failed);
    saved.resolve(true);
    const names = new Map<string, string>([...ctx.lib.map((r) => [r.key, r.name] as const), ...fresh.map((e) => [e.key, e.name] as const)]);
    return { agent: "strategies", markets: out, verdicts, names, failed };
  } catch (e) {
    saved.resolve(false);
    throw e;
  }
}

/** The indicator tester: joe's own indicators on the coins and candle lengths their bots use. */
async function testIndicators(db: Db, ctx: PassContext): Promise<AgentRun> {
  const say = (d: string) => ctx.hooks.status?.("indicators", d);
  const failed: string[] = [];
  const indRows = (await db.query<{ name: string; rules: unknown; timeframe: string | null }>("SELECT name, rules, timeframe FROM trading_lab_indicators ORDER BY updated_at DESC")).rows;
  const trades = (await db.query<{ trade: Trade }>("SELECT trade FROM trading_lab_trades")).rows.map((r) => r.trade);
  const byName = new Map<string, Trade[]>();
  for (const t of trades) if (t.source === "bot") { const n = Array.isArray(t.indicators) ? t.indicators[0] : undefined; if (n) (byName.get(n) ?? byName.set(n, []).get(n)!).push(t); }
  const indicators = indRows
    .filter((r) => isIndicatorRules(r.rules))
    .map((r) => {
      const rules = r.rules as IndicatorRules;
      const ts = byName.get(r.name) ?? [];
      const fallback = timeframeMinutes(rules.timeframe) ?? timeframeMinutes(r.timeframe) ?? familyInterval(r.name) ?? 15;
      // The bots sometimes run an indicator on another candle length than its rules say: test each coin on the one its bot used most.
      const perCoin = new Map<string, { n: number; tf: Map<number, number> }>();
      for (const t of ts) {
        const sym = symbolFor(t.asset);
        if (!sym) continue;
        const e = perCoin.get(sym) ?? perCoin.set(sym, { n: 0, tf: new Map() }).get(sym)!;
        e.n++;
        const tf = timeframeMinutes(t.timeframe) ?? fallback;
        e.tf.set(tf, (e.tf.get(tf) ?? 0) + 1);
      }
      const coins = [...perCoin.entries()].sort((a, b) => b[1].n - a[1].n).slice(0, LIBRARY_PASS.coinsPerIndicator)
        .map(([symbol, e]) => ({ symbol, intervalMin: [...e.tf.entries()].sort((a, b) => b[1] - a[1])[0]![0] }));
      return { name: r.name, rules, intervalMin: fallback, coins, trades: ts, key: `joe:${r.name}#${shortHash(JSON.stringify(r.rules))}` };
    })
    .filter((x) => x.coins.length > 0)
    .sort((a, b) => b.trades.length - a.trades.length)
    .slice(0, LIBRARY_PASS.maxIndicators);

  const markets = new Map<string, Market>();
  const verdicts: Verdict[] = [];
  const indicatorEntries: LibraryEntry[] = [];
  const saved = deferred<boolean>();
  for (const [n, ind] of indicators.entries()) {
    say(`Replaying ${ind.name} on ${ind.coins.map((c) => c.symbol.replace(/USDT$|USDC$/, "")).join(", ")} (${n + 1} of ${indicators.length})`);
    const checks: Array<{ full: BacktestResult }> = [];
    const forCritic: CriticItem["markets"] = [];
    const perMarket: Array<Record<string, unknown>> = [];
    let real = 0, matched = 0, copy = 0, copySpan = 0, copySpanR = 0, spanRealR = 0;
    const untested = new Set<string>();
    const assumed = new Set<string>();
    let realTrades = 0, realR = 0, realWins = 0;
    const needsOi = (ind.rules.conditions ?? []).some((c) => c.type === "oi_change" && c.required !== false);
    const replay = async (bars: readonly Bar[], symbol: string, intervalMin: number) => {
      const oi = needsOi ? await oiSeries(ctx.candles.prices, symbol, intervalMin, bars) : null;
      const split = Math.floor(bars.length * BACKTEST_RULES.inSample);
      return { rep: replayRules(bars, ind.rules, { name: ind.name, intervalMin, oi, oosFrom: split }), split };
    };
    for (const { symbol, intervalMin } of ind.coins) {
      const target: Target = { symbol, intervalMin, family: ind.name, reason: `Your indicator ${ind.name} on the coin its bots trade.` };
      const m = await marketFor(ctx, markets, failed, target, "indicator");
      if (!m) continue;
      const { rep, split } = await replay(m.bars, symbol, intervalMin);
      rep.untested.forEach((u) => untested.add(u));
      rep.assumed.forEach((u) => assumed.add(u));
      const { learn, unseen } = splitStats(rep.trades, rep.equity, split, intervalMin);
      const coin = symbol.replace(/USDT$|USDC$/, "");
      const onCoin = ind.trades.filter((t) => symbolFor(t.asset) === symbol);
      const realEntries = onCoin.map((t) => ({ t: Date.parse(t.openedAt), side: t.direction, r: t.r }));
      const mm = matchEntries(realEntries, rep.trades, m.bars, intervalMin);
      // What the real bots made on this coin, in R, for the side-by-side view.
      const realR_ = onCoin.filter((t) => typeof t.r === "number");
      const coinR = Math.round(realR_.reduce((a, t) => a + (t.r as number), 0) * 100) / 100;
      realTrades += realR_.length; realR += coinR; realWins += realR_.filter((t) => (t.r as number) > 0).length;
      real += mm.real; matched += mm.matched; copy += mm.copyTrades; copySpan += mm.copyInSpan; copySpanR += mm.copyInSpanR; spanRealR += mm.realR;
      checks.push({ full: rep });
      forCritic.push({ target, bars: m.bars, full: rep });
      const v = marketVerdict(learn, unseen);
      const notes = [rep.untested.length ? `not testable: ${rep.untested.join(", ")}` : "", rep.assumed.length ? `assumed met (no data): ${rep.assumed.join(", ")}` : ""].filter(Boolean).join("; ");
      m.runs.push({
        strategy: ind.key, name: ind.name, params: { indicator: ind.name, coin }, description: rep.description, verdict: v.verdict,
        reason: `${v.reason} Copy found ${mm.matched} of ${mm.real} real bot entries here.${notes ? ` (${notes})` : ""}`,
        learn, unseen, full: rep, tried: [], detailed: true,
      });
      perMarket.push({ symbol, intervalMin, real: { trades: realR_.length, netR: coinR }, learn: { trades: learn.trades, netR: learn.netR }, unseen: { trades: unseen.trades, netR: unseen.netR, profitFactor: unseen.profitFactor }, match: mm });
      await breathe();
    }
    if (!checks.length) continue;
    const sel = aggregate(checks);
    const match: EntryMatch = { real, matched, copyTrades: copy, rate: real ? Math.round((matched / real) * 100) / 100 : null, copyInSpan: copySpan, copyInSpanR: Math.round(copySpanR * 100) / 100, realR: Math.round(spanRealR * 100) / 100 };
    const before = ctx.statusOf.get(ind.key) ?? "testing";
    const decision = judgeIndicator(before, sel, match);
    // The critic broke it lately: don't approve it again until the cool-down is over.
    const broke = ctx.brokenAt.get(ind.key);
    const nowMs = ctx.now ?? Date.now();
    if (decision.status === "approved" && before !== "approved" && broke && nowMs - broke < CREW_RULES.criticCooldownDays * 86_400_000) {
      decision.status = "testing";
      decision.reason = `Looks good again, but the critic broke it on ${new Date(broke).toISOString().slice(0, 10)}; it waits ${CREW_RULES.criticCooldownDays} days before another try. ${decision.reason}`;
    }
    const extra = [untested.size ? `Could not test: ${[...untested].join(", ")}.` : "", assumed.size ? `Treated as met for lack of data: ${[...assumed].join(", ")}.` : ""].filter(Boolean).join(" ");
    if (extra) decision.reason = `${decision.reason} ${extra}`;
    indicatorEntries.push({ key: ind.key, name: ind.name, recipe: { indicator: ind.name, rules: ind.rules } as unknown as Recipe, origin: "builtin", source: "your journal app's indicator rules", parentKey: null });
    const realSum = { trades: realTrades, netR: Math.round(realR * 100) / 100, avgR: realTrades ? Math.round((realR / realTrades) * 1000) / 1000 : null, winRate: realTrades ? Math.round((realWins / realTrades) * 100) / 100 : null };
    if (realTrades) decision.reason = `${decision.reason} Your bots made ${realSum.netR >= 0 ? "+" : ""}${realSum.netR}R over ${realTrades} real trades on these coins.`;
    verdicts.push({ key: ind.key, before, decision, evidence: { selection: sel, match, markets: perMarket, real: realSum, realTrades: ind.trades.length, untested: [...untested], assumed: [...assumed] } });
    if (decision.status === "approved") {
      ctx.toCritic({
        key: ind.key, name: ind.name, kind: "indicator", from: "indicators", approvedReason: decision.reason, markets: forCritic,
        rerun: async (bars, t) => (await replay(bars, t.symbol, t.intervalMin)).rep,
        late: null, stored: saved.promise,
      });
    }
  }
  say("Saving what it found");
  try {
    const out = await storeRun(db, ctx, "indicators", markets, verdicts, indicatorEntries, failed);
    saved.resolve(true);
    return { agent: "indicators", markets: out, verdicts, names: new Map(indicatorEntries.map((e) => [e.key, e.name] as const)), failed };
  } catch (e) {
    saved.resolve(false);
    throw e;
  }
}

/** The critic: takes each approval as it arrives and tries to break it. */
async function runCritic(db: Db, ctx: PassContext, next: () => Promise<CriticItem | null>): Promise<{ verdicts: Verdict[]; reviewed: number; broken: number; warnings: number }> {
  const say = (d: string, state?: "working" | "waiting") => ctx.hooks.status?.("critic", d, state);
  const verdicts: Verdict[] = [];
  let reviewed = 0, broken = 0, warnings = 0;
  say("Waiting for the first approval to try to break", "waiting");
  for (let item = await next(); item; item = await next()) {
    if (reviewed >= CREW_RULES.maxReviews) continue;
    reviewed++;
    say(`Trying to break ${item.name}: older candles, double costs, luck${item.late ? ", one candle late" : ""}`);
    const use = item.markets.slice(0, CREW_RULES.marketsPerReview);
    const older: BacktestResult[] = [];
    for (const m of use) {
      try {
        const bars = await ctx.candles.get(m.target.symbol, m.target.intervalMin, LIBRARY_PASS.bars, m.bars[0]!.t);
        older.push(await item.rerun(bars, m.target));
      } catch { /* a market without older candles is just left out */ }
      await breathe();
    }
    const late = item.late ? use.map((m) => item!.late!(m.bars, m.target)) : null;
    const report = critique({ runs: item.markets.map((m) => m.full), older: older.length ? older : null, late });
    if (report.verdict === "broken") broken++;
    else if (report.verdict === "warning") warnings++;
    const wasApproved = ctx.statusOf.get(item.key) === "approved";
    const after: LibraryStatus = report.verdict === "broken" ? (wasApproved ? "retired" : "rejected") : "approved";
    const approvedBy = item.from === "strategies" ? CREW.strategies.name : CREW.indicators.name;
    verdicts.push({
      key: item.key, before: "approved",
      decision: { status: after, reason: report.verdict === "survived" ? `${report.summary} ${approvedBy}: ${item.approvedReason}` : report.summary },
      evidence: { critic: report, approvedBy, markets: use.map((m) => `${m.target.symbol} ${m.target.intervalMin}m`) },
    });
    say(`${item.name}: ${report.verdict === "broken" ? "broke it" : report.verdict === "warning" ? "one warning" : "could not break it"}. Waiting for the next approval`, "waiting");
    // Save after the approving agent saved its own check, so the critic's word is the latest.
    if (await item.stored) await storeCritic(db, ctx, item, verdicts.at(-1)!, report);
  }
  say(reviewed ? `Done: looked at ${reviewed} approval${reviewed === 1 ? "" : "s"}, broke ${broken}` : "Done: nothing was approved this pass", "done" as never);
  return { verdicts, reviewed, broken, warnings };
}

async function storeCritic(db: Db, ctx: PassContext, item: CriticItem, v: Verdict, report: CriticReport): Promise<void> {
  await withTransaction(db, async (tx) => {
    await tx.query(
      `INSERT INTO strategy_checks (pass_id, key, status_before, status_after, reason, evidence, agent) VALUES ($1, $2, $3, $4, $5, $6, 'critic')`,
      [ctx.passId, v.key, v.before, v.decision.status, v.decision.reason.slice(0, 4000), JSON.stringify(v.evidence)],
    );
    await recordAudit(tx, {
      actorType: "system", action: "backtest.critic_review", targetType: "department", targetId: null, outcome: "succeeded",
      args: {
        passId: ctx.passId, key: item.key.slice(0, 120), name: item.name.slice(0, 120), kind: item.kind, verdict: report.verdict, after: v.decision.status,
        tests: report.tests.map((t) => `${t.label}: ${t.outcome}`),
      },
    });
  });
}

/** Saves one agent's batches, new library entries and checks, in one transaction. */
async function storeRun(db: Db, ctx: PassContext, agent: CrewAgent, markets: Map<string, Market>, verdicts: Verdict[], newEntries: LibraryEntry[], failed: string[]): Promise<LibraryPassResult["markets"]> {
  return withTransaction(db, async (tx) => {
    const out: LibraryPassResult["markets"] = [];
    for (const e of newEntries) {
      if (ctx.statusOf.has(e.key)) continue;
      await tx.query(
        `INSERT INTO strategy_library (key, kind, name, recipe, origin, source, parent_key) VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (key) DO NOTHING`,
        [e.key, e.key.startsWith("joe:") ? "indicator" : "recipe", e.name.slice(0, 200), JSON.stringify(e.recipe), e.key.startsWith("joe:") ? "joe" : e.origin, e.source?.slice(0, 300) ?? null, e.parentKey],
      );
    }
    for (const m of markets.values()) {
      if (!m.runs.length) continue;
      const b = await tx.query<{ id: string }>(
        `INSERT INTO backtest_batches (source, symbol, interval_min, reason, family, from_t, to_t, bars, candles, agent)
         VALUES ('agent', $1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
        [m.target.symbol, m.target.intervalMin, m.target.reason.slice(0, 400), m.target.family, new Date(m.bars[0]!.t), new Date(m.bars.at(-1)!.t), m.bars.length,
          JSON.stringify(m.bars.map((k) => [k.t, k.o, k.h, k.l, k.c])), agent],
      );
      const id = b.rows[0]!.id;
      out.push({ symbol: m.target.symbol, intervalMin: m.target.intervalMin, role: m.role, batchId: id, agent });
      const order: Record<BacktestVerdict, number> = { promising: 0, mixed: 1, overfit: 2, too_few_trades: 3, losing: 4 };
      const runs = [...m.runs].sort((a, b) => order[a.verdict] - order[b.verdict] || b.unseen.netR - a.unseen.netR);
      for (const [rank, r] of runs.entries()) {
        const keep = r.detailed || rank < LIBRARY_PASS.detailedRuns;
        await tx.query(
          `INSERT INTO backtest_runs (batch_id, rank, strategy, name, params, description, verdict, reason, in_sample, out_sample, stats, trades, equity, overlays, tried)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
          [id, rank, r.strategy.slice(0, 300), r.name.slice(0, 200), JSON.stringify(r.params ?? {}), r.description, r.verdict, r.reason, JSON.stringify(r.learn), JSON.stringify(r.unseen),
            JSON.stringify(r.full.stats), JSON.stringify(r.full.trades), JSON.stringify(keep ? r.full.equity : []), JSON.stringify(keep ? cleanOverlays(r.full.overlays) : {}), JSON.stringify(r.tried)],
        );
      }
    }
    for (const v of verdicts) {
      await tx.query(
        `INSERT INTO strategy_checks (pass_id, key, status_before, status_after, reason, evidence, agent) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [ctx.passId, v.key, v.before, v.decision.status, v.decision.reason, JSON.stringify(v.evidence), agent],
      );
    }
    const changed = verdicts.filter((v) => v.before !== v.decision.status || !ctx.statusOf.has(v.key));
    await recordAudit(tx, {
      actorType: "system", action: "backtest.library_pass", targetType: "department", targetId: null, outcome: "succeeded",
      args: {
        passId: ctx.passId, agent, markets: out.map((m) => `${m.symbol} ${m.intervalMin}m (${m.role})`), tested: verdicts.length,
        newCandidates: agent === "strategies" ? newEntries.length : 0,
        changes: changed.slice(0, 40).map((v) => `${v.key.slice(0, 80)}: ${v.before} -> ${v.decision.status}`), failed: failed.slice(0, 10),
      },
    });
    return out;
  });
}

/**
 * One full pass of the crew. The strategy hunter and the indicator tester run
 * side by side on shared candles; the critic works through their approvals
 * while they go on.
 */
export async function runLibraryPass(db: Db, prices: PriceSource, opts: { now?: number; playbook?: Playbook | null; hooks?: CrewHooks } = {}): Promise<LibraryPassResult> {
  const passId = randomUUID();
  const pb = opts.playbook !== undefined ? opts.playbook : (await db.query<{ playbook: Playbook }>("SELECT playbook FROM trading_lab_playbooks ORDER BY id DESC LIMIT 1")).rows[0]?.playbook ?? null;
  const lib = await loadLibrary(db);
  // The critic's queue: approvals in, one at a time out, closed when both testers are done.
  const queue: CriticItem[] = [];
  let wake: (() => void) | null = null;
  let closed = false;
  const next = async (): Promise<CriticItem | null> => {
    while (!queue.length && !closed) await new Promise<void>((r) => { wake = r; });
    return queue.shift() ?? null;
  };
  const poke = () => { const w = wake; wake = null; w?.(); };
  const ctx: PassContext = {
    passId, ...(opts.now !== undefined ? { now: opts.now } : {}), pb, lib,
    statusOf: new Map(lib.map((r) => [r.key, r.status ?? "testing"] as const)),
    checksOf: new Map(lib.map((r) => [r.key, r.checks] as const)),
    brokenAt: new Map(lib.filter((r) => r.broken_at).map((r) => [r.key, new Date(r.broken_at!).getTime()] as const)),
    candles: new SharedCandles(prices, opts.now),
    hooks: opts.hooks ?? {},
    toCritic: (item) => { queue.push(item); poke(); },
  };
  const critic = runCritic(db, ctx, next);
  const testers = Promise.allSettled([huntStrategies(db, ctx), testIndicators(db, ctx)]);
  const settled = await testers;
  closed = true;
  poke();
  const c = await critic;
  const runs = settled.flatMap((s) => (s.status === "fulfilled" ? [s.value] : []));
  const errors = settled.flatMap((s) => (s.status === "rejected" ? [(s.reason as Error).message] : []));
  if (!runs.length) throw new Error(errors.join("; ") || "the backtest crew did not run");
  const names = new Map<string, string>(runs.flatMap((r) => [...r.names.entries()]));
  return {
    passId,
    markets: runs.flatMap((r) => r.markets),
    failed: [...runs.flatMap((r) => r.failed), ...errors],
    decisions: [
      ...runs.flatMap((r) => r.verdicts.map((v) => ({ key: v.key, name: names.get(v.key) ?? v.key, before: v.before, after: v.decision.status, reason: v.decision.reason, agent: r.agent }))),
      ...c.verdicts.map((v) => ({ key: v.key, name: names.get(v.key) ?? v.key, before: v.before, after: v.decision.status, reason: v.decision.reason, agent: "critic" as const })),
    ],
    critic: { reviewed: c.reviewed, broken: c.broken, warnings: c.warnings },
  };
}

/** Hidden helper series (names starting with "_") are not drawn, so they are not stored. */
function cleanOverlays(o: Record<string, Series>): Record<string, Series> {
  return Object.fromEntries(Object.entries(o).filter(([k]) => !k.startsWith("_")).map(([k, v]) => [k, v.map((x) => (x == null ? null : Math.round(x * 1e6) / 1e6))]));
}

export interface LibraryView {
  strategies: Array<{
    key: string; name: string; kind: "recipe" | "indicator"; origin: string; source: string | null; parentKey: string | null;
    status: LibraryStatus; reason: string | null; since: string | null; lastChecked: string | null; checks: number;
    description: string; evidence: Record<string, unknown> | null;
  }>;
  lastPass: string | null;
  counts: Record<LibraryStatus, number>;
  catalogSize: number;
}

/** Everything the trading screen's library tab shows. */
export async function libraryView(db: Db): Promise<LibraryView> {
  const rows = (await db.query<{
    key: string; name: string; kind: "recipe" | "indicator"; origin: string; source: string | null; parent_key: string | null; recipe: unknown;
    status: LibraryStatus | null; reason: string | null; evidence: Record<string, unknown> | null; last: Date | null; checks: number; since: Date | null;
  }>(
    `SELECT l.key, l.name, l.kind, l.origin, l.source, l.parent_key, l.recipe,
            c.status_after AS status, c.reason, c.evidence, c.created_at AS last,
            (SELECT count(*)::int FROM strategy_checks x WHERE x.key = l.key) AS checks,
            (SELECT min(x.created_at) FROM strategy_checks x WHERE x.key = l.key AND x.status_after = c.status_after
               AND x.created_at > coalesce((SELECT max(y.created_at) FROM strategy_checks y WHERE y.key = l.key AND y.status_after <> c.status_after), '-infinity')) AS since
       FROM strategy_library l
       LEFT JOIN LATERAL (SELECT * FROM strategy_checks c WHERE c.key = l.key ORDER BY c.created_at DESC LIMIT 1) c ON true
      ORDER BY l.created_at`,
  )).rows;
  const counts: Record<LibraryStatus, number> = { testing: 0, approved: 0, rejected: 0, retired: 0 };
  const strategies = rows.map((r) => {
    const status = r.status ?? "testing";
    counts[status]++;
    const description = r.kind === "recipe" && validRecipe(r.recipe) ? recipeStrategy(r.recipe).describe({}) : describeIndicator(r.recipe);
    return {
      key: r.key, name: r.name, kind: r.kind, origin: r.origin, source: r.source, parentKey: r.parent_key, status, reason: r.reason,
      since: r.since?.toISOString() ?? null, lastChecked: r.last?.toISOString() ?? null, checks: r.checks, description, evidence: r.evidence,
    };
  });
  const last = await db.query<{ at: Date | null }>("SELECT max(created_at) AS at FROM strategy_checks");
  return { strategies, lastPass: last.rows[0]?.at?.toISOString() ?? null, counts, catalogSize: CATALOG.length };
}

function describeIndicator(recipe: unknown): string {
  const r = (recipe as { rules?: IndicatorRules } | null)?.rules;
  if (!r) return "";
  return (r.summary?.trim() || "").slice(0, 400) || `Needs ${(r.conditions ?? []).filter((c) => c.required !== false).map((c) => c.type).join(" + ")} within ${r.withinBars ?? 30} candles, then a fib limit entry.`;
}
