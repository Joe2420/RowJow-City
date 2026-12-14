import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { monthRange } from "../src/ledger.js";
import { lastAudit, login, setup, type TestCtx } from "./helpers.js";

/**
 * Income stage E1: the money ledger per department. Owner-only, append-only,
 * no double booking, internal credits always balance, actual needs a source,
 * and profit and loss counts actual rows only.
 */
let ctx: TestCtx;
let cookie: string;
const dept: Record<string, string> = {};

const post = (url: string, payload: unknown, headers: Record<string, string> = { cookie }) =>
  ctx.app.inject({ method: "POST", url, payload: payload as object, headers });

beforeAll(async () => {
  ctx = await setup();
  cookie = await login(ctx.app);
  for (const r of (await ctx.ownerDb.query<{ id: string; name: string }>("SELECT id, name FROM departments")).rows) dept[r.name] = r.id;
});
afterAll(async () => ctx.close());

describe("ledger", () => {
  it("only the owner can read or write money", async () => {
    const anon = await ctx.app.inject({ method: "GET", url: "/api/money/pnl" });
    expect(anon.statusCode).toBe(401);
    const write = await post("/api/money/entries", { departmentId: null, kind: "revenue", status: "forecast", amount: 1 }, {});
    expect(write.statusCode).toBe(401);
    expect(await lastAudit(ctx.ownerDb)).toMatchObject({ action: "api.owner_route", outcome: "refused" });
  });

  it("an actual amount needs a source, and an external reference is booked once", async () => {
    const noSource = await post("/api/money/entries", { departmentId: dept["Video and Media"], kind: "revenue", status: "actual", amount: 12.5 });
    expect(noSource.statusCode).toBe(400);

    const ok = await post("/api/money/entries", {
      departmentId: dept["Video and Media"], kind: "revenue", status: "actual", amount: 12.5,
      source: "YouTube payout statement Dec 2026", externalRef: "yt:2026-12", product: "YouTube channel",
    });
    expect(ok.statusCode).toBe(201);
    expect(await lastAudit(ctx.ownerDb)).toMatchObject({ action: "ledger.record", outcome: "succeeded", target_id: dept["Video and Media"] });

    const again = await post("/api/money/entries", {
      departmentId: dept["Video and Media"], kind: "revenue", status: "actual", amount: 12.5, source: "same payout", externalRef: "yt:2026-12",
    });
    expect(again.statusCode).toBe(409);
    expect(again.json().error).toBe("already_booked");
  });

  it("agents cannot write to the ledger, and the app role cannot change or delete rows", async () => {
    await expect(ctx.db.query("UPDATE ledger_entries SET amount = 999")).rejects.toThrow();
    await expect(ctx.db.query("DELETE FROM ledger_entries")).rejects.toThrow();
    // Even the database owner is stopped by the append-only trigger.
    await expect(ctx.ownerDb.query("UPDATE ledger_entries SET amount = 999")).rejects.toThrow(/append-only|not allowed|cannot/i);
    const agentCall = await post("/api/money/entries", { departmentId: null, kind: "revenue", status: "forecast", amount: 1 }, { authorization: "Bearer rja_not-a-real-token" });
    expect(agentCall.statusCode).toBe(401);
  });

  it("a mistake is fixed with a reversal, once, never by editing", async () => {
    const wrong = await post("/api/money/entries", {
      departmentId: dept["Research and Strategy"], kind: "cost", status: "actual", amount: 40, source: "invoice 17",
    });
    const id = wrong.json().id as string;
    const rev = await post(`/api/money/entries/${id}/reverse`, { reason: "booked to the wrong department" });
    expect(rev.statusCode).toBe(201);
    expect(Number(rev.json().amount)).toBe(-40);
    expect(rev.json().reverses_id).toBe(id);
    const twice = await post(`/api/money/entries/${id}/reverse`, { reason: "again" });
    expect(twice.statusCode).toBe(409);
    const revOfRev = await post(`/api/money/entries/${rev.json().id}/reverse`, { reason: "undo the undo" });
    expect(revOfRev.statusCode).toBe(409);
    // A negative amount is only possible as a reversal.
    await expect(ctx.ownerDb.query(
      "INSERT INTO ledger_entries (department_id, kind, status, amount, currency, recorded_by) VALUES ($1, 'revenue', 'forecast', -5, 'EUR', 'owner')",
      [dept["Research and Strategy"]],
    )).rejects.toThrow();
  });

  it("internal credits come in balanced pairs", async () => {
    const res = await post("/api/money/internal", {
      fromDepartmentId: dept["Video and Media"], toDepartmentId: dept["Research and Strategy"], amount: 5, note: "report turned into a video",
    });
    expect(res.statusCode).toBe(201);
    expect(res.json().entries).toHaveLength(2);
    const sum = await ctx.ownerDb.query<{ s: string }>(
      "SELECT sum(CASE kind WHEN 'internal_credit' THEN amount ELSE -amount END) AS s FROM ledger_entries WHERE pair_id IS NOT NULL",
    );
    expect(Number(sum.rows[0]!.s)).toBe(0);

    const self = await post("/api/money/internal", { fromDepartmentId: dept["Video and Media"], toDepartmentId: dept["Video and Media"], amount: 5, note: "self" });
    expect(self.statusCode).toBe(400);

    // A lone half of a pair is refused when the transaction commits.
    await expect((async () => {
      await ctx.ownerDb.query("BEGIN");
      try {
        await ctx.ownerDb.query(
          `INSERT INTO ledger_entries (department_id, kind, status, amount, currency, source, pair_id, recorded_by)
           VALUES ($1, 'internal_credit', 'actual', 5, 'EUR', 'x', gen_random_uuid(), 'owner')`, [dept["Research and Strategy"]]);
        await ctx.ownerDb.query("COMMIT");
      } catch (err) {
        await ctx.ownerDb.query("ROLLBACK");
        throw err;
      }
    })()).rejects.toThrow(/internal pair/);
  });

  it("profit and loss counts actual rows only, includes model costs, and rolls sub-departments up", async () => {
    // A model call cost already recorded in cost_entries, charged to a Trading Lab task.
    const lab = dept["Trading Lab"]!;
    const trading = (await ctx.ownerDb.query<{ parent_id: string }>("SELECT parent_id FROM departments WHERE id = $1", [lab])).rows[0]!.parent_id;
    const task = (await ctx.ownerDb.query<{ id: string }>(
      "INSERT INTO tasks (department_id, title, requested_by) VALUES ($1, 'Read the trades feed', 'owner') RETURNING id", [lab],
    )).rows[0]!.id;
    await ctx.ownerDb.query(
      "INSERT INTO cost_entries (kind, task_id, provider, model, amount, currency, source) VALUES ('actual', $1, 'anthropic', 'claude-opus-5-5', 1.1, 'USD', 'usage')",
      [task],
    );
    await post("/api/money/entries", { departmentId: lab, kind: "revenue", status: "actual", amount: 30, source: "trades feed Dec", product: "bot profit" });
    await post("/api/money/entries", { departmentId: lab, kind: "revenue", status: "forecast", amount: 500, note: "hope" });
    await post("/api/money/entries", { departmentId: null, kind: "owner_transfer", status: "actual", amount: 100, source: "bank transfer" });

    const res = await ctx.app.inject({ method: "GET", url: "/api/money/pnl", headers: { cookie } });
    expect(res.statusCode).toBe(200);
    const pnl = res.json();
    const row = (id: string | null) => pnl.departments.find((d: { departmentId: string | null }) => d.departmentId === id);

    // 30 EUR earned, 1.1 USD = 1.00 EUR spent; the 500 forecast is kept apart.
    expect(row(lab).own).toMatchObject({ revenue: 30, costs: 1, net: 29, forecastRevenue: 500 });
    expect(row(lab).sign).toBe("green");
    // Trading OS has no rows of its own but its total includes the Lab.
    expect(row(trading).own.net).toBe(0);
    expect(row(trading).total.net).toBe(29);

    // Media: 12.50 earned, paid Research 5 internally.
    expect(row(dept["Video and Media"]!).own).toMatchObject({ revenue: 12.5, internalOut: 5, net: 7.5 });
    // Research: 40 cost reversed to 0, earned 5 internally.
    expect(row(dept["Research and Strategy"]!).own).toMatchObject({ costs: 0, internalIn: 5, net: 5 });

    // Money joe put in is shown but is not income.
    expect(row(null).own).toMatchObject({ ownerTransfers: 100, net: 0 });
    expect(pnl.town).toMatchObject({ revenue: 42.5, net: 41.5, ownerTransfers: 100 });
    expect(pnl.town.internalIn).toBe(pnl.town.internalOut);
  });

  it("shows the bots' demo trades as paper results per pair, never as income", async () => {
    const trade = (id: string, asset: string, outcome: string, pnl: number, source = "bot") => ctx.ownerDb.query(
      "INSERT INTO trading_lab_trades (id, closed_at, trade) VALUES ($1, now(), $2)",
      [id, JSON.stringify({ id, asset, direction: "long", openedAt: new Date().toISOString(), closedAt: new Date().toISOString(), pnl, r: null, outcome, indicators: ["RSI(14)"], timeframe: "1h", session: null, account: "demo", source })],
    );
    await trade("t1", "BTCUSDT", "win", 40);
    await trade("t2", "BTCUSDT", "loss", -15);
    await trade("t3", "ETHUSDT", "loss", -10);
    await trade("t4", "ETHUSDT", "win", 500, "manual"); // joe's own trade: not a bot result

    const pnl = (await ctx.app.inject({ method: "GET", url: "/api/money/pnl", headers: { cookie } })).json();
    expect(pnl.paper).toMatchObject({ label: "paper", departmentId: dept["Trading Lab"], trades: 3, wins: 1, losses: 2, pnl: 15, markedReal: 0 });
    expect(pnl.paper.byAsset[0]).toMatchObject({ asset: "BTCUSDT", trades: 2, winRate: 50, pnl: 25 });
    // Income is unchanged by paper results.
    expect(pnl.town).toMatchObject({ revenue: 42.5, net: 41.5 });
  });

  it("shows the Trading Lab's latest playbook to the owner only", async () => {
    expect((await ctx.app.inject({ method: "GET", url: "/api/lab/playbook" })).statusCode).toBe(401);
    const empty = await ctx.app.inject({ method: "GET", url: "/api/lab/playbook", headers: { cookie } });
    expect(empty.statusCode).toBe(200);
    expect(empty.body).toBe("null");
    const playbook = { generatedAt: new Date().toISOString(), tradesSeen: 3, keep: [{ asset: "BTCUSDT", indicators: "RSI(14)", trades: 25, wins: 15, losses: 10, winRate: 0.6, expectancy: 0.3, recentExpectancy: 0.2, unit: "R", verdict: "keep", reason: "profitable overall and lately" }], testing: [], dump: [], avoid: [] };
    await ctx.ownerDb.query("INSERT INTO trading_lab_playbooks (trades_seen, playbook, changes) VALUES (3, $1, '[]')", [JSON.stringify(playbook)]);
    const res = await ctx.app.inject({ method: "GET", url: "/api/lab/playbook", headers: { cookie } });
    expect(res.json().playbook.keep[0]).toMatchObject({ asset: "BTCUSDT", verdict: "keep" });
  });

  it("feeds the Townhall money item", async () => {
    const res = await ctx.app.inject({ method: "POST", url: "/api/townhall", payload: {}, headers: { cookie } });
    expect(res.statusCode).toBeLessThan(300);
    const meetingId = res.json().id ?? res.json().meeting?.id;
    const items = (await ctx.ownerDb.query<{ kind: string; body_md: string }>(
      "SELECT kind, body_md FROM townhall_items WHERE meeting_id = $1 ORDER BY position", [meetingId],
    )).rows;
    const money = items.find((i) => i.kind === "finance")!;
    expect(money.body_md).toContain("Profit and loss since the last Townhall");
    expect(money.body_md).toContain("Trading Lab: net EUR 29.00");
    expect(money.body_md).not.toContain("none recorded yet");
    expect(money.body_md).toContain("Bot paper results (demo accounts, sum in each account's currency, **not income**): 3 trades");
    expect(money.body_md).toContain("- BTCUSDT: 2 trades, 50% won, +25.00");
  });

  it("works out month ranges in UTC", () => {
    expect(monthRange("2026-12")).toEqual({ from: new Date("2026-12-01T00:00:00Z"), to: new Date("2027-01-01T00:00:00Z") });
  });
});
