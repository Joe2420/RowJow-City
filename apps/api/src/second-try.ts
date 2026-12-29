import type pg from "pg";
import { recordAudit } from "./audit.js";
import type { Db } from "./db.js";
import { START_ROOM_USD } from "./routes/gateway.js";
import { startTask } from "./routes/townhall.js";
import { transitionTask } from "./routes/tasks.js";

/**
 * Work that got stuck. A blocked task used to wait for joe, and two of them stopped all automatic work
 * of a department. Now the Town tries each one once more by itself, one at a time and only when the
 * day's share of the budget has room. When that fails too, the Town's own work is set aside (joe can
 * still have it done), and joe's own task is left for him without holding up the rest.
 */

/** Let a hiccup pass, and joe have a look, before trying again. */
const REST_HOURS = 1;

/** The Town's own improvement ideas go stale: what still matters is proposed again by the next Townhall. */
const STALE_DAYS = 7;

export type Reason = "allowance" | "project budget" | "setup" | "failed";

/** Why a task stopped, from the agents' own words (explain() in the worker, and the errors of each agent). */
export function reasonOf(note: string): Reason {
  if (/used up its own allowance/.test(note)) return "allowance";
  if (/this project's own budget has no room/.test(note)) return "project budget";
  if (/switched off \(|sandbox is off|SearXNG|Docker|voice service|not set up on this PC/.test(note)) return "setup";
  return "failed";
}

export interface Stuck {
  id: string; title: string; status_note: string; at: string;
  department_id: string; assignees: string[]; tried: boolean;
  /** Asked or chosen by joe himself. Agreeing to work a Townhall proposed doesn't make it his. */
  owners: boolean;
  /** Work toward income: a running project, or the video channel. */
  earns: boolean;
  /** Something is left of the first try: a saved step, or work handed in with the Auditor's notes on it. A second try goes on from there. */
  saved: boolean;
  this_month: boolean;
  /** Blocked for STALE_DAYS or longer. */
  stale: boolean;
}

/** What happens to a stuck task next. */
export type Next =
  | "second try"
  /** Its project has no money left this month. */
  | "new month"
  | "set aside"
  /** Only joe can solve it. */
  | "owner";

export function nextFor(t: Pick<Stuck, "status_note" | "tried" | "owners" | "earns" | "saved" | "this_month" | "stale">): Next {
  const why = reasonOf(t.status_note);
  if (why === "project budget") return t.this_month ? "new month" : "second try";
  if (t.tried) return t.owners || why === "setup" ? "owner" : "set aside";
  // The whole allowance went into work of the Town's own making and nothing is left of it: the same again would cost the same again.
  if (why === "allowance" && !t.owners && !t.earns && !t.saved) return "set aside";
  if (t.stale && why !== "setup" && !t.owners && !t.earns) return "set aside";
  return "second try";
}

/** A blocked task that still holds up the next step of its own project, or the next improvement task after it ("t" is the tasks table). Nothing else waits for it. joe's own task doesn't after its second try. */
export const HOLDS_SQL = "(t.status = 'blocked' AND NOT COALESCE((t.inputs->'secondTry'->>'letGo')::boolean, false))";

export async function stuckTasks(q: Db | pg.PoolClient, opts: { id?: string; now?: Date } = {}): Promise<Stuck[]> {
  return (await q.query<Stuck>(
    `SELECT t.id, t.title, t.status_note, t.updated_at::text AS at, t.department_id, t.assignees,
            COALESCE(t.inputs ? 'secondTry', false) AS tried, t.requested_by LIKE 'owner%' AND NOT EXISTS (SELECT 1 FROM townhall_proposals w WHERE w.follow_up_task_id = t.id AND w.kind = 'implement') AS owners,
            (p.status IS NOT DISTINCT FROM 'active' OR d.name = 'Video and Media') AS earns,
            (EXISTS (SELECT 1 FROM task_saved_steps s WHERE s.task_id = t.id) OR EXISTS (SELECT 1 FROM task_reports r WHERE r.task_id = t.id)) AS saved,
            t.updated_at >= date_trunc('month', $2::timestamptz AT TIME ZONE 'utc') AT TIME ZONE 'utc' AS this_month,
            t.updated_at <= $2::timestamptz - make_interval(days => ${STALE_DAYS}) AS stale
       FROM tasks t JOIN departments d ON d.id = t.department_id LEFT JOIN projects p ON p.id = t.project_id
      WHERE t.status = 'blocked' AND ($1::uuid IS NULL OR t.id = $1)
      ORDER BY t.updated_at DESC`, [opts.id ?? null, (opts.now ?? new Date()).toISOString()])).rows;
}

/** For the console: what happens to this stuck task, in plain words. */
export async function stuckView(q: Db | pg.PoolClient, id: string): Promise<{ next: "town" | "new month" | "owner"; text: string } | null> {
  const t = (await stuckTasks(q, { id }))[0];
  if (!t) return null;
  const on = (await q.query<{ autopilot: boolean }>("SELECT autopilot FROM townhall_settings WHERE id")).rows[0]?.autopilot;
  if (!on) return { next: "owner", text: "The autopilot is off, so the Town doesn't try it again by itself." };
  switch (nextFor(t)) {
    case "second try": return { next: "town", text: "Nothing for you to do: the Town tries it once more by itself when the budget has room, one stuck task at a time." };
    case "set aside": return { next: "town", text: "Nothing for you to do: the Town sets it aside and goes on with other work." };
    case "new month": return { next: "new month", text: "It goes on by itself next month. To go on now, raise the project's budget and mark it ready." };
    case "owner": return { next: "owner", text: reasonOf(t.status_note) === "setup"
      ? "It needs a fix on this PC first. Then mark it ready."
      : "It failed twice. Change what you ask for or split it up, then mark it ready, or cancel it. Other work goes on meanwhile." };
  }
}

/** Added to what the agent is asked on a second try. Not part of saved-steps.ts's question, so the saved step still counts. */
export async function secondTryNote(q: Db | pg.PoolClient, taskId: string): Promise<string> {
  const why = (await q.query<{ why: string | null }>("SELECT inputs->'secondTry'->>'why' AS why FROM tasks WHERE id = $1", [taskId])).rows[0]?.why;
  return why ? `\n\nThis is the second and last try. The first one stopped with: "${why}". Avoid that. A smaller result that is finished is worth more than a complete one that isn't.` : "";
}

/** One round, part of the autopilot's tick and inside its transaction. */
export async function secondTries(tx: pg.PoolClient, stopFile: string, pace: { spent: number; allowedByToday: number; cap: number | null }, now: Date): Promise<{ secondTries: string[]; setAside: string[] }> {
  const out = { secondTries: [] as string[], setAside: [] as string[] };
  const system = { actorType: "system" as const, actorId: null };
  const rested = (await stuckTasks(tx, { now })).filter((t) => now.getTime() - new Date(t.at).getTime() >= REST_HOURS * 3_600_000);

  for (const t of rested) {
    const next = nextFor(t);
    if (next === "set aside") {
      const r = await transitionTask(tx, stopFile, t.id, "cancelled", { kind: "system" }, system, undefined, `Set aside${t.tried ? " after two tries" : t.stale ? " after more than a week" : ""}. ${t.status_note}`);
      if (r.ok) out.setAside.push(t.title);
    } else if (next === "owner" && reasonOf(t.status_note) !== "setup") {
      await tx.query("UPDATE tasks SET inputs = jsonb_set(inputs, '{secondTry,letGo}', 'true') WHERE id = $1", [t.id]);
    }
  }

  if (pace.cap !== null && pace.allowedByToday - pace.spent < START_ROOM_USD) return out;
  // One at a time in the whole Town: if they all fail again, that is noticed before the next one is paid for.
  // One that waits for joe's OK doesn't keep the others waiting.
  if ((await tx.query(
    `SELECT 1 FROM tasks t WHERE t.status IN ('assigned','in_progress') AND t.inputs ? 'secondTry'
        AND NOT EXISTS (SELECT 1 FROM approval_requests r WHERE r.task_id = t.id AND r.status = 'pending') LIMIT 1`)).rowCount) return out;
  const waiting = rested.filter((t) => nextFor(t) === "second try")
    .sort((a, b) => Number(b.earns) - Number(a.earns) || Number(b.owners) - Number(a.owners)); // newest first within each
  for (const t of waiting) {
    const free = await tx.query(
      `SELECT 1 FROM tasks t JOIN departments d ON d.id = t.department_id LEFT JOIN projects p ON p.id = t.project_id
        WHERE t.id = $1 AND d.status <> 'archived' AND (t.project_id IS NULL OR p.status = 'active')
          AND EXISTS (SELECT 1 FROM agents a WHERE a.department_id = d.id AND a.status = 'active' AND a.role = 'specialist'
                         AND NOT EXISTS (SELECT 1 FROM tasks o WHERE a.id = ANY(o.assignees) AND o.status IN ('assigned','in_progress')))
          AND NOT EXISTS (SELECT 1 FROM kill_switches k WHERE k.active AND ((k.scope_type = 'department' AND k.scope_id = d.id::text) OR (k.scope_type = 'project' AND k.scope_id = t.project_id::text)))`, [t.id]);
    if (!free.rowCount) continue;
    // Running out of the project's money was no failed try.
    const money = reasonOf(t.status_note) === "project budget";
    if (!money) await tx.query("UPDATE tasks SET inputs = inputs || $2::jsonb WHERE id = $1", [t.id, JSON.stringify({ secondTry: { at: now.toISOString(), why: t.status_note.slice(0, 300) } })]);
    await startTask(tx, stopFile, t.id, t.department_id, { kind: "townhall" }, t.assignees);
    // Also the moment the task's fresh allowance starts (taskAllowance).
    await recordAudit(tx, { ...system, action: "task.second_try", targetType: "task", targetId: t.id, args: { title: t.title, why: t.status_note }, outcome: "succeeded" });
    out.secondTries.push(t.title);
    break;
  }
  return out;
}
