import { describe, expect, it } from "vitest";
import { buildPlaybook, checkSignal, diffPlaybooks, indicatorFamily, indicatorVersion, rejectedVersions, versionTimeline, mergeTrades, parseTrade, readTradesFeed, isIndicatorRules, scoreSetups, type Trade } from "../src/index.js";

let n = 0;
const T = (asset: string, indicators: string[], r: number, over: Partial<Trade> = {}): Trade => {
  n++;
  return {
    id: `t${n}`, asset, direction: "long", openedAt: "", closedAt: new Date(Date.UTC(2026, 0, 1) + n * 3600_000).toISOString(),
    pnl: r * 10, r, outcome: r > 0 ? "win" : r < 0 ? "loss" : "breakeven", indicators, timeframe: "15m", session: "London", account: "Bybit", source: "bot", ...over,
  };
};
const many = (k: number, f: (i: number) => Trade) => [...Array(k).keys()].map(f);

describe("scoring setups by indicator and asset", () => {
  it("keeps winners, dumps losers and keeps small samples in testing", () => {
    const trades = [
      ...many(25, (i) => T("BTC", ["RSI(14)", "EMA(50)"], i % 3 === 0 ? -1 : 1.5)),
      ...many(25, (i) => T("SOL", ["RSI(14)"], i % 3 === 0 ? 1 : -1)),
      ...many(5, () => T("ETH", ["MACD"], 3)),
    ];
    const s = Object.fromEntries(scoreSetups(trades).map((x) => [x.asset, x]));
    expect(s.BTC).toMatchObject({ indicators: "EMA(50) + RSI(14)", verdict: "keep", unit: "R", trades: 25 });
    expect(s.SOL!.verdict).toBe("dump");
    expect(s.ETH).toMatchObject({ verdict: "testing", reason: "5 of 20 trades needed" });
  });

  it("puts a setup back in testing when it starts losing recently", () => {
    const trades = [...many(20, () => T("BTC", ["RSI"], 2)), ...many(10, () => T("BTC", ["RSI"], -1))];
    const [s] = scoreSetups(trades);
    expect(s!.expectancy).toBeGreaterThan(0);
    expect(s!.verdict).toBe("testing");
  });

  it("treats the same indicators in any order as one setup, separately per asset", () => {
    const s = scoreSetups([T("BTC", ["A", "B"], 1), T("BTC", ["B", "A"], 1), T("ETH", ["A", "B"], 1)]);
    expect(s).toHaveLength(2);
  });
});

describe("loss memory", () => {
  it("remembers conditions that keep losing and blocks the same signal", () => {
    const trades = [
      ...many(4, () => T("SOL", ["RSI"], -1, { session: "Asia" })),
      T("SOL", ["RSI"], 2, { session: "London" }),
    ];
    const pb = buildPlaybook(trades, new Date("2026-12-14T00:00:00Z"));
    expect(pb.avoid).toHaveLength(1);
    expect(pb.avoid[0]).toMatchObject({ asset: "SOL", session: "Asia", losses: 4 });
    expect(checkSignal({ asset: "sol", indicators: ["RSI"], direction: "long", timeframe: "15m", session: "Asia" }, pb).allow).toBe(false);
    expect(checkSignal({ asset: "SOL", indicators: ["RSI"], direction: "long", timeframe: "15m", session: "London" }, pb)).toEqual({ allow: true, reason: "still testing" });
  });

  it("blocks dumped setups and reports what changed between playbooks", () => {
    const losing = many(20, (i) => T("XRP", ["BB"], i % 4 === 0 ? 1 : -1, { session: `s${i}` }));
    const before = buildPlaybook(losing.slice(0, 10), new Date());
    const after = buildPlaybook(losing, new Date());
    expect(checkSignal({ asset: "XRP", indicators: ["BB"], direction: "long" }, after)).toEqual({ allow: false, reason: "setup was dumped" });
    expect(diffPlaybooks(before, after)).toEqual([{ asset: "ALL", indicators: "BB", from: "testing", to: "dump" }, { asset: "XRP", indicators: "BB", from: "testing", to: "dump" }]);
    expect(diffPlaybooks(null, before)[0]!.from).toBe("new");
  });
});

describe("trades feed", () => {
  it("parses the app's rows, skips bad ones and sends the token as a header", async () => {
    let seen: { url: string; token: string | null } | null = null;
    const fetchImpl = (async (url: URL, init: RequestInit) => {
      seen = { url: String(url), token: new Headers(init.headers).get("x-feed-token") };
      return new Response(JSON.stringify({ trades: [
        { id: 1, symbol: "btcusdt", side: "Buy", closed_at: "2026-12-01T10:00:00Z", pnl: "12.5", r_multiple: 1.2, indicators: [{ name: "RSI(14)" }], is_bot: true },
        { id: 2, symbol: "ETH", side: "sell", closed_at: "2026-12-01T11:00:00Z", pnl: -4, setup: "MACD + EMA" },
        { id: 3, symbol: "ETH" },
      ] }), { status: 200 });
    }) as unknown as typeof fetch;
    const res = await readTradesFeed({ url: "https://x.supabase.co/functions/v1/trades-feed", token: "secret", fetchImpl }, "2026-12-01T00:00:00Z");
    expect(seen).toEqual({ url: "https://x.supabase.co/functions/v1/trades-feed?since=2026-12-01T00%3A00%3A00Z", token: "secret" });
    expect(res.skipped).toBe(1);
    expect(res.trades[0]).toMatchObject({ id: "1", asset: "BTCUSDT", direction: "long", pnl: 12.5, r: 1.2, outcome: "win", indicators: ["RSI(14)"], source: "bot" });
    expect(res.trades[1]).toMatchObject({ direction: "short", outcome: "loss", indicators: ["MACD", "EMA"], source: "manual", r: null });
  });

  it("refuses plain http to a remote host and reports a failing feed", async () => {
    await expect(readTradesFeed({ url: "http://example.com/feed", token: "x" }, null)).rejects.toThrow(/https/);
    const fetchImpl = (async () => new Response("no", { status: 401 })) as unknown as typeof fetch;
    await expect(readTradesFeed({ url: "https://x.test/feed", token: "x", fetchImpl }, null)).rejects.toThrow(/401/);
  });

  it("merges re-sent trades by id, latest copy wins", () => {
    const a = T("BTC", ["A"], 1);
    const merged = mergeTrades([a], [{ ...a, r: -1, outcome: "loss" }, T("BTC", ["A"], 2)]);
    expect(merged).toHaveLength(2);
    expect(merged.find((t) => t.id === a.id)!.r).toBe(-1);
    expect(parseTrade(null)).toBeNull();
  });
});

describe("skip reasons", () => {
  it("explains skipped rows and reads rows the journal app sends", async () => {
    const base = { id: "1", asset: "BTCUSDT", direction: "Long", exit_time: "2026-12-01T10:00:00Z", pnl: 5, account: null, account_label: "Bybit (demo)", source: "bot", indicator: { name: "Fib sweep", rules: "x" } };
    const rows = [
      base,
      { ...base, id: "2", status: "open", exit_time: null, pnl: null },
      { ...base, id: "3", exit_time: null },
      { ...base, id: "4", pnl: null, r_multiple: -1 },
      { ...base, id: "5", pnl: null, r_multiple: null, outcome: "loss" },
      { ...base, id: "6", direction: "flat" },
    ];
    const fetchImpl = (async () => new Response(JSON.stringify(rows), { status: 200 })) as unknown as typeof fetch;
    const res = await readTradesFeed({ url: "https://x.test/feed", token: "t", fetchImpl }, null);
    expect(res.trades.map((t) => t.id)).toEqual(["1", "4"]);
    expect(res.trades[0]).toMatchObject({ account: "Bybit (demo)", source: "bot", indicators: ["Fib sweep"], direction: "long" });
    expect(res.trades[1]).toMatchObject({ pnl: -1, outcome: "loss" });
    expect(res.skipReasons).toEqual({ "status open": 1, "no exit time (status missing)": 1, "no pnl (outcome loss)": 1, 'direction "flat"': 1 });
  });
});

describe("indicator families", () => {
  it("pools the bot's per-coin indicator names into one family", () => {
    expect(indicatorFamily("MSTRUSDT 30min ROWJOW (copy) · AI v1 current best · v4 rejected", "MSTRUSDT")).toBe("ROWJOW 30min");
    expect(indicatorFamily("APTUSDT 30min ROWJOW (copy) · AI v3 · v3 rejected", "APTUSDT")).toBe("ROWJOW 30min");
    expect(indicatorFamily("APTUSDT 15min ROWJOW · v1", "APTUSDT")).toBe("ROWJOW 15min");
    expect(indicatorFamily("WLDUSDT 15min BTC Rowjow2 · v3", "WLDUSDT")).toBe("BTC Rowjow2 15min");
    expect(indicatorFamily("BTCUSDT 15m BTC Rowjow2 · v3", "BTCUSDT")).toBe("BTC Rowjow2 15min");
    expect(indicatorFamily("(none)", "BTC")).toBe("no indicator (manual)");
    expect(indicatorVersion("MSTRUSDT 30min ROWJOW (copy) · AI v1 current best · v4 rejected")).toBe("AI v1 · v4 rejected");
    // joe's bot list: every name is its own bot, and "rejected" bots can still trade.
    expect(indicatorVersion("APTUSDT 30min ROWJOW (copy) · AI v1 current best · v4 rejected")).toBe("AI v1 · v4 rejected");
    expect(indicatorVersion("APTUSDT 30min ROWJOW (copy) · AI v1 current best · v5 testing")).toBe("AI v1 · v5 testing");
    expect(indicatorVersion("APTUSDT 30min ROWJOW (copy) · AI v1 current best · v · v2 testing")).toBe("AI v1 · v2 testing");
    expect(indicatorVersion("APTUSDT 30min ROWJOW (copy) · AI v3 · v3 rejected")).toBe("AI v3 · v3 rejected");
    expect(indicatorVersion("APTUSDT 5min ROWJOW · v3 rejected")).toBe("v3 rejected");
    expect(indicatorVersion("APTUSDT 5min ROWJOW")).toBeNull();
    expect(rejectedVersions("X 30min ROWJOW (copy) · AI v1 current best · v4 rejected")).toEqual(["v4"]);
  });

  it("scores families and versions across coins, and blocks a family that loses everywhere", () => {
    const coins = ["MSTRUSDT", "HBARUSDT", "APTUSDT", "ENSUSDT", "WLDUSDT"];
    const trades = [
      ...many(30, (i) => T(coins[i % 5]!, [`${coins[i % 5]} 30min ROWJOW (copy) · AI v${i % 2 ? 1 : 3}`], i % 3 === 0 ? -1 : 2)),
      ...many(25, (i) => T(coins[i % 5]!, [`${coins[i % 5]} 15min BTC Rowjow2 · v3`], i % 5 === 0 ? 1 : -1)),
    ];
    const pb = buildPlaybook(trades, new Date());
    const fam = Object.fromEntries(pb.families!.map((f) => [f.indicators, f]));
    expect(fam["ROWJOW 30min"]).toMatchObject({ asset: "ALL", trades: 30, verdict: "keep" });
    expect(fam["BTC Rowjow2 15min"]!.verdict).toBe("dump");
    expect(pb.versions!.map((v) => v.indicators).sort()).toEqual(["BTC Rowjow2 15min v3", "ROWJOW 30min AI v1", "ROWJOW 30min AI v3"]);
    expect(pb.testing.every((s) => s.asset !== "ALL")).toBe(true);
    expect(checkSignal({ asset: "TRUMPUSDT", indicators: ["TRUMPUSDT 15min BTC Rowjow2 · v3 current best"], direction: "long" }, pb)).toEqual({ allow: false, reason: "this indicator version is losing across all coins" });
    // A new version of a losing family is not blocked just because older versions lost.
    expect(checkSignal({ asset: "TRUMPUSDT", indicators: ["TRUMPUSDT 15min BTC Rowjow2 · v4"], direction: "long" }, pb).allow).toBe(true);
    expect(diffPlaybooks(null, pb).filter((c) => c.asset === "ALL")).toHaveLength(2);
  });
});

describe("version timeline", () => {
  it("orders versions by when they started and flags a worse version", () => {
    const trades = [
      ...many(12, (i) => T("SOLUSDT", ["SOLUSDT 30min ROWJOW · v1"], i % 2 ? 1 : -1)),
      ...many(12, (i) => T("SOLUSDT", ["SOLUSDT 30min ROWJOW · v2"], i % 4 ? -1 : 1)),
      ...many(12, (i) => T("ETHUSDT", ["ETHUSDT 30min ROWJOW · AI v1 current best"], i % 3 ? 2 : -1)),
      ...many(2, () => T("ETHUSDT", ["ETHUSDT 30min ROWJOW · AI v3"], 3)),
    ];
    const tl = versionTimeline(trades)["ROWJOW 30min"]!;
    expect(tl.map((v) => [v.version, v.trend])).toEqual([["v1", "first"], ["v2", "worse"], ["AI v1", "better"], ["AI v3", "too_early"]]);
    // Version number decides the order within a series, even when a later number started trading first.
    const mixed = versionTimeline(["v3", "AI v1 current best · v5 testing", "v2", "AI v1", "AI v1 current best · v4 rejected", ""].map((v) => T("XRPUSDT", [v ? `XRPUSDT ROWJOW · ${v}` : "XRPUSDT ROWJOW"], 1))).ROWJOW!;
    expect(mixed.map((v) => v.version)).toEqual(["original", "v2", "v3", "AI v1", "AI v1 · v4 rejected", "AI v1 · v5 testing"]);
    expect(tl.find((v) => v.bestSoFar)!.version).toBe("AI v1");
    expect(buildPlaybook(trades, new Date()).timeline!["ROWJOW 30min"]).toHaveLength(4);
  });
});

describe("feed v2 (rules once per indicator)", () => {
  it("reads rules from the indicator list and skips rows that never became trades", async () => {
    const ind = {
      id: "i1", name: "30min ROWJOW · v4", removed: false, summary: "Both ways",
      rules: {
        direction: "both", plan_timeframe: "30m", conditions_must_follow_order: false, within_bars: 30, max_bars_in_trade: null,
        entry: { type: "fib", fibRatio: 0.75, swingLookback: 30 }, stop: { type: "signal_extreme", offsetPct: 0.25 }, target: { type: "rr", value: 3 },
        trailing_stop: { type: "fib", value: 0.618, triggerR: 1.5 }, partial_take_profit: { enabled: false },
        required_setup_conditions: [{ type: "sweep", required: true, lookback: 20, value: null }, { type: "bos", required: true, lookback: 10, value: null }],
      },
      filters: { required: [{ type: "session", session: "london" }], optional: [{ type: "oi_change", lookback: 20, value: -1 }] },
      unsupported: [], bot_settings_in_use: { limit_bars: [5, 3], max_open: 1, judge_enabled: true },
    };
    const base = { id: "t1", source: "bot", indicator_id: "i1", indicator: { id: "i1", name: "30min ROWJOW · v4" }, asset: "EIGENUSDT", direction: "long", status: "closed", entry_time: "2026-12-12T15:31:00Z", exit_time: "2026-12-12T16:00:00Z", pnl: 26.7, r_multiple: 0.5, outcome: "win" };
    const body = {
      guide: { schema_version: 2 }, indicators: [ind],
      trades: [
        base,
        { ...base, id: "t2", status: "cancelled", outcome: "cancelled", exit_time: null, pnl: null },
        { ...base, id: "t3", status: "error", outcome: "not_placed", exit_time: null, pnl: null },
        { id: "m1", source: "manual", asset: "BTCUSDT", direction: "short", status: "closed", exit_time: "2026-12-13T10:00:00Z", pnl: -5, outcome: "loss", indicator: { fibonacci: true, order_flow: "no", had_sweep: true } },
      ],
    };
    const fetchImpl = (async () => new Response(JSON.stringify(body), { status: 200 })) as unknown as typeof fetch;
    const res = await readTradesFeed({ url: "https://x.test/feed", token: "t", fetchImpl }, null);
    expect(res.trades.map((t) => t.id)).toEqual(["t1", "m1"]);
    expect(res.trades[1]!.indicators).toEqual(["fibonacci", "had sweep"]);
    expect(res.indicatorRules).toHaveLength(1);
    const r = res.indicatorRules[0]!;
    expect(r).toMatchObject({ name: "30min ROWJOW · v4", timeframe: "30m" });
    expect(isIndicatorRules(r.rules)).toBe(true);
    expect(r.rules).toMatchObject({ withinBars: 30, ordered: false, orderBars: 3, maxOpen: 1, trail: { triggerR: 1.5 } });
    expect(r.rules.conditions).toEqual([
      expect.objectContaining({ type: "sweep", param: 20, required: true }),
      expect.objectContaining({ type: "bos", param: 10, required: true }),
      expect.objectContaining({ type: "session", session: "london", required: true }),
      expect.objectContaining({ type: "oi_change", param: 20, param2: -1, required: false }),
    ]);
  });
});
