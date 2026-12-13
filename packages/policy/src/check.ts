import { CAPABILITIES, isCapability, type Capability, type GateId } from "./capabilities.js";
import { isRole, roleAllows, type Role } from "./roles.js";

/**
 * The single policy check. Every agent action passes through this before it
 * runs, in the backend. The UI never makes this decision.
 *
 * It is a pure function: the caller loads the facts from the database, and
 * records the result in the audit log whatever it is.
 */

export type ScopeType = "global" | "department" | "project" | "agent" | "provider" | "repo" | "domain";

export interface Scope {
  readonly type: ScopeType;
  readonly id: string;
}

export interface AgentFacts {
  readonly id: string;
  readonly status: "draft" | "active" | "paused" | "retired";
  readonly role: Role | string;
}

export interface GrantFacts {
  readonly capability: string;
  /** null scope means any scope inside the agent's department. */
  readonly scope: Scope | null;
  readonly expiresAt: Date | null;
  readonly revokedAt: Date | null;
}

export interface ApprovalFacts {
  readonly id: string;
  readonly capability: string;
  readonly agentId: string;
  readonly payloadHash: string;
  readonly status: "pending" | "approved" | "rejected" | "expired" | "revoked" | "consumed";
  readonly expiresAt: Date;
}

export interface BudgetFacts {
  readonly id: string;
  readonly limitAmount: number;
  readonly spentActual: number;
  readonly committed: number;
  readonly hardStop: boolean;
}

export interface ActionRequest {
  readonly capability: string;
  readonly scope: Scope;
  /** sha256 of the canonical action payload; binds an approval to this exact action. */
  readonly payloadHash: string;
  readonly costEstimate?: number;
}

export interface PolicyInput {
  readonly now: Date;
  /** True when the global emergency stop, or any kill switch covering this action, is set. */
  readonly stopped: boolean;
  readonly agent: AgentFacts | null;
  readonly grants: readonly GrantFacts[];
  /** Every budget on the chain agent -> project -> department -> provider -> global. */
  readonly budgets: readonly BudgetFacts[];
  readonly approval: ApprovalFacts | null;
  readonly request: ActionRequest;
}

export type DenyReason =
  | "emergency_stop"
  | "unknown_agent"
  | "agent_not_active"
  | "unknown_capability"
  | "blocked_in_v1"
  | "outside_role_ceiling"
  | "not_granted"
  | "budget_exhausted"
  | "approval_mismatch";

export type PolicyDecision =
  | { readonly outcome: "allow"; readonly capability: Capability; readonly approvalId?: string }
  | { readonly outcome: "deny"; readonly reason: DenyReason; readonly gate?: GateId }
  | { readonly outcome: "needs_approval"; readonly gate: GateId; readonly capability: Capability };

function scopeCovers(grant: Scope | null, wanted: Scope): boolean {
  if (grant === null) return true;
  if (grant.type === "global") return true;
  return grant.type === wanted.type && grant.id === wanted.id;
}

export function checkPolicy(input: PolicyInput): PolicyDecision {
  const { request, agent, now } = input;

  // 1. Emergency stop wins over everything, including approvals.
  if (input.stopped) return { outcome: "deny", reason: "emergency_stop" };

  // 2. Only an active agent can act.
  if (agent === null) return { outcome: "deny", reason: "unknown_agent" };
  if (agent.status !== "active") return { outcome: "deny", reason: "agent_not_active" };

  // 3. Unknown verbs are refused, never guessed.
  if (!isCapability(request.capability)) return { outcome: "deny", reason: "unknown_capability" };
  const cap: Capability = request.capability;
  const def = CAPABILITIES[cap];

  // 4. G6 trading and funds: blocked outright in v1.
  if ("blocked" in def && def.blocked) return { outcome: "deny", reason: "blocked_in_v1", gate: "G6" };

  // 5. Role ceiling, then an unexpired, unrevoked, in-scope grant.
  if (!isRole(agent.role) || !roleAllows(agent.role, cap)) {
    return { outcome: "deny", reason: "outside_role_ceiling" };
  }
  const granted = input.grants.some(
    (g) =>
      g.capability === cap &&
      g.revokedAt === null &&
      (g.expiresAt === null || g.expiresAt.getTime() > now.getTime()) &&
      scopeCovers(g.scope, request.scope),
  );
  if (!granted) return { outcome: "deny", reason: "not_granted" };

  // 6. Budgets: the tightest hard limit on the chain wins.
  if ("paid" in def && def.paid) {
    const cost = Math.max(0, request.costEstimate ?? 0);
    const over = input.budgets.some(
      (b) => b.hardStop && b.spentActual + b.committed + cost > b.limitAmount,
    );
    if (over) return { outcome: "deny", reason: "budget_exhausted" };
  }

  // 7. Gates: a valid, approved, unexpired approval bound to this exact payload.
  if ("gate" in def && def.gate) {
    const a = input.approval;
    if (a === null) return { outcome: "needs_approval", gate: def.gate, capability: cap };
    const valid =
      a.status === "approved" &&
      a.capability === cap &&
      a.agentId === agent.id &&
      a.payloadHash === request.payloadHash &&
      a.expiresAt.getTime() > now.getTime();
    if (!valid) return { outcome: "deny", reason: "approval_mismatch", gate: def.gate };
    return { outcome: "allow", capability: cap, approvalId: a.id };
  }

  return { outcome: "allow", capability: cap };
}
