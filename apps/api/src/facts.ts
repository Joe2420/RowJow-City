import type { ActionRequest, BudgetFacts, GrantFacts, PolicyInput, ScopeType } from "@rowjow/policy";
import type { Queryable } from "./db.js";
import { stopFileExists } from "./stop.js";

interface AgentRow {
  id: string;
  status: "draft" | "active" | "paused" | "retired";
  role: string;
  department_id: string;
}

/**
 * Loads every fact the policy check needs, fresh from the database, at the
 * moment the action is attempted. Called inside the same transaction that
 * records the outcome.
 */
export async function loadPolicyInput(
  db: Queryable,
  agentId: string,
  request: ActionRequest & { approvalId?: string | null; projectId?: string | null; provider?: string | null },
  stopFile: string,
): Promise<{ input: PolicyInput; departmentId: string | null }> {
  const now = new Date();

  const agentRes = await db.query<AgentRow>("SELECT id, status, role, department_id FROM agents WHERE id = $1", [agentId]);
  const agent = agentRes.rows[0] ?? null;

  const stopRes = await db.query<{ global_stop: boolean }>("SELECT global_stop FROM system_control");
  const killRes = await db.query<{ n: string }>(
    `SELECT count(*) AS n FROM kill_switches WHERE active AND (
        (scope_type = 'agent' AND scope_id = $1::text)
     OR (scope_type = 'department' AND scope_id = $2::text)
     OR (scope_type = 'project' AND scope_id = $3::text)
     OR (scope_type = 'provider' AND scope_id = $4::text))`,
    [agentId, agent?.department_id ?? "", request.projectId ?? "", request.provider ?? ""],
  );
  const stopped = stopFileExists(stopFile) || stopRes.rows[0]!.global_stop || Number(killRes.rows[0]!.n) > 0;

  const grantRes = await db.query<{
    capability: string;
    scope_type: ScopeType | null;
    scope_id: string | null;
    expires_at: Date | null;
    revoked_at: Date | null;
  }>("SELECT capability, scope_type, scope_id, expires_at, revoked_at FROM permission_grants WHERE agent_id = $1", [agentId]);
  const grants: GrantFacts[] = grantRes.rows.map((g) => ({
    capability: g.capability,
    scope: g.scope_type && g.scope_id ? { type: g.scope_type, id: g.scope_id } : null,
    expiresAt: g.expires_at,
    revokedAt: g.revoked_at,
  }));

  // Budget chain: agent -> project -> department -> provider -> global. Tightest wins.
  const budgetRes = await db.query<{ id: string; limit_amount: string; spent_actual: string; committed: string; hard_stop: boolean }>(
    `SELECT id, limit_amount, spent_actual, committed, hard_stop FROM budgets
      WHERE status = 'active' AND (
            (scope_type = 'agent' AND scope_id = $1::text)
         OR (scope_type = 'project' AND scope_id = $2::text)
         OR (scope_type = 'department' AND scope_id = $3::text)
         OR (scope_type = 'provider' AND scope_id = $4::text)
         OR scope_type = 'global')`,
    [agentId, request.projectId ?? "", agent?.department_id ?? "", request.provider ?? ""],
  );
  const budgets: BudgetFacts[] = budgetRes.rows.map((b) => ({
    id: b.id,
    limitAmount: Number(b.limit_amount),
    spentActual: Number(b.spent_actual),
    committed: Number(b.committed),
    hardStop: b.hard_stop,
  }));

  let approval: PolicyInput["approval"] = null;
  if (request.approvalId) {
    const a = await db.query<{
      id: string; capability: string; requested_by_agent_id: string; action_payload_hash: string;
      status: "pending" | "approved" | "rejected" | "expired" | "revoked" | "consumed"; expires_at: Date;
    }>(
      `SELECT id, capability, requested_by_agent_id, action_payload_hash, status, expires_at
         FROM approval_requests WHERE id = $1 FOR UPDATE`,
      [request.approvalId],
    );
    const row = a.rows[0];
    if (row) {
      approval = {
        id: row.id,
        capability: row.capability,
        agentId: row.requested_by_agent_id,
        payloadHash: row.action_payload_hash,
        status: row.status,
        expiresAt: row.expires_at,
      };
    }
  }

  return {
    input: {
      now,
      stopped,
      agent: agent ? { id: agent.id, status: agent.status, role: agent.role } : null,
      grants,
      budgets,
      approval,
      request,
    },
    departmentId: agent?.department_id ?? null,
  };
}
