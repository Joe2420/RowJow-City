import { describe, expect, it } from "vitest";
import type { Bar, BacktestTrade } from "../src/backtest.js";
import {
  CATALOG, ENTRY_BLOCKS, FILTER_BLOCKS, LIBRARY_RULES, adx, aggregate, bollinger, checkStrategy, judge, macd, mutateRecipe,
  proposeCandidates, randomRecipe, recipeKey, recipeStrategy, seededRandom, supertrend, validRecipe, type Aggregate,
} from "../src/library.js";
import { isIndicatorRules, matchEntries, replayRules, timeframeMinutes, type IndicatorRules } from "../src/rowjow.js";

function market(n: number, seed = 1, stepMs = 900_000): Bar[] {
  let s = seed;
  const rand = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const bars: Bar[] = [];
  let price = 100;
  for (let i = 0; i < n; i++) {
    const o = price;
    const c = Math.max(1, o + Math.sin(i / 25) * 0.6 + 0.02 + (rand() - 0.5) * 0.8);
    bars.push({ t: Date.UTC(2026, 0, 1) + i * stepMs, o, h: Math.max(o, c) + rand() * 0.4, l: Math.min(o, c) - rand() * 0.4, c });
    price = c;
  }
  return bars;
}

describe("library indicators", () => {
  it("bollinger, macd, supertrend and adx give sane values", () => {
    const bars = market(400);
    const c = bars.map((b) => b.c);
    const bb = bollinger(c, 20, 2);
    expect(bb.upper[18]).toBeNull();
    expect(bb.upper[50]!).toBeGreaterThan(bb.lower[50]!);
    expect(macd(c, 12, 26, 9).signal.filter((x) => x != null).length).toBeGreaterThan(300);
    const st = supertrend(bars, 10, 3);
    expect(st.dir.slice(50).every((d) => d === 1 || d === -1)).toBe(true);
    const a = adx(bars, 14).filter((x): x is number => x != null);
    expect(a.length).toBeGreaterThan(300);
    expect(a.every((x) => x >= 0 && x <= 100)).toBe(true);
  });
});

describe("recipes", () => {
  it("every catalog recipe is valid, keyed uniquely and runs", () => {
    const bars = market(1500);
    expect(new Set(CATALOG.map((c) => c.key)).size).toBe(CATALOG.length);
    for (const c of CATALOG) {
      expect(validRecipe(c.recipe)).toBe(true);
      expect(c.key).toBe(recipeKey(c.recipe));
      const check = checkStrategy(bars, recipeStrategy(c.recipe), "TESTUSDT", 15);
      expect(check.learn.trades + check.unseen.trades).toBe(check.full.trades.length);
      expect(check.full.description).toMatch(/Stop .* ATR/);
    }
  });

  it("the key ignores parameter order", () => {
    const a = { entry: { id: "ema_cross", p: { fast: 9, slow: 21 } }, filter: null, stop: 2, rr: 2, maxBars: 48 };
    const b = { entry: { id: "ema_cross", p: { slow: 21, fast: 9 } }, filter: null, stop: 2, rr: 2, maxBars: 48 };
    expect(recipeKey(a)).toBe(recipeKey(b));
  });

  it("random and mutated recipes are always valid", () => {
    const rnd = seededRandom(7);
    for (let i = 0; i < 300; i++) {
      const r = randomRecipe(rnd);
      expect(validRecipe(r)).toBe(true);
      expect(validRecipe(mutateRecipe(r, rnd))).toBe(true);
      if (r.entry.id === "ema_cross") expect(r.entry.p.fast!).toBeLessThan(r.entry.p.slow!);
    }
    expect(validRecipe({ entry: { id: "rm -rf", p: {} }, filter: null, stop: 1, rr: 1, maxBars: 1 })).toBe(false);
    expect(ENTRY_BLOCKS.length).toBeGreaterThan(5);
    expect(FILTER_BLOCKS.length).toBeGreaterThan(2);
  });

  it("proposes catalog first, never repeats a known key, and is reproducible", () => {
    const first = proposeCandidates({ known: new Set(), parents: [], count: 6, seed: 1 });
    expect(first).toHaveLength(6);
    expect(first.slice(0, 3).every((c) => c.origin === "catalog")).toBe(true);
    const again = proposeCandidates({ known: new Set(), parents: [], count: 6, seed: 1 });
    expect(again.map((c) => c.key)).toEqual(first.map((c) => c.key));
    const known = new Set(first.map((c) => c.key));
    const next = proposeCandidates({ known, parents: first.slice(0, 2), count: 6, seed: 2 });
    expect(next.some((c) => known.has(c.key))).toBe(false);
    expect(next.filter((c) => c.origin === "mutation").every((c) => c.parentKey && known.has(c.parentKey))).toBe(true);
  });
});

const agg = (o: Partial<Aggregate>): Aggregate => ({ markets: 4, profitableMarkets: 3, learnTrades: 60, learnR: 8, unseenTrades: 30, unseenR: 5, unseenPf: 1.4, ...o });

describe("judge", () => {
  it("approves only when the hold-out markets agree", () => {
    const hold = agg({ markets: 2, learnTrades: 20, learnR: 2, unseenTrades: 8, unseenR: 1 });
    expect(judge("testing", 0, agg({}), hold).status).toBe("approved");
    expect(judge("testing", 0, agg({}), agg({ markets: 2, learnR: -3, unseenR: -1 })).status).toBe("testing");
    expect(judge("testing", LIBRARY_RULES.maxPasses - 1, agg({}), agg({ markets: 2, learnR: -3, unseenR: -1 })).status).toBe("rejected");
  });

  it("rejects a strategy that lost on either part", () => {
    expect(judge("testing", 0, agg({ learnR: -2 }), null).status).toBe("rejected");
    expect(judge("testing", 0, agg({ unseenR: -1 }), null).status).toBe("rejected");
  });

  it("waits for trades, then gives up", () => {
    const few = agg({ learnTrades: 5, unseenTrades: 2 });
    expect(judge("testing", 0, few, null).status).toBe("testing");
    expect(judge("testing", LIBRARY_RULES.maxPasses - 1, few, null).status).toBe("rejected");
  });

  it("retires an approved strategy that stops working, keeps one that still works", () => {
    expect(judge("approved", 5, agg({ unseenR: -2 }), null).status).toBe("retired");
    expect(judge("approved", 5, agg({}), null).status).toBe("approved");
    expect(judge("approved", 5, agg({ learnTrades: 3, unseenTrades: 1, unseenR: -1 }), null).status).toBe("approved");
  });

  it("aggregates R and profit factor from the trades", () => {
    const t = (r: number, oos: boolean) => ({ r, oos }) as BacktestTrade;
    const a = aggregate([{ full: { trades: [t(2, false), t(-1, false), t(2, true), t(-1, true)] } }, { full: { trades: [t(-1, true)] } }]);
    expect(a).toMatchObject({ markets: 2, profitableMarkets: 1, learnTrades: 2, learnR: 1, unseenTrades: 3, unseenR: 0, unseenPf: 1 });
  });
});

const ROWJOW: IndicatorRules = {
  direction: "both", timeframe: "15m", withinBars: 30, ordered: false, maxBars: null,
  entry: { type: "fib", fibRatio: 0.5, swingLookback: 30 },
  stop: { type: "signal_extreme", value: 1, bufferAtr: 0.01, offsetPct: 0.1 },
  target: { type: "rr", value: 2 },
  trail: { type: "fib", value: 0.618, triggerR: 1.5, onTarget: false },
  partial: { enabled: true, atR: 1, pct: 50, breakeven: true },
  conditions: [
    { type: "sweep", param: 20, required: true },
    { type: "bos", param: 10, required: true },
    { type: "oi_change", param: 20, param2: -1, required: true },
    { type: "cme_gap", required: false },
    { type: "news_filter", required: true },
  ],
};

describe("joe's indicator rules", () => {
  it("recognises the feed's rules and timeframes", () => {
    expect(isIndicatorRules(ROWJOW)).toBe(true);
    expect(isIndicatorRules({ name: "x" })).toBe(false);
    expect(timeframeMinutes("30m")).toBe(30);
    expect(timeframeMinutes("5min")).toBe(5);
    expect(timeframeMinutes("30h")).toBeNull();
  });

  it("replays with limit entries, keeps the bookkeeping straight and says what it could not test", () => {
    const bars = market(3000);
    const r = replayRules(bars, ROWJOW, { name: "ROWJOW test", intervalMin: 15, oosFrom: 2100 });
    expect(r.untested).toEqual(["news_filter"]);
    expect(r.assumed).toEqual(["oi_change"]);
    expect(r.trades.length).toBeGreaterThan(3);
    let equity = 10_000;
    for (const t of r.trades) {
      expect(t.exitBar).toBeGreaterThanOrEqual(t.entryBar);
      expect(t.side === "long" ? t.stop < t.entry : t.stop > t.entry).toBe(true);
      // A stop-out never loses much more than 1R (fees and slippage included), even with the trail and partials.
      expect(t.r).toBeGreaterThan(-1.3);
      equity = Math.round((equity + t.pnlUsd) * 100) / 100;
      expect(Math.abs(t.equityAfter - equity)).toBeLessThan(0.05);
      expect(t.oos).toBe(t.entryBar >= 2100);
    }
    expect(r.equity.at(-1)).toBeCloseTo(equity, 1);
  });

  it("lets limit orders wait only as long as the bots' do (orderBars)", () => {
    const bars = market(3000);
    const long = replayRules(bars, ROWJOW, { name: "x", intervalMin: 15 });
    const short = replayRules(bars, { ...ROWJOW, orderBars: 3 }, { name: "x", intervalMin: 15 });
    // A short order life changes which setups fill (and frees the copy sooner for the next one).
    expect(short.trades.length).toBeGreaterThan(0);
    expect(short.trades.map((t) => t.entryBar)).not.toEqual(long.trades.map((t) => t.entryBar));
  });

  it("uses open interest when it is there", () => {
    const bars = market(2000);
    const rising = bars.map((_, i) => 1000 + i);
    const r = replayRules(bars, ROWJOW, { name: "x", intervalMin: 15, oi: rising });
    // OI never falls, so the required oi_change(20, -1) never happens.
    expect(r.assumed).toEqual([]);
    expect(r.trades).toHaveLength(0);
  });

  it("matches real entries by side and time", () => {
    const bars = market(200);
    const step = 900_000;
    const trades = [{ side: "long", entryT: bars[50]!.t } as BacktestTrade, { side: "short", entryT: bars[120]!.t } as BacktestTrade];
    const real = [
      { t: bars[52]!.t, side: "long" as const },
      { t: bars[120]!.t, side: "long" as const },
      { t: bars[150]!.t, side: "short" as const },
      { t: bars[0]!.t - 100 * step, side: "long" as const },
    ];
    // Real entries span bars 52..150 (plus 6 candles each side): both copy trades fall inside.
    expect(matchEntries(real, trades, bars, 15)).toEqual({ real: 3, matched: 1, copyTrades: 2, rate: 0.33, copyInSpan: 2, copyInSpanR: 0, realR: 0 });
  });
});
