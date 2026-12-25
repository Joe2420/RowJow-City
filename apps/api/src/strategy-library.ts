import { randomUUID } from "node:crypto";
import {
  BACKTEST_RULES, CATALOG, aggregate, checkStrategy, familyInterval, isIndicatorRules, judge, matchEntries, proposeCandidates,
  recipeStrategy, replayRules, splitStats, testAll, timeframeMinutes, validRecipe,
  type Aggregate, type Bar, type BacktestResult, type BacktestStats, type BacktestVerdict, type Decision, type EntryMatch,
  type IndicatorRules, type LibraryEntry, type LibraryStatus, type Playbook, type Recipe, type Series, type Trade,
} from "@rowjow/trading-lab";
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

interface LibRow { key: string; name: string; kind: "recipe" | "indicator"; recipe: unknown; origin: string; source: string | null; parent_key: string | null; status: LibraryStatus | null; checks: number }

async function loadLibrary(db: Db): Promise<LibRow[]> {
  const r = await db.query<LibRow>(
    `SELECT l.key, l.name, l.kind, l.recipe, l.origin, l.source, l.parent_key,
            (SELECT c.status_after FROM strategy_checks c WHERE c.key = l.key ORDER BY c.created_at DESC LIMIT 1) AS status,
            (SELECT count(*)::int FROM strategy_checks c WHERE c.key = l.key) AS checks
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
  markets: Array<{ symbol: string; intervalMin: number; role: string; batchId: string }>;
  decisions: Array<{ key: string; name: string; before: LibraryStatus; after: LibraryStatus; reason: string }>;
  failed: string[];
}

/**
 * One full pass. Stores one batch per market (candles once) with every run on
 * it, the new library entries, and one check per strategy.
 */
export async function runLibraryPass(db: Db, prices: PriceSource, opts: { now?: number; playbook?: Playbook | null } = {}): Promise<LibraryPassResult> {
  const passId = randomUUID();
  const failed: string[] = [];
  const pb = opts.playbook !== undefined ? opts.playbook : (await db.query<{ playbook: Playbook }>("SELECT playbook FROM trading_lab_playbooks ORDER BY id DESC LIMIT 1")).rows[0]?.playbook ?? null;
  const lib = await loadLibrary(db);
  const statusOf = new Map(lib.map((r) => [r.key, r.status ?? "testing"] as const));
  const checksOf = new Map(lib.map((r) => [r.key, r.checks] as const));

  // Which recipes run this pass.
  const recipes = lib.filter((r) => r.kind === "recipe" && validRecipe(r.recipe));
  const approved = recipes.filter((r) => statusOf.get(r.key) === "approved").slice(0, LIBRARY_PASS.maxApproved);
  const testing = recipes.filter((r) => statusOf.get(r.key) === "testing").slice(0, LIBRARY_PASS.maxTesting);
  const toEntry = (r: LibRow): LibraryEntry => ({ key: r.key, name: r.name, recipe: r.recipe as Recipe, origin: r.origin as LibraryEntry["origin"], source: r.source, parentKey: r.parent_key });
  const fresh = proposeCandidates({
    known: new Set(lib.map((r) => r.key)),
    parents: [...approved, ...testing].map(toEntry),
    count: LIBRARY_PASS.newCandidates,
    seed: lib.length * 7919 + (opts.now ?? Date.now()) % 100_000,
  });
  const runSet: LibraryEntry[] = [...approved.map(toEntry), ...testing.map(toEntry), ...fresh];

  // joe's indicators: rules from the feed, coins and real entries from the Lab's trades.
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

  // Candles, fetched once per market.
  const selection = pickTargets(pb);
  const holdout = holdoutTargets(selection);
  const barCache = new Map<string, Bar[]>();
  const getBars = async (symbol: string, intervalMin: number): Promise<Bar[] | null> => {
    const k = `${symbol}|${intervalMin}`;
    if (barCache.has(k)) return barCache.get(k)!;
    try {
      const bars = await fetchBars(prices, symbol, intervalMin, LIBRARY_PASS.bars, opts.now);
      if (bars.length < 300) throw new Error(`only ${bars.length} candles`);
      barCache.set(k, bars);
      return bars;
    } catch (e) {
      failed.push(`${symbol} ${intervalMin}m: ${(e as Error).message}`);
      return null;
    }
  };
  const markets = new Map<string, Market>();
  const market = async (target: Target, role: Market["role"]): Promise<Market | null> => {
    const k = `${target.symbol}|${target.intervalMin}`;
    if (markets.has(k)) return markets.get(k)!;
    const bars = await getBars(target.symbol, target.intervalMin);
    if (!bars) return null;
    const m: Market = { target, bars, runs: [], role };
    markets.set(k, m);
    return m;
  };

  // 1. Selection markets: the standard strategies (as before) plus every library recipe.
  const selChecks = new Map<string, Array<{ symbol: string; intervalMin: number; full: BacktestResult; learn: BacktestStats; unseen: BacktestStats }>>();
  for (const t of selection) {
    const m = await market(t, "selection");
    if (!m) continue;
    for (const s of testAll(m.bars, t.intervalMin)) {
      m.runs.push({ strategy: s.strategy, name: s.name, params: s.params, description: s.description, verdict: s.verdict, reason: s.reason, learn: s.inSample, unseen: s.outOfSample, full: s.full, tried: s.tried });
    }
    for (const e of runSet) {
      const c = checkStrategy(m.bars, recipeStrategy(e.recipe, e.key), t.symbol, t.intervalMin);
      (selChecks.get(e.key) ?? selChecks.set(e.key, []).get(e.key)!).push(c);
      const v = marketVerdict(c.learn, c.unseen);
      m.runs.push({ strategy: `lib:${e.key}`, name: e.name, params: e.recipe, description: c.full.description, ...v, learn: c.learn, unseen: c.unseen, full: c.full, tried: [] });
    }
  }

  // 2. Hold-out markets: only for strategies that passed selection or are approved.
  const passedSelection = runSet.filter((e) => {
    const a = aggregate(selChecks.get(e.key) ?? []);
    return statusOf.get(e.key) === "approved" || judge("testing", 0, a, null).status !== "rejected" && a.learnR > 0 && a.unseenR > 0;
  });
  const holdChecks = new Map<string, Array<{ full: BacktestResult }>>();
  if (passedSelection.length) {
    for (const t of holdout) {
      const m = await market(t, "holdout");
      if (!m) continue;
      for (const e of passedSelection) {
        const c = checkStrategy(m.bars, recipeStrategy(e.recipe, e.key), t.symbol, t.intervalMin);
        (holdChecks.get(e.key) ?? holdChecks.set(e.key, []).get(e.key)!).push(c);
        const v = marketVerdict(c.learn, c.unseen);
        m.runs.push({ strategy: `lib:${e.key}`, name: e.name, params: e.recipe, description: c.full.description, ...v, reason: `Hold-out check. ${v.reason}`, learn: c.learn, unseen: c.unseen, full: c.full, tried: [] });
      }
    }
  }

  // 3. joe's indicators on their own coins and candle length.
  const verdicts: Verdict[] = [];
  const indicatorEntries: LibraryEntry[] = [];
  for (const ind of indicators) {
    const checks: Array<{ full: BacktestResult }> = [];
    const perMarket: Array<Record<string, unknown>> = [];
    let real = 0, matched = 0, copy = 0, copySpan = 0, copySpanR = 0, spanRealR = 0;
    const untested = new Set<string>();
    const assumed = new Set<string>();
    let realTrades = 0, realR = 0, realWins = 0;
    for (const { symbol, intervalMin } of ind.coins) {
      const m = await market({ symbol, intervalMin, family: ind.name, reason: `Your indicator ${ind.name} on the coin its bots trade.` }, "indicator");
      if (!m) continue;
      const needsOi = (ind.rules.conditions ?? []).some((c) => c.type === "oi_change" && c.required !== false);
      const oi = needsOi ? await oiSeries(prices, symbol, intervalMin, m.bars) : null;
      const split = Math.floor(m.bars.length * BACKTEST_RULES.inSample);
      const rep = replayRules(m.bars, ind.rules, { name: ind.name, intervalMin, oi, oosFrom: split });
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
      const v = marketVerdict(learn, unseen);
      const notes = [rep.untested.length ? `not testable: ${rep.untested.join(", ")}` : "", rep.assumed.length ? `assumed met (no data): ${rep.assumed.join(", ")}` : ""].filter(Boolean).join("; ");
      m.runs.push({
        strategy: ind.key, name: ind.name, params: { indicator: ind.name, coin }, description: rep.description, verdict: v.verdict,
        reason: `${v.reason} Copy found ${mm.matched} of ${mm.real} real bot entries here.${notes ? ` (${notes})` : ""}`,
        learn, unseen, full: rep, tried: [], detailed: true,
      });
      perMarket.push({ symbol, intervalMin, real: { trades: realR_.length, netR: coinR }, learn: { trades: learn.trades, netR: learn.netR }, unseen: { trades: unseen.trades, netR: unseen.netR, profitFactor: unseen.profitFactor }, match: mm });
    }
    if (!checks.length) continue;
    const sel = aggregate(checks);
    const match: EntryMatch = { real, matched, copyTrades: copy, rate: real ? Math.round((matched / real) * 100) / 100 : null, copyInSpan: copySpan, copyInSpanR: Math.round(copySpanR * 100) / 100, realR: Math.round(spanRealR * 100) / 100 };
    const before = statusOf.get(ind.key) ?? "testing";
    const decision = judgeIndicator(before, sel, match);
    const extra = [untested.size ? `Could not test: ${[...untested].join(", ")}.` : "", assumed.size ? `Treated as met for lack of data: ${[...assumed].join(", ")}.` : ""].filter(Boolean).join(" ");
    if (extra) decision.reason = `${decision.reason} ${extra}`;
    indicatorEntries.push({ key: ind.key, name: ind.name, recipe: { indicator: ind.name, rules: ind.rules } as unknown as Recipe, origin: "builtin", source: "your journal app's indicator rules", parentKey: null });
    const realSum = { trades: realTrades, netR: Math.round(realR * 100) / 100, avgR: realTrades ? Math.round((realR / realTrades) * 1000) / 1000 : null, winRate: realTrades ? Math.round((realWins / realTrades) * 100) / 100 : null };
    if (realTrades) decision.reason = `${decision.reason} Your bots made ${realSum.netR >= 0 ? "+" : ""}${realSum.netR}R over ${realTrades} real trades on these coins.`;
    verdicts.push({ key: ind.key, before, decision, evidence: { selection: sel, match, markets: perMarket, real: realSum, realTrades: ind.trades.length, untested: [...untested], assumed: [...assumed] } });
  }

  // 4. Decisions for the recipes.
  for (const e of runSet) {
    const sc = selChecks.get(e.key) ?? [];
    if (!sc.length) continue;
    const sel = aggregate(sc);
    const hc = holdChecks.get(e.key);
    const hold = hc && hc.length ? aggregate(hc) : null;
    const before = statusOf.get(e.key) ?? "testing";
    const decision = judge(before, checksOf.get(e.key) ?? 0, sel, hold);
    verdicts.push({
      key: e.key, before, decision,
      evidence: {
        selection: sel, holdout: hold,
        markets: sc.map((c) => ({ symbol: c.symbol, intervalMin: c.intervalMin, learn: { trades: c.learn.trades, netR: c.learn.netR }, unseen: { trades: c.unseen.trades, netR: c.unseen.netR, profitFactor: c.unseen.profitFactor } })),
      },
    });
  }

  // Store everything in one transaction.
  const stored = await withTransaction(db, async (tx) => {
    const out: LibraryPassResult["markets"] = [];
    for (const e of [...fresh, ...indicatorEntries]) {
      if (statusOf.has(e.key)) continue;
      await tx.query(
        `INSERT INTO strategy_library (key, kind, name, recipe, origin, source, parent_key) VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (key) DO NOTHING`,
        [e.key, e.key.startsWith("joe:") ? "indicator" : "recipe", e.name.slice(0, 200), JSON.stringify(e.recipe), e.key.startsWith("joe:") ? "joe" : e.origin, e.source?.slice(0, 300) ?? null, e.parentKey],
      );
    }
    for (const m of markets.values()) {
      if (!m.runs.length) continue;
      const roleText = m.role === "selection" ? m.target.reason : m.role === "holdout" ? m.target.reason : m.target.reason;
      const b = await tx.query<{ id: string }>(
        `INSERT INTO backtest_batches (source, symbol, interval_min, reason, family, from_t, to_t, bars, candles)
         VALUES ('agent', $1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
        [m.target.symbol, m.target.intervalMin, roleText.slice(0, 400), m.target.family, new Date(m.bars[0]!.t), new Date(m.bars.at(-1)!.t), m.bars.length,
          JSON.stringify(m.bars.map((k) => [k.t, k.o, k.h, k.l, k.c]))],
      );
      const id = b.rows[0]!.id;
      out.push({ symbol: m.target.symbol, intervalMin: m.target.intervalMin, role: m.role, batchId: id });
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
        `INSERT INTO strategy_checks (pass_id, key, status_before, status_after, reason, evidence) VALUES ($1, $2, $3, $4, $5, $6)`,
        [passId, v.key, v.before, v.decision.status, v.decision.reason, JSON.stringify(v.evidence)],
      );
    }
    const changed = verdicts.filter((v) => v.before !== v.decision.status || !statusOf.has(v.key));
    await recordAudit(tx, {
      actorType: "system", action: "backtest.library_pass", targetType: "department", targetId: null, outcome: "succeeded",
      args: {
        passId, markets: out.map((m) => `${m.symbol} ${m.intervalMin}m (${m.role})`), tested: verdicts.length, newCandidates: fresh.length,
        changes: changed.slice(0, 40).map((v) => `${v.key.slice(0, 80)}: ${v.before} -> ${v.decision.status}`), failed: failed.slice(0, 10),
      },
    });
    return out;
  });

  const nameOf = new Map<string, string>([...lib.map((r) => [r.key, r.name] as const), ...fresh.map((e) => [e.key, e.name] as const), ...indicatorEntries.map((e) => [e.key, e.name] as const)]);
  return {
    passId, markets: stored, failed,
    decisions: verdicts.map((v) => ({ key: v.key, name: nameOf.get(v.key) ?? v.key, before: v.before, after: v.decision.status, reason: v.decision.reason })),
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
