import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { bookFixedCosts, nextDate } from "../src/fixed-costs.js";
import { setupResearchDepartment, type StaffResult } from "../src/setup-research.js";
import { lastAudit, login, setup, type TestCtx } from "./helpers.js";

/** Costs that come back: booked once on their day, and what the Town must earn to pay for itself. No model call. */
let ctx: TestCtx, cookie: string, staff: StaffResult;
const q = async <T extends Record<string, unknown>>(sql: string, args: unknown[] = []) => (await ctx.ownerDb.query<T>(sql, args)).rows;
const call = async (method: "GET" | "POST" | "DELETE", url: string, payload?: object) => { const r = await ctx.app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) }); return { code: r.statusCode, body: r.json() }; };
const booked = () => q<{ amount: string; day: string; status: string; source: string; recorded_by: string }>("SELECT amount::text, to_char(occurred_at AT TIME ZONE 'utc', 'YYYY-MM-DD') AS day, status, source, recorded_by FROM ledger_entries WHERE external_ref LIKE 'fixed:%' ORDER BY occurred_at");
const add = (o: object = {}) => call("POST", "/api/money/fixed", { name: "Hosting", departmentId: null, amount: 12.5, currency: "EUR", every: "month", firstOn: today, ...o });
const today = new Date().toISOString().slice(0, 10);

beforeAll(async () => { ctx = await setup(); cookie = await login(ctx.app); staff = await setupResearchDepartment(ctx.ownerDb); });
beforeEach(async () => { await q("UPDATE fixed_costs SET ended_at = now()"); });
afterAll(async () => { await ctx.close(); });

describe("dates", () => {
  it("keeps the 31st through a short month, and the 29th of February through ordinary years", () => {
    expect(nextDate("2027-01-31", "month", "2027-01-31")).toBe("2027-02-28");
    expect(nextDate("2027-01-31", "month", "2027-02-28")).toBe("2027-03-31");
    expect(nextDate("2028-02-29", "year", "2028-02-29")).toBe("2029-02-28");
    expect(nextDate("2028-02-29", "year", "2031-02-28")).toBe("2032-02-29");
  });
});

describe("costs that come back", () => {
  it("books each missed date once, on its own day, also when it runs again", async () => {
    expect((await add({ firstOn: today })).code).toBe(201);
    const id = (await q<{ id: string }>("SELECT id FROM fixed_costs WHERE ended_at IS NULL"))[0]!.id;
    await q("UPDATE fixed_costs SET first_on = '2027-01-31', next_on = '2027-01-31' WHERE id = $1", [id]);
    const before = (await booked()).length;
    const now = new Date("2027-04-02T08:00:00Z");
    expect(await bookFixedCosts(ctx.db, now)).toHaveLength(3);
    expect(await bookFixedCosts(ctx.db, now)).toHaveLength(0);
    const rows = (await booked()).filter((r) => r.day >= "2027");
    expect(rows.map((r) => r.day)).toEqual(["2027-01-31", "2027-02-28", "2027-03-31"]);
    expect(rows[0]).toMatchObject({ amount: "12.5000", status: "actual", recorded_by: "system:fixed-costs" });
    expect((await booked()).length).toBe(before + 3);
    expect((await call("GET", "/api/money/pnl?month=2027-02")).body.town).toMatchObject({ costs: 12.5, net: -12.5 });
  });

  it("books one that starts today at once, and shows it as spent", async () => {
    const r = await add({ name: "Editor licence", firstOn: today, departmentId: staff.departmentId });
    expect(r.body).toMatchObject({ booked: 1 });
    expect((await call("GET", "/api/money/fixed")).body.costs).toEqual([expect.objectContaining({ name: "Editor licence", amount: 12.5, nextOn: nextDate(today, "month", today) })]);
    expect((await lastAudit(ctx.ownerDb, "money.fixed.add"))?.outcome).toBe("succeeded");
  });

  it("stops booking when it is ended, and keeps what was booked", async () => {
    await add({ firstOn: today });
    const id = (await call("GET", "/api/money/fixed")).body.costs[0].id as string;
    const n = (await booked()).length;
    expect((await call("DELETE", `/api/money/fixed/${id}`)).code).toBe(200);
    expect((await call("DELETE", `/api/money/fixed/${id}`)).code).toBe(404);
    expect(await bookFixedCosts(ctx.db, new Date(Date.now() + 90 * 86_400_000))).toHaveLength(0);
    expect((await booked()).length).toBe(n);
  });

  it("tells what the Town must earn in a month: fixed costs and the whole model budget", async () => {
    await q("UPDATE budgets SET limit_amount = 15 WHERE scope_type = 'provider' AND scope_id = 'anthropic'");
    await add({ firstOn: "2030-01-01", amount: 10 });
    await add({ name: "Domain", firstOn: "2030-01-01", amount: 24, every: "year" });
    const b = (await call("GET", "/api/money/fixed")).body.breakEven;
    expect(b).toMatchObject({ fixedEur: 12, modelsEur: Math.round((15 / ctx.config.USD_PER_EUR) * 100) / 100 });
    expect(b.neededEur).toBeCloseTo(b.fixedEur + b.modelsEur, 2);
  });

  it("refuses nonsense, and anyone but the owner", async () => {
    expect((await add({ amount: 0 })).code).toBe(400);
    expect((await add({ firstOn: "2019-01-01" })).code).toBe(400);
    expect((await add({ departmentId: "00000000-0000-4000-8000-000000000000", firstOn: today })).code).toBe(404);
    expect((await ctx.app.inject({ method: "GET", url: "/api/money/fixed" })).statusCode).toBe(401);
  });
});
