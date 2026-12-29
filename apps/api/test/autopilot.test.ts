import { rmSync, writeFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { autopilotTick, budgetPace, waitReason } from "../src/autopilot.js";
import { setupResearchDepartment, type StaffResult } from "../src/setup-research.js";
import { lastAudit, login, setup, type TestCtx } from "./helpers.js";

/**
 * Townhall autopilot (joe, 14 Dec 2026): finished work goes to the Townhall,
 * which answers by itself and keeps work moving; only what really needs joe
 * waits for him. Gates are never passed by the autopilot.
 */
const STOP = `/tmp/rowjow-autopilot-stop-${process.pid}`;
let ctx: TestCtx;
let cookie: string;
let staff: StaffResult;
const tick = () => autopilotTick(ctx.db, STOP, 1.1, new Date("2026-12-14T12:00:00Z"));

async function approvedReport(title: string): Promise<string> {
  const t = (await ctx.ownerDb.query<{ id: string }>(
    `INSERT INTO tasks (title, requested_by, department_id, status, assignees, reviewer_outcome)
     VALUES ($1, 'owner', $2, 'approved', $3, '{"verdict":"accepted"}') RETURNING id`,
    [title, staff.departmentId, [staff.agents.researcher.id]],
  )).rows[0]!.id;
  await ctx.ownerDb.query("INSERT INTO task_reports (task_id, version, author_id, body_md) VALUES ($1, 1, $2, '# Report\n\nFindings.')", [t, staff.agents.researcher.id]);
  return t;
}

/** Stands in for the Chief of Staff and the Auditor (their model work is tested in phase6.test.ts). */
async function prepare(meetingId: string, proposals: { title: string; kind?: string; gates?: string[]; stance: "agree" | "dissent"; dept?: string }[]): Promise<void> {
  const item = (await ctx.ownerDb.query<{ id: string }>("SELECT id FROM townhall_items WHERE meeting_id = $1 AND kind = 'report' LIMIT 1", [meetingId])).rows[0]?.id ?? null;
  for (const p of proposals) {
    await ctx.ownerDb.query(
      `INSERT INTO townhall_proposals (meeting_id, item_id, proposed_by, department_id, kind, title, required_gates, auditor_stance)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [meetingId, item, staff.agents.chief.id, p.dept ?? staff.departmentId, p.kind ?? "implement", p.title, p.gates ?? [], p.stance],
    );
  }
  await ctx.ownerDb.query("UPDATE townhall_meetings SET status = 'open' WHERE id = $1", [meetingId]);
}

beforeAll(async () => {
  ctx = await setup(STOP);
  cookie = await login(ctx.app);
  staff = await setupResearchDepartment(ctx.ownerDb);
  // No idle work in the first tests, so only meeting behaviour is measured.
  await ctx.ownerDb.query("UPDATE townhall_settings SET idle_work = false");
});
afterAll(async () => ctx.close());
beforeEach(() => rmSync(STOP, { force: true }));

describe("Townhall autopilot", () => {
  it("does nothing while the emergency stop is on or the autopilot is off", async () => {
    await approvedReport("Compare backtesting tools");
    writeFileSync(STOP, "test");
    expect(await tick()).toMatchObject({ ran: false, reason: "emergency stop is on" });
    rmSync(STOP);
    await ctx.app.inject({ method: "POST", url: "/api/townhall-autopilot", payload: { autopilot: false }, headers: { cookie } });
    expect(await tick()).toMatchObject({ ran: false, reason: "autopilot is off" });
    expect((await ctx.ownerDb.query("SELECT 1 FROM townhall_meetings")).rowCount).toBe(0);
    await ctx.app.inject({ method: "POST", url: "/api/townhall-autopilot", payload: { autopilot: true }, headers: { cookie } });
  });

  it("calls a Townhall by itself when approved work is waiting", async () => {
    const r = await tick();
    expect(r.calledMeeting).toBeTruthy();
    const m = (await ctx.ownerDb.query("SELECT called_by, status FROM townhall_meetings WHERE id = $1", [r.calledMeeting])).rows[0];
    expect(m).toMatchObject({ called_by: "system:townhall-autopilot", status: "preparing" });
    // Nothing more happens while the Chief of Staff and the Auditor work.
    expect((await tick()).calledMeeting).toBeNull();
  });

  it("approves only ungated work the Auditor agreed with; everything else waits for joe", async () => {
    const meeting = (await ctx.ownerDb.query<{ id: string }>("SELECT id FROM townhall_meetings WHERE status = 'preparing'")).rows[0]!.id;
    const engineering = staff.engineeringId;
    await prepare(meeting, [
      { title: "Compare the two cheapest backtesting tools", stance: "agree" },
      { title: "Post the findings on X", gates: ["G2"], stance: "agree" },
      { title: "Buy a paid data feed", stance: "dissent" },
      { title: "Choose which exchange to test on", kind: "decide", stance: "agree" },
      { title: "Add a backtest command to the Town", stance: "agree", dept: engineering },
    ]);
    const r = await tick();
    expect(r.approved.sort()).toEqual(["Add a backtest command to the Town", "Compare the two cheapest backtesting tools"]);
    expect(r.leftForJoe.sort()).toEqual(["Buy a paid data feed", "Choose which exchange to test on", "Post the findings on X"]);
    expect(r.closedMeeting).toBe(meeting);
    expect(r.completed).toEqual(["Compare backtesting tools"]);

    // The approved follow-up went straight to the department's agent.
    const follow = (await ctx.ownerDb.query("SELECT status, assignees, requested_by FROM tasks WHERE title = 'Compare the two cheapest backtesting tools'")).rows[0];
    expect(follow).toMatchObject({ status: "assigned", assignees: [staff.agents.researcher.id], requested_by: "system:townhall-autopilot" });
    const decided = (await ctx.ownerDb.query("SELECT decided_by FROM townhall_proposals WHERE title = 'Compare the two cheapest backtesting tools'")).rows[0];
    expect(decided.decided_by).toBe("townhall");
    // Each waiting item says why.
    const why = Object.fromEntries((await ctx.ownerDb.query<{ title: string; waiting_reason: string }>(
      "SELECT title, waiting_reason FROM townhall_proposals WHERE decision = 'pending'")).rows.map((x) => [x.title, x.waiting_reason]));
    expect(why).toEqual({
      "Post the findings on X": "needs your approval (G2)",
      "Buy a paid data feed": "the Auditor disagreed",
      "Choose which exchange to test on": "a decision for you",
    });
    // The minutes say who decided what.
    const minutes = (await ctx.ownerDb.query<{ minutes_md: string }>("SELECT minutes_md FROM townhall_meetings WHERE id = $1", [meeting])).rows[0]!.minutes_md;
    expect(minutes).toContain("**approved** by the Townhall: Compare the two cheapest backtesting tools");
    expect(minutes).toContain("(waiting for joe: needs your approval (G2))");
    expect(await lastAudit(ctx.ownerDb)).toMatchObject({ action: "townhall.autopilot", actor_type: "system" });
  });

  it("lists what waits for joe, and joe can still decide it after the meeting closed", async () => {
    const list = (await ctx.app.inject({ method: "GET", url: "/api/townhall-waiting", headers: { cookie } })).json();
    expect(list.map((x: { title: string }) => x.title).sort()).toEqual(["Buy a paid data feed", "Choose which exchange to test on", "Post the findings on X"]);
    const gated = list.find((x: { title: string }) => x.title === "Post the findings on X");
    const res = await ctx.app.inject({ method: "POST", url: `/api/townhall/${gated.meeting_id}/proposals/${gated.id}/decide`, payload: { decision: "approved" }, headers: { cookie } });
    expect(res.statusCode).toBe(200);
    // Gated work stays proposed: starting it still asks joe per gate. Nothing is posted.
    const t = (await ctx.ownerDb.query("SELECT status, required_gates FROM tasks WHERE id = $1", [res.json().taskId])).rows[0];
    expect(t).toMatchObject({ status: "proposed", required_gates: ["G2"] });
    expect((await ctx.ownerDb.query("SELECT decided_by FROM townhall_proposals WHERE id = $1", [gated.id])).rows[0].decided_by).toBe("owner");
  });

  it("never re-decides a proposal joe must decide, on later ticks", async () => {
    const r = await tick();
    expect(r.approved).toEqual([]);
    expect((await ctx.ownerDb.query("SELECT 1 FROM townhall_proposals WHERE decision = 'pending'")).rowCount).toBe(2);
  });

  it("starts a new month before judging the pace, even if no agent has made a call yet", async () => {
    // Last month's budget was used up; nothing has called the gateway since the 1st.
    await ctx.ownerDb.query(
      `UPDATE budgets SET spent_actual = 15, committed = 0.4, period_start = (date_trunc('month', now()) - interval '1 month')::date
        WHERE scope_type = 'provider' AND scope_id = 'anthropic'`,
    );
    const pace = await budgetPace(ctx.db);
    expect(pace.spent).toBe(0);
    expect(pace.ok).toBe(true);
    const b = (await ctx.ownerDb.query<{ spent_actual: string; this_month: boolean }>(
      "SELECT spent_actual, period_start = date_trunc('month', now())::date AS this_month FROM budgets WHERE scope_type = 'provider' AND scope_id = 'anthropic'",
    )).rows[0]!;
    expect(Number(b.spent_actual)).toBe(0);
    expect(b.this_month).toBe(true);
  });

  it("spreads the model budget over the month and pauses new work when it runs ahead", async () => {
    const mid = new Date("2026-12-15T23:00:00Z");
    await ctx.ownerDb.query("UPDATE budgets SET spent_actual = 9 WHERE scope_type = 'provider' AND scope_id = 'anthropic'");
    const pace = await budgetPace(ctx.db, mid);
    expect(pace.ok).toBe(false);
    expect(pace.allowedByToday).toBeCloseTo(15 * (15 / 31) + 0.5, 1);
    expect(waitReason({ kind: "implement", required_gates: [], auditor_stance: "agree" }, { killed: false, roomToday: true, paceOk: false })).toBe("the month's model budget is ahead of pace");

    // Idle work is paused too.
    await ctx.ownerDb.query("UPDATE townhall_settings SET idle_work = true");
    // Clear the open work so departments are idle.
    await ctx.ownerDb.query("UPDATE tasks SET status = 'cancelled' WHERE status NOT IN ('completed','cancelled')");
    const r = await autopilotTick(ctx.db, STOP, 1.1, mid);
    expect(r.idleTasks).toEqual([]);
    await ctx.ownerDb.query("UPDATE budgets SET spent_actual = 0 WHERE scope_type = 'provider' AND scope_id = 'anthropic'");
  });

  it("spreads a topped-up budget over the days that are left", async () => {
    await ctx.ownerDb.query("UPDATE budgets SET reset_at = '2026-12-20T12:00:00Z' WHERE scope_type = 'provider' AND scope_id = 'anthropic'");
    // 11.5 days are left: one day later about a twelfth is free, not two thirds of the cap.
    const next = await budgetPace(ctx.db, new Date("2026-12-21T12:00:00Z"));
    expect(next.allowedByToday).toBeCloseTo(15 * (25 / (11.5 * 24)) + 0.5, 1);
    // A reset in an earlier month no longer counts.
    const jan = await budgetPace(ctx.db, new Date("2027-01-15T23:00:00Z"));
    expect(jan.allowedByToday).toBeCloseTo(15 * (15 / 31) + 0.5, 1);
    await ctx.ownerDb.query("UPDATE budgets SET reset_at = NULL WHERE scope_type = 'provider' AND scope_id = 'anthropic'");
  });

  it("ahead of pace, finished reports still get a Townhall (a few a day at most), while the hard cap has room", async () => {
    // joe, 20 Dec 2026: a top-up at noon, $3.10 spent within the hour, and six finished reports waited two days.
    const at = new Date("2026-12-28T13:00:00Z");
    await ctx.ownerDb.query("UPDATE townhall_meetings SET status = 'cancelled' WHERE status IN ('preparing','auditing','open')");
    await ctx.ownerDb.query("UPDATE budgets SET reset_at = '2026-12-28T12:00:00Z', spent_actual = 3.1 WHERE scope_type = 'provider' AND scope_id = 'anthropic'");
    await approvedReport("Check a cheap trailer test");
    expect((await budgetPace(ctx.db, at)).ok).toBe(false);
    const r = await autopilotTick(ctx.db, STOP, 1.1, at);
    expect(r.calledMeeting).toBeTruthy();
    expect(r.aheadOfPace).toBe(true);
    // New paid work still waits for the pace: no idle tasks.
    expect(r.idleTasks).toEqual([]);

    // Another report later that day gets its own Townhall, up to the daily loop guard.
    await ctx.ownerDb.query("UPDATE townhall_meetings SET status = 'closed', closed_at = $2, created_at = $2 WHERE id = $1", [r.calledMeeting, at.toISOString()]);
    await approvedReport("Compare two editing tools");
    const second = await autopilotTick(ctx.db, STOP, 1.1, new Date("2026-12-28T20:00:00Z"));
    expect(second.calledMeeting).toBeTruthy();
    await ctx.ownerDb.query("UPDATE townhall_meetings SET status = 'closed', closed_at = $2, created_at = $2 WHERE id = $1", [second.calledMeeting, at.toISOString()]);
    await ctx.ownerDb.query(
      "INSERT INTO townhall_meetings (title, called_by, status, period_start, created_at, closed_at) SELECT 'Earlier', $1, 'closed', now(), $2, $2 FROM generate_series(1, 2)",
      ["system:townhall-autopilot", at.toISOString()],
    );
    await approvedReport("A fifth report that day");
    expect((await autopilotTick(ctx.db, STOP, 1.1, new Date("2026-12-28T21:00:00Z"))).calledMeeting).toBeNull();
    // The next day it may run again, but never when the cap has no room left for it.
    await ctx.ownerDb.query("UPDATE budgets SET spent_actual = 14.5 WHERE scope_type = 'provider' AND scope_id = 'anthropic'");
    expect((await autopilotTick(ctx.db, STOP, 1.1, new Date("2026-12-29T09:00:00Z"))).calledMeeting).toBeNull();
    await ctx.ownerDb.query("UPDATE budgets SET spent_actual = 6 WHERE scope_type = 'provider' AND scope_id = 'anthropic'");
    await ctx.ownerDb.query("UPDATE townhall_settings SET idle_work = false");
    const next = await autopilotTick(ctx.db, STOP, 1.1, new Date("2026-12-29T09:00:00Z"));
    await ctx.ownerDb.query("UPDATE townhall_settings SET idle_work = true");
    expect(next.calledMeeting).toBeTruthy();
    // From the 29th the rest of the month's cap is open.
    expect(next.aheadOfPace).toBe(false);
    await ctx.ownerDb.query("UPDATE townhall_meetings SET status = 'cancelled' WHERE id = $1", [next.calledMeeting]);
    await ctx.ownerDb.query("UPDATE tasks SET status = 'completed' WHERE title IN ('Check a cheap trailer test', 'Compare two editing tools')");
    await ctx.ownerDb.query("UPDATE budgets SET spent_actual = 0, reset_at = NULL WHERE scope_type = 'provider' AND scope_id = 'anthropic'");
  });

  it("gives an idle department with an agent one improvement task, within the daily limit", async () => {
    await ctx.app.inject({ method: "POST", url: "/api/townhall-autopilot", payload: { maxAutoTasksPerDay: 3 }, headers: { cookie } });
    const r = await tick();
    // Two follow-ups were already created today, so only one idle task fits.
    expect(r.idleTasks).toHaveLength(1);
    const t = (await ctx.ownerDb.query("SELECT title, status, purpose FROM tasks WHERE title LIKE 'Improve %'")).rows[0];
    expect(t.status).toBe("assigned");
    expect(t.purpose).toContain("Do not spend money, publish, post, send messages or create accounts");
    expect((await tick()).idleTasks).toEqual([]);

    const status = (await ctx.app.inject({ method: "GET", url: "/api/townhall-autopilot", headers: { cookie } })).json();
    expect(status).toMatchObject({ autopilot: true, idleWork: true, maxAutoTasksPerDay: 3, autoTasksToday: 3 });
  });

  it("closes a Townhall joe called once he decided everything, and still discusses reports he archived", async () => {
    // joe, 20 Dec 2026: he called a Townhall, decided all of it, then archived the finished tasks; nothing moved after that.
    await ctx.ownerDb.query("UPDATE townhall_settings SET idle_work = false");
    await ctx.ownerDb.query("UPDATE townhall_meetings SET status = 'cancelled' WHERE status IN ('preparing','auditing','open')");
    await ctx.ownerDb.query("UPDATE tasks SET status = 'cancelled' WHERE status NOT IN ('completed','cancelled','archived')");
    await ctx.ownerDb.query("UPDATE tasks SET status = 'archived', updated_at = now() - interval '30 days' WHERE status = 'completed'");
    const mine = (await ctx.ownerDb.query<{ id: string }>(
      "INSERT INTO townhall_meetings (title, called_by, status, period_start) VALUES ('Townhall by joe', 'owner:x', 'open', now() - interval '1 day') RETURNING id",
    )).rows[0]!.id;
    await ctx.ownerDb.query(
      "INSERT INTO townhall_proposals (meeting_id, proposed_by, department_id, kind, title, decision, decided_by) VALUES ($1, $2, $3, 'implement', 'Already decided', 'approved', 'owner')",
      [mine, staff.agents.chief.id, staff.departmentId],
    );
    const archived = await approvedReport("Research the four open gaps");
    await ctx.ownerDb.query("UPDATE tasks SET status = 'archived' WHERE id = $1", [archived]);
    const old = await approvedReport("Archived long ago");
    await ctx.ownerDb.query("UPDATE tasks SET status = 'archived', updated_at = now() - interval '9 days' WHERE id = $1", [old]);

    const status = async () => (await ctx.app.inject({ method: "GET", url: "/api/townhall-autopilot", headers: { cookie } })).json().nextTownhall;
    expect(await status()).toMatchObject({ reportsWaiting: 1, why: expect.stringContaining("open with 0 proposals") });

    const r = await tick();
    expect(r.closedMeeting).toBe(mine);
    expect(r.calledMeeting).toBeTruthy();
    const items = (await ctx.ownerDb.query<{ source_task_id: string }>("SELECT source_task_id FROM townhall_items WHERE meeting_id = $1 AND kind = 'report'", [r.calledMeeting])).rows.map((x) => x.source_task_id);
    expect(items).toContain(archived);
    expect(items).not.toContain(old);
    expect(await status()).toMatchObject({ reportsWaiting: 0, why: expect.stringContaining("preparing") });

    // A meeting with something still undecided stays open for joe.
    await ctx.ownerDb.query("UPDATE townhall_meetings SET status = 'cancelled' WHERE id = $1", [r.calledMeeting]);
    await ctx.ownerDb.query("UPDATE townhall_meetings SET status = 'open' WHERE id = $1", [mine]);
    await ctx.ownerDb.query(
      "INSERT INTO townhall_proposals (meeting_id, proposed_by, department_id, kind, title) VALUES ($1, $2, $3, 'decide', 'Pick an exchange')",
      [mine, staff.agents.chief.id, staff.departmentId],
    );
    expect((await tick()).closedMeeting).toBeNull();
    expect(await status()).toMatchObject({ why: expect.stringContaining("1 proposal for you to decide") });
    await ctx.ownerDb.query("UPDATE townhall_meetings SET status = 'cancelled' WHERE id = $1", [mine]);
    expect((await status()).why).toContain("Starting a Townhall for 1 finished report");
  });

  it("starts follow-ups in a department with blocked tasks: they hold up nothing but their own project", async () => {
    await ctx.ownerDb.query("UPDATE townhall_meetings SET status = 'cancelled' WHERE status IN ('preparing','auditing','open')");
    await ctx.ownerDb.query("UPDATE tasks SET status = 'cancelled' WHERE status NOT IN ('completed','cancelled','archived')");
    await ctx.ownerDb.query("UPDATE tasks SET created_at = now() - interval '2 days' WHERE requested_by = 'system:townhall-autopilot'");
    await ctx.ownerDb.query("UPDATE budgets SET spent_actual = 0 WHERE scope_type = 'provider' AND scope_id = 'anthropic'");
    await ctx.ownerDb.query(
      `INSERT INTO tasks (title, requested_by, department_id, status) SELECT 'Stuck ' || g, 'owner', $1, 'blocked' FROM generate_series(1, 2) g`,
      [staff.engineeringId],
    );
    const meeting = (await ctx.ownerDb.query<{ id: string }>(
      "INSERT INTO townhall_meetings (title, called_by, status, period_start) VALUES ('Blocked check', 'system:townhall-autopilot', 'preparing', now()) RETURNING id",
    )).rows[0]!.id;
    await prepare(meeting, [
      { title: "Another change", stance: "agree", dept: staff.engineeringId },
      { title: "Read two more sources", stance: "agree" },
    ]);
    const r = await tick();
    expect(r.approved.sort()).toEqual(["Another change", "Read two more sources"]);
  });

  it("lets the rest of the month's cap be used in its last three days, and never more than the cap", async () => {
    await ctx.ownerDb.query("UPDATE budgets SET spent_actual = 0, committed = 0, reset_at = NULL WHERE scope_type = 'provider' AND scope_id = 'anthropic'");
    const share = async (at: string) => { const p = await budgetPace(ctx.db, new Date(at)); return p.allowedByToday / p.cap!; };
    const month = new Date().toISOString().slice(0, 7);
    const days = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() + 1, 0)).getUTCDate();
    expect(await share(`${month}-${days - 3}T20:00:00Z`)).toBeLessThan(1);
    expect(await share(`${month}-${days - 2}T00:00:00Z`)).toBe(1);
    expect(await share(`${month}-${days}T23:00:00Z`)).toBe(1);
    await ctx.ownerDb.query("UPDATE budgets SET spent_actual = limit_amount - 0.6 WHERE scope_type = 'provider' AND scope_id = 'anthropic'");
    expect((await budgetPace(ctx.db, new Date(`${month}-${days}T23:00:00Z`))).ok).toBe(false); // too little left to finish something new
    await ctx.ownerDb.query("UPDATE budgets SET spent_actual = 0 WHERE scope_type = 'provider' AND scope_id = 'anthropic'");
  });

  it("collects a few reports per Townhall while other work is still under way", async () => {
    // joe, 22 Dec 2026: no new budget until the Town spends less. Each meeting costs about the same, whatever its size.
    await ctx.ownerDb.query("UPDATE townhall_meetings SET status = 'cancelled' WHERE status IN ('preparing','auditing','open')");
    await ctx.ownerDb.query("UPDATE tasks SET status = 'cancelled' WHERE status NOT IN ('completed','cancelled','archived')");
    await ctx.ownerDb.query("UPDATE tasks SET status = 'archived', updated_at = now() - interval '30 days' WHERE status IN ('approved','completed','archived')");
    await ctx.ownerDb.query("UPDATE budgets SET spent_actual = 0 WHERE scope_type = 'provider' AND scope_id = 'anthropic'");
    const now = new Date();
    const at = () => autopilotTick(ctx.db, STOP, 1.1, now);
    const first = await approvedReport("First finding");
    const busy = (await ctx.ownerDb.query<{ id: string }>(
      "INSERT INTO tasks (title, requested_by, department_id, status) VALUES ('Still researching', 'owner', $1, 'in_progress') RETURNING id", [staff.departmentId],
    )).rows[0]!.id;
    const status = async () => (await ctx.app.inject({ method: "GET", url: "/api/townhall-autopilot", headers: { cookie } })).json().nextTownhall;
    expect((await at()).calledMeeting).toBeNull();
    expect((await status()).why).toContain("once 3 reports are in");

    // The third report starts it.
    await approvedReport("Second finding");
    expect((await at()).calledMeeting).toBeNull();
    await approvedReport("Third finding");
    const r = await at();
    expect(r.calledMeeting).toBeTruthy();
    await ctx.ownerDb.query("UPDATE townhall_meetings SET status = 'cancelled' WHERE id = $1", [r.calledMeeting]);

    // A single report goes on its own once nothing else is coming, or after waiting long enough.
    await ctx.ownerDb.query("UPDATE tasks SET status = 'archived', updated_at = now() - interval '30 days' WHERE status IN ('approved','completed')");
    await ctx.ownerDb.query("UPDATE tasks SET updated_at = now() - interval '7 hours' WHERE id = $1", [await approvedReport("Lonely finding")]);
    expect((await at()).calledMeeting).toBeTruthy();
    await ctx.ownerDb.query("UPDATE townhall_meetings SET status = 'cancelled' WHERE status IN ('preparing','auditing','open')");
    await approvedReport("Last finding");
    await ctx.ownerDb.query("UPDATE tasks SET status = 'cancelled' WHERE id = $1", [busy]);
    expect((await at()).calledMeeting).toBeTruthy();
    await ctx.ownerDb.query("UPDATE townhall_meetings SET status = 'cancelled' WHERE status IN ('preparing','auditing','open')");
    void first;
  });

  it("gives no new improvement task to a department whose last one was rejected", async () => {
    await ctx.ownerDb.query("UPDATE townhall_settings SET idle_work = true");
    await ctx.ownerDb.query("UPDATE tasks SET status = 'cancelled' WHERE status NOT IN ('completed','cancelled','archived','rejected')");
    await ctx.ownerDb.query("UPDATE tasks SET created_at = now() - interval '2 days' WHERE requested_by = 'system:townhall-autopilot'");
    await ctx.ownerDb.query(
      `INSERT INTO tasks (title, requested_by, department_id, status, inputs) VALUES ('Improve sources', 'system:townhall-autopilot', $1, 'rejected', '{"improve":{}}')`,
      [staff.departmentId],
    );
    await ctx.ownerDb.query("UPDATE tasks SET created_at = now() - interval '1 day' WHERE title = 'Improve sources'");
    const r = await autopilotTick(ctx.db, STOP, 1.1, new Date());
    const dept = (await ctx.ownerDb.query<{ name: string }>("SELECT name FROM departments WHERE id = $1", [staff.departmentId])).rows[0]!.name;
    expect(r.idleTasks).not.toContain(dept);
    await ctx.ownerDb.query("UPDATE townhall_settings SET idle_work = false");
    await ctx.ownerDb.query("UPDATE tasks SET status = 'cancelled' WHERE requested_by = 'system:townhall-autopilot' AND status NOT IN ('completed','cancelled','archived','rejected')");
  });

  it("only the owner can change or read the autopilot", async () => {
    expect((await ctx.app.inject({ method: "POST", url: "/api/townhall-autopilot", payload: { autopilot: false } })).statusCode).toBe(401);
    expect((await ctx.app.inject({ method: "GET", url: "/api/townhall-waiting" })).statusCode).toBe(401);
  });
});
