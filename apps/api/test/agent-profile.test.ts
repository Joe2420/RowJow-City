import { rmSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { townAlerts } from "../src/alerts.js";
import type { ModelClient } from "../src/gateway/model.js";
import { setupResearchDepartment, type StaffResult } from "../src/setup-research.js";
import { login, setup, type TestCtx } from "./helpers.js";

/** An agent's results, rights and own monthly limit, as the owner sees and sets them. Scripted model; nothing is paid. */
const model: ModelClient = {
  enabled: true,
  model: "claude-opus-5-5",
  complete: async () => ({ id: "msg_1", model: "claude-opus-5-5", text: "ok", stopReason: "end_turn", usage: { input_tokens: 1000, output_tokens: 100 } }),
};
interface Right { capability: string; description: string; gate: string | null; scope: string | null; grantId: string | null; scopeType: string | null; scopeId: string | null }
interface Profile {
  results: { finished: number; reviewed: number; back: number; costUsd: number; reviewsDone: number; reviewsBack: number };
  weeks: Array<{ week: string; finished: number; back: number; costUsd: number }>;
  rights: Right[]; limit: { usd: number; spentUsd: number } | null; recent: Array<{ action: string; actor_id: string }>;
}

let ctx: TestCtx;
let cookie: string;
let staff: StaffResult;
let me: string;
const q = async <T extends Record<string, unknown>>(sql: string, args: unknown[] = []) => (await ctx.ownerDb.query<T>(sql, args)).rows;
const owner = (method: "GET" | "POST", url: string, payload?: Record<string, unknown>) => ctx.app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });
const as = (who: "researcher" | "auditor", url: string, payload: Record<string, unknown>) =>
  ctx.app.inject({ method: "POST", url, headers: { authorization: `Bearer ${staff.agents[who].token}` }, payload });
const profile = async (id = me) => (await owner("GET", `/api/agents/${id}/profile`)).json() as Profile;
const limit = (usd: number | null, id = me) => owner("POST", `/api/agents/${id}/limit`, { usd });
const newTask = async () => (await q<{ id: string }>(
  "INSERT INTO tasks (title, requested_by, department_id, status, assignees) VALUES ('Look something up', 'owner', $1, 'in_progress', $2) RETURNING id", [staff.departmentId, [me]]))[0]!.id;
const write = (taskId: string) => as("researcher", "/agent/model", { taskId, purpose: "write report", system: "Base.", messages: [{ role: "user", content: "Go." }] });
async function review(id: string, verdict: "accepted" | "changes_requested") {
  await q("INSERT INTO task_reports (task_id, version, author_id, body_md, checks) VALUES ($1, (SELECT count(*) + 1 FROM task_reports WHERE task_id = $1), $2, 'Report', '{}')", [id, me]);
  await q("UPDATE tasks SET status = 'review' WHERE id = $1", [id]);
  const r = await as("auditor", `/agent/tasks/${id}/transition`, { to: verdict === "accepted" ? "approved" : "in_progress", reviewerOutcome: { verdict, notes: "Notes." } });
  expect(r.statusCode, r.body).toBe(200);
}

beforeAll(async () => {
  ctx = await setup(`/tmp/rowjow-test-stop-profile-${process.pid}`, { model });
  cookie = await login(ctx.app);
  staff = await setupResearchDepartment(ctx.ownerDb);
  me = staff.agents.researcher.id;
  await q("UPDATE budgets SET limit_amount = 1000 WHERE scope_type = 'provider' AND scope_id = 'anthropic'");
});
afterAll(async () => {
  rmSync(ctx.config.STOP_FILE, { force: true });
  await ctx.close();
});

describe("results", () => {
  it("start at zero", async () => {
    const p = await profile();
    expect(p.results).toEqual({ finished: 0, reviewed: 0, back: 0, costUsd: 0, reviewsDone: 0, reviewsBack: 0 });
    expect(p.weeks).toHaveLength(8);
  });
  it("count each task once, with its model cost, and the Auditor's reviews for the Auditor", async () => {
    const a = await newTask();
    await write(a);
    await review(a, "changes_requested");
    await review(a, "accepted");
    const b = await newTask();
    await write(b);
    await review(b, "accepted");
    const p = await profile();
    expect(p.results).toMatchObject({ finished: 2, reviewed: 2, back: 1, reviewsDone: 0 });
    expect(p.results.costUsd).toBeGreaterThan(0);
    expect(p.weeks.at(-1)).toMatchObject({ finished: 2, back: 1 });
    expect((await profile(staff.agents.auditor.id)).results).toMatchObject({ finished: 0, reviewsDone: 3, reviewsBack: 1 });
  });
  it("leave out what is older than 30 days", async () => {
    await q("ALTER TABLE cost_entries DISABLE TRIGGER USER");
    await q("INSERT INTO cost_entries (kind, agent_id, provider, model, amount, currency, source, occurred_at) VALUES ('actual', $1, 'anthropic', 'm', 500, 'USD', 'old', now() - interval '40 days')", [me]);
    await q("ALTER TABLE cost_entries ENABLE TRIGGER USER");
    expect((await profile()).results.costUsd).toBeLessThan(1);
  });
  it("show what the agent did last, newest first, and nobody else's work", async () => {
    const { recent } = await profile();
    expect(recent.length).toBeGreaterThan(0);
    expect(recent.every((e) => e.actor_id === me)).toBe(true);
  });
});

describe("rights", () => {
  const search = async () => (await profile()).rights.filter((r) => r.capability === "web.search");
  it("are in plain words, and can be taken away and given back", async () => {
    const [r] = await search();
    expect(r).toMatchObject({ description: expect.stringMatching(/web search/), gate: null });
    expect((await owner("POST", `/api/grants/${r!.grantId}/revoke`, {})).statusCode).toBe(200);
    expect(await search()).toMatchObject([{ grantId: null }]);
    expect((await owner("POST", `/api/agents/${me}/grants`, { capability: "web.search", scopeType: r!.scopeType, scopeId: r!.scopeId })).statusCode).toBe(201);
    const back = await search();
    expect(back).toHaveLength(1);
    expect(back[0]!.grantId).toBeTruthy();
  });
  it("stay away when the staff is set up again", async () => {
    const [r] = await search();
    await owner("POST", `/api/grants/${r!.grantId}/revoke`, {});
    staff = await setupResearchDepartment(ctx.ownerDb);
    expect(await search()).toMatchObject([{ grantId: null }]);
  });
});

describe("the agent's own monthly limit", () => {
  it("starts from what it already spent this month, stops its paid work, and goes away again", async () => {
    expect((await profile()).limit).toBeNull();
    expect((await limit(0.01)).statusCode).toBe(200);
    const l = (await profile()).limit!;
    expect(l.usd).toBe(0.01);
    expect(l.spentUsd).toBeGreaterThan(0);
    const id = await newTask();
    const refused = await write(id);
    expect(refused.statusCode).toBe(409);
    expect(refused.json()).toMatchObject({ error: "budget_exhausted" });
    await limit(5);
    expect((await write(id)).statusCode).toBe(200);
    const spent = (await profile()).limit!.spentUsd;
    expect(spent).toBeGreaterThan(l.spentUsd);
    expect((await limit(null)).statusCode).toBe(200);
    expect((await profile()).limit).toBeNull();
    await write(id);
    await limit(5);
    expect((await profile()).limit!.spentUsd).toBeGreaterThan(spent); // what it spent meanwhile counts
  });
  it("is named after the agent in the bell and on the costs list", async () => {
    await limit(0.01);
    expect((await townAlerts(ctx.db, ctx.config.STOP_FILE)).find((a) => a.id.startsWith("budget:agent:"))).toMatchObject({ title: "Researcher's own budget is used up", open: { kind: "agent", id: me } });
    const costs = (await owner("GET", "/api/costs")).json() as { budgets: Array<{ scope_id: string; name: string | null }> };
    expect(costs.budgets.find((b) => b.scope_id === me)!.name).toBe("Researcher");
    await limit(null);
  });
  it("refuses odd amounts, unknown agents and anyone but the owner", async () => {
    expect((await limit(-1)).statusCode).toBe(400);
    expect((await limit(1001)).statusCode).toBe(400);
    expect((await limit(5, "00000000-0000-4000-8000-000000000000")).statusCode).toBe(404);
    expect((await owner("GET", "/api/agents/00000000-0000-4000-8000-000000000000/profile")).statusCode).toBe(404);
    expect((await as("researcher", `/api/agents/${me}/limit`, { usd: 900 })).statusCode).toBe(403);
    expect((await ctx.app.inject({ method: "GET", url: `/api/agents/${me}/profile` })).statusCode).toBe(401);
  });
});
