import { describe, expect, it } from "vitest";
import { BACKTEST_RULES, atr, ema, familyInterval, rsi, runBacktest, strategyById, testAll, testStrategy, type Bar, type Strategy } from "../src/backtest.js";

/** A deterministic market: a slow sine wave with a trend and a little noise. */
function market(n: number, seed = 1): Bar[] {
  let s = seed;
  const rand = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const bars: Bar[] = [];
  let price = 100;
  for (let i = 0; i < n; i++) {
    const o = price;
    const drift = Math.sin(i / 25) * 0.6 + 0.02;
    const c = Math.max(1, o + drift + (rand() - 0.5) * 0.8);
    bars.push({ t: Date.UTC(2026, 0, 1) + i * 3600_000, o, h: Math.max(o, c) + rand() * 0.4, l: Math.min(o, c) - rand() * 0.4, c });
    price = c;
  }
  return bars;
}

/** A strategy that goes long on fixed bars, for exact fill checks. */
const longOn = (bars: number[], rr = 2): Strategy => ({
  id: "test", name: "test", describe: () => "test", grid: [{}],
  overlays: () => ({}), signal: (i) => (bars.includes(i) ? "long" : null),
  stopAtr: () => 1, rr: () => rr, maxBars: () => 10,
});

const flat = (n: number, price = 100): Bar[] => [...Array(n).keys()].map((i) => ({ t: i * 60_000, o: price, h: price + 1, l: price - 1, c: price }));

describe("indicators", () => {
  it("ema, rsi and atr warm up and stay in range", () => {
    const bars = market(300);
    const e = ema(bars.map((b) => b.c), 20);
    expect(e[18]).toBeNull();
    expect(e[19]).not.toBeNull();
    const r = rsi(bars.map((b) => b.c), 14).filter((x): x is number => x !== null);
    expect(r.every((x) => x >= 0 && x <= 100)).toBe(true);
    expect(atr(bars, 14).filter((x) => x !== null).every((x) => x! > 0)).toBe(true);
  });
});

describe("backtest fills", () => {
  it("fills the signal at the next open and pays fees on both sides", () => {
    const bars = flat(40);
    // Bar 21 rallies through the target.
    bars[21] = { ...bars[21]!, h: 110, c: 105 };
    const r = runBacktest(bars, longOn([19]), {});
    expect(r.trades).toHaveLength(1);
    const t = r.trades[0]!;
    expect(t.entryBar).toBe(20);
    expect(t.entry).toBeGreaterThan(100); // slippage against us
    expect(t.reason).toBe("target");
    expect(t.feesUsd).toBeGreaterThan(0);
    expect(t.r).toBeGreaterThan(1.7);
    expect(t.r).toBeLessThan(2);
  });

  it("assumes the stop when one bar touches both stop and target", () => {
    const bars = flat(40);
    bars[21] = { ...bars[21]!, h: 120, l: 80 };
    const t = runBacktest(bars, longOn([19]), {}).trades[0]!;
    expect(t.reason).toBe("stop");
    expect(t.r).toBeLessThan(-0.95);
    expect(t.r).toBeGreaterThan(-1.1);
  });

  it("closes on time and at the end of the window, and keeps one position at a time", () => {
    const r = runBacktest(flat(52), longOn([19, 22, 45]), {});
    expect(r.trades.map((t) => t.reason)).toEqual(["time", "end"]);
    expect(r.trades[0]!.bars).toBe(10);
    expect(r.equity.at(-1)).toBeCloseTo(r.trades.at(-1)!.equityAfter, 1);
  });

  it("never looks ahead: changing future bars does not change past trades", () => {
    const bars = market(600);
    const s = strategyById("ema-trend")!;
    const a = runBacktest(bars, s, s.grid[0]!);
    const changed = bars.map((b, i) => (i >= 400 ? { ...b, o: b.o * 1.3, h: b.h * 1.3, l: b.l * 1.3, c: b.c * 1.3 } : b));
    const b = runBacktest(changed, s, s.grid[0]!);
    const before = (r: typeof a) => r.trades.filter((t) => t.exitBar < 399).map((t) => [t.entryBar, t.exitBar, t.r]);
    expect(before(b)).toEqual(before(a));
  });
});

describe("the agent's strategy test", () => {
  it("picks parameters on the first 70% and judges them on the rest", () => {
    const bars = market(1000);
    const test = testStrategy(bars, strategyById("breakout")!, 60);
    expect(test.tried).toHaveLength(4);
    const split = Math.floor(bars.length * BACKTEST_RULES.inSample);
    expect(test.full.trades.filter((t) => t.oos).every((t) => t.entryBar >= split)).toBe(true);
    expect(["promising", "overfit", "losing", "too_few_trades"]).toContain(test.verdict);
    expect(test.full.equity).toHaveLength(bars.length);
  });

  it("ranks promising strategies first", () => {
    const tests = testAll(market(1000, 7), 60);
    expect(tests).toHaveLength(3);
    const order = { promising: 0, overfit: 1, too_few_trades: 2, losing: 3 } as const;
    for (let i = 1; i < tests.length; i++) expect(order[tests[i - 1]!.verdict]).toBeLessThanOrEqual(order[tests[i]!.verdict]);
  });

  it("reads the candle length from an indicator family name", () => {
    expect(familyInterval("ROWJOW 30min")).toBe(30);
    expect(familyInterval("BTC Rowjow2 15min")).toBe(15);
    expect(familyInterval("ROWJOW (62%/high/medium R:R) 30min")).toBe(30);
    expect(familyInterval("no indicator")).toBeNull();
  });
});
