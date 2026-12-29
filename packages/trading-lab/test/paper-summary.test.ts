import { describe, expect, it } from "vitest";
import { formatPaperSummary, paperTradeR, summarizePaperTrades, type ClosedPaperTrade } from "../src/index.js";

const trades: ClosedPaperTrade[] = [
  { symbol: "BTCUSDT", side: "long", entry: 100, stop: 90, exit: 120 },
  { symbol: "btcusdt", side: "long", entry: 100, stop: 90, exit: 95 },
  { symbol: "BTCUSDT", side: "short", entry: 100, stop: 110, exit: 80 },
  { symbol: "ETHUSDT", side: "short", entry: 50, stop: 55, exit: 55 },
  { symbol: "ETHUSDT", side: "long", entry: 50, stop: 50, exit: 52 },
  { symbol: "", side: "long", entry: 1, stop: 0.9, exit: 2 },
  ...[...Array(20).keys()].map((): ClosedPaperTrade => ({ symbol: "SOLUSDT", side: "long", entry: 10, stop: 9, exit: 11 })),
];

describe("paper summary", () => {
  it("computes R for long, short and zero-risk trades", () => {
    expect(paperTradeR({ symbol: "X", side: "long", entry: 100, stop: 90, exit: 120 })).toBe(2);
    expect(paperTradeR({ symbol: "X", side: "short", entry: 100, stop: 110, exit: 80 })).toBe(2);
    expect(paperTradeR({ symbol: "X", side: "short", entry: 50, stop: 55, exit: 55 })).toBe(-1);
    expect(paperTradeR({ symbol: "X", side: "long", entry: 50, stop: 50, exit: 52 })).toBeNull();
  });

  it("summarizes per symbol with a small-sample flag", () => {
    expect(summarizePaperTrades(trades)).toEqual([
      { symbol: "SOLUSDT", trades: 20, wins: 20, winRate: 1, avgR: 1, zeroRisk: 0, smallSample: false },
      { symbol: "BTCUSDT", trades: 3, wins: 2, winRate: 0.667, avgR: 1.17, zeroRisk: 0, smallSample: true },
      { symbol: "ETHUSDT", trades: 2, wins: 1, winRate: 0.5, avgR: -1, zeroRisk: 1, smallSample: true },
    ]);
  });

  it("renders the exact table", () => {
    expect(formatPaperSummary(summarizePaperTrades(trades))).toBe([
      "| Symbol | Trades | Wins | Win rate | Avg R | Small sample |",
      "| --- | --- | --- | --- | --- | --- |",
      "| SOLUSDT | 20 | 20 | 100% | 1.00 | no |",
      "| BTCUSDT | 3 | 2 | 67% | 1.17 | yes |",
      "| ETHUSDT | 2 | 1 | 50% | -1.00 | yes |",
      "",
      "Small sample = fewer than 20 closed trades; treat those rows as luck.",
      "Zero-risk trades left out of Avg R: 1.",
    ].join("\n"));
  });

  it("shows n/a when no trade had risk, and handles empty input", () => {
    const rows = summarizePaperTrades([{ symbol: "XRPUSDT", side: "long", entry: 1, stop: 1, exit: 0.9 }]);
    expect(rows).toEqual([{ symbol: "XRPUSDT", trades: 1, wins: 0, winRate: 0, avgR: null, zeroRisk: 1, smallSample: true }]);
    expect(formatPaperSummary(rows)).toContain("| XRPUSDT | 1 | 0 | 0% | n/a | yes |");
    expect(summarizePaperTrades([])).toEqual([]);
    expect(formatPaperSummary([])).toBe("No closed paper trades yet.");
  });
});
