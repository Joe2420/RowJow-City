import { rmSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Playbook } from "@rowjow/trading-lab";
import { fetchBars, pickTargets, runBacktestAgent } from "../src/backtest.js";
import type { Candle } from "../src/paper/engine.js";
import type { PriceSource } from "../src/paper/prices.js";
import { login, setup, type TestCtx } from "./helpers.js";

/** Public candles, made up: a wave with a trend, one candle per interval up to "now". */
const calls: string[] = [];
const prices: PriceSource = {
  enabled: true,
  async candles(symbol, intervalMin, { start = 0, limit }) {
    calls.push(`${symbol}:${intervalMin}`);
    const step = intervalMin * 60_000;
    const out: Candle[] = [];
    for (let k = 0; k < limit; k++) {
      const t = Math.floor(start / step) * step + k * step;
      if (t > NOW) break;
      const i = t / step;
      const o = 100 + Math.sin(i / 30) * 8 + Math.sin(i / 7) * 2;
      const c = 100 + Math.sin((i + 1) / 30) * 8 + Math.sin((i + 1) / 7) * 2;
      out.push({ t, o, h: Math.max(o, c) + 0.3, l: Math.min(o, c) - 0.3, c });
    }
    return out;
  },
};
const NOW = Date.UTC(2026, 11, 24, 12, 0);

const setupScore = (asset: string, indicators: string, verdict: "keep" | "testing", trades: number) => ({
  asset, indicators, trades, wins: 0, losses: 0, winRate: 0.4, expectancy: 0.1, recentExpectancy: 0.1, unit: "R" as const, verdict, reason: "",
});
const playbook: Playbook = {
  generatedAt: new Date(NOW).toISOString(), tradesSeen: 100,
  keep: [setupScore("SOLUSDT", "ROWJOW 30min", "keep", 40)],
  testing: [setupScore("BTCUSDT", "BTC Rowjow2 15min", "testing", 25), setupScore("ETHUSDT", "no indicator", "testing", 30), setupScore("SOLUSDT", "ROWJOW 30min", "testing", 5)],
  dump: [], avoid: [],
};

let ctx: TestCtx;
let cookie: string;
const stopFile = `/tmp/rowjow-test-stop-backtest-${process.pid}`;
beforeAll(async () => {
  ctx = await setup(stopFile, { prices });
  cookie = await login(ctx.app);
});
afterAll(async () => { rmSync(stopFile, { force: true }); await ctx.close(); });
const get = (url: string) => ctx.app.inject({ method: "GET", url, headers: { cookie } });

describe("backtest agent", () => {
  it("tests the coins and candle lengths behind the Lab's setups, most traded first", () => {
    expect(pickTargets(playbook).map((t) => `${t.symbol} ${t.intervalMin}`)).toEqual(["SOLUSDT 30", "BTCUSDT 15"]);
    expect(pickTargets(null).map((t) => t.symbol)).toEqual(["BTCUSDT", "ETHUSDT"]);
  });

  it("pages through public candles and keeps only closed ones", async () => {
    const bars = await fetchBars(prices, "BTCUSDT", 15, 2000, NOW + 60_000);
    expect(bars).toHaveLength(2000);
    expect(bars.at(-1)!.t).toBe(NOW - 15 * 60_000);
    expect(new Set(bars.map((b) => b.t)).size).toBe(2000);
  });

  it("stores each market with every strategy ranked, and shows it on the trading screen", async () => {
    await ctx.ownerDb.query("INSERT INTO trading_lab_playbooks (trades_seen, playbook, changes) VALUES (100, $1, '[]')", [JSON.stringify(playbook)]);
    const r = await runBacktestAgent(ctx.db, prices, { stopFile, now: NOW + 60_000 });
    expect(r.ran).toBe(true);
    if (!r.ran) return;
    expect(r.failed).toEqual([]);
    expect(r.batches.map((b) => b.symbol)).toEqual(["SOLUSDT", "BTCUSDT"]);

    const list = (await get("/api/trading/backtests")).json();
    expect(list.batches).toHaveLength(2);
    expect(list.batches[0].runs).toHaveLength(3);
    expect(list.batches[0].candles).toBeUndefined();

    const one = (await get(`/api/trading/backtests/${r.batches[0]!.batchId}`)).json();
    expect(one.candles).toHaveLength(2000);
    expect(one.runs[0].equity).toHaveLength(2000);
    expect(Array.isArray(one.runs[0].trades)).toBe(true);
    expect(Object.keys(one.runs[0].overlays).length).toBeGreaterThan(0);

    // Append-only: a stored run can't be changed.
    await expect(ctx.ownerDb.query("UPDATE backtest_runs SET verdict = 'promising'")).rejects.toThrow();
  });

  it("shows the village board: each house, and what it hands to the next", async () => {
    const v = (await get("/api/trading/village")).json();
    expect(v.houses.map((h: { name: string }) => h.name)).toEqual(["Trade Journal", "Trading Lab", "Backtesting", "Market Intel", "Discipline Desk", "Trading Academy", "Paper desk"]);
    const intel = v.houses.find((h: { name: string }) => h.name === "Market Intel");
    expect(intel.status).toBe("working");
    expect(v.flow.length).toBeGreaterThan(3);
  });

  it("lets only the owner start a backtest, and checks the market name", async () => {
    expect((await ctx.app.inject({ method: "GET", url: "/api/trading/backtests" })).statusCode).toBe(401);
    const bad = await ctx.app.inject({ method: "POST", url: "/api/trading/backtests", headers: { cookie }, payload: { symbol: "../etc", intervalMin: 15 } });
    expect(bad.statusCode).toBe(400);
  });

  it("does not run while the Backtesting kill switch is on", async () => {
    const d = await ctx.ownerDb.query<{ id: string }>("SELECT id FROM departments WHERE name = 'Backtesting'");
    await ctx.ownerDb.query("INSERT INTO kill_switches (scope_type, scope_id, reason, set_by) VALUES ('department', $1, 'test', 'owner:test')", [d.rows[0]!.id]);
    const r = await runBacktestAgent(ctx.db, prices, { stopFile });
    expect(r).toEqual({ ran: false, reason: "Backtesting kill switch is on" });
  });
});
