import { rmSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Playbook } from "@rowjow/trading-lab";
import { fetchBars, pickTargets, runBacktestAgent } from "../src/backtest.js";
import { BybitPrices } from "../src/paper/prices.js";
import { judgeIndicator } from "../src/strategy-library.js";
import { describeEvent, pickTradeOfDay } from "../src/trading-desk.js";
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
  async openInterest(_symbol, intervalMin, { start, end }) {
    const step = intervalMin * 60_000;
    const out: Array<{ t: number; oi: number }> = [];
    for (let t = Math.ceil(start / step) * step; t <= end; t += step) out.push({ t, oi: 1000 + Math.sin(t / step / 11) * 50 });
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

  it("stores each market with every strategy ranked, runs the library and your indicators, and shows it on the trading screen", async () => {
    await ctx.ownerDb.query("INSERT INTO trading_lab_playbooks (trades_seen, playbook, changes) VALUES (100, $1, '[]')", [JSON.stringify(playbook)]);
    // One of joe's indicators: its rules (as the feed sends them) and a few real bot entries on SOL.
    const rules = {
      direction: "both", timeframe: "30m", withinBars: 30, ordered: false, maxBars: null,
      entry: { type: "fib", fibRatio: 0.5, swingLookback: 30 }, stop: { type: "signal_extreme", value: 1, bufferAtr: 0.01, offsetPct: 0.1 },
      target: { type: "rr", value: 2 }, trail: { type: "fib", value: 0.618, triggerR: 1.5 },
      conditions: [{ type: "sweep", param: 20, required: true }, { type: "bos", param: 10, required: true }, { type: "oi_change", param: 20, param2: -1, required: true }],
    };
    await ctx.ownerDb.query("INSERT INTO trading_lab_indicators (name, rules, timeframe) VALUES ('30min ROWJOW · v9', $1, '30m')", [JSON.stringify(rules)]);
    for (let k = 0; k < 6; k++) {
      const opened = new Date(NOW - (k + 1) * 86_400_000).toISOString();
      await ctx.ownerDb.query("INSERT INTO trading_lab_trades (id, closed_at, trade) VALUES ($1, $2, $3)", [`ind-${k}`, opened, JSON.stringify({
        id: `ind-${k}`, asset: "SOLUSDT", direction: k % 2 ? "long" : "short", openedAt: opened, closedAt: opened, pnl: 1, r: 1, outcome: "win",
        indicators: ["30min ROWJOW · v9"], timeframe: "30m", session: null, account: null, source: "bot",
      })]);
    }
    calls.length = 0;
    const pending = runBacktestAgent(ctx.db, prices, { stopFile, now: NOW + 60_000 });
    // Only one pass at a time.
    expect(await runBacktestAgent(ctx.db, prices, { stopFile, now: NOW + 60_000 })).toEqual({ ran: false, reason: "a pass is already running" });
    const r = await pending;
    expect(r.ran).toBe(true);
    if (!r.ran) return;
    // SOL 30m is used by the hunter and the indicator tester but downloaded once (4 pages of 1000 for 4000 candles);
    // the critic only adds the older window before it.
    const solPages = calls.filter((c) => c === "SOLUSDT:30").length;
    expect([4, 8]).toContain(solPages);
    expect(r.failed).toEqual([]);
    expect(r.markets.filter((m) => m.role === "selection").map((b) => b.symbol)).toEqual(["SOLUSDT", "BTCUSDT"]);
    // Six new candidates (catalog first) plus your indicator got a decision.
    // Three agents: the strategy hunter and the indicator tester side by side, the critic on their approvals.
    expect(r.decisions.filter((d) => d.agent === "indicators")).toHaveLength(1);
    const hunted = r.decisions.filter((d) => d.agent === "strategies");
    expect(hunted).toHaveLength(6);
    const approvals = r.decisions.filter((d) => d.agent !== "critic" && d.after === "approved");
    const reviews = r.decisions.filter((d) => d.agent === "critic");
    expect(reviews.map((d) => d.key).sort()).toEqual(approvals.map((d) => d.key).sort());
    expect(r.critic).toMatchObject({ reviewed: approvals.length });
    for (const c of reviews) {
      expect(c.before).toBe("approved");
      expect(c.reason).toMatch(/critic (broke it|has a warning|could not break it)/i);
      expect(c.after).toBe(/broke it/.test(c.reason) ? "rejected" : "approved");
    }

    const list = (await get("/api/trading/backtests")).json();
    expect(list.batches.length).toBeGreaterThanOrEqual(2);
    const sol = list.batches.find((b: { symbol: string; interval_min: number; agent: string }) => b.symbol === "SOLUSDT" && b.interval_min === 30 && b.agent === "strategies");
    // 3 standard strategies + 6 library recipes; your indicator has its own batch on the same candles (downloaded once).
    expect(sol.runs).toHaveLength(9);
    const solInd = list.batches.find((b: { symbol: string; interval_min: number; agent: string }) => b.symbol === "SOLUSDT" && b.interval_min === 30 && b.agent === "indicators");
    expect(solInd.runs).toHaveLength(1);
    expect(list.batches[0].candles).toBeUndefined();

    const one = (await get(`/api/trading/backtests/${sol.id}`)).json();
    expect(one.candles).toHaveLength(4000);
    expect(one.runs[0].equity).toHaveLength(4000);
    const mine = (await get(`/api/trading/backtests/${solInd.id}`)).json().runs.find((x: { strategy: string }) => x.strategy.startsWith("joe:"));
    expect(mine.reason).toMatch(/Copy found \d+ of 6 real bot entries/);
    expect(mine.equity).toHaveLength(4000);
    // Hidden helper lines are not stored.
    expect(one.runs.every((x: { overlays: object }) => Object.keys(x.overlays).every((k) => !k.startsWith("_")))).toBe(true);

    const lib = (await get("/api/trading/library")).json();
    expect(lib.strategies).toHaveLength(7);
    expect(lib.strategies.filter((x: { origin: string }) => x.origin === "catalog").length).toBeGreaterThanOrEqual(3);
    const yours = lib.strategies.find((x: { kind: string }) => x.kind === "indicator");
    expect(yours.name).toBe("30min ROWJOW · v9");
    expect(yours.evidence.match.real).toBe(6);
    expect(yours.evidence.assumed).toEqual([]);
    // Your bots' real results on the same coins, side by side.
    expect(yours.evidence.real).toMatchObject({ trades: 6, netR: 6 });
    expect(lib.lastPass).not.toBeNull();
    // The critic's word is the latest on everything it reviewed.
    for (const c of reviews) expect(lib.strategies.find((x: { key: string }) => x.key === c.key).reason).toBe(c.reason);

    // A second pass re-tests what is undecided and adds new candidates, never repeating one.
    const r2 = await runBacktestAgent(ctx.db, prices, { stopFile, now: NOW + 120_000 });
    if (!r2.ran) throw new Error("second pass did not run");
    const lib2 = (await get("/api/trading/library")).json();
    expect(lib2.strategies.length).toBeGreaterThan(7);
    expect(new Set(lib2.strategies.map((x: { key: string }) => x.key)).size).toBe(lib2.strategies.length);

    // Append-only: stored runs and decisions can't be changed.
    await expect(ctx.ownerDb.query("UPDATE backtest_runs SET verdict = 'promising'")).rejects.toThrow();
    await expect(ctx.ownerDb.query("UPDATE strategy_checks SET status_after = 'approved'")).rejects.toThrow();
    await expect(ctx.ownerDb.query("DELETE FROM strategy_library")).rejects.toThrow();
  });

  it("waits and retries when Bybit limits requests", async () => {
    let n = 0;
    const f = (async () => {
      n++;
      if (n === 1) return new Response("", { status: 403 });
      if (n === 2) return new Response(JSON.stringify({ retCode: 10006, retMsg: "Too many visits" }), { status: 200 });
      return new Response(JSON.stringify({ retCode: 0, result: { list: [["60000", "1", "2", "0.5", "1.5", "0", "0"]] } }), { status: 200 });
    }) as unknown as typeof fetch;
    const c = await new BybitPrices("https://bybit.test", f, 1).candles("BTCUSDT", 1, { limit: 1 });
    expect(n).toBe(3);
    expect(c).toEqual([{ t: 60000, o: 1, h: 2, l: 0.5, c: 1.5 }]);
    const always = (async () => new Response("", { status: 429 })) as unknown as typeof fetch;
    await expect(new BybitPrices("https://bybit.test", always, 1).candles("BTCUSDT", 1, { limit: 1 })).rejects.toThrow(/limiting/);
  });

  it("gives an indicator no verdict until enough real entries check the copy", () => {
    const losing = { markets: 2, profitableMarkets: 0, learnTrades: 100, learnR: -20, unseenTrades: 40, unseenR: -9, unseenPf: 0.4 };
    expect(judgeIndicator("testing", losing, { real: 2, matched: 0, copyTrades: 50, rate: 0, copyInSpan: 4, copyInSpanR: -3, realR: 2 }).status).toBe("testing");
    expect(judgeIndicator("testing", losing, { real: 10, matched: 2, copyTrades: 50, rate: 0.2, copyInSpan: 20, copyInSpanR: -3, realR: 2 }).reason).toMatch(/held back/);
    expect(judgeIndicator("testing", losing, { real: 10, matched: 9, copyTrades: 50, rate: 0.9, copyInSpan: 20, copyInSpanR: -3, realR: 2 }).status).toBe("rejected");
    // Finds the real entries but trades far more often than the bot: no verdict.
    const over = judgeIndicator("rejected", losing, { real: 30, matched: 17, copyTrades: 443, rate: 0.57, copyInSpan: 300, copyInSpanR: -3, realR: 2 });
    expect(over.status).toBe("testing");
    expect(over.reason).toMatch(/10\.0 times as often/);
    expect(over.reason).toMatch(/the copy made -3\.00R over 300 trades and your bots \+2\.00R over 30/);
  });

  it("shows the village board: each house, and what it hands to the next", async () => {
    const v = (await get("/api/trading/village")).json();
    expect(v.houses.map((h: { name: string }) => h.name)).toEqual(["Trade Journal", "Trading Lab", "Backtesting", "Market Intel", "Discipline Desk", "Trading Academy", "Paper desk"]);
    const intel = v.houses.find((h: { name: string }) => h.name === "Market Intel");
    expect(intel.status).toBe("working");
    expect(v.flow.length).toBeGreaterThan(3);
  });

  it("shows the live desk: each agent's work beside one trade log", async () => {
    const d = (await get("/api/trading/desk")).json();
    expect(d.agents.slice(0, 5).map((x: { name: string }) => x.name)).toEqual(["Trading Lab", "Strategy hunter", "Indicator tester", "Critic", "Paper desk"]);
    const hunter = d.agents.find((x: { key: string }) => x.key === "backtest-strategies");
    expect(hunter.last.text).toMatch(/^(Checked \d+ strategies|Tested )/);
    const tester = d.agents.find((x: { key: string }) => x.key === "backtest-indicators");
    expect(tester.last.text).toMatch(/^Checked \d+ of your indicators/);
    // Not running now: each says its job and how the last pass went.
    expect(d.agents.find((x: { key: string }) => x.key === "backtest-critic").doing).toMatch(/Tries to break/);
    expect(d.activity.length).toBeGreaterThan(0);
    expect(d.activity.every((e: { agent: string; text: string }) => e.agent && e.text)).toBe(true);
    expect(Array.isArray(d.trades)).toBe(true);
    for (let i = 1; i < d.trades.length; i++) expect(d.trades[i - 1].at >= d.trades[i].at).toBe(true);
    expect((await ctx.app.inject({ method: "GET", url: "/api/trading/desk" })).statusCode).toBe(401);
  });

  it("shows the trading floor: ticker, trade of the day, paper account and news", async () => {
    const f = (await get("/api/trading/floor")).json();
    expect(f.agents.length).toBeGreaterThanOrEqual(3);
    expect(f.ticker.length).toBeGreaterThan(0);
    expect(f.ticker[0]).toEqual(expect.objectContaining({ symbol: expect.any(String), last: expect.any(Number), changePct: expect.any(Number) }));
    expect(f.paperAccount).toEqual(expect.objectContaining({ startUsd: 10000 }));
    expect(Array.isArray(f.news)).toBe(true);
    expect((await ctx.app.inject({ method: "GET", url: "/api/trading/floor" })).statusCode).toBe(401);
  });

  it("picks the trade of the day from the Lab's best setup, with a plan 2R away", () => {
    const setups = [
      { asset: "SOLUSDT", indicators: "A", expectancy: 0.4, trades: 30, winRate: 0.5, verdict: "testing", unit: "R" },
      { asset: "ETHUSDT", indicators: "B", expectancy: 0.2, trades: 40, winRate: 0.45, verdict: "keep", unit: "R" },
      { asset: "BTCUSDT", indicators: "C", expectancy: 2, trades: 3, winRate: 1, verdict: "keep", unit: "R" },
    ];
    const candles = [...Array(30).keys()].map((i) => [i * 900_000, 100, 101, 99, 100] as [number, number, number, number, number]);
    const t = pickTradeOfDay(setups, new Map([["ETHUSDT|B", "short"]]), new Map([["ETH", { candles, intervalMin: 15 }]]));
    expect(t).toMatchObject({ asset: "ETHUSDT", direction: "short", verdict: "keep" });
    expect(t!.plan).toEqual({ entry: 100, stop: 103, target: 94, from: "last 15m close" });
    expect(pickTradeOfDay([], new Map(), new Map())).toBeNull();
  });

  it("writes plain lines for the activity feed", () => {
    expect(describeEvent("paper.close", "succeeded", { asset: "ETH", direction: "long", reason: "target", r: 2 }, null)).toEqual({ agent: "Paper desk", tone: "good", text: "Closed the paper long on ETH: target, +2.00R" });
    expect(describeEvent("paper.open", "refused", { asset: "SOL", direction: "short", problems: ["on the avoid list"] }, "Paper Trader")!.text).toBe("Idea on SOL short refused: on the avoid list");
    expect(describeEvent("backtest.library_pass", "succeeded", { tested: 20, markets: ["a", "b"], changes: ["x: testing -> approved", "y: testing -> rejected"], failed: [] }, null)!.text).toBe("Checked 20 strategies on 2 markets: 2 changed status, 1 approved");
    expect(describeEvent("backtest.library_pass", "succeeded", { agent: "indicators", tested: 3, markets: ["a"], changes: [], failed: [] }, null)).toMatchObject({ agent: "Indicator tester", text: "Checked 3 of your indicators on 1 markets: 0 changed status" });
    expect(describeEvent("backtest.critic_review", "succeeded", { name: "Turtle", verdict: "broken", after: "rejected", tests: ["Double costs: failed", "Luck: failed", "Older candles: passed"] }, null)).toEqual({ agent: "Critic", tone: "bad", text: "Broke Turtle: it failed double costs and luck, so it is rejected" });
    expect(describeEvent("backtest.critic_review", "succeeded", { name: "Turtle", verdict: "survived", tests: [] }, null)!.text).toBe("Tried to break Turtle and could not: it stays approved");
    expect(describeEvent("task.transition", "succeeded", {}, null)).toBeNull();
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
