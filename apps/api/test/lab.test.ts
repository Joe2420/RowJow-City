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
