import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { autopilotTick } from "../src/autopilot.js";
import { withTransaction } from "../src/db.js";
import { startTask } from "../src/routes/townhall.js";
import { setupResearchDepartment, type StaffResult } from "../src/setup-research.js";
import { setup, type TestCtx } from "./helpers.js";

/** Two Engineers: they never share a task, and neither waits while the other has a queue (joe, 29 Dec 2026). */
const STOP = `/tmp/rowjow-engineers-stop-${process.pid}`;
let ctx: TestCtx;
let staff: StaffResult;
let one: string;
let two: string;
const q = async <T>(sql: string, p: unknown[] = []): Promise<T[]> => (await ctx.ownerDb.query(sql, p)).rows as T[];
let n = 0;
const task = async (status: string, who: string[]) => (await q<{ id: string }>(
  "INSERT INTO tasks (title, requested_by, department_id, status, assignees, created_at) VALUES ($1, 'system:test', $2, $3, $4, now() + $5 * interval '1 second') RETURNING id", [`Code ${++n}`, staff.engineeringId, status, who, n]))[0]!.id;
const start = async () => { const id = await task("proposed", []); return withTransaction(ctx.db, (tx) => startTask(tx, STOP, id, staff.engineeringId, { kind: "townhall" })); };
const whoHas = async (id: string) => (await q<{ assignees: string[] }>("SELECT assignees FROM tasks WHERE id = $1", [id]))[0]!.assignees;
const tick = () => autopilotTick(ctx.db, STOP, 1.1, new Date());

beforeAll(async () => {
  ctx = await setup(STOP);
  staff = await setupResearchDepartment(ctx.ownerDb);
  one = staff.agents.engineer.id;
  two = staff.agents.engineer2!.id;
});
afterAll(async () => ctx.close());
beforeEach(async () => {
  await q("UPDATE townhall_settings SET idle_work = false, autopilot = true");
  await q("UPDATE tasks SET status = 'archived'");
  await q("DELETE FROM kill_switches");
});

describe("two Engineers", () => {
  it("have the same rights, and the third is only hired when asked for", async () => {
    const rights = async (id: string) => (await q<{ c: string }>("SELECT capability || ':' || COALESCE(scope_type, '') AS c FROM permission_grants WHERE agent_id = $1 AND revoked_at IS NULL ORDER BY 1", [id])).map((r) => r.c);
    expect(await rights(two)).toEqual(await rights(one));
    expect(staff.agents.engineer3).toBeUndefined();
  });

  it("get new work in turn: the one with the least open work", async () => {
    expect([await start(), await start()].sort()).toEqual([one, two].sort());
    await task("in_progress", [one]);
    expect(await start()).toBe(two);
  });

  it("are not given work while they are paused", async () => {
    await q("INSERT INTO kill_switches (scope_type, scope_id, active, reason, set_by) VALUES ('agent', $1, true, 'test', 'test')", [two]);
    await task("in_progress", [one]);
    expect(await start()).toBe(one);
  });

  it("an idle one takes over what the other hasn't started, never what is under way", async () => {
    const busy = await task("in_progress", [one]);
    const waiting = await task("assigned", [one]);
    const later = await task("assigned", [one]);
    await tick();
    expect([await whoHas(busy), await whoHas(waiting), await whoHas(later)]).toEqual([[one], [two], [one]]);
    await tick();
    expect(await whoHas(later)).toEqual([one]);
  });

  it("work that is sent back goes to the one who is free", async () => {
    await task("in_progress", [one]);
    const back = await task("review", [one]);
    const r = await ctx.app.inject({ method: "POST", url: `/agent/tasks/${back}/transition`, headers: { authorization: `Bearer ${staff.agents.auditor.token}` }, payload: { to: "in_progress", reviewerOutcome: { verdict: "changes_requested", notes: "Fix it." } } });
    expect(r.statusCode).toBe(200);
    expect(await whoHas(back)).toEqual([two]);
    const again = await task("review", [two]);
    await ctx.app.inject({ method: "POST", url: `/agent/tasks/${again}/transition`, headers: { authorization: `Bearer ${staff.agents.auditor.token}` }, payload: { to: "in_progress", reviewerOutcome: { verdict: "changes_requested", notes: "Fix it." } } });
    expect(await whoHas(again)).toEqual([two]);
  });

  it("a paused one's work doesn't look open, so the Chief of Staff doesn't wait for it", async () => {
    await task("in_progress", [one]);
    const mine = async () => (await ctx.app.inject({ method: "GET", url: "/agent/tasks", headers: { authorization: `Bearer ${staff.agents.engineer.token}` } })).json() as unknown[];
    expect(await mine()).toHaveLength(1);
    await q("INSERT INTO kill_switches (scope_type, scope_id, active, reason, set_by) VALUES ('agent', $1, true, 'test', 'test')", [one]);
    expect(await mine()).toEqual([]);
  });
});
