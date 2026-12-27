import { describe, expect, it } from "vitest";
import { TASK_STATES, allowedTransitions, checkTransition, type TaskActor, type TransitionFacts } from "../src/index.js";

const owner: TaskActor = { kind: "owner" };
const system: TaskActor = { kind: "system" };
const assignee: TaskActor = { kind: "agent", agentId: "a", isLead: false, isAssignee: true, isAuditor: false };
const lead: TaskActor = { kind: "agent", agentId: "l", isLead: true, isAssignee: false, isAuditor: false };
const auditor: TaskActor = { kind: "agent", agentId: "r", isLead: false, isAssignee: false, isAuditor: true };
const stranger: TaskActor = { kind: "agent", agentId: "s", isLead: false, isAssignee: false, isAuditor: false };

const f = (o: Partial<TransitionFacts>): TransitionFacts => ({
  from: "assigned", to: "in_progress", actor: assignee, requiredGates: [], satisfiedGates: [], hasReviewerOutcome: false, stopped: false, ...o,
});

describe("task state machine", () => {
  it("lets the owner send a blocked task back to ready, but not the assignee", () => {
    expect(checkTransition(f({ from: "blocked", to: "ready", actor: owner }))).toEqual({ ok: true });
    expect(checkTransition(f({ from: "blocked", to: "ready", actor: assignee }))).toMatchObject({ ok: false });
  });

  it("lets only the owner overrule an accepted answer: redo it or reject it", () => {
    for (const from of ["approved", "completed"] as const) {
      expect(checkTransition(f({ from, to: "in_progress", actor: owner })), `${from}->redo`).toEqual({ ok: true });
      expect(checkTransition(f({ from, to: "rejected", actor: owner })), `${from}->rejected`).toEqual({ ok: true });
      for (const actor of [lead, assignee, auditor, system]) {
        expect(checkTransition(f({ from, to: "rejected", actor }))).toMatchObject({ reason: "not_allowed_for_actor" });
        expect(checkTransition(f({ from, to: "in_progress", actor }))).toMatchObject({ reason: "not_allowed_for_actor" });
      }
    }
    expect(checkTransition(f({ from: "approved", to: "in_progress", actor: owner, stopped: true }))).toMatchObject({ reason: "emergency_stop" });
  });

  it("walks the happy path with the right actor at each step", () => {
    const path: Array<[TransitionFacts["from"], TransitionFacts["to"], TaskActor, boolean?]> = [
      ["proposed", "ready", owner], ["ready", "assigned", lead], ["assigned", "in_progress", assignee],
      ["in_progress", "review", assignee], ["review", "approved", auditor, true], ["approved", "completed", lead, true],
      ["completed", "archived", owner],
    ];
    for (const [from, to, actor, rev] of path) expect(checkTransition(f({ from, to, actor, hasReviewerOutcome: !!rev })), `${from}->${to}`).toEqual({ ok: true });
  });

  it("refuses transitions that are not in the table", () => {
    expect(checkTransition(f({ from: "proposed", to: "completed", actor: owner }))).toMatchObject({ reason: "unknown_transition" });
    expect(checkTransition(f({ from: "archived", to: "ready", actor: owner }))).toMatchObject({ reason: "unknown_transition" });
    expect(allowedTransitions("archived")).toEqual([]);
  });

  it("refuses an agent with no role on the task", () => {
    expect(checkTransition(f({ actor: stranger }))).toMatchObject({ reason: "not_allowed_for_actor" });
  });

  it("only the system or owner moves tasks out of awaiting approval; agents cannot", () => {
    expect(checkTransition(f({ from: "awaiting_approval", to: "ready", actor: lead }))).toMatchObject({ reason: "not_allowed_for_actor" });
    expect(checkTransition(f({ from: "awaiting_approval", to: "ready", actor: system }))).toEqual({ ok: true });
  });

  it("will not start work until every required gate has an approval", () => {
    expect(checkTransition(f({ requiredGates: ["G2"], satisfiedGates: [] }))).toMatchObject({ reason: "gates_not_satisfied" });
    expect(checkTransition(f({ requiredGates: ["G2", "G4"], satisfiedGates: ["G2"] }))).toMatchObject({ reason: "gates_not_satisfied" });
    expect(checkTransition(f({ requiredGates: ["G2"], satisfiedGates: ["G2"] }))).toEqual({ ok: true });
  });

  it("no self-review, and no completion without a recorded review", () => {
    const leadAndAuditor: TaskActor = { kind: "agent", agentId: "x", isLead: true, isAssignee: false, isAuditor: true };
    expect(checkTransition(f({ from: "review", to: "approved", actor: leadAndAuditor, hasReviewerOutcome: true }))).toMatchObject({ reason: "self_review" });
    expect(checkTransition(f({ from: "review", to: "approved", actor: auditor, hasReviewerOutcome: false }))).toMatchObject({ reason: "reviewer_outcome_required" });
    expect(checkTransition(f({ from: "approved", to: "completed", actor: owner, hasReviewerOutcome: false }))).toMatchObject({ reason: "reviewer_outcome_required" });
  });

  it("the emergency stop blocks starting or assigning work but still lets the owner cancel", () => {
    expect(checkTransition(f({ stopped: true }))).toMatchObject({ reason: "emergency_stop" });
    expect(checkTransition(f({ from: "ready", to: "assigned", actor: owner, stopped: true }))).toMatchObject({ reason: "emergency_stop" });
    expect(checkTransition(f({ from: "in_progress", to: "cancelled", actor: owner, stopped: true }))).toEqual({ ok: true });
  });

  it("the system may send stuck work back or set it aside; only the owner takes cancelled work up again", () => {
    const system = { kind: "system" as const };
    expect(checkTransition(f({ from: "blocked", to: "ready", actor: system }))).toEqual({ ok: true });
    expect(checkTransition(f({ from: "blocked", to: "cancelled", actor: system }))).toEqual({ ok: true });
    expect(checkTransition(f({ from: "cancelled", to: "ready", actor: owner }))).toEqual({ ok: true });
    expect(checkTransition(f({ from: "cancelled", to: "ready", actor: system }))).toEqual({ ok: false, reason: "not_allowed_for_actor" });
  });

  it("every state is reachable from proposed", () => {
    const seen = new Set(["proposed"]); const q = ["proposed"];
    while (q.length) for (const n of allowedTransitions(q.shift() as never)) if (!seen.has(n)) { seen.add(n); q.push(n); }
    expect([...seen].sort()).toEqual([...TASK_STATES].sort());
  });
});
