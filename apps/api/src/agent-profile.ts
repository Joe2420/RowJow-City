import { CAPABILITIES, GATES, isCapability, type CapabilityDef } from "@rowjow/policy";
import type pg from "pg";
import { recordAudit } from "./audit.js";
import { rollMonthlyBudgets } from "./budgets.js";
import type { Db, Queryable } from "./db.js";

/** One agent as the owner sees it: how its work goes, what it may do, and what it may spend. All from records; no model call. */
const WEEKS = 8;

export interface Right {
  capability: string; description: string;
  /** The approval gate in words, when each use needs the owner's yes. */
  gate: string | null;
  scope: string | null; scopeType: string | null; scopeId: string | null;
  /** The live grant; null when it was taken away or ran out. */
  grantId: string | null;
}

/** Every right the agent has or had, once each, the live ones first. */
async function rightsOf(db: Db, agentId: string): Promise<Right[]> {
  const rows = (await db.query<{ capability: string; scopeType: string | null; scopeId: string | null; scope: string | null; grantId: string | null }>(
    `SELECT DISTINCT ON (g.capability, g.scope_type, g.scope_id) g.capability, g.scope_type AS "scopeType", g.scope_id AS "scopeId",
            CASE g.scope_type WHEN 'department' THEN d.name WHEN 'project' THEN p.name WHEN 'global' THEN 'the whole Town' ELSE g.scope_id END AS scope,
            CASE WHEN g.revoked_at IS NULL AND (g.expires_at IS NULL OR g.expires_at > now()) THEN g.id END AS "grantId"
       FROM permission_grants g LEFT JOIN departments d ON g.scope_type = 'department' AND d.id::text = g.scope_id
            LEFT JOIN projects p ON g.scope_type = 'project' AND p.id::text = g.scope_id
      WHERE g.agent_id = $1
      ORDER BY g.capability, g.scope_type, g.scope_id, (g.revoked_at IS NULL AND (g.expires_at IS NULL OR g.expires_at > now())) DESC, g.created_at DESC`, [agentId])).rows;
  return rows.filter((r) => isCapability(r.capability)).map((r) => {
    const def: CapabilityDef = CAPABILITIES[r.capability as keyof typeof CAPABILITIES];
    return { ...r, description: def.description, gate: def.gate ? GATES[def.gate] : null };
  }).sort((a, b) => Number(!a.grantId) - Number(!b.grantId) || a.description.localeCompare(b.description));
}

export async function agentProfile(db: Db, agentId: string) {
  if (!(await db.query("SELECT 1 FROM agents WHERE id = $1", [agentId])).rowCount) return null;
  await rollMonthlyBudgets(db);
  // Moves of the tasks this agent wrote a report for. A task counts once, however often it went round.
  const moves = `moves AS (
      SELECT e.target_id, e.occurred_at AS at, e.args_summary->>'to' = 'approved' AS finished, e.args_summary->'review'->>'verdict' AS verdict
        FROM audit_events e
       WHERE e.target_type = 'task' AND e.action = 'task.transition' AND e.outcome = 'succeeded'
         AND e.target_id IN (SELECT task_id::text FROM task_reports WHERE author_id = $1))`;
  const results = (await db.query<{ finished: number; reviewed: number; back: number; costUsd: number; reviewsDone: number; reviewsBack: number }>(
    `WITH ${moves}, since AS (SELECT now() - interval '30 days' AS at)
     SELECT (SELECT count(DISTINCT m.target_id)::int FROM moves m, since s WHERE m.finished AND m.at > s.at) AS finished,
            (SELECT count(DISTINCT m.target_id)::int FROM moves m, since s WHERE m.verdict IS NOT NULL AND m.at > s.at) AS reviewed,
            (SELECT count(DISTINCT m.target_id)::int FROM moves m, since s WHERE m.verdict <> 'accepted' AND m.at > s.at) AS back,
            (SELECT COALESCE(sum(c.amount), 0)::float FROM cost_entries c, since s WHERE c.agent_id = $1 AND c.kind = 'actual' AND c.currency = 'USD' AND c.occurred_at > s.at) AS "costUsd",
            r.done AS "reviewsDone", r.back AS "reviewsBack"
       FROM (SELECT count(*)::int AS done, (count(*) FILTER (WHERE e.args_summary->'review'->>'verdict' <> 'accepted'))::int AS back
               FROM audit_events e, since s WHERE e.actor_type = 'agent' AND e.actor_id = $1::text AND e.action = 'task.transition' AND e.outcome = 'succeeded'
                AND e.args_summary->'review'->>'verdict' IS NOT NULL AND e.occurred_at > s.at) r`, [agentId])).rows[0]!;
  const weeks = (await db.query<{ week: string; finished: number; back: number; costUsd: number }>(
    `WITH ${moves}, w AS (SELECT generate_series(date_trunc('week', now()) - make_interval(weeks => $2 - 1), date_trunc('week', now()), interval '1 week') AS at)
     SELECT to_char(w.at, 'YYYY-MM-DD') AS week,
            (SELECT count(DISTINCT m.target_id)::int FROM moves m WHERE m.finished AND m.at >= w.at AND m.at < w.at + interval '1 week') AS finished,
            (SELECT count(DISTINCT m.target_id)::int FROM moves m WHERE m.verdict <> 'accepted' AND m.at >= w.at AND m.at < w.at + interval '1 week') AS back,
            (SELECT COALESCE(sum(c.amount), 0)::float FROM cost_entries c WHERE c.agent_id = $1 AND c.kind = 'actual' AND c.currency = 'USD' AND c.occurred_at >= w.at AND c.occurred_at < w.at + interval '1 week') AS "costUsd"
       FROM w ORDER BY w.at`, [agentId, WEEKS])).rows;
  const limit = (await db.query<{ usd: number; spentUsd: number }>(
    `SELECT limit_amount::float AS usd, spent_actual::float AS "spentUsd" FROM budgets
      WHERE scope_type = 'agent' AND scope_id = $1 AND period = 'monthly' AND currency = 'USD' AND status = 'active'`, [agentId])).rows[0] ?? null;
  const recent = (await db.query(
    `SELECT seq_no, occurred_at, actor_type, actor_id, action, target_type, target_id, args_summary, outcome FROM audit_events
      WHERE actor_type = 'agent' AND actor_id = $1 AND action <> 'task.progress' ORDER BY seq_no DESC LIMIT 15`, [agentId])).rows;
  return { results, weeks, rights: await rightsOf(db, agentId), limit, recent };
}

/**
 * The agent's own monthly limit in dollars, under the Town's limits, which stay
 * as they are; null takes it away. A new one counts what the agent has already
 * spent this month, or a limit set today would allow the whole amount again.
 */
export async function setAgentLimit(tx: pg.PoolClient, ownerId: string, agentId: string, usd: number | null): Promise<boolean> {
  if (!(await tx.query("SELECT 1 FROM agents WHERE id = $1 AND status <> 'retired' FOR UPDATE", [agentId])).rowCount) return false;
  await rollMonthlyBudgets(tx);
  if (usd === null) {
    await tx.query("UPDATE budgets SET status = 'closed', updated_at = now() WHERE scope_type = 'agent' AND scope_id = $1 AND period = 'monthly'", [agentId]);
  } else {
    await tx.query(
      `INSERT INTO budgets (scope_type, scope_id, period, currency, limit_amount, spent_actual)
       VALUES ('agent', $1, 'monthly', 'USD', $2, $3)
       ON CONFLICT (scope_type, scope_id, period) DO UPDATE SET currency = 'USD', limit_amount = EXCLUDED.limit_amount, spent_actual = EXCLUDED.spent_actual, status = 'active', updated_at = now()`,
      [agentId, usd, await spentThisMonth(tx, agentId)]);
  }
  await recordAudit(tx, { actorType: "owner", actorId: ownerId, action: "agent.limit", targetType: "agent", targetId: agentId, args: { usd }, outcome: "succeeded" });
  return true;
}

async function spentThisMonth(db: Queryable, agentId: string): Promise<number> {
  return (await db.query<{ usd: number }>(
    "SELECT COALESCE(sum(amount), 0)::float AS usd FROM cost_entries WHERE agent_id = $1 AND kind = 'actual' AND currency = 'USD' AND occurred_at >= date_trunc('month', now())", [agentId])).rows[0]!.usd;
}
