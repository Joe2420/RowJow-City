import type pg from "pg";
import { recordAudit } from "./audit.js";
import { budgetPace } from "./autopilot.js";
import type { Db } from "./db.js";
import { withTransaction } from "./db.js";
import { transitionTask } from "./routes/tasks.js";
import { startTask } from "./routes/townhall.js";
import { readStop } from "./stop.js";
import { mustWait } from "./waits.js";

/**
 * Work that starts by itself because the owner said so before: tasks that come back every day, week or
 * month, and tasks that waited for another one. It is the owner's own order, so it also runs with the
 * Townhall autopilot switched off, but never during the emergency stop.
 *
 * A repeat never piles up: while its last task is open nothing new is made, and days that were missed
 * (the PC was off) become one run. Because it spends money without anyone looking, it follows the month's
 * budget pace, unlike a task the owner starts by hand.
 */

export const REPEAT = "repeat";
export const MAX_REPEATS = 20;
export type Every = "day" | "week" | "month";

const DAY = 86_400_000;
const ms = (d: string) => Date.parse(`${d}T00:00:00Z`);
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);

/** The first date of the series that is later than `today` (all as YYYY-MM-DD, UTC). */
export function nextAfter(first: string, every: Every, today: string): string {
  if (first > today) return first;
  if (every !== "month") {
    const step = every === "day" ? DAY : 7 * DAY;
    return iso(ms(first) + (Math.floor((ms(today) - ms(first)) / step) + 1) * step);
  }
  const f = new Date(ms(first));
  const t = new Date(ms(today));
  const month = (n: number) => {
    const last = new Date(Date.UTC(f.getUTCFullYear(), f.getUTCMonth() + n + 1, 0)).getUTCDate();
    return iso(Date.UTC(f.getUTCFullYear(), f.getUTCMonth() + n, Math.min(f.getUTCDate(), last)));
  };
  const n = (t.getUTCFullYear() - f.getUTCFullYear()) * 12 + t.getUTCMonth() - f.getUTCMonth();
  return month(n) > today ? month(n) : month(n + 1);
}

export interface Repeat {
  id: string; title: string; purpose: string; departmentId: string; projectId: string | null; project: string | null;
  every: Every; firstOn: string; nextOn: string; active: boolean; lastTaskId: string | null; runs: number;
  /** Why it hasn't started although its day has come, in plain words. */
  waits: string | null;
}

type Row = Omit<Repeat, "waits"> & { archived: boolean; projectStatus: string | null; killed: boolean; lastOpen: boolean };

const rows = async (q: Db | pg.PoolClient, only = "true", args: unknown[] = []) => (await q.query<Row>(
  `SELECT r.id, r.title, r.purpose, r.department_id AS "departmentId", r.project_id AS "projectId", p.name AS project, r.every,
          r.first_on::text AS "firstOn", r.next_on::text AS "nextOn", r.active, r.last_task_id AS "lastTaskId", r.runs,
          d.status = 'archived' AS archived, p.status AS "projectStatus",
          EXISTS (SELECT 1 FROM kill_switches k WHERE k.active AND ((k.scope_type = 'department' AND k.scope_id = r.department_id::text)
                   OR (k.scope_type = 'project' AND k.scope_id = r.project_id::text))) AS killed,
          COALESCE(l.status NOT IN ('approved','completed','rejected','cancelled','archived'), false) AS "lastOpen"
     FROM task_repeats r JOIN departments d ON d.id = r.department_id
     LEFT JOIN projects p ON p.id = r.project_id LEFT JOIN tasks l ON l.id = r.last_task_id
    WHERE r.removed_at IS NULL AND ${only} ORDER BY r.next_on, r.created_at, r.id`, args)).rows;

function reason(r: Row, paceOk: boolean): string | null {
  if (r.archived) return "the department is closed";
  if (r.projectId && r.projectStatus !== "active") return "its project isn't running";
  if (r.killed) return "a kill switch is on for its department or project";
  if (r.lastOpen) return "its last task isn't finished yet";
  if (!paceOk) return "the month's model budget is ahead of pace";
  return null;
}

export async function listRepeats(db: Db, now = new Date()): Promise<Repeat[]> {
  const all = await rows(db);
  if (!all.length) return [];
  const pace = await budgetPace(db, now);
  const today = iso(now.getTime());
  return all.map(({ archived, projectStatus, killed, lastOpen, ...r }) => ({
    ...r, waits: r.active && r.nextOn <= today ? reason({ ...r, archived, projectStatus, killed, lastOpen }, pace.ok) : null,
  }));
}

const dated = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

export async function scheduleTick(db: Db, stopFile: string, now = new Date()): Promise<{ started: string[]; released: string[] }> {
  const out = { started: [] as string[], released: [] as string[] };
  const stop = await readStop(db, stopFile);
  if (stop.globalStop || stop.stopFile) return out;
  const today = iso(now.getTime());
  await withTransaction(db, async (tx) => {
    // Only one tick at a time, even with two API processes.
    await tx.query("SELECT pg_advisory_xact_lock(hashtext('task-schedule'))");

    const waiting = (await tx.query<{ id: string; title: string }>("SELECT id, title FROM tasks WHERE status = 'ready' AND start_when_ready AND cardinality(assignees) > 0 ORDER BY priority, created_at")).rows;
    for (const t of waiting) {
      if (await mustWait(tx, t.id)) continue;
      // A kill switch would refuse it, once a minute; it simply stays ready until that is off.
      const held = await tx.query(
        `SELECT 1 FROM tasks t JOIN kill_switches k ON k.active AND ((k.scope_type = 'department' AND k.scope_id = t.department_id::text)
            OR (k.scope_type = 'project' AND k.scope_id = t.project_id::text) OR (k.scope_type = 'agent' AND k.scope_id = ANY(t.assignees::text[]))) WHERE t.id = $1 LIMIT 1`, [t.id]);
      if (held.rowCount) continue;
      const r = await transitionTask(tx, stopFile, t.id, "assigned", { kind: "system" }, { actorType: "system", actorId: null });
      if (r.ok) out.released.push(t.title);
    }

    const due = await rows(tx, "r.active AND r.next_on <= $1", [today]);
    if (!due.length) return;
    const pace = await budgetPace(tx, now);
    for (const r of due) {
      if (reason(r, pace.ok)) continue;
      const title = `${r.title} · ${dated.format(now)}`;
      const purpose = `${r.purpose ? `${r.purpose}\n\n` : ""}This task comes back every ${r.every}.${r.runs ? " Where there is a result from last time, say what changed since." : ""}`;
      const id = (await tx.query<{ id: string }>(
        "INSERT INTO tasks (title, purpose, requested_by, department_id, project_id, inputs) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id",
        [title, purpose, REPEAT, r.departmentId, r.projectId, JSON.stringify({ repeatId: r.id })])).rows[0]!.id;
      await recordAudit(tx, { actorType: "system", action: "task.create", targetType: "task", targetId: id, args: { title, repeatId: r.id, via: "repeating task" }, outcome: "succeeded" });
      await startTask(tx, stopFile, id, r.departmentId, { kind: "townhall" });
      await tx.query("UPDATE task_repeats SET last_task_id = $2, runs = runs + 1, next_on = $3 WHERE id = $1", [r.id, id, nextAfter(r.firstOn, r.every, today)]);
      out.started.push(title);
    }
  });
  return out;
}

export interface RepeatInput { title: string; purpose: string; departmentId: string; projectId: string | null; every: Every; firstOn: string }

async function misplaced(tx: pg.PoolClient, departmentId: string, projectId: string | null): Promise<string | null> {
  const d = (await tx.query<{ status: string }>("SELECT status FROM departments WHERE id = $1", [departmentId])).rows[0];
  if (!d) return "department_not_found";
  if (d.status === "archived") return "department_is_closed";
  if (projectId && !(await tx.query("SELECT 1 FROM projects WHERE id = $1 AND department_id = $2", [projectId, departmentId])).rowCount) return "project_belongs_to_another_department";
  return null;
}

export async function addRepeat(tx: pg.PoolClient, ownerId: string, b: RepeatInput): Promise<{ id: string } | { error: string }> {
  await tx.query("SELECT pg_advisory_xact_lock(hashtext('task-schedule'))");
  const wrong = await misplaced(tx, b.departmentId, b.projectId);
  if (wrong) return { error: wrong };
  const n = (await tx.query<{ n: number }>("SELECT count(*)::int AS n FROM task_repeats WHERE removed_at IS NULL")).rows[0]!.n;
  if (n >= MAX_REPEATS) return { error: "too_many_repeats" };
  const id = (await tx.query<{ id: string }>(
    "INSERT INTO task_repeats (title, purpose, department_id, project_id, every, first_on, next_on) VALUES ($1,$2,$3,$4,$5,$6,$6) RETURNING id",
    [b.title, b.purpose, b.departmentId, b.projectId, b.every, b.firstOn])).rows[0]!.id;
  await recordAudit(tx, { actorType: "owner", actorId: ownerId, action: "repeat.add", targetType: "repeat", targetId: id, args: { title: b.title, every: b.every, firstOn: b.firstOn }, outcome: "succeeded" });
  return { id };
}

export async function changeRepeat(tx: pg.PoolClient, ownerId: string, id: string, b: { title?: string; purpose?: string; every?: Every; active?: boolean }, now = new Date()): Promise<boolean> {
  const r = (await tx.query<{ every: Every; first_on: string; next_on: string; active: boolean }>(
    "SELECT every, first_on::text, next_on::text, active FROM task_repeats WHERE id = $1 AND removed_at IS NULL FOR UPDATE", [id])).rows[0];
  if (!r) return false;
  const every = b.every ?? r.every;
  const active = b.active ?? r.active;
  // Switched on again, or on another rhythm: go on from today, without making up for the days in between.
  const moved = every !== r.every || (active && !r.active);
  const next = moved ? nextAfter(r.first_on, every, iso(now.getTime() - DAY)) : r.next_on;
  await tx.query("UPDATE task_repeats SET title = COALESCE($2, title), purpose = COALESCE($3, purpose), every = $4, active = $5, next_on = $6 WHERE id = $1", [id, b.title ?? null, b.purpose ?? null, every, active, next]);
  await recordAudit(tx, { actorType: "owner", actorId: ownerId, action: active === r.active ? "repeat.edit" : active ? "repeat.resume" : "repeat.pause", targetType: "repeat", targetId: id, args: { ...b }, outcome: "succeeded" });
  return true;
}

export async function removeRepeat(tx: pg.PoolClient, ownerId: string, id: string): Promise<boolean> {
  const r = await tx.query<{ title: string }>("UPDATE task_repeats SET removed_at = now(), active = false WHERE id = $1 AND removed_at IS NULL RETURNING title", [id]);
  if (!r.rows[0]) return false;
  await recordAudit(tx, { actorType: "owner", actorId: ownerId, action: "repeat.remove", targetType: "repeat", targetId: id, args: { title: r.rows[0].title }, outcome: "succeeded" });
  return true;
}
