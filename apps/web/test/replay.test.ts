import { describe, expect, it } from "vitest";
import type { BtTrade } from "../src/api";
import { activity, equityCurve, fmtPrice, replayAt, runGroup, type Candle } from "../src/console/replay";

const candles: Candle[] = [...Array(30).keys()].map((i) => [i * 60_000, 100 + i, 101 + i, 99 + i, 100.5 + i]);
const trade = (n: number, entryBar: number, exitBar: number, r: number): BtTrade => ({
  n, side: "long", entryBar, entryT: entryBar * 60_000, entry: 100 + entryBar, exitBar, exitT: exitBar * 60_000, exit: 100 + exitBar,
  stop: 98 + entryBar, target: 104 + entryBar, qty: 50, riskUsd: 100, reason: r > 0 ? "target" : "stop", feesUsd: 1, pnlUsd: r * 100, r,
  bars: exitBar - entryBar + 1, equityAfter: 10_000 + r * 100, maeR: 0, mfeR: 0, oos: false,
});
const trades = [trade(1, 2, 5, 2), trade(2, 10, 12, -1)];
const equity = candles.map((_, i) => (i >= 12 ? 10_100 : i >= 5 ? 10_200 : 10_000));

describe("replay", () => {
  it("shows the open position with its running result at the cursor", () => {
    const s = replayAt(trades, equity, candles, 11);
    expect(s.open?.trade.n).toBe(2);
    expect(s.open?.barsHeld).toBe(2);
    // Close of bar 11 is 111.5, entry 110, risk 2 -> 0.75R on 50 coins = 75 dollars.
    expect(s.open?.usd).toBeCloseTo(75);
    expect(s.open?.r).toBeCloseTo(0.75);
    expect(s.closed.map((t) => t.n)).toEqual([1]);
  });

  it("counts closed trades and drawdown from the peak", () => {
    const s = replayAt(trades, equity, candles, 20);
    expect(s.open).toBeNull();
    expect(s.closed.map((t) => t.n)).toEqual([2, 1]);
    expect(s.netR).toBe(1);
    expect(s.winRate).toBe(0.5);
    expect(s.drawdownPct).toBeCloseTo((100 / 10_200) * 100);
  });

  it("lists orders up to the cursor, newest first", () => {
    const log = activity(trades, 10, (x) => String(x));
    expect(log.map((l) => `${l.bar}:${l.kind}`)).toEqual(["10:open", "5:close", "2:open"]);
  });

  it("formats prices for big and tiny coins", () => {
    expect(fmtPrice(98123.456)).toBe("98,123.46");
    expect(fmtPrice(0.00001234)).toMatch(/0\.0000123/);
  });
});


describe("equity rebuilt from trades", () => {
  it("matches cash after each trade and marks the open one", () => {
    const candles: Array<[number, number, number, number, number]> = [...Array(10).keys()].map((i) => [i, 100 + i, 101 + i, 99 + i, 100 + i]);
    const t = { n: 1, side: "long", entryBar: 2, entryT: 2, entry: 102, exitBar: 5, exitT: 5, exit: 105, stop: 100, target: 106, qty: 10, riskUsd: 20, reason: "stop", feesUsd: 1, pnlUsd: 29, r: 1.45, bars: 4, equityAfter: 10_029, maeR: 0, mfeR: 1, oos: false } as const;
    const eq = equityCurve([t], [], candles);
    expect(eq).toHaveLength(10);
    expect(eq[1]).toBe(10_000);
    expect(eq[3]).toBe(10_010);
    expect(eq[5]).toBe(10_029);
    expect(eq[9]).toBe(10_029);
    expect(equityCurve([t], [1, 2], candles)).toHaveLength(10);
    expect(runGroup("joe:ROWJOW#a")).toBe("yours");
    expect(runGroup("lib:ema_cross(fast=9)")).toBe("library");
    expect(runGroup("ema-trend")).toBe("standard");
  });
});
