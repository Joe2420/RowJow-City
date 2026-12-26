import { createHash } from "node:crypto";
import type pg from "pg";
import type { Db } from "./db.js";
import { ownerNotes } from "./task-notes.js";
import { waitedResults } from "./waits.js";

/**
 * Where an agent is in its task. The PC goes off, the Town is stopped for a game, or the day's
 * share of the budget is spent and the wait ends with a restart: the next run goes on from the
 * last saved step, and what the task already paid for is not paid twice.
 *
 * A saved step only counts for the same agent and the same question. A new comment, a changed
 * task or a review with notes makes it a different question, so the agent starts over.
 */

/** Pages and prices go stale: after this a new run starts over. */
const MAX_AGE_DAYS = 30;
export const MAX_SAVED_BYTES = 1_000_000;

/** What the agent is asked, notes and review included. */
async function askedHash(q: Db | pg.PoolClient, taskId: string): Promise<string> {
  const t = (await q.query("SELECT title, purpose, acceptance_criteria, reviewer_outcome FROM tasks WHERE id = $1", [taskId])).rows[0];
  return createHash("sha256").update(JSON.stringify([t, await ownerNotes(q, taskId), await waitedResults(q, taskId)])).digest("hex");
}

export async function saveStep(q: Db | pg.PoolClient, taskId: string, agentId: string, step: string, state: unknown): Promise<void> {
  if (state === null) return dropStep(q, taskId);
  await q.query(
    `INSERT INTO task_saved_steps (task_id, agent_id, asked, step, state) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (task_id) DO UPDATE SET agent_id = EXCLUDED.agent_id, asked = EXCLUDED.asked, step = EXCLUDED.step, state = EXCLUDED.state, saved_at = clock_timestamp()`,
    // Postgres can't hold a zero character in JSON, and a web page may contain one.
    [taskId, agentId, await askedHash(q, taskId), step, JSON.stringify(state, (_k, v: unknown) => (typeof v === "string" ? v.replaceAll("\u0000", "") : v))],
  );
}

/** The step a new run would go on from, or null. Without an agent: for whoever has the task now. */
export async function savedStep(q: Db | pg.PoolClient, taskId: string, agentId?: string): Promise<{ step: string; state: unknown; savedAt: Date } | null> {
  const r = (await q.query<{ asked: string; step: string; state: unknown; saved_at: Date }>(
    `SELECT s.asked, s.step, s.state, s.saved_at FROM task_saved_steps s JOIN tasks t ON t.id = s.task_id
      WHERE s.task_id = $1 AND s.saved_at > now() - make_interval(days => ${MAX_AGE_DAYS})
        AND ($2::uuid IS NULL OR s.agent_id = $2) AND ($2::uuid IS NOT NULL OR s.agent_id = ANY(t.assignees))`, [taskId, agentId ?? null])).rows[0];
  if (!r || r.asked !== await askedHash(q, taskId)) return null;
  return { step: r.step, state: r.state, savedAt: r.saved_at };
}

export async function dropStep(q: Db | pg.PoolClient, taskId: string): Promise<void> {
  await q.query("DELETE FROM task_saved_steps WHERE task_id = $1", [taskId]);
}
