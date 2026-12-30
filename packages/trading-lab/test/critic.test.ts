import { describe, expect, it } from "vitest";
import type { BacktestTrade } from "../src/backtest.js";
import { critique, extraCostR, lateStrategy, profitableShare } from "../src/critic.js";
import { CATALOG, recipeStrategy } from "../src/library.js";

const trade = (r: number, over: Partial<BacktestTrade> = {}): BacktestTrade => ({
  n: 1, side: "long", entryBar: 1, entryT: 0, entry: 100, exitBar: 2, exitT: 0, exit: 101, stop: 99, target: 102,
  qty: 1, riskUsd: 100, reason: "target", feesUsd: 0.11, pnlUsd: r * 100, r, bars: 1, equityAfter: 0, maeR: 0, mfeR: 0, oos: false, ...over,
});
const run = (rs: number[], over: Partial<BacktestTrade> = {}) => ({ trades: rs.map((r) => trade(r, over)) });

describe("critic", () => {
  it("prices double costs in R", () => {
    // fees 0.11 + slippage (100+101)*1*0.0002 = 0.0402, over 100 risk.
    expect(extraCostR(trade(1))).toBeCloseTo(0.001502, 5);
  });

  it("lets a steady winner survive", () => {
    const steady = Array.from({ length: 60 }, (_, i) => (i % 3 === 0 ? -1 : 1.2));
    const rep = critique({ runs: [run(steady)], older: [run(steady.slice(0, 20))], late: [run(steady.slice(0, 30))] });
    expect(rep.verdict).toBe("survived");
    expect(rep.failed).toBe(0);
    expect(rep.summary).toMatch(/could not break it/);
  });

  it("breaks a result that rests on a few lucky trades and fails on older candles", () => {
    const lucky = [...Array.from({ length: 30 }, () => -1), 20, 15, 10];
    const rep = critique({ runs: [run(lucky)], older: [run(Array.from({ length: 12 }, () => -0.5))], late: null });
    expect(rep.tests.find((t) => t.test === "luck")!.outcome).toBe("failed");
    expect(rep.tests.find((t) => t.test === "older")!.outcome).toBe("failed");
    expect(rep.tests.find((t) => t.test === "late")!.outcome).toBe("skipped");
    expect(rep.verdict).toBe("broken");
    expect(rep.summary).toMatch(/broke it/);
  });

  it("only warns on one failed test", () => {
    const steady = Array.from({ length: 40 }, (_, i) => (i % 2 ? -1 : 2));
    const rep = critique({ runs: [run(steady)], older: [run(Array.from({ length: 12 }, () => -1))], late: null });
    expect(rep.verdict).toBe("warning");
  });

  it("fails the cost test when costs eat a thin edge", () => {
    const thin = Array.from({ length: 50 }, (_, i) => (i % 2 ? 1.01 : -1));
    const rep = critique({ runs: [run(thin, { feesUsd: 2 })], older: null, late: null });
    expect(rep.tests.find((t) => t.test === "costs")!.outcome).toBe("failed");
  });

  it("reshuffles deterministically", () => {
    const rs = [1, -1, 0.5, -0.2, 2, -1, 1];
    expect(profitableShare(rs)).toBe(profitableShare(rs));
    expect(profitableShare([1, 1, 1])).toBe(1);
    expect(profitableShare([])).toBe(0);
  });

  it("enters one candle late", () => {
    const s = recipeStrategy(CATALOG[0]!.recipe);
    const late = lateStrategy(s);
    expect(late.id).toBe(`${s.id}~late`);
    expect(late.signal(0, [], {}, {})).toBeNull();
  });
});
