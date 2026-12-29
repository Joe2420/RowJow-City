import type pg from "pg";
import { recordAudit } from "./audit.js";
import type { Db } from "./db.js";

/**
 * More than one agent for the same work (the Engineers). A task always has one of them: they never work on
 * the same task, and each task has its own copy of the code (engineering/workspace.ts). New work goes to the
 * one with the least on its plate, and one without work takes over what a colleague has not started yet.
 */
const OPEN = "('assigned', 'in_progress')";
const NOT_PAUSED = "NOT EXISTS (SELECT 1 FROM kill_switches k WHERE k.active AND k.scope_type = 'agent' AND k.scope_id = a.id::text)";
const LOAD = `(SELECT count(*) FROM tasks o WHERE o.status IN ${OPEN} AND a.id = ANY(o.assignees))`;

/** Who gets a department's next task: a preferred agent, else one that isn't paused with the least open work. */
export async function pickWorker(q: Db | pg.PoolClient, departmentId: string, prefer: string[] = []): Promise<string | null> {
  return (await q.query<{ id: string }>(
    `SELECT a.id FROM agents a WHERE a.department_id = $1 AND a.status = 'active' AND a.role = 'specialist'
      ORDER BY a.id = ANY($2::uuid[]) DESC, ${NOT_PAUSED} DESC, ${LOAD}, a.created_at, a.display_name LIMIT 1`, [departmentId, prefer])).rows[0]?.id ?? null;
}

/** A colleague without any work, when the task's own agent has something else to do; null = leave it where it is. */
async function freeColleague(tx: pg.PoolClient, taskId: string): Promise<string | null> {
  return (await tx.query<{ id: string }>(
    `SELECT a.id FROM tasks t JOIN agents a ON a.department_id = t.department_id
      WHERE t.id = $1 AND cardinality(t.assignees) = 1 AND NOT (a.id = ANY(t.assignees)) AND a.status = 'active' AND a.role = 'specialist'
        AND ${NOT_PAUSED} AND ${LOAD} = 0
        AND EXISTS (SELECT 1 FROM tasks o WHERE o.id <> t.id AND o.status IN ${OPEN} AND o.assignees && t.assignees)
      ORDER BY a.created_at, a.display_name LIMIT 1`, [taskId])).rows[0]?.id ?? null;
}

/** Gives a task that nobody works on this moment to a free colleague. The caller holds the task's row. */
export async function passOn(tx: pg.PoolClient, taskId: string): Promise<boolean> {
  const to = await freeColleague(tx, taskId);
  if (!to) return false;
  await tx.query("UPDATE tasks SET assignees = $2 WHERE id = $1", [taskId, [to]]);
  await recordAudit(tx, { actorType: "system", action: "task.pass_on", targetType: "task", targetId: taskId, args: { to }, outcome: "succeeded" });
  return true;
}

/** Part of the autopilot's tick: tasks not started yet move to an agent that has nothing to do. */
export async function shareWork(tx: pg.PoolClient): Promise<number> {
  const waiting = (await tx.query<{ id: string }>(
    `SELECT t.id FROM tasks t WHERE t.status = 'assigned'
        AND (SELECT count(*) FROM agents a WHERE a.department_id = t.department_id AND a.status = 'active' AND a.role = 'specialist') > 1
      ORDER BY t.priority, t.created_at FOR UPDATE OF t SKIP LOCKED`)).rows;
  let moved = 0;
  for (const t of waiting) if (await passOn(tx, t.id)) moved++;
  return moved;
}
