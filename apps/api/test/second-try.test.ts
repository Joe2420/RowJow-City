import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { TownError } from "../../worker/src/town.js";
import { explain } from "../../worker/src/work.js";
import { autopilotTick } from "../src/autopilot.js";
import { taskAllowance } from "../src/routes/gateway.js";
import { setupResearchDepartment, type StaffResult } from "../src/setup-research.js";
import { reasonOf } from "../src/second-try.js";
import { login, setup, type TestCtx } from "./helpers.js";

/**
 * Stuck work doesn't wait for joe: the Town tries it once more when there is room, and sets it aside
 * when that doesn't work either. In December eleven stuck tasks held up every department.
 */
const STOP = `/tmp/rowjow-second-try-stop-${process.pid}`;
const TOWN = "system:townhall-autopilot";
const allowance = explain(new TownError(409, "task_limit_reached", "x"));
const projectFull = explain(new TownError(409, "project_budget_used_up", "x"));
let ctx: TestCtx;
let cookie: string;
let staff: StaffResult;
const q = async <T>(sql: string, p: unknown[] = []): Promise<T[]> => (await ctx.ownerDb.query(sql, p)).rows as T[];
const tick = (now = new Date()) => autopilotTick(ctx.db, STOP, 1.1, now);
interface T { id: string; status: string; status_note: string; assignees: string[]; inputs: { secondTry?: { why: string; letGo?: boolean } } }
const get = async (id: string) => (await q<T>("SELECT * FROM tasks WHERE id = $1", [id]))[0]!;
const detail = async (id: string) => (await ctx.app.inject({ method: "GET", url: `/api/tasks/${id}`, headers: { cookie } })).json();
const alerts = async () => ((await ctx.app.inject({ method: "GET", url: "/api/alerts", headers: { cookie } })).json() as Array<{ title: string }>).map((a) => a.title);

async function stuck(title: string, o: { by?: string; note?: string; dept?: string; project?: string; hours?: number; inputs?: object } = {}): Promise<string> {
  return (await q<{ id: string }>(
    `INSERT INTO tasks (title, requested_by, department_id, project_id, status, status_note, inputs, updated_at)
     VALUES ($1, $2, $3, $4, 'blocked', $5, $6, now() - $7 * interval '1 hour') RETURNING id`,
    [title, o.by ?? TOWN, o.dept ?? staff.departmentId, o.project ?? null, o.note ?? "The Researcher could not finish: The model call failed: timeout", JSON.stringify(o.inputs ?? {}), o.hours ?? 5]))[0]!.id;
}
const project = async (name: string) => (await q<{ id: string }>(
  "INSERT INTO projects (department_id, name, status, created_by, approved_at) VALUES ($1, $2, 'active', 'owner', now()) RETURNING id", [staff.departmentId, name]))[0]!.id;
const fails = (id: string, note = "The Researcher could not finish: again") => q("UPDATE tasks SET status = 'blocked', status_note = $2, updated_at = now() - interval '5 hours' WHERE id = $1", [id, note]);

beforeAll(async () => {
  ctx = await setup(STOP);
  cookie = await login(ctx.app);
  staff = await setupResearchDepartment(ctx.ownerDb);
});
afterAll(async () => ctx.close());
beforeEach(async () => {
  await q("UPDATE townhall_settings SET idle_work = false, autopilot = true");
  await q("UPDATE tasks SET status = 'archived', updated_at = now() - interval '40 days', created_at = now() - interval '40 days'");
  await q("UPDATE projects SET status = 'archived'");
  await q("UPDATE townhall_meetings SET status = 'cancelled'");
  await q("UPDATE budgets SET spent_actual = 0, committed = 0");
});

describe("why a task stopped", () => {
  it("knows the agents' own words", () => {
    expect(reasonOf(`The Engineer could not finish: ${allowance}`)).toBe("allowance");
    expect(reasonOf(`The Engineer could not finish: ${projectFull}`)).toBe("project budget");
    expect(reasonOf("The Researcher could not finish: No search results: is SearXNG running?")).toBe("setup");
    expect(reasonOf("The Producer could not finish: Video and Media is switched off (MEDIA=off), so the Producer cannot render.")).toBe("setup");
    expect(reasonOf("The Engineer could not finish: the code change was too long for one answer and was cut off.")).toBe("failed");
    expect(reasonOf("")).toBe("failed");
  });
});

describe("a second try", () => {
  it("starts by itself, with a fresh allowance, and the agent is told why the first one stopped", async () => {
    const id = await stuck("Compare feeders");
    await q("INSERT INTO cost_entries (kind, provider, amount, currency, source, task_id, occurred_at) VALUES ('actual', 'anthropic', 0.8, 'USD', 'test', $1, now() - interval '6 hours')", [id]);
    expect((await tick()).secondTries).toEqual(["Compare feeders"]);
    const t = await get(id);
    expect(t).toMatchObject({ status: "assigned", assignees: [staff.agents.researcher.id] });
    expect(t.inputs.secondTry!.why).toContain("timeout");
    expect(await taskAllowance(ctx.db, id, { maxCalls: 10, maxUsd: 0.75 })).toMatchObject({ usd: 0, over: false });
    const asked = (await ctx.app.inject({ method: "GET", url: `/agent/tasks/${id}`, headers: { authorization: `Bearer ${staff.agents.researcher.token}` } })).json();
    expect(asked.purpose).toMatch(/second and last try.*timeout/s);
  });

  it("goes back to the agent that had the task, so its saved step still counts", async () => {
    const other = (await q<{ id: string }>("INSERT INTO agents (display_name, role, department_id, status, created_by) VALUES ('Second researcher', 'specialist', $1, 'active', 'test') RETURNING id", [staff.departmentId]))[0]!.id;
    const id = await stuck("Compare grips");
    await q("UPDATE tasks SET assignees = $2 WHERE id = $1", [id, [other]]);
    await tick();
    expect((await get(id)).assignees).toEqual([other]);
    await q("UPDATE agents SET status = 'retired' WHERE id = $1", [other]);
  });

  it("is one at a time, project work first, and leaves alone what stopped only just now", async () => {
    const p = await project("Shop");
    await stuck("Plain improvement");
    await stuck("Fresh one", { hours: 0 });
    const first = await stuck("Shop research", { project: p });
    expect((await tick()).secondTries).toEqual(["Shop research"]);
    expect((await tick()).secondTries).toEqual([]);
    await q("UPDATE tasks SET status = 'archived' WHERE id = $1", [first]);
    expect((await tick()).secondTries).toEqual(["Plain improvement"]);
  });

  it("isn't held up by one that joe put back on the list without handing it out", async () => {
    const parked = await stuck("Parked by joe", { inputs: { secondTry: { at: "2026-12-01", why: "timeout" } } });
    await q("UPDATE tasks SET status = 'ready' WHERE id = $1", [parked]);
    await stuck("Compare cups");
    expect((await tick()).secondTries).toEqual(["Compare cups"]);
  });

  it("waits while the budget, a stop or the owner's own work says so", async () => {
    const id = await stuck("Compare pens");
    await q("UPDATE budgets SET spent_actual = limit_amount WHERE scope_type = 'provider'");
    await tick();
    expect((await get(id)).status).toBe("blocked");
    await q("UPDATE budgets SET spent_actual = 0");
    await q("INSERT INTO kill_switches (scope_type, scope_id, active, set_by, reason) VALUES ('department', $1, true, 'owner', 'x')", [staff.departmentId]);
    await tick();
    expect((await get(id)).status).toBe("blocked");
    await q("DELETE FROM kill_switches");
    await q("UPDATE townhall_settings SET autopilot = false");
    await tick();
    expect((await get(id)).status).toBe("blocked");
  });
});

describe("after the second try", () => {
  it("sets the Town's own work aside with the reason, and the department goes on", async () => {
    const id = await stuck("Compare lamps", { inputs: { secondTry: { at: "2026-12-01", why: "timeout" } } });
    expect((await tick()).setAside).toEqual(["Compare lamps"]);
    const t = await get(id);
    expect(t).toMatchObject({ status: "cancelled" });
    expect(t.status_note).toContain("Set aside");
    expect(await alerts()).toEqual([]);
    // joe can still have it done.
    const back = await ctx.app.inject({ method: "POST", url: `/api/tasks/${id}/transition`, payload: { to: "ready" }, headers: { cookie } });
    expect(back.statusCode).toBe(200);
  });

  it("does not pay again for the Town's own work that used up its allowance with nothing saved", async () => {
    const id = await stuck("Big improvement", { note: `The Engineer could not finish: ${allowance}` });
    const paid = await stuck("Big project step", { note: `The Engineer could not finish: ${allowance}`, project: await project("Bigger") });
    const r = await tick();
    expect(r.setAside).toEqual(["Big improvement"]);
    expect((await get(id)).status).toBe("cancelled");
    expect((await get(paid)).status).toBe("assigned");
  });

  it("goes on with work that was handed in and sent back, instead of throwing it away", async () => {
    const id = await stuck("Half-good change", { note: `The Engineer could not finish: ${allowance}` });
    await q("INSERT INTO task_reports (task_id, version, author_id, body_md) VALUES ($1, 1, $2, '# Change')", [id, staff.agents.engineer.id]);
    const r = await tick();
    expect(r.setAside).toEqual([]);
    expect(r.secondTries).toEqual(["Half-good change"]);
  });

  it("counts a Townhall proposal joe agreed to as the Town's own work, and sets it aside when it is a week old", async () => {
    // The eleven tasks of 20 Dec 2026: all proposed by the Town, approved by joe with a click.
    const follow = async (id: string, kind = "implement") => {
      const m = (await q<{ id: string }>("INSERT INTO townhall_meetings (title, called_by, status, period_start) VALUES ('Old one', 'owner', 'closed', now()) RETURNING id"))[0]!.id;
      await q("INSERT INTO townhall_proposals (meeting_id, proposed_by, department_id, kind, title, decision, follow_up_task_id) VALUES ($1, $2, $3, $4, 'Old proposal', 'approved', $5)", [m, staff.agents.chief.id, staff.departmentId, kind, id]);
      return id;
    };
    const costly = await follow(await stuck("Costly follow-up", { by: "owner:1", note: `The Engineer could not finish: ${allowance}` }));
    const old = await follow(await stuck("Old follow-up", { by: "owner:1", hours: 24 * 8 }));
    const recent = await follow(await stuck("Recent follow-up", { by: "owner:1" }));
    const chosen = await follow(await stuck("What joe chose", { by: "owner:1", hours: 24 * 8 }), "decide");
    const asked = await stuck("What joe asked himself", { by: "owner:1", hours: 24 * 8 });
    const earning = await stuck("Old project step", { hours: 24 * 8, project: await project("Shop 9") });
    const r = await tick();
    expect(r.setAside.sort()).toEqual(["Costly follow-up", "Old follow-up"]);
    expect((await get(costly)).status).toBe("cancelled");
    expect((await get(old)).status_note).toContain("more than a week");
    expect(r.secondTries).toEqual(["Old project step"]);
    expect((await get(earning)).status).toBe("assigned");
    for (const id of [recent, chosen, asked]) expect((await get(id)).status).toBe("blocked");
  });

  it("leaves joe's own task for him, but it no longer holds up the department", async () => {
    const id = await stuck("What joe asked", { by: "owner:1", inputs: { secondTry: { at: "2026-12-01", why: "timeout" } } });
    await q("UPDATE townhall_settings SET idle_work = true");
    const r = await tick();
    expect((await get(id)).status).toBe("blocked");
    expect(r.idleTasks).toContain("Research and Strategy");
    expect(await alerts()).toContain("Blocked: What joe asked");
    expect((await detail(id)).stuck).toMatchObject({ next: "owner" });
  });

  it("a blocked task leaves the rest of its department free for other work", async () => {
    await stuck("Compare spoons", { hours: 0 });
    await q("UPDATE townhall_settings SET idle_work = true");
    expect((await tick()).idleTasks).toContain("Research and Strategy");
  });

  it("but no new improvement task while the last one is the one that is stuck", async () => {
    await stuck("Improve reports", { hours: 0, inputs: { improve: { measure: "x" } } });
    await q("UPDATE townhall_settings SET idle_work = true");
    expect((await tick()).idleTasks).not.toContain("Research and Strategy");
  });

  it("goes to a free Engineer while the other one works", async () => {
    const id = await stuck("Change a page", { dept: staff.engineeringId });
    const [one, two] = [staff.agents.engineer.id, staff.agents.engineer2!.id];
    const busy = (who: string) => q("INSERT INTO tasks (title, requested_by, department_id, status, assignees) VALUES ('Under way', 'owner', $1, 'in_progress', $2)", [staff.engineeringId, [who]]);
    await busy(one);
    expect((await tick()).secondTries).toEqual(["Change a page"]);
    expect((await get(id)).assignees).toEqual([two]);
    await fails(id);
    await q("UPDATE tasks SET inputs = '{}' WHERE id = $1", [id]);
    await busy(two);
    expect((await tick()).secondTries).toEqual([]);
  });

  it("keeps work that needs a fix on this PC, and tells joe", async () => {
    const id = await stuck("Compare mugs", { note: "The Researcher could not finish: No search results: is SearXNG running?" });
    await tick();
    expect((await get(id)).status).toBe("assigned");
    await fails(id, "The Researcher could not finish: No search results: is SearXNG running?");
    await tick();
    expect((await get(id)).status).toBe("blocked");
    expect(await alerts()).toContain("Blocked: Compare mugs");
  });

  it("goes on with a project's work once its new month's budget is there", async () => {
    const id = await stuck("Shop step", { note: `The Researcher could not finish: ${projectFull}`, project: await project("Shop 2"), hours: 0 });
    await tick();
    expect((await get(id)).status).toBe("blocked");
    expect((await detail(id)).stuck).toMatchObject({ next: "new month" });
    await q("UPDATE tasks SET updated_at = now() - interval '35 days' WHERE id = $1", [id]);
    await tick();
    expect(await get(id)).toMatchObject({ status: "assigned" });
    expect((await get(id)).inputs.secondTry).toBeUndefined();
  });
});

describe("what joe sees", () => {
  it("rings no bell for what the Town still tries, and the task says so", async () => {
    const id = await stuck("Compare bags");
    expect(await alerts()).toEqual([]);
    expect((await detail(id)).stuck).toMatchObject({ next: "town" });
    await q("UPDATE townhall_settings SET autopilot = false");
    expect(await alerts()).toEqual(["Blocked: Compare bags"]);
    expect((await detail(id)).stuck).toMatchObject({ next: "owner" });
  });

  it("the next project step is told what didn't work", async () => {
    const p = await project("Shop 3");
    await stuck("Ask fifty shops", { project: p, inputs: { secondTry: { at: "2026-12-01", why: "timeout" } } });
    expect((await tick()).setAside).toEqual(["Ask fifty shops"]);
    await q("UPDATE tasks SET updated_at = now() - interval '4 days' WHERE project_id = $1", [p]);
    expect((await tick()).projectSteps).toEqual(["Shop 3"]);
    const step = (await q<{ purpose: string }>("SELECT purpose FROM tasks WHERE project_id = $1 AND status = 'assigned'", [p]))[0]!;
    expect(step.purpose).toContain("Tried and set aside");
    expect(step.purpose).toContain("Ask fifty shops");
  });

  it("the Townhall hears what was set aside and why", async () => {
    await stuck("Compare hats", { inputs: { secondTry: { at: "2026-12-01", why: "timeout" } } });
    await tick();
    // The tick may have called one already.
    await ctx.app.inject({ method: "POST", url: "/api/townhall", payload: {}, headers: { cookie } });
    const items = await q<{ body_md: string }>("SELECT body_md FROM townhall_items WHERE kind = 'department_report' AND meeting_id = (SELECT id FROM townhall_meetings WHERE status = 'preparing')");
    expect(items.map((i) => i.body_md).join("\n")).toMatch(/Set aside.*\n- Compare hats: .*could not finish/);
  });
});
