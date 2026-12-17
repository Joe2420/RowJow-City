import { mkdtempSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { openTradeDb, type TradeDb } from "../src/explore.js";
import { riskStats } from "../src/research.js";
import type { Trade } from "../src/types.js";

let n = 0;
const trade = (opened: string, minutes: number, r: number | null, extra: Partial<Trade> = {}): Trade => ({
  id: `t${++n}`, asset: "BTCUSDT", direction: "long", openedAt: opened,
  closedAt: new Date(Date.parse(opened) + minutes * 60_000).toISOString(),
  pnl: (r ?? 0) * 10, r, outcome: r === null ? "breakeven" : r > 0 ? "win" : r < 0 ? "loss" : "breakeven",
  indicators: ["ROWJOW 30min"], timeframe: "30m", session: null, account: "Bybit demo", source: "bot", ...extra,
});

// Winter: Luxembourg is UTC+1. 08:xx UTC = 09:xx local, Monday 14 Dec 2026.
const trades: Trade[] = [
  trade("2026-12-14T08:05:00Z", 10, 2),
  trade("2026-12-14T08:40:00Z", 90, -1),
  trade("2026-12-14T09:10:00Z", 300, -1),
  trade("2026-12-14T09:50:00Z", 30, -1),
  trade("2026-12-15T15:00:00Z", 2000, 3, { direction: "short" }),
  trade("2026-12-15T16:00:00Z", 45, null, { source: "manual", indicators: [], account: null }),
];

const dir = mkdtempSync(join(tmpdir(), "lab-explore-"));
let db: TradeDb;
afterAll(() => { db?.close(); rmSync(dir, { recursive: true, force: true }); });

describe("Trading Lab breakdowns (DuckDB)", () => {
  it("loads trades and saves them as Parquet", async () => {
    const parquetPath = join(dir, "trades.parquet");
    db = await openTradeDb(trades, { parquetPath });
    expect(db.trades).toBe(6);
    expect(existsSync(parquetPath)).toBe(true);
  });

  it("slices results by local hour, weekday, direction and holding time", async () => {
    const b = Object.fromEntries((await db.breakdowns()).map((x) => [x.by, x]));
    expect(b.hour!.rows.map((r) => [r.group, r.trades])).toEqual([["09:00", 2], ["10:00", 2], ["16:00", 1], ["17:00", 1]]);
    expect(b.hour!.rows[0]).toMatchObject({ winRate: 0.5, withR: 2, avgR: 0.5, totalR: 1, pnl: 10 });
    expect(b.weekday!.rows.map((r) => r.group)).toEqual(["Mon", "Tue"]);
    expect(b.direction!.rows.find((r) => r.group === "short")).toMatchObject({ trades: 1, totalR: 3 });
    expect(b.hold!.rows.map((r) => r.group)).toEqual(["under 15 min", "15-60 min", "1-4 hours", "4-24 hours", "over a day"]);
    expect(b.source!.rows.find((r) => r.group === "manual")).toMatchObject({ trades: 1, withR: 0, avgR: null });
  });

  it("finds each setup's worst drawdown and losing streak, the same way as riskStats", async () => {
    const risk = await db.setupRisk(1);
    const rs = riskStats(trades.filter((t) => t.indicators.length));
    expect(risk[0]).toMatchObject({ maxDrawdownR: rs.maxDrawdownR, worstLosingStreak: rs.worstLosingRun, totalR: rs.totalR });
    expect(risk).toEqual([{ setup: "ROWJOW 30min", trades: 5, totalR: 2, maxDrawdownR: 3, worstLosingStreak: 3 }]);
  });

  it("answers plain SQL, but only reads, and cannot reach files", async () => {
    const out = await db.query("SELECT direction, count(*) AS n FROM trades GROUP BY 1 ORDER BY 1");
    expect(out).toEqual([{ direction: "long", n: "5" }, { direction: "short", n: "1" }].map((r) => ({ ...r, n: expect.anything() })));
    await expect(db.query("DELETE FROM trades")).rejects.toThrow(/Only one SELECT/);
    await expect(db.query("SELECT 1; DROP TABLE trades")).rejects.toThrow(/Only one SELECT/);
    await expect(db.query("SELECT * FROM read_csv('/etc/passwd')")).rejects.toThrow(/disabled|external|Permission/i);
    await expect(db.query("SELECT * FROM 'https://example.org/x.parquet'")).rejects.toThrow();
  });
});
