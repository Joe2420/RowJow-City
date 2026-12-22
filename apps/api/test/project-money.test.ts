import { rmSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { checkStopRules, reinvest } from "../src/projects.js";
import { lastAudit, login, setup, type TestCtx } from "./helpers.js";

/** Income per project, and suggestions to put more or less money into one. Only real money counts; the owner decides. */
let ctx: TestCtx;
let cookie: string;
let dept: string;
let other: string;
const q = async <T extends Record<string, unknown>>(sql: string, args: unknown[] = []) => (await ctx.ownerDb.query<T>(sql, args)).rows;
const owner = (method: "GET" | "POST", url: string, payload?: Record<string, unknown>) => ctx.app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });
const book = (projectId: string, kind: string, amount: number, extra: Record<string, unknown> = {}) =>
  owner("POST", "/api/money/entries", { departmentId: null, projectId, kind, status: "actual", amount, source: "Payout 1", ...extra });

interface Listed { id: string; status: string; monthly_budget_eur: string; max_spend_eur: string; spend: { totalEur: number; monthEur: number }; money: { earnedEur: number; netEur: number; last30NetEur: number }; reinvest: { kind: string; from: number; to: number; maxSpendEur: number; why: string } | null }
const listed = async (id: string) => ((await owner("GET", "/api/projects")).json() as Listed[]).find((p) => p.id === id)!;

let id: string;
beforeAll(async () => {
  ctx = await setup(`/tmp/rowjow-test-stop-pmoney-${process.pid}`);
  cookie = await login(ctx.app);
  const d = await q<{ id: string }>("SELECT id FROM departments WHERE name IN ('Video and Media','Research and Strategy') ORDER BY name DESC");
  dept = d[0]!.id;
  other = d[1]!.id;
});
beforeEach(async () => {
  const p = await owner("POST", "/api/projects", {
    name: "Printable checklists", departmentId: dept, targetProblem: "Traders overtrade.", validationMilestone: "200 downloads", successMetrics: ["downloads"],
    risks: ["content rules"], killCriteria: "Under 50 downloads", killBy: "2099-01-01", maxSpendEur: 20, monthlyBudgetEur: 10,
  });
  id = p.json().id;
  expect((await owner("POST", `/api/projects/${id}/approve`, {})).statusCode).toBe(200);
});
afterAll(async () => {
  rmSync(ctx.config.STOP_FILE, { force: true });
  await ctx.close();
});

describe("money per project", () => {
  it("adds up booked income, booked costs and the model costs of its tasks", async () => {
    const task = (await q<{ id: string }>("INSERT INTO tasks (title, requested_by, department_id, project_id) VALUES ('T', 'owner', $1, $2) RETURNING id", [dept, id]))[0]!.id;
    await q("INSERT INTO cost_entries (kind, task_id, provider, amount, currency, source) VALUES ('actual', $1, 'anthropic', 2, 'EUR', 'test')", [task]);
    expect((await book(id, "revenue", 9)).statusCode).toBe(201);
    await book(id, "cost", 3);
    expect(await listed(id)).toMatchObject({ spend: { totalEur: 5, monthEur: 5 }, money: { earnedEur: 9, netEur: 4, last30NetEur: 4 } });
  });
  it("books a project's money to its department, and refuses another department", async () => {
    expect((await book(id, "revenue", 9)).json()).toMatchObject({ department_id: dept, project_id: id });
    expect((await book(id, "revenue", 9, { departmentId: other })).statusCode).toBe(400);
    expect((await book("00000000-0000-0000-0000-000000000000", "revenue", 9)).statusCode).toBe(400);
  });
  it("leaves out forecasts and money the owner put in", async () => {
    await book(id, "revenue", 50, { status: "forecast" });
    await book(id, "owner_transfer", 50);
    expect((await listed(id)).money).toMatchObject({ earnedEur: 0, netEur: 0 });
  });
  it("takes a reversed payout off the project again", async () => {
    const e = (await book(id, "revenue", 9)).json().id;
    expect((await owner("POST", `/api/money/entries/${e}/reverse`, { reason: "Booked twice" })).statusCode).toBe(201);
    expect((await listed(id)).money.earnedEur).toBe(0);
  });
  it("counts booked costs toward the stop rule", async () => {
    await book(id, "cost", 21);
    expect((await checkStopRules(ctx.db, 1.1)).map((p) => p.id)).toContain(id);
  });
});

describe("when to suggest more or less money", () => {
  const now = new Date("2027-03-01T12:00:00Z");
  const p = { status: "active", monthly_budget_eur: "10", max_spend_eur: "20", validated_at: null as Date | null, reinvest_after: null as Date | null };
  const m = (earned30: number, cost30: number, earned = earned30, total = cost30) => ({ totalEur: total, monthEur: 0, earnedEur: earned, earned30Eur: earned30, spent30Eur: cost30 });

  it("suggests half of the last 30 days' profit, at most half the budget again", () => {
    expect(reinvest(p, m(12, 8), now)).toMatchObject({ kind: "raise", from: 10, to: 12 });
    expect(reinvest(p, m(500, 8), now)).toMatchObject({ kind: "raise", to: 15 });
  });
  it("makes room in the total limit, so the stop rule doesn't pause it straight away", () => {
    expect(reinvest(p, m(500, 8), now)!.maxSpendEur).toBe(53); // 8 spent + 3 months of 15
    expect(reinvest({ ...p, max_spend_eur: "100" }, m(500, 8), now)!.maxSpendEur).toBe(100);
  });
  it("suggests nothing while it has earned less than it ever spent, or barely uses its budget", () => {
    expect(reinvest(p, m(12, 8, 12, 30), now)).toBeNull();
    expect(reinvest(p, m(12, 1), now)).toBeNull();
  });
  it("suggests half the budget for a proven project that spends but earned nothing for 30 days", () => {
    const proven = { ...p, validated_at: new Date("2027-01-01") };
    expect(reinvest(proven, m(0, 6), now)).toMatchObject({ kind: "lower", from: 10, to: 5, maxSpendEur: 20 });
    expect(reinvest({ ...p, validated_at: new Date("2027-02-20") }, m(0, 6), now)).toBeNull(); // proven only days ago
    expect(reinvest(p, m(0, 6), now)).toBeNull(); // unproven: its deadline decides
  });
  it("stays quiet for paused projects and for 30 days after an answer", () => {
    expect(reinvest({ ...p, status: "paused" }, m(12, 8), now)).toBeNull();
    expect(reinvest({ ...p, reinvest_after: new Date("2027-03-02") }, m(12, 8), now)).toBeNull();
    expect(reinvest({ ...p, reinvest_after: new Date("2027-02-28") }, m(12, 8), now)).not.toBeNull();
  });
});

describe("the owner's answer", () => {
  beforeEach(async () => { await book(id, "cost", 8); await book(id, "revenue", 12); });

  it("yes changes the budget the gateway enforces, once", async () => {
    expect((await listed(id)).reinvest).toMatchObject({ kind: "raise", to: 12 });
    expect((await owner("POST", `/api/projects/${id}/reinvest`, { accept: true, monthlyBudgetEur: 12 })).statusCode).toBe(200);
    expect(await lastAudit(ctx.ownerDb)).toMatchObject({ action: "project.reinvest", target_id: id });
    expect((await q("SELECT limit_amount::float AS n FROM budgets WHERE scope_type = 'project' AND scope_id = $1", [id]))[0]).toEqual({ n: 12 });
    expect(await listed(id)).toMatchObject({ monthly_budget_eur: "12.00", max_spend_eur: "44.00", reinvest: null });
    expect((await owner("POST", `/api/projects/${id}/reinvest`, { accept: true, monthlyBudgetEur: 12 })).statusCode).toBe(409);
  });
  it("no leaves the budget alone and stops asking for now", async () => {
    await owner("POST", `/api/projects/${id}/reinvest`, { accept: false });
    expect(await listed(id)).toMatchObject({ monthly_budget_eur: "10.00", reinvest: null });
  });
  it("refuses a yes to a figure that has changed since", async () => {
    await book(id, "revenue", 4);
    expect((await owner("POST", `/api/projects/${id}/reinvest`, { accept: true, monthlyBudgetEur: 12 })).statusCode).toBe(409);
    expect((await listed(id)).monthly_budget_eur).toBe("10.00");
  });
});
