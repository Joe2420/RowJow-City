import type pg from "pg";
import { recordAudit } from "./audit.js";
import { rollMonthlyBudgets } from "./budgets.js";
import type { Db } from "./db.js";
import { withTransaction } from "./db.js";
import { transitionTask } from "./routes/tasks.js";
import { AUTOPILOT, callMeeting, closeMeeting, decideProposal, startTask } from "./routes/townhall.js";
import { improveFocus } from "./scorecard.js";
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
 *      reports get one Townhall a day even while spending is ahead of pace,
 *      if the hard cap still has room for it, so finished plans always turn
 *      into next steps (joe, 20 Dec 2026). Its follow-ups then wait in a
 *      queue and start by themselves once the pace and daily limit allow.
 *   6. A department with an agent and nothing to do gets one improvement
 *      task aimed at its weakest number (see scorecard.ts).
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

interface PendingRow { id: string; meeting_id: string; kind: string; required_gates: string[]; auditor_stance: string | null; department_id: string; title: string; waiting_reason: string }

/** Why a proposal must wait for joe, or null if the Townhall may approve it now. */
export function waitReason(p: Pick<PendingRow, "kind" | "required_gates" | "auditor_stance">, f: { killed: boolean; roomToday: boolean; paceOk: boolean }): string | null {
  if (p.kind !== "implement") return "a decision for you";
  if (p.required_gates.length) return `needs your approval (${p.required_gates.join(", ")})`;
  if (p.auditor_stance !== "agree") return p.auditor_stance === "dissent" ? "the Auditor disagreed" : "the Auditor gave no view";
  if (f.killed) return "the department's kill switch is on";
  if (!f.roomToday) return "the daily limit for automatic tasks is reached";
  if (!f.paceOk) return "the month's model budget is ahead of pace";
  return null;
}
const RETRYABLE = ["the daily limit for automatic tasks is reached", "the month's model budget is ahead of pace", "the department's kill switch is on"];

async function killed(tx: pg.PoolClient, departmentId: string): Promise<boolean> {
  const r = await tx.query("SELECT 1 FROM kill_switches WHERE active AND scope_type = 'department' AND scope_id = $1 LIMIT 1", [departmentId]);
  return !!r.rowCount;
}

/** Room kept under the hard cap for a Townhall called ahead of pace (the Chief of Staff's and the Auditor's calls, worst case). */
export const TOWNHALL_RESERVE_USD = 0.75;

/** A Townhall that looks back and ahead is called at least this often while work is happening. */
export const LOOKAHEAD_DAYS = 7;

export async function autopilotTick(db: Db, stopFile: string, usdPerEur: number, now = new Date()): Promise<TickResult> {
  const out: TickResult = { ran: false, approved: [], leftForJoe: [], completed: [], calledMeeting: null, aheadOfPace: false, closedMeeting: null, idleTasks: [], pace: null };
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
      `SELECT p.id, p.meeting_id, p.kind, p.required_gates, p.auditor_stance, p.department_id, p.title, p.waiting_reason
         FROM townhall_proposals p JOIN townhall_meetings m ON m.id = p.meeting_id
        WHERE p.decision = 'pending' AND m.called_by = $1
          AND (m.status = 'open' OR (m.status = 'closed' AND p.waiting_reason = ANY($2)))
        ORDER BY p.created_at`, [AUTOPILOT, RETRYABLE],
    )).rows;
    let today = await autoTasksToday(tx);
    for (const p of pending) {
      const reason = waitReason(p, { killed: await killed(tx, p.department_id), roomToday: today < settings.maxAutoTasksPerDay, paceOk: pace.ok });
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

    // 5. Approved work waiting and no meeting running: call one (it costs model calls, so only on pace).
    const live = await tx.query("SELECT 1 FROM townhall_meetings WHERE status IN ('preparing','auditing','open')");
    const waiting = await tx.query(
      `SELECT 1 FROM tasks t WHERE t.status IN ('approved','completed')
          AND EXISTS (SELECT 1 FROM task_reports r WHERE r.task_id = t.id)
          AND NOT EXISTS (SELECT 1 FROM townhall_items i JOIN townhall_meetings m ON m.id = i.meeting_id
                           WHERE i.source_task_id = t.id AND i.kind = 'report' AND m.status <> 'cancelled')
        LIMIT 1`,
    );
    const chief = await tx.query("SELECT 1 FROM agents WHERE status = 'active' AND role = 'chief_of_staff' LIMIT 1");
    const last = (await tx.query<{ at: Date }>("SELECT max(closed_at) AS at FROM townhall_meetings WHERE status = 'closed'")).rows[0]?.at ?? null;
    const due = (!last || now.getTime() - new Date(last).getTime() >= LOOKAHEAD_DAYS * 86_400_000)
      && !!(await tx.query(
        "SELECT 1 FROM audit_events WHERE action = 'task.transition' AND outcome = 'succeeded' AND ($1::timestamptz IS NULL OR occurred_at > $1) LIMIT 1", [last],
      )).rowCount;
    // Ahead of pace, finished reports still get one Townhall a day, if the hard cap has room for it.
    let ahead = false;
    if (!pace.ok && waiting.rowCount && (pace.cap === null || pace.cap - pace.spent >= TOWNHALL_RESERVE_USD)) {
      const today = await tx.query(
        "SELECT 1 FROM townhall_meetings WHERE called_by = $1 AND status <> 'cancelled' AND created_at >= date_trunc('day', $2::timestamptz) LIMIT 1",
        [AUTOPILOT, now.toISOString()],
      );
      ahead = !today.rowCount;
    }
    if (!live.rowCount && (waiting.rowCount || due) && (pace.ok || ahead) && chief.rowCount) {
      const c = await callMeeting(tx, usdPerEur, { kind: "townhall" });
      if (c.ok) { out.calledMeeting = c.id; out.aheadOfPace = !pace.ok; }
    }

    // 6. Idle departments: one small improvement or income task each, within the limits.
    if (settings.idleWork && pace.ok) {
      const idle = (await tx.query<{ id: string; name: string }>(
        `SELECT d.id, d.name FROM departments d
          WHERE d.status <> 'archived'
            AND EXISTS (SELECT 1 FROM agents a WHERE a.department_id = d.id AND a.status = 'active' AND a.role = 'specialist')
            AND NOT EXISTS (SELECT 1 FROM tasks t WHERE t.department_id = d.id
                             AND t.status IN ('proposed','awaiting_approval','ready','assigned','in_progress','blocked','review','approved'))
            AND NOT EXISTS (SELECT 1 FROM kill_switches k WHERE k.active AND k.scope_type = 'department' AND k.scope_id = d.id::text)
          ORDER BY d.name`,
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

    if (out.approved.length || out.completed.length || out.calledMeeting || out.closedMeeting || out.idleTasks.length) {
      await recordAudit(tx, {
        actorType: "system", action: "townhall.autopilot", targetType: "townhall", targetId: out.closedMeeting ?? out.calledMeeting, outcome: "succeeded",
        args: { approved: out.approved, leftForJoe: out.leftForJoe, completed: out.completed, calledMeeting: out.calledMeeting, aheadOfPace: out.aheadOfPace || undefined, closedMeeting: out.closedMeeting, idleTasks: out.idleTasks, pace },
      });
    }
  });
  return out;
}
