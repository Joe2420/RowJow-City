import { describe, expect, it } from "vitest";
import { openedBar, priceDecimals, toBars, type Candle } from "../src/console/chartData";

describe("paper desk chart data", () => {
  const c = (t: number, close: number): Candle => [t, close - 1, close + 2, close - 2, close];

  it("turns API candles into sorted bars in the owner's time zone", () => {
    const bars = toBars([c(1_800_000_300_000, 101), c(1_800_000_000_000, 100)], -60);
    expect(bars.map((b) => b.time)).toEqual([1_800_000_000 + 3600, 1_800_000_300 + 3600]);
    expect(bars[0]).toMatchObject({ open: 99, high: 102, low: 98, close: 100 });
  });

  it("drops duplicate times and broken candles", () => {
    const bars = toBars([c(1_800_000_000_000, 100), c(1_800_000_000_000, 100), [1_800_000_300_000, Number.NaN, 1, 1, 1]], 0);
    expect(bars).toHaveLength(1);
  });

  it("finds the bar where the trade opened", () => {
    const bars = toBars([c(1_800_000_000_000, 1), c(1_800_000_300_000, 1), c(1_800_000_600_000, 1)], 0);
    expect(openedBar(bars, new Date(1_800_000_200_000).toISOString(), 0)).toBe(1);
    expect(openedBar(bars, new Date(1_900_000_000_000).toISOString(), 0)).toBe(-1);
  });

  it("shows enough decimals for cheap coins", () => {
    expect(priceDecimals(97_000, 96_000, 99_000)).toBe(1);
    expect(priceDecimals(2.31, 2.25, 2.4)).toBe(3);
    expect(priceDecimals(0.00001234)).toBe(8);
  });
});
