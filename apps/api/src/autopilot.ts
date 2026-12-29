import { ownerGatesAtStart } from "./start-gates.js";
import type pg from "pg";
import { recordAudit } from "./audit.js";
import { rollMonthlyBudgets } from "./budgets.js";
import type { Db } from "./db.js";
import { withTransaction } from "./db.js";
import { transitionTask } from "./routes/tasks.js";
import { AUTOPILOT, UNDISCUSSED_SQL, callMeeting, closeMeeting, decideProposal, startTask } from "./routes/townhall.js";
import { sameWork } from "./search.js";
import { nextIdea, startIdeaResearch } from "./ideas.js";
import { nextStepBrief, PROJECT_COLS, type ProjectRow } from "./projects.js";
import { improveFocus } from "./scorecard.js";
import { shareWork } from "./colleagues.js";
import { HOLDS_SQL, secondTries } from "./second-try.js";
import { readStop } from "./stop.js";

/**
 * The Townhall autopilot (joe, 14 Dec 2026): finished work goes to the
 * Townhall, which answers by itself and keeps the work moving. Only what
 * really needs joe waits for him.
 *
 * One tick:
 *   1. Nothing at all while the emergency stop is on or the autopilot is off.
 *   2. An open autopilot meeting (the Chief of Staff and the Auditor are
 *      done): approve what is safe, leave the rest for joe, close it.
 *   3. Proposals left for joe earlier are re-checked; ones that only waited
 *      for budget or the daily limit are approved once there is room.
 *   4. Approved work discussed at a closed meeting is marked completed.
 *   5. No live meeting and approved work waiting, or a week since the last
 *      Townhall with work done since: call a Townhall (it opens with what
 *      worked and what didn't, and checks earlier decisions). Finished
 *      reports get a Townhall even while spending is ahead of pace (up to
 *      AHEAD_OF_PACE_TOWNHALLS_PER_DAY), if the hard cap still has room, so
 *      finished plans always turn into next steps (joe, 20 Dec 2026). Its
 *      follow-ups wait in a queue and start once the pace and daily limit allow.
 *      Before that, one stuck task gets its second try, or is set aside (second-try.ts).
 *   6. New work, within the pace and the daily limit, most useful first:
 *      a. an approved project with nothing under way gets its next step, inside its own budget;
 *      b. if Research has nothing to do, the best idea the Auditor agreed with gets tested (ideas.ts);
 *      c. a department with an agent and nothing to do gets one improvement
 *         task aimed at its weakest number (see scorecard.ts).
 *
 * A follow-up that repeats a task of the last two weeks is turned down (search.ts).
 *
 * The Townhall itself may approve only: an "implement" proposal, with no
 * approval gate, that the Auditor agreed with, in a department with no kill
 * switch, within the daily limit and the budget pace. Gates G1 to G7 are never
 * passed here: gated work becomes a proposed task joe moves on himself, and
 * starting it still asks him per gate. Nothing is published, sent, spent or traded.
 */

export interface AutopilotSettings { autopilot: boolean; idleWork: boolean; maxAutoTasksPerDay: number }

export interface Pace {
  ok: boolean;
  /** Model spend this month (USD, actual plus held). */
  spent: number;
  /** What the month's cap allows by today, spread evenly, plus USD 0.50 slack. */
  allowedByToday: number;
  cap: number | null;
}

export interface TickResult {
  ran: boolean;
  reason?: string;
  approved: string[];
  leftForJoe: string[];
  completed: string[];
  calledMeeting: string | null;
  /** The Townhall was called although spending is ahead of pace, because finished reports were waiting. */
  aheadOfPace: boolean;
  closedMeeting: string | null;
  idleTasks: string[];
  /** Approved projects that got their next step. */
  projectSteps: string[];
  /** Stuck work that got its second try, and work that was set aside (second-try.ts). */
  secondTries: string[];
  setAside: string[];
  /** The Town's own idea that Research now tests. */
  ideaResearched: string | null;
  pace: Pace | null;
}

export async function loadSettings(db: Db | pg.PoolClient): Promise<AutopilotSettings> {
  const r = await db.query<{ autopilot: boolean; idle_work: boolean; max_auto_tasks_per_day: number }>(
    "SELECT autopilot, idle_work, max_auto_tasks_per_day FROM townhall_settings WHERE id",
  );
  const s = r.rows[0];
  return { autopilot: s?.autopilot ?? false, idleWork: s?.idle_work ?? false, maxAutoTasksPerDay: s?.max_auto_tasks_per_day ?? 0 };
}

/** Spreads the monthly model cap over the month, so agents that are always busy cannot spend it in the first week. */
export async function budgetPace(db: Db | pg.PoolClient, now = new Date()): Promise<Pace> {
  await rollMonthlyBudgets(db);
  const b = (await db.query<{ limit_amount: string; spent_actual: string; committed: string; reset_at: Date | null }>(
    "SELECT limit_amount, spent_actual, committed, reset_at FROM budgets WHERE scope_type = 'provider' AND scope_id = 'anthropic' AND status = 'active' LIMIT 1",
  )).rows[0];
  if (!b) return { ok: true, spent: 0, allowedByToday: 0, cap: null };
  const cap = Number(b.limit_amount);
  const spent = Number(b.spent_actual) + Number(b.committed);
  const monthStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);
  const monthEnd = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1);
  const days = (monthEnd - monthStart) / 86_400_000;
  let fraction = (now.getUTCDate() - 1 + (now.getUTCHours() + 1) / 24) / days;
  // After a top-up the fresh cap is spread over the days that are left, not over the whole month.
  const reset = b.reset_at?.getTime() ?? 0;
  if (reset >= monthStart && reset <= now.getTime()) fraction = (now.getTime() - reset + 3_600_000) / (monthEnd - reset);
  const allowedByToday = Math.min(cap, cap * fraction + 0.5);
  return { ok: spent < allowedByToday, spent: Math.round(spent * 100) / 100, allowedByToday: Math.round(allowedByToday * 100) / 100, cap };
}

async function autoTasksToday(tx: pg.PoolClient): Promise<number> {
  const r = await tx.query<{ n: string }>(
    "SELECT count(*) AS n FROM tasks WHERE requested_by = $1 AND created_at >= date_trunc('day', now())", [AUTOPILOT],
  );
  return Number(r.rows[0]!.n);
}

interface PendingRow { project_status: string | null; id: string; meeting_id: string; kind: string; required_gates: string[]; auditor_stance: string | null; department_id: string; title: string; waiting_reason: string }

/** Why a proposal must wait for joe, or null if the Townhall may approve it now. */
/** A department with this many tasks blocked gets no automatic follow-ups until those had their second try (second-try.ts). */
export const MAX_BLOCKED_FOR_AUTO = 2;

export function waitReason(p: Pick<PendingRow, "kind" | "required_gates" | "auditor_stance">, f: { killed: boolean; roomToday: boolean; paceOk: boolean; blocked?: number; project?: string | null }): string | null {
  if (p.kind !== "implement") return "a decision for you";
  if (p.required_gates.length) return `needs your approval (${p.required_gates.join(", ")})`;
  if (p.auditor_stance !== "agree") return p.auditor_stance === "dissent" ? "the Auditor disagreed" : "the Auditor gave no view";
  if (f.killed) return "the department's kill switch is on";
  if (f.project && f.project !== "active") return PROJECT_REASON;
  // Failed tries cost the most money (20 Dec 2026: 53% of the day's spend went to work that ended up blocked).
  if ((f.blocked ?? 0) >= MAX_BLOCKED_FOR_AUTO) return `the department has ${f.blocked} blocked tasks, which come first`;
  if (!f.roomToday) return "the daily limit for automatic tasks is reached";
  if (!f.paceOk) return "the month's model budget is ahead of pace";
  return null;
}
export const BLOCKED_REASON_LIKE = "the department has % blocked tasks%";
/** Work for a project the owner hasn't approved, or that is paused or stopped, never starts by itself. */
const PROJECT_REASON = "its project isn't running; approve or resume that first";
const RETRYABLE = [PROJECT_REASON, "the daily limit for automatic tasks is reached", "the month's model budget is ahead of pace", "the department's kill switch is on"];

async function killed(tx: pg.PoolClient, departmentId: string): Promise<boolean> {
  const r = await tx.query("SELECT 1 FROM kill_switches WHERE active AND scope_type = 'department' AND scope_id = $1 LIMIT 1", [departmentId]);
  return !!r.rowCount;
}

/** Room kept under the hard cap for a Townhall called ahead of pace (the Chief of Staff's and the Auditor's calls, worst case). */
export const TOWNHALL_RESERVE_USD = 0.75;
/**
 * Townhalls the autopilot may call in one day while spending is ahead of pace (joe, 20 Dec 2026: Townhalls
 * run whenever finished reports wait; only new tasks follow the pace). A meeting needs new finished reports,
 * so this only guards against a loop.
 */
export const AHEAD_OF_PACE_TOWNHALLS_PER_DAY = 4;

/** A Townhall that looks back and ahead is called at least this often while work is happening. */
export const LOOKAHEAD_DAYS = 7;

export interface Trigger {
  /** Call a Townhall now. */
  call: boolean;
  /** In plain words: what the next Townhall waits for (shown in the console). */
  why: string;
  /** Finished reports no Townhall has discussed yet. */
  reportsWaiting: number;
}

/**
 * What starts the next Townhall, and what it waits for right now. A Townhall is called when no other
 * is running, a Chief of Staff exists, and either finished reports are waiting or a week has passed
 * with work done. A Townhall is cheap and turns finished work into next steps, so it runs ahead of pace
 * too while the hard cap has room; only the new tasks it creates wait for the pace (joe, 20 Dec 2026).
 */
/**
 * Batching (joe, 22 Dec 2026: no new budget until the Town spends less). Each Townhall costs about $0.25
 * whatever its size, so reports are collected until there are a few, unless nothing else is coming
 * (no other work is under way) or the oldest one has waited long enough.
 */
export const TOWNHALL_MIN_REPORTS = 3;
export const TOWNHALL_MAX_WAIT_HOURS = 6;
const WORK_UNDER_WAY = "('ready','assigned','in_progress','review')";

export async function townhallTrigger(q: Db | pg.PoolClient, pace: Pace, now = new Date()): Promise<Trigger> {
  const live = (await q.query<{ status: string; called_by: string; pending: string }>(
    `SELECT m.status, m.called_by, (SELECT count(*) FROM townhall_proposals p WHERE p.meeting_id = m.id AND p.decision = 'pending') AS pending
       FROM townhall_meetings m WHERE m.status IN ('preparing','auditing','open') ORDER BY m.created_at LIMIT 1`,
  )).rows[0];
  const reportsWaiting = Number((await q.query<{ n: string }>(`SELECT count(*) AS n FROM tasks t WHERE ${UNDISCUSSED_SQL}`)).rows[0]!.n);
  const r = `${reportsWaiting} finished report${reportsWaiting === 1 ? "" : "s"}`;
  if (live) {
    const why = live.status === "open"
      ? `A Townhall is open with ${live.pending} proposal${live.pending === "1" ? "" : "s"} for you to decide; it closes by itself once they are decided.`
      : live.status === "preparing"
        ? "The Chief of Staff is preparing a Townhall. It starts once the other agents have finished the tasks they are on."
        : "The Auditor is reviewing the Chief of Staff's proposals.";
    return { call: false, why, reportsWaiting };
  }
  if (!(await q.query("SELECT 1 FROM agents WHERE status = 'active' AND role = 'chief_of_staff' LIMIT 1")).rowCount) {
    return { call: false, why: "There is no Chief of Staff to prepare a Townhall. Run pnpm agents:setup.", reportsWaiting };
  }
  const last = (await q.query<{ at: Date }>("SELECT max(closed_at) AS at FROM townhall_meetings WHERE status = 'closed'")).rows[0]?.at ?? null;
  const due = (!last || now.getTime() - new Date(last).getTime() >= LOOKAHEAD_DAYS * 86_400_000)
    && !!(await q.query(
      "SELECT 1 FROM audit_events WHERE action = 'task.transition' AND outcome = 'succeeded' AND ($1::timestamptz IS NULL OR occurred_at > $1) LIMIT 1", [last],
    )).rowCount;
  if (!reportsWaiting && !due) return { call: false, why: "No finished reports are waiting. The next Townhall starts within a minute of the Auditor accepting one.", reportsWaiting };
  // The look-back joins the work that is being done right now, instead of being paid for on its own an hour
  // earlier. At most a day: on the 1st, when everything starts at once, that saves a whole Townhall.
  if (!reportsWaiting) {
    const dueSince = Math.max(last ? new Date(last).getTime() + LOOKAHEAD_DAYS * 86_400_000 : 0, Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const busy = !!(await q.query(
      `SELECT 1 FROM tasks t WHERE t.status IN ('assigned','in_progress','review')
          AND NOT EXISTS (SELECT 1 FROM kill_switches k WHERE k.active AND k.scope_type = 'project' AND k.scope_id = t.project_id::text) LIMIT 1`)).rowCount;
    if (busy && now.getTime() - dueSince < 86_400_000) {
      return { call: false, why: "The weekly look-back is due. It waits, a day at most, for the work that is under way, so both share one Townhall.", reportsWaiting };
    }
  }
  if (reportsWaiting && reportsWaiting < TOWNHALL_MIN_REPORTS) {
    const oldest = (await q.query<{ at: Date | null }>(`SELECT min(t.updated_at) AS at FROM tasks t WHERE ${UNDISCUSSED_SQL}`)).rows[0]?.at ?? null;
    const waitedMs = oldest ? now.getTime() - new Date(oldest).getTime() : 0;
    const more = !!(await q.query(`SELECT 1 FROM tasks WHERE status IN ${WORK_UNDER_WAY} LIMIT 1`)).rowCount;
    if (more && waitedMs < TOWNHALL_MAX_WAIT_HOURS * 3_600_000) {
      const left = Math.max(1, Math.ceil((TOWNHALL_MAX_WAIT_HOURS * 3_600_000 - waitedMs) / 3_600_000));
      return { call: false, why: `${r} wait${reportsWaiting === 1 ? "s" : ""}. To save money, a Townhall starts once ${TOWNHALL_MIN_REPORTS} reports are in, when the other agents have finished their work, or in about ${left} h at the latest.`, reportsWaiting };
    }
  }
  const what = reportsWaiting ? r : "the weekly look-back";
  if (pace.ok) return { call: true, why: `Starting a Townhall for ${what}.`, reportsWaiting };
  if (!reportsWaiting) return { call: false, why: "The weekly look-back waits until spending is back on pace.", reportsWaiting };
  if (pace.cap !== null && pace.cap - pace.spent < TOWNHALL_RESERVE_USD) {
    return { call: false, why: `${r} wait, but less than $${TOWNHALL_RESERVE_USD.toFixed(2)} is left under the monthly cap.`, reportsWaiting };
  }
  const today = Number((await q.query<{ n: string }>(
    "SELECT count(*) AS n FROM townhall_meetings WHERE called_by = $1 AND status <> 'cancelled' AND created_at >= date_trunc('day', $2::timestamptz)",
    [AUTOPILOT, now.toISOString()],
  )).rows[0]!.n);
  if (today >= AHEAD_OF_PACE_TOWNHALLS_PER_DAY) {
    return { call: false, why: `${r} wait. Today's ${AHEAD_OF_PACE_TOWNHALLS_PER_DAY} Townhalls are used while spending is ahead of pace, so the next one starts after midnight UTC, or sooner once spending is back on pace.`, reportsWaiting };
  }
  return { call: true, why: `Starting a Townhall for ${r}. Spending is ahead of pace, so its new tasks start once the pace allows (or press Start now).`, reportsWaiting };
}

export async function autopilotTick(db: Db, stopFile: string, usdPerEur: number, now = new Date()): Promise<TickResult> {
  const out: TickResult = { ran: false, approved: [], leftForJoe: [], completed: [], calledMeeting: null, aheadOfPace: false, closedMeeting: null, idleTasks: [], projectSteps: [], secondTries: [], setAside: [], ideaResearched: null, pace: null };
  const stop = await readStop(db, stopFile);
  if (stop.globalStop || stop.stopFile) return { ...out, reason: "emergency stop is on" };
  const settings = await loadSettings(db);
  if (!settings.autopilot) return { ...out, reason: "autopilot is off" };
  out.ran = true;

  await withTransaction(db, async (tx) => {
    // Only one tick at a time, even with two API processes.
    await tx.query("SELECT 1 FROM townhall_settings WHERE id FOR UPDATE");
    const pace = await budgetPace(tx, now);
    out.pace = pace;

    // 2 and 3: decide what the Townhall may decide; leave the rest for joe.
    const pending = (await tx.query<PendingRow>(
      `SELECT p.id, p.meeting_id, p.kind, p.required_gates, p.auditor_stance, p.department_id, p.title, p.waiting_reason, pr.status AS project_status
         FROM townhall_proposals p JOIN townhall_meetings m ON m.id = p.meeting_id
         LEFT JOIN townhall_items i ON i.id = p.item_id LEFT JOIN tasks src ON src.id = i.source_task_id LEFT JOIN projects pr ON pr.id = src.project_id
        WHERE p.decision = 'pending' AND m.called_by = $1
          AND (m.status = 'open' OR (m.status = 'closed' AND (p.waiting_reason = ANY($2) OR p.waiting_reason LIKE $3)))
        ORDER BY p.created_at`, [AUTOPILOT, RETRYABLE, BLOCKED_REASON_LIKE],
    )).rows;
    let today = await autoTasksToday(tx);
    for (const p of pending) {
      if (p.project_status === "killed") {
        await decideProposal(tx, stopFile, p.meeting_id, p.id, "rejected", "Its project was stopped for good.", { kind: "townhall" });
        continue;
      }
      const twin = p.kind === "implement" ? await sameWork(tx, p.department_id, p.title) : null;
      if (twin) {
        await decideProposal(tx, stopFile, p.meeting_id, p.id, "rejected", twin, { kind: "townhall" });
        continue;
      }
      const gates = await ownerGatesAtStart(tx, p.department_id, p.required_gates);
      const blocked = Number((await tx.query<{ n: string }>(`SELECT count(*) AS n FROM tasks t WHERE department_id = $1 AND ${HOLDS_SQL}`, [p.department_id])).rows[0]!.n);
      const reason = waitReason({ ...p, required_gates: gates }, { killed: await killed(tx, p.department_id), roomToday: today < settings.maxAutoTasksPerDay, paceOk: pace.ok, blocked, project: p.project_status });
      if (reason) {
        if (reason !== p.waiting_reason) await tx.query("UPDATE townhall_proposals SET waiting_reason = $2 WHERE id = $1", [p.id, reason]);
        out.leftForJoe.push(p.title);
        continue;
      }
      const d = await decideProposal(tx, stopFile, p.meeting_id, p.id, "approved", "Approved by the Townhall: no gate needed and the Auditor agreed.", { kind: "townhall" });
      if (d.ok) { out.approved.push(p.title); today++; }
    }
    const open = (await tx.query<{ id: string }>("SELECT id FROM townhall_meetings WHERE status = 'open' AND called_by = $1", [AUTOPILOT])).rows[0];
    if (open) {
      const c = await closeMeeting(tx, open.id, { kind: "townhall" });
      if (c.ok) out.closedMeeting = open.id;
    }
    // A Townhall the owner called is closed once he has decided every proposal, so it never blocks the next one.
    const decided = (await tx.query<{ id: string }>(
      `SELECT m.id FROM townhall_meetings m WHERE m.status = 'open' AND m.called_by <> $1
          AND NOT EXISTS (SELECT 1 FROM townhall_proposals p WHERE p.meeting_id = m.id AND p.decision = 'pending')`, [AUTOPILOT],
    )).rows;
    for (const m of decided) {
      const c = await closeMeeting(tx, m.id, { kind: "townhall" });
      if (c.ok) out.closedMeeting ??= m.id;
    }

    // 4. Approved work that a closed Townhall has discussed is done.
    const discussed = (await tx.query<{ id: string; title: string }>(
      `SELECT DISTINCT t.id, t.title FROM tasks t
         JOIN townhall_items i ON i.source_task_id = t.id AND i.kind = 'report'
         JOIN townhall_meetings m ON m.id = i.meeting_id AND m.status = 'closed'
        WHERE t.status = 'approved'`,
    )).rows;
    for (const t of discussed) {
      const r = await transitionTask(tx, stopFile, t.id, "completed", { kind: "system" }, { actorType: "system", actorId: null });
      if (r.ok) out.completed.push(t.title);
    }

    await shareWork(tx);

    // Stuck work: it holds up its department and project, and a Townhall should hear what was set aside.
    Object.assign(out, await secondTries(tx, stopFile, pace, now));

    // 5. Finished work waiting and no meeting running: call one (it costs model calls, so it respects the pace; see townhallTrigger).
    const trigger = await townhallTrigger(tx, pace, now);
    if (trigger.call) {
      const c = await callMeeting(tx, usdPerEur, { kind: "townhall" });
      if (c.ok) { out.calledMeeting = c.id; out.aheadOfPace = !pace.ok; }
    }

    // 6a. Approved projects keep moving: one step at a time, never while something of theirs is open, blocked or waiting to be discussed.
    if (pace.ok) {
      const ready = (await tx.query<ProjectRow>(
        `SELECT ${PROJECT_COLS} FROM projects p
          WHERE p.status = 'active'
            AND EXISTS (SELECT 1 FROM agents a WHERE a.department_id = p.department_id AND a.status = 'active' AND a.role = 'specialist')
            AND NOT EXISTS (SELECT 1 FROM kill_switches k WHERE k.active AND ((k.scope_type = 'project' AND k.scope_id = p.id::text) OR (k.scope_type = 'department' AND k.scope_id = p.department_id::text)))
            AND NOT EXISTS (SELECT 1 FROM budgets b WHERE b.scope_type = 'project' AND b.scope_id = p.id::text AND b.spent_actual + b.committed >= b.limit_amount
                             AND b.period_start = date_trunc('month', $1::timestamptz)::date)
            AND NOT EXISTS (SELECT 1 FROM tasks t WHERE t.project_id = p.id
                             AND (t.status IN ('proposed','awaiting_approval','ready','assigned','in_progress','review','approved') OR ${HOLDS_SQL}
                                  OR (t.status IN ('rejected','cancelled') AND t.updated_at > $1::timestamptz - interval '3 days')))
            -- Follow-ups of its reports that still wait for a decision or for room come first.
            AND NOT EXISTS (SELECT 1 FROM townhall_proposals q JOIN townhall_meetings m ON m.id = q.meeting_id JOIN townhall_items i ON i.id = q.item_id
                              JOIN tasks t ON t.id = i.source_task_id
                             WHERE t.project_id = p.id AND q.decision = 'pending' AND m.status <> 'cancelled')
          ORDER BY p.approved_at`, [now.toISOString()],
      )).rows;
      for (const p of ready) {
        if (today >= settings.maxAutoTasksPerDay) break;
        const done = (await tx.query<{ title: string }>("SELECT title FROM tasks WHERE project_id = $1 AND status = 'completed' ORDER BY updated_at DESC LIMIT 8", [p.id])).rows.map((r) => r.title);
        const aside = (await tx.query<{ t: string }>("SELECT title || ': ' || left(status_note, 200) AS t FROM tasks WHERE project_id = $1 AND status = 'cancelled' AND status_note <> '' ORDER BY updated_at DESC LIMIT 4", [p.id])).rows.map((r) => r.t);
        const b = nextStepBrief(p, done, aside);
        const id = (await tx.query<{ id: string }>(
          "INSERT INTO tasks (title, purpose, acceptance_criteria, requested_by, department_id, project_id, inputs) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id",
          [b.title, b.purpose, b.acceptance, AUTOPILOT, p.department_id, p.id, JSON.stringify({ projectStep: { projectId: p.id } })],
        )).rows[0]!.id;
        await recordAudit(tx, { actorType: "system", action: "task.create", targetType: "task", targetId: id, args: { title: b.title, projectId: p.id, via: "townhall autopilot (project step)" }, outcome: "succeeded" });
        await startTask(tx, stopFile, id, p.department_id, { kind: "townhall" });
        out.projectSteps.push(p.name);
        today++;
      }
    }

    // 6b. Research has nothing to do: test the best idea instead of making up improvement work.
    if (settings.idleWork && pace.ok && today < settings.maxAutoTasksPerDay) {
      const free = await tx.query(
        `SELECT 1 FROM departments d WHERE d.name = 'Research and Strategy' AND d.status <> 'archived'
            AND EXISTS (SELECT 1 FROM agents a WHERE a.department_id = d.id AND a.status = 'active' AND a.role = 'specialist')
            AND NOT EXISTS (SELECT 1 FROM tasks t WHERE t.department_id = d.id AND (t.status IN ('ready','assigned','in_progress','review') OR ${HOLDS_SQL}))
            AND NOT EXISTS (SELECT 1 FROM kill_switches k WHERE k.active AND k.scope_type = 'department' AND k.scope_id = d.id::text)`,
      );
      const idea = free.rowCount ? await nextIdea(tx) : null;
      if (idea && (await startIdeaResearch(tx, stopFile, AUTOPILOT, idea, now.toISOString().slice(0, 10))).ok) {
        out.ideaResearched = idea.title;
        today++;
      }
    }

    // 6c. Idle departments: one small improvement or income task each, within the limits.
    if (settings.idleWork && pace.ok) {
      const idle = (await tx.query<{ id: string; name: string }>(
        `SELECT d.id, d.name FROM departments d
          WHERE d.status <> 'archived'
            AND EXISTS (SELECT 1 FROM agents a WHERE a.department_id = d.id AND a.status = 'active' AND a.role = 'specialist')
            AND NOT EXISTS (SELECT 1 FROM tasks t WHERE t.department_id = d.id
                             AND (t.status IN ('proposed','awaiting_approval','ready','assigned','in_progress','review','approved') OR ${HOLDS_SQL}))
            AND NOT EXISTS (SELECT 1 FROM kill_switches k WHERE k.active AND k.scope_type = 'department' AND k.scope_id = d.id::text)
            -- No new improvement task where the last one was rejected or cancelled in the last 3 days: it would likely go the same way.
            AND NOT EXISTS (SELECT 1 FROM tasks t WHERE t.id = (SELECT t2.id FROM tasks t2 WHERE t2.department_id = d.id AND t2.requested_by = $1
                                                                  AND t2.inputs ? 'improve' ORDER BY t2.created_at DESC LIMIT 1)
                             AND t.status IN ('rejected','cancelled') AND t.updated_at > $2::timestamptz - interval '3 days')
          ORDER BY d.name`, [AUTOPILOT, now.toISOString()],
      )).rows;
      for (const d of idle) {
        if (today >= settings.maxAutoTasksPerDay) break;
        const focus = await improveFocus(tx, d.id, d.name, now);
        const purpose = `${focus.purpose}\n\nCreated by the Townhall autopilot from this department's scorecard, to keep every department improving.`;
        const t = await tx.query<{ id: string }>(
          "INSERT INTO tasks (title, purpose, requested_by, department_id, inputs) VALUES ($1, $2, $3, $4, $5) RETURNING id",
          [focus.title.slice(0, 200), purpose, AUTOPILOT, d.id, JSON.stringify({ improve: { measure: focus.measure } })],
        );
        const id = t.rows[0]!.id;
        await recordAudit(tx, { actorType: "system", action: "task.create", targetType: "task", targetId: id, args: { title: focus.title, measure: focus.measure, via: "townhall autopilot (idle department)" }, outcome: "succeeded" });
        await startTask(tx, stopFile, id, d.id, { kind: "townhall" });
        out.idleTasks.push(d.name);
        today++;
      }
    }

    if (out.approved.length || out.completed.length || out.calledMeeting || out.closedMeeting || out.idleTasks.length || out.projectSteps.length || out.ideaResearched || out.secondTries.length || out.setAside.length) {
      await recordAudit(tx, {
        actorType: "system", action: "townhall.autopilot", targetType: "townhall", targetId: out.closedMeeting ?? out.calledMeeting, outcome: "succeeded",
        args: { approved: out.approved, leftForJoe: out.leftForJoe, completed: out.completed, calledMeeting: out.calledMeeting, aheadOfPace: out.aheadOfPace || undefined, closedMeeting: out.closedMeeting, idleTasks: out.idleTasks, projectSteps: out.projectSteps, secondTries: out.secondTries, setAside: out.setAside, ideaResearched: out.ideaResearched ?? undefined, pace },
      });
    }
  });
  return out;
}
