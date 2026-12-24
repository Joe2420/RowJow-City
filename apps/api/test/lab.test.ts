import { rmSync, writeFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runLab } from "../src/lab.js";
import { lastAudit, setup, type TestCtx } from "./helpers.js";

let ctx: TestCtx;
const stopFile = `/tmp/rowjow-test-stop-lab-${process.pid}`;
beforeAll(async () => { ctx = await setup(stopFile); });
afterAll(async () => { rmSync(stopFile, { force: true }); await ctx.close(); });

const row = (i: number, asset: string, ind: string, pnl: number) => ({
  id: `${asset}-${i}`, symbol: asset, side: "buy", closed_at: new Date(Date.UTC(2026, 10, 1) + i * 3600_000).toISOString(), pnl, r_multiple: pnl > 0 ? 1.5 : -1, indicators: [ind], is_bot: true, session: "London", timeframe: "15m",
});

function feed(rows: unknown[]) {
  const calls: string[] = [];
  const fetchImpl = (async (url: URL, init: RequestInit) => {
    calls.push(String(url));
    expect(new Headers(init.headers).get("x-feed-token")).toBe("tok");
    return new Response(JSON.stringify(rows), { status: 200 });
  }) as unknown as typeof fetch;
  return { calls, fetchImpl };
}

describe("Trading Lab run", () => {
  it("stores trades, publishes a playbook and logs it without the token", async () => {
    const rows = [...[...Array(25).keys()].map((i) => row(i, "BTC", "RSI", i % 3 ? 10 : -5)), ...[...Array(22).keys()].map((i) => row(i, "SOL", "MACD", i % 4 ? -5 : 5))];
    const f = feed(rows);
    const r = await runLab(ctx.db, { feedUrl: "https://feed.test/trades-feed", feedToken: "tok", stopFile, fetchImpl: f.fetchImpl });
    expect(r.ran).toBe(true);
    if (!r.ran) return;
    expect(f.calls[0]).toBe("https://feed.test/trades-feed");
    expect(r.playbook.keep.map((s) => s.asset)).toEqual(["BTC"]);
    expect(r.playbook.dump.map((s) => s.asset)).toEqual(["SOL"]);
    const audit = await lastAudit(ctx.ownerDb);
    expect(audit.action).toBe("trading_lab.playbook_published");
    expect(JSON.stringify(audit)).not.toContain("tok\"");

    // Second run asks only for recent trades and records no changes.
    const f2 = feed([]);
    const r2 = await runLab(ctx.db, { feedUrl: "https://feed.test/trades-feed", feedToken: "tok", stopFile, fetchImpl: f2.fetchImpl });
    expect(f2.calls[0]).toContain("since=");
    expect(r2.ran && r2.changes).toEqual([]);
    expect(r2.ran && r2.tradesSeen).toBe(47);
    // Re-reading trades already stored does not count them as new.
    const r3 = await runLab(ctx.db, { feedUrl: "https://feed.test/trades-feed", feedToken: "tok", stopFile, fetchImpl: feed(rows.slice(0, 5)).fetchImpl });
    expect(r3.ran && r3.newTrades).toBe(0);
    // Nothing new: nothing stored, the last playbook stands (an hourly run stays cheap).
    expect(r3.ran && r3.unchanged).toBe(true);
    expect((await ctx.ownerDb.query("SELECT 1 FROM trading_lab_playbooks")).rowCount).toBe(1);
    // A full read asks for the whole feed, and a corrected older trade replaces the stored one.
    const fixed = { ...rows[0]!, account_label: "Demo 1" };
    const f4 = feed([fixed]);
    const r4 = await runLab(ctx.db, { feedUrl: "https://feed.test/trades-feed", feedToken: "tok", stopFile, fetchImpl: f4.fetchImpl, full: true });
    expect(f4.calls[0]).not.toContain("since=");
    expect(r4.ran && r4.newTrades).toBe(0);
    expect(r4.ran && r4.tradesSeen).toBe(47);
    const stored = await ctx.ownerDb.query<{ trade: { account: string | null } }>("SELECT trade FROM trading_lab_trades WHERE id = $1", [rows[0]!.id]);
    expect(stored.rows[0]!.trade.account).toBe("Demo 1");
    // The playbook carries the research: out-of-sample, filters and readiness.
    expect(r.playbook.research?.outOfSample.length).toBeGreaterThan(0);
    expect(Array.isArray(r.playbook.research?.readiness)).toBe(true);
  });

  it("keeps each indicator's rules from the feed, also from cancelled rows, for the backtest agent", async () => {
    const rules = { withinBars: 30, entry: { type: "fib", fibRatio: 0.75 }, conditions: [{ type: "sweep", param: 20, required: true }] };
    const rows = [
      { id: "r-1", symbol: "ETH", side: "buy", status: "cancelled", indicator: { name: "5min ROWJOW · v3", rules }, timeframe: "5m" },
      { id: "r-2", symbol: "ETH", side: "buy", closed_at: "2026-11-20T10:00:00Z", pnl: 3, indicator: { name: "5min ROWJOW · v3", rules: { ...rules, withinBars: 38 } }, is_bot: true, timeframe: "5m" },
      { id: "r-3", symbol: "ETH", side: "buy", closed_at: "2026-11-20T11:00:00Z", pnl: 3, indicator: { name: "manual" }, timeframe: "5m" },
    ];
    await runLab(ctx.db, { feedUrl: "https://feed.test/trades-feed", feedToken: "tok", stopFile, fetchImpl: feed(rows).fetchImpl });
    const stored = await ctx.ownerDb.query<{ name: string; rules: { withinBars: number }; timeframe: string }>("SELECT name, rules, timeframe FROM trading_lab_indicators");
    expect(stored.rows).toEqual([{ name: "5min ROWJOW · v3", rules: { ...rules, withinBars: 38 }, timeframe: "5m" }]);
  });

  it("sends a new playbook to the bot's endpoint and logs the send, never the token", async () => {
    const sent: Array<{ url: string; token: string | null; body: Record<string, unknown> }> = [];
    const rows = [...Array(30).keys()].map((i) => row(100 + i, "ETH", "BB", i % 3 ? 10 : -5));
    const fetchImpl = (async (url: URL, init: RequestInit) => {
      if (init.method === "POST") {
        sent.push({ url: String(url), token: new Headers(init.headers).get("x-playbook-token"), body: JSON.parse(String(init.body)) });
        return new Response("{}", { status: 200 });
      }
      return new Response(JSON.stringify(rows), { status: 200 });
    }) as unknown as typeof fetch;
    const r = await runLab(ctx.db, { feedUrl: "https://feed.test/trades-feed", feedToken: "tok", stopFile, fetchImpl, push: { url: "https://app.test/playbook-in", token: "push-secret" } });
    expect(r.ran && r.pushed).toBe("sent");
    expect(sent).toHaveLength(1);
    expect(sent[0]!.token).toBe("push-secret");
    expect(Object.keys(sent[0]!.body).sort()).toEqual(["avoid", "dump", "dumpVersions", "filters", "generatedAt", "keep", "note", "readyForRealMoney"]);
    expect(JSON.stringify(sent[0]!.body)).not.toContain("\"pnl\""); // decisions only, no trades
    const audit = await lastAudit(ctx.ownerDb);
    expect(audit).toMatchObject({ action: "trading_lab.playbook_push", outcome: "succeeded" });
    expect(JSON.stringify(audit)).not.toContain("push-secret");

    // A failing endpoint is logged as failed and does not undo the playbook.
    const bad = (async (url: URL, init: RequestInit) => (init.method === "POST" ? new Response("no", { status: 500 }) : new Response(JSON.stringify([row(200, "ETH", "BB", 10)]), { status: 200 }))) as unknown as typeof fetch;
    const r2 = await runLab(ctx.db, { feedUrl: "https://feed.test/trades-feed", feedToken: "tok", stopFile, fetchImpl: bad, push: { url: "https://app.test/playbook-in", token: "push-secret" } });
    expect(r2.ran && r2.pushed).toBe("failed");
    expect((await lastAudit(ctx.ownerDb)).outcome).toBe("failed");
  });

  it("does not run while the emergency stop file exists", async () => {
    writeFileSync(stopFile, "{}");
    const f = feed([]);
    const r = await runLab(ctx.db, { feedUrl: "https://feed.test/x", feedToken: "tok", stopFile, fetchImpl: f.fetchImpl });
    rmSync(stopFile);
    expect(r).toEqual({ ran: false, reason: "emergency stop is on" });
    expect(f.calls).toHaveLength(0);
  });

  it("does not run while the Trading Lab kill switch is on", async () => {
    const d = await ctx.ownerDb.query("SELECT id FROM departments WHERE name = 'Trading Lab'");
    await ctx.ownerDb.query("INSERT INTO kill_switches (scope_type, scope_id, reason, set_by) VALUES ('department', $1, 'test', 'owner:test')", [d.rows[0].id]);
    const f = feed([]);
    const r = await runLab(ctx.db, { feedUrl: "https://feed.test/x", feedToken: "tok", stopFile, fetchImpl: f.fetchImpl });
    expect(r).toEqual({ ran: false, reason: "Trading Lab kill switch is on" });
  });
});
