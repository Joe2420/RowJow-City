/**
 * Task state machine (brief section 5). Pure and shared by the API and,
 * later, the LangGraph runner. Every transition the API performs goes through
 * `checkTransition`; anything not listed here is refused.
 */

export const TASK_STATES = [
  "proposed", "awaiting_approval", "ready", "assigned", "in_progress", "blocked",
  "review", "approved", "rejected", "completed", "cancelled", "archived",
] as const;

export type TaskState = (typeof TASK_STATES)[number];

/** Who is asking: the owner, the system (approval flow), or an agent in a role on this task. */
export type TaskActor =
  | { kind: "owner" }
  | { kind: "system" }
  | { kind: "agent"; agentId: string; isLead: boolean; isAssignee: boolean; isAuditor: boolean };

type Who = "owner" | "system" | "lead" | "assignee" | "reviewer";

const T: Record<TaskState, Partial<Record<TaskState, readonly Who[]>>> = {
  // "system": the Townhall autopilot moves ungated follow-up and idle work on (joe, 14 Dec 2026). Gates still apply at start.
  proposed: { ready: ["owner", "system"], awaiting_approval: ["system"], cancelled: ["owner", "lead"] },
  awaiting_approval: { ready: ["system", "owner"], rejected: ["owner", "system"], cancelled: ["owner"] },
  ready: { assigned: ["owner", "lead", "system"], cancelled: ["owner", "lead"] },
  assigned: { in_progress: ["assignee"], blocked: ["assignee", "lead"], ready: ["owner", "lead"], cancelled: ["owner", "lead"] },
  in_progress: { blocked: ["assignee", "lead"], review: ["assignee", "lead"], awaiting_approval: ["system"], cancelled: ["owner"] },
  // The owner can send a blocked task back to "ready" to reassign or retry it. The system tries it once more by itself, or sets it aside (second-try.ts).
  blocked: { in_progress: ["assignee", "lead"], ready: ["owner", "lead", "system"], cancelled: ["owner", "lead", "system"] },
  review: { approved: ["owner", "reviewer"], rejected: ["owner", "reviewer"], in_progress: ["owner", "reviewer"] },
  // The system completes approved work once the Townhall autopilot has discussed it (joe, 14 Dec 2026).
  // The owner can always overrule an accepted answer: send it back to be redone with notes, or reject it (joe, 15 Dec 2026).
  approved: { completed: ["owner", "lead", "system"], in_progress: ["owner"], rejected: ["owner"] },
  rejected: { ready: ["owner"], archived: ["owner"] },
  completed: { archived: ["owner"], in_progress: ["owner"], rejected: ["owner"] },
  // Work the Town set aside, or the owner cancelled, can be taken up again by the owner.
  cancelled: { ready: ["owner"], archived: ["owner"] },
  archived: {},
};

export interface TransitionFacts {
  readonly from: TaskState;
  readonly to: TaskState;
  readonly actor: TaskActor;
  /** Gates this task needs (e.g. ["G2"]) and the gates with an approved or consumed approval on it. */
  readonly requiredGates: readonly string[];
  readonly satisfiedGates: readonly string[];
  readonly hasReviewerOutcome: boolean;
  /** Global stop or a kill switch covering the task's agent, project or department. */
  readonly stopped: boolean;
}

export type TransitionDecision =
  | { ok: true }
  | {
      ok: false;
      reason:
        | "unknown_transition"
        | "not_allowed_for_actor"
        | "self_review"
        | "gates_not_satisfied"
        | "reviewer_outcome_required"
        | "emergency_stop";
    };

function roles(actor: TaskActor): Who[] {
  if (actor.kind === "owner") return ["owner"];
  if (actor.kind === "system") return ["system"];
  const r: Who[] = [];
  if (actor.isLead) r.push("lead");
  if (actor.isAssignee) r.push("assignee");
  if (actor.isAuditor) r.push("reviewer");
  return r;
}

export function allowedTransitions(from: TaskState): TaskState[] {
  return Object.keys(T[from]) as TaskState[];
}

export function checkTransition(f: TransitionFacts): TransitionDecision {
  const allowed = T[f.from][f.to];
  if (!allowed) return { ok: false, reason: "unknown_transition" };

  // While stopped, nothing may start or resume work; the owner can still cancel or archive.
  const startsWork = f.to === "in_progress" || f.to === "assigned";
  if (f.stopped && startsWork) return { ok: false, reason: "emergency_stop" };

  const mine = roles(f.actor);
  if (!mine.some((r) => allowed.includes(r))) return { ok: false, reason: "not_allowed_for_actor" };

  // An agent never reviews its own work, even if it is also the auditor.
  if (f.from === "review" && f.actor.kind === "agent" && (f.actor.isLead || f.actor.isAssignee)) {
    return { ok: false, reason: "self_review" };
  }

  if (f.to === "in_progress") {
    const missing = f.requiredGates.filter((g) => !f.satisfiedGates.includes(g));
    if (missing.length) return { ok: false, reason: "gates_not_satisfied" };
  }

  // "Done" needs a recorded review, never just the agent's claim.
  if ((f.to === "approved" || f.to === "completed") && !f.hasReviewerOutcome) {
    return { ok: false, reason: "reviewer_outcome_required" };
  }

  return { ok: true };
}
