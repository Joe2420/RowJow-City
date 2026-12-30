import { rmSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { recordAudit } from "../src/audit.js";
import { autopilotTick, LOOKAHEAD_DAYS } from "../src/autopilot.js";
import { callMeeting, closeMeeting } from "../src/routes/townhall.js";
import { computeScorecards, direction, improveFocus } from "../src/scorecard.js";
import { setupResearchDepartment, type StaffResult } from "../src/setup-research.js";
import { withTransaction } from "../src/db.js";
import { setup, type TestCtx } from "./helpers.js";

/**
 * The Townhall looks ahead (joe, 16 Dec 2026): scorecards from records,
 * "what worked, what didn't", earlier decisions checked against the number
 * they were meant to move, and improvement tasks aimed at the weakest number.
 * No model calls anywhere in this file.
 */
const STOP = `/tmp/rowjow-lookahead-stop-${process.pid}`;
let ctx: TestCtx;
let staff: StaffResult;

async function task(title: string, status: string, dept = staff.departmentId, notes?: string): Promise<string> {
  return (await ctx.ownerDb.query<{ id: string }>(
    "INSERT INTO tasks (title, requested_by, department_id, status, reviewer_outcome) VALUES ($1, 'owner', $2, $3, $4) RETURNING id",
    [title, dept, status, notes ? JSON.stringify({ verdict: "changes_requested", notes }) : status === "approved" || status === "completed" ? '{"verdict":"accepted"}' : null],
  )).rows[0]!.id;
}
const move = (taskId: string, from: string, to: string) =>
  recordAudit(ctx.ownerDb, { actorType: "system", action: "task.transition", targetType: "task", targetId: taskId, args: { from, to }, outcome: "succeeded" });

async function closedMeeting(daysAgo: number): Promise<string> {
  const at = new Date(Date.now() - daysAgo * 86_400_000);
  return (await ctx.ownerDb.query<{ id: string }>(
    "INSERT INTO townhall_meetings (title, status, period_start, period_end, called_by, created_at, closed_at) VALUES ('Earlier', 'closed', $1, $1, 'owner:test', $1, $1) RETURNING id", [at],
  )).rows[0]!.id;
}

beforeAll(async () => {
  ctx = await setup(STOP);
  staff = await setupResearchDepartment(ctx.ownerDb);
});
afterAll(async () => ctx.close());
beforeEach(async () => {
  rmSync(STOP, { force: true });
  await ctx.ownerDb.query("UPDATE townhall_meetings SET status = 'cancelled' WHERE status IN ('preparing','auditing','open')");
});

describe("Townhall look-ahead", () => {
  it("builds a scorecard per department from the audit log", async () => {
    const a = await task("Report A", "approved");
    const b = await task("Report B", "approved", staff.departmentId, "Two claims had no source.");
    await move(a, "review", "approved");
    await move(b, "review", "in_progress"); // sent back once
    await move(b, "review", "approved");
    await ctx.ownerDb.query("INSERT INTO cost_entries (task_id, provider, kind, amount, currency, source) VALUES ($1, 'anthropic', 'actual', 0.4, 'USD', 'test'), ($2, 'anthropic', 'actual', 0.6, 'USD', 'test')", [a, b]);
    const cards = await computeScorecards(ctx.db, new Date(Date.now() - 86_400_000), new Date(Date.now() + 1000));
    const r = cards.find((c) => c.departmentId === staff.departmentId)!;
    expect(r).toMatchObject({ finished: 2, sentBack: 1, rejected: 0, spendUsd: 1, costPerFinishedUsd: 0.5 });
    expect(r.sendBackRate).toBeCloseTo(1 / 3, 2);
    expect(direction("sentBack", 3, 1)).toBe("better");
    expect(direction("finished", 3, 1)).toBe("worse");
    expect(direction("finished", null, 1)).toBeNull();
  });

  it("opens the agenda with what worked, stores scorecards and checks earlier decisions", async () => {
    // An earlier Townhall approved two follow-ups: one should cut send-backs, one was never finished.
    const earlier = await closedMeeting(10);
    await ctx.ownerDb.query("INSERT INTO townhall_scorecards (meeting_id, department_id, metrics) VALUES ($1, $2, $3)",
      [earlier, staff.departmentId, JSON.stringify({ departmentId: staff.departmentId, name: "Research and Strategy", finished: 1, sentBack: 4, rejected: 0, cancelled: 0, blockedNow: 0, openNow: 0, spendUsd: 2, costPerFinishedUsd: 2, sendBackRate: 0.8 })]);
    const fixed = await task("Add a source checklist", "approved");
    const open = await task("Rewrite the research plan step", "in_progress");
    const gone = await task("Try a second search engine", "cancelled");
    for (const [title, t, measure] of [["Add a source checklist", fixed, "sentBack"], ["Rewrite the research plan step", open, null], ["Try a second search engine", gone, "finished"]] as const) {
      await ctx.ownerDb.query(
        `INSERT INTO townhall_proposals (meeting_id, proposed_by, department_id, kind, title, decision, decided_at, follow_up_task_id, measure, decided_by)
         VALUES ($1, $2, $3, 'implement', $4, 'approved', now() - interval '10 days', $5, $6, 'owner')`,
        [earlier, staff.agents.chief.id, staff.departmentId, title, t, measure],
      );
    }

    const id = await withTransaction(ctx.db, async (tx) => {
      const c = await callMeeting(tx, 1.1, { kind: "owner", id: "test" });
      if (!c.ok) throw new Error(c.reason);
      return c.id;
    });
    const items = (await ctx.ownerDb.query<{ kind: string; title: string; body_md: string }>("SELECT kind, title, body_md FROM townhall_items WHERE meeting_id = $1 ORDER BY position", [id])).rows;
    expect(items[0]).toMatchObject({ kind: "review", title: "What worked, what didn't" });
    const review = items[0]!.body_md;
    expect(review).toMatch(/results sent back 1 \(was 4 ▲ better\)/);
    expect(review).toMatch(/What worked:[\s\S]*Add a source checklist \(Research and Strategy\): Done\. results sent back: 4 before, 1 now, better/);
    expect(review).toMatch(/What didn't:[\s\S]*Try a second search engine[^\n]*Did not happen\. The follow-up task was cancelled/);
    expect(review).toMatch(/Still running: Rewrite the research plan step/);

    const checks = (await ctx.ownerDb.query<{ title: string; outcome: string }>(
      "SELECT p.title, c.outcome FROM townhall_decision_checks c JOIN townhall_proposals p ON p.id = c.proposal_id WHERE c.meeting_id = $1 ORDER BY p.title", [id],
    )).rows;
    expect(checks).toEqual([
      { title: "Add a source checklist", outcome: "worked" },
      { title: "Rewrite the research plan step", outcome: "too_early" },
      { title: "Try a second search engine", outcome: "failed" },
    ]);
    expect((await ctx.ownerDb.query("SELECT 1 FROM townhall_scorecards WHERE meeting_id = $1 AND department_id = $2", [id, staff.departmentId])).rowCount).toBe(1);

    // Evidence cannot be rewritten.
    await expect(ctx.ownerDb.query("UPDATE townhall_scorecards SET metrics = '{}'")).rejects.toThrow();
    await expect(ctx.ownerDb.query("DELETE FROM townhall_decision_checks")).rejects.toThrow();

    // Final checks are not repeated; the open one is checked again next time.
    await ctx.ownerDb.query("UPDATE townhall_meetings SET status = 'open' WHERE id = $1", [id]);
    await withTransaction(ctx.db, (tx) => closeMeeting(tx, id, { kind: "townhall" }));
    const minutes = (await ctx.ownerDb.query<{ minutes_md: string }>("SELECT minutes_md FROM townhall_meetings WHERE id = $1", [id])).rows[0]!.minutes_md;
    expect(minutes).toMatch(/## Earlier decisions checked/);
    const next = await withTransaction(ctx.db, async (tx) => {
      const c = await callMeeting(tx, 1.1, { kind: "owner", id: "test" });
      if (!c.ok) throw new Error(c.reason);
      return c.id;
    });
    const again = (await ctx.ownerDb.query<{ title: string }>(
      "SELECT p.title FROM townhall_decision_checks c JOIN townhall_proposals p ON p.id = c.proposal_id WHERE c.meeting_id = $1", [next],
    )).rows.map((r) => r.title);
    expect(again).toEqual(["Rewrite the research plan step"]);
  });

  it("aims a department's improvement task at its weakest number", async () => {
    const focus = await withTransaction(ctx.db, (tx) => improveFocus(tx, staff.departmentId, "Research and Strategy"));
    expect(focus.measure).toBe("sentBack");
    expect(focus.title).toBe("Improve Research and Strategy: fewer results sent back");
    expect(focus.purpose).toMatch(/Two claims had no source/);
    expect(focus.purpose).toMatch(/Do not spend money, publish/);

    // The whole notes, so the last point counts too; praise for accepted work is not a reason to send back.
    await task("Report C", "rejected", staff.departmentId, `${"Long reasons. ".repeat(200)}The last point.`);
    const praised = await task("Report D", "approved");
    await ctx.ownerDb.query(`UPDATE tasks SET reviewer_outcome = '{"verdict":"accepted","notes":"Well done."}' WHERE id = $1`, [praised]);
    const whole = await withTransaction(ctx.db, (tx) => improveFocus(tx, staff.departmentId, "Research and Strategy"));
    expect(whole.purpose).toContain("The last point.");
    expect(whole.purpose).not.toContain("Well done.");
    await ctx.ownerDb.query("UPDATE tasks SET status = 'archived', reviewer_outcome = NULL WHERE title IN ('Report C', 'Report D')");

    // A department with nothing finished gets a first-result task instead.
    const media = await withTransaction(ctx.db, (tx) => improveFocus(tx, staff.mediaId, "Video and Media"));
    expect(media).toMatchObject({ measure: "finished", title: "Improve Video and Media: deliver a first finished result" });
  });

  it("the autopilot calls a look-ahead Townhall once a week while work happens, and gives targeted improve tasks", async () => {
    await ctx.ownerDb.query("UPDATE townhall_meetings SET status = 'cancelled' WHERE status IN ('preparing','auditing','open')");
    await ctx.ownerDb.query("UPDATE townhall_meetings SET closed_at = now() - interval '1 day' WHERE status = 'closed'");
    // Nothing waiting and the last Townhall was yesterday: no meeting.
    await ctx.ownerDb.query("UPDATE tasks SET status = 'completed' WHERE status = 'approved'");
    await ctx.ownerDb.query("UPDATE townhall_settings SET idle_work = false");
    const quiet = await autopilotTick(ctx.db, STOP, 1.1);
    expect(quiet.calledMeeting).toBeNull();

    // A week later, with work done since: the Townhall meets to look back and ahead.
    await ctx.ownerDb.query(`UPDATE townhall_meetings SET closed_at = now() - interval '${LOOKAHEAD_DAYS + 1} days' WHERE status = 'closed'`);
    const due = await autopilotTick(ctx.db, STOP, 1.1);
    expect(due.calledMeeting).toBeTruthy();
    await ctx.ownerDb.query("UPDATE townhall_meetings SET status = 'cancelled' WHERE id = $1", [due.calledMeeting]);

    // Idle departments get a task aimed at their weakest number, not a generic one.
    await ctx.ownerDb.query("UPDATE tasks SET status = 'cancelled' WHERE status NOT IN ('approved','completed','rejected','cancelled','archived')");
    await ctx.ownerDb.query("UPDATE townhall_settings SET idle_work = true, max_auto_tasks_per_day = 10");
    const r = await autopilotTick(ctx.db, STOP, 1.1);
    expect(r.idleTasks).toContain("Research and Strategy");
    const t = (await ctx.ownerDb.query<{ title: string; inputs: { improve?: { measure: string } } }>(
      "SELECT title, inputs FROM tasks WHERE requested_by = 'system:townhall-autopilot' AND department_id = $1 ORDER BY created_at DESC LIMIT 1", [staff.departmentId],
    )).rows[0]!;
    expect(t.title).toBe("Improve Research and Strategy: fewer results sent back");
    expect(t.inputs.improve?.measure).toBe("sentBack");
  });
});
