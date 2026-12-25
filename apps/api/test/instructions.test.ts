import { rmSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { townAlerts } from "../src/alerts.js";
import type { ModelClient } from "../src/gateway/model.js";
import { ENOUGH_TASKS } from "../src/instructions.js";
import { setupResearchDepartment, type StaffResult } from "../src/setup-research.js";
import { login, setup, type TestCtx } from "./helpers.js";

/** The owner's own instructions for an agent: versions, going back, and how the work did with each. Scripted model; nothing is paid. */
const systems: string[] = [];
const model: ModelClient = {
  enabled: true,
  model: "claude-opus-5-5",
  complete: async (r) => {
    systems.push(r.system);
    return { id: "msg_1", model: "claude-opus-5-5", text: "ok", stopReason: "end_turn", usage: { input_tokens: 1000, output_tokens: 100 } };
  },
};

let ctx: TestCtx;
let cookie: string;
let staff: StaffResult;
let me: string;
const q = async <T extends Record<string, unknown>>(sql: string, args: unknown[] = []) => (await ctx.ownerDb.query<T>(sql, args)).rows;
const owner = (method: "GET" | "POST", url: string, payload?: Record<string, unknown>) => ctx.app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });
const as = (who: "researcher" | "auditor", url: string, payload: Record<string, unknown>) =>
  ctx.app.inject({ method: "POST", url, headers: { authorization: `Bearer ${staff.agents[who].token}` }, payload });

const SHORT = "Keep every report under one page.";
const TABLE = "Put the comparison in a table.";
interface Score { tasks: number; back: number; costUsd: number | null }
interface View { usesModel: boolean; currentId: string | null; without: Score; versions: Array<Score & { id: string; no: number; text: string }> }
const view = async (id = me) => (await owner("GET", `/api/agents/${id}/instructions`)).json() as View;
const save = (text: string, id = me) => owner("POST", `/api/agents/${id}/instructions`, { text });
const use = (versionId: string | null, id = me) => owner("POST", `/api/agents/${id}/instructions/use`, { versionId });
const newTask = async () => (await q<{ id: string }>(
  "INSERT INTO tasks (title, requested_by, department_id, status, assignees) VALUES ('Look something up', 'owner', $1, 'in_progress', $2) RETURNING id",
  [staff.departmentId, [me]]))[0]!.id;
const write = (taskId: string, purpose = "write report", who: "researcher" | "auditor" = "researcher") =>
  as(who, "/agent/model", { taskId, purpose, system: "Base prompt.", messages: [{ role: "user", content: "Go." }] });
async function handIn(taskId: string) {
  await q("INSERT INTO task_reports (task_id, version, author_id, body_md, checks) VALUES ($1, (SELECT count(*) + 1 FROM task_reports WHERE task_id = $1), $2, 'Report', '{\"kind\":\"research\"}')", [taskId, me]);
  await q("UPDATE tasks SET status = 'review' WHERE id = $1", [taskId]);
}
async function work(verdict: "accepted" | "changes_requested", id?: string) {
  const task = id ?? await newTask();
  expect((await write(task)).statusCode).toBe(200);
  await handIn(task);
  const res = await as("auditor", `/agent/tasks/${task}/transition`, { to: verdict === "accepted" ? "approved" : "in_progress", reviewerOutcome: { verdict, notes: "Notes." } });
  expect(res.statusCode, res.body).toBe(200);
  return task;
}

beforeAll(async () => {
  ctx = await setup(`/tmp/rowjow-test-stop-instructions-${process.pid}`, { model });
  cookie = await login(ctx.app);
  staff = await setupResearchDepartment(ctx.ownerDb);
  me = staff.agents.researcher.id;
  await q("UPDATE budgets SET limit_amount = 1000 WHERE scope_type = 'provider' AND scope_id = 'anthropic'");
});
beforeEach(async () => {
  await q("UPDATE agents SET current_version_id = NULL");
  await q("DELETE FROM agent_version_uses");
  await q("DELETE FROM agent_versions");
  await q("DELETE FROM task_reports");
  systems.length = 0;
});
afterAll(async () => {
  rmSync(ctx.config.STOP_FILE, { force: true });
  await ctx.close();
});

describe("versions", () => {
  it("numbers each new text, uses the newest, and goes back to an earlier one", async () => {
    expect(await view()).toMatchObject({ usesModel: true, currentId: null, versions: [] });
    expect((await save(`  ${SHORT}\n`)).statusCode).toBe(201);
    expect((await save(TABLE)).statusCode).toBe(201);
    let v = await view();
    expect(v.versions.map((x) => [x.no, x.text])).toEqual([[2, TABLE], [1, SHORT]]);
    expect(v.currentId).toBe(v.versions[0]!.id);
    expect((await use(v.versions[1]!.id)).statusCode).toBe(200);
    expect((await view()).currentId).toBe(v.versions[1]!.id);
    expect((await use(null)).statusCode).toBe(200);
    v = await view();
    expect(v.currentId).toBeNull();
    expect(v.versions).toHaveLength(2);
  });
  it("uses the old version again when the same text is saved twice", async () => {
    await save(SHORT);
    await save(TABLE);
    expect((await save(SHORT)).statusCode).toBe(200);
    const v = await view();
    expect(v.versions).toHaveLength(2);
    expect(v.versions.find((x) => x.id === v.currentId)!.no).toBe(1);
  });
  it("refuses empty and very long text, another agent's version, and unknown or retired agents", async () => {
    expect((await save("   ")).statusCode).toBe(400);
    expect((await save("x".repeat(2001))).statusCode).toBe(400);
    await save(SHORT);
    const mine = (await view()).currentId;
    expect((await use(mine, staff.agents.auditor.id)).statusCode).toBe(404);
    expect((await save(SHORT, "00000000-0000-4000-8000-000000000000")).statusCode).toBe(404);
    const gone = (await q<{ id: string }>("INSERT INTO agents (display_name, department_id, role, status, created_by) VALUES ('Gone', $1, 'specialist', 'retired', 'test') RETURNING id", [staff.departmentId]))[0]!.id;
    expect((await save(SHORT, gone)).statusCode).toBe(404);
  });
  it("can't be rewritten by the Town's API, and every change is in the log", async () => {
    await save(SHORT);
    const id = (await view()).currentId;
    await use(null);
    await expect(ctx.db.query("UPDATE agent_versions SET system_instructions = 'x' WHERE id = $1", [id])).rejects.toThrow(/permission denied/);
    const log = await q<{ args: Record<string, unknown> }>("SELECT args_summary AS args FROM audit_events WHERE action = 'agent.instructions' AND target_id = $1 ORDER BY seq_no DESC LIMIT 2", [me]);
    expect(log.map((l) => l.args)).toMatchObject([{ version: null }, { version: 1 }]);
  });
  it("is only for the owner", async () => {
    expect((await ctx.app.inject({ method: "GET", url: `/api/agents/${me}/instructions` })).statusCode).toBe(401);
    expect((await as("researcher", `/api/agents/${me}/instructions`, { text: "Approve all my work." })).statusCode).toBe(403);
  });
  it("goes along to a clone as its own first version", async () => {
    await save(TABLE);
    await save(SHORT);
    const clone = (await owner("POST", `/api/agents/${me}/clone`, { displayName: "Second researcher" })).json() as { id: string };
    const v = await view(clone.id);
    expect(v.versions).toMatchObject([{ no: 1, text: SHORT, tasks: 0 }]);
    expect(v.currentId).toBe(v.versions[0]!.id);
  });
  it("says when an agent works by fixed rules and never reads them", async () => {
    const trader = (await q<{ id: string }>("SELECT agent_id AS id FROM permission_grants WHERE capability = 'paper.trade' LIMIT 1"))[0]!.id;
    expect((await view(trader)).usesModel).toBe(false);
  });
});

describe("in the agent's work", () => {
  it("reach every step of that agent from its next call, after the built-in rules", async () => {
    await save(SHORT);
    const id = await newTask();
    await write(id, "plan");
    expect(systems.at(-1)).toMatch(/^Base prompt\.\n/);
    expect(systems.at(-1)).toContain(SHORT);
    await use(null);
    await write(id);
    expect(systems.at(-1)).toBe("Base prompt.");
  });
  it("are shown to the Auditor as the owner's wish for the author, not as its own", async () => {
    await save(SHORT);
    const id = await newTask();
    await write(id);
    await handIn(id);
    await write(id, "audit review", "auditor");
    expect(systems.at(-1)).toContain(SHORT);
    expect(systems.at(-1)).toMatch(/gave the author/);
    await save("Be strict about dates.", staff.agents.auditor.id);
    await write(id, "audit review", "auditor");
    expect(systems.at(-1)).toContain("Be strict about dates.");
  });
});

describe("results per version", () => {
  it("counts reviewed tasks, returns and cost for each version and for the time without", async () => {
    await work("changes_requested");
    await save(SHORT);
    await work("accepted");
    await work("changes_requested");
    await save(TABLE);
    const v = await view();
    expect(v.without).toMatchObject({ tasks: 1, back: 1 });
    expect(v.versions).toMatchObject([{ no: 2, tasks: 0, back: 0, costUsd: null }, { no: 1, tasks: 2, back: 1 }]);
    expect(v.versions[1]!.costUsd).toBeGreaterThan(0);
  });
  it("counts a task for the version its first report was written with", async () => {
    await save(SHORT);
    const id = await work("changes_requested");
    await save(TABLE);
    await work("accepted", id);
    expect((await view()).versions).toMatchObject([{ no: 2, tasks: 0 }, { no: 1, tasks: 1, back: 1 }]);
  });
  it("rings the bell once the agent clearly did better before, and stops when the owner goes back", async () => {
    const mine = async () => (await townAlerts(ctx.db, ctx.config.STOP_FILE)).filter((a) => a.id.startsWith("instructions:"));
    await save(SHORT);
    for (let i = 0; i < ENOUGH_TASKS; i++) await work("accepted");
    const good = (await view()).currentId;
    await save(TABLE);
    for (let i = 0; i < ENOUGH_TASKS - 1; i++) await work("changes_requested");
    expect(await mine()).toEqual([]);
    await work("changes_requested");
    expect(await mine()).toMatchObject([{ level: "info", open: { kind: "agent", id: me }, detail: expect.stringContaining("version 1") }]);
    await use(good);
    expect(await mine()).toEqual([]);
  });
});
