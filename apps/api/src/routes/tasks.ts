import { passOn } from "../colleagues.js";
import { stuckView } from "../second-try.js";
import { dropStep, savedStep } from "../saved-steps.js";
import { ownerGatesAtStart } from "../start-gates.js";
import { actionPayloadHash, checkPolicy, checkTransition, GATES, TASK_STATES, type GateId, type TaskActor, type TaskState } from "@rowjow/policy";
import type { FastifyPluginAsync } from "fastify";
import type pg from "pg";
import { z } from "zod";
import type { AppDeps } from "../app.js";
import { recordAudit } from "../audit.js";
import { rollMonthlyBudgets } from "../budgets.js";
import { requireAgent, requireOwner } from "../auth.js";
import { withTransaction } from "../db.js";
import { loadPolicyInput } from "../facts.js";
import { dropFactsOf, storeFacts } from "../knowledge.js";
import { storeLesson } from "../lessons.js";
import { checkMemory, memoryOfTask, rememberOwnerFeedback, rememberWhatWorked } from "../memory.js";
import { stopFileExists } from "../stop.js";
import { MAX_WAITS, mustWait, setWaits, waitsFor } from "../waits.js";

const Uuid = z.object({ id: z.string().uuid() });
const Gate = z.enum(["G1", "G2", "G3", "G4", "G5", "G7"]);

const NewTask = z.object({
  title: z.string().trim().min(1).max(300),
  purpose: z.string().max(4000).default(""),
  departmentId: z.string().uuid(),
  projectId: z.string().uuid().nullable().default(null),
  parentTaskId: z.string().uuid().nullable().default(null),
  leadAgentId: z.string().uuid().nullable().default(null),
  priority: z.number().int().min(1).max(5).default(3),
  riskLevel: z.enum(["low", "medium", "high", "critical"]).default("low"),
  acceptanceCriteria: z.string().max(4000).default(""),
  requiredGates: z.array(Gate).max(6).default([]),
  costCeiling: z.number().min(0).max(1_000_000).nullable().default(null),
  deadline: z.string().datetime().nullable().default(null),
});

const Assign = z.object({ leadAgentId: z.string().uuid().nullable().optional(), assignees: z.array(z.string().uuid()).min(1).max(20) });

const ReviewerOutcome = z.object({ verdict: z.enum(["accepted", "changes_requested", "rejected"]), notes: z.string().max(4000).default("") });
const Transition = z.object({ to: z.enum(TASK_STATES), reviewerOutcome: ReviewerOutcome.optional(), note: z.string().max(500).optional(), /** The Auditor's rule for next time: what to avoid when it sends work back, what to repeat when it accepts. */ lesson: z.string().max(1000).optional(), /** What the Auditor confirmed in the cited pages, when it accepts research. */ facts: z.array(z.object({ text: z.string().max(1000), url: z.string().max(2000) })).max(10).optional() });

interface TaskRow {
  id: string;
  status: TaskState;
  lead_agent_id: string | null;
  assignees: string[];
  department_id: string;
  project_id: string | null;
  required_gates: string[];
  reviewer_outcome: unknown;
}

async function isStopped(tx: pg.PoolClient, stopFile: string, t: TaskRow): Promise<boolean> {
  if (stopFileExists(stopFile)) return true;
  const g = await tx.query<{ global_stop: boolean }>("SELECT global_stop FROM system_control");
  if (g.rows[0]!.global_stop) return true;
  const k = await tx.query<{ n: string }>(
    `SELECT count(*) AS n FROM kill_switches WHERE active AND (
        (scope_type = 'department' AND scope_id = $1::text)
     OR (scope_type = 'project' AND scope_id = $2::text)
     OR (scope_type = 'agent' AND scope_id = ANY($3::text[])))`,
    [t.department_id, t.project_id ?? "", [t.lead_agent_id, ...t.assignees].filter(Boolean)],
  );
  return Number(k.rows[0]!.n) > 0;
}

/**
 * Files one pending "start work" approval per missing gate, unless one is
 * already pending or approved. The owner sees them in the approval inbox; once
 * approved, the gate counts as satisfied and the agent can start.
 */
async function requestStartApprovals(tx: pg.PoolClient, taskId: string, agentId: string, missing: string[]): Promise<number> {
  const t = await tx.query<{ title: string }>("SELECT title FROM tasks WHERE id = $1", [taskId]);
  let filed = 0;
  for (const gate of missing) {
    if (gate === "G6") continue; // never approvable
    const open = await tx.query(
      "SELECT 1 FROM approval_requests WHERE task_id = $1 AND gate = $2 AND capability = 'task.start' AND status IN ('pending','approved') AND expires_at > now()",
      [taskId, gate],
    );
    if (open.rowCount) continue;
    const name = GATES[gate as GateId] ?? gate;
    const ap = await tx.query<{ id: string }>(
      `INSERT INTO approval_requests (task_id, requested_by_agent_id, gate, capability, action_payload_hash, exact_action_summary, reason, risk, consequences)
       VALUES ($1, $2, $3, 'task.start', $4, $5, $6, 'high', $7) RETURNING id`,
      [taskId, agentId, gate, actionPayloadHash("task.start", { taskId, gate }),
       `Start work on "${t.rows[0]?.title ?? taskId}"`,
       `This task is marked as needing gate ${gate} (${name}) before any work starts.`,
       `The assigned agent starts work. Anything it then does that is itself gated still asks you again.`],
    );
    await recordAudit(tx, { actorType: "agent", actorId: agentId, action: "approval.request", targetType: "task", targetId: taskId, approvalId: ap.rows[0]!.id, args: { gate, capability: "task.start" }, outcome: "needs_approval" });
    filed++;
  }
  return filed;
}

/** How often the Auditor may send one task back before it ends: every round pays for the work and its review again. */
export const SEND_BACKS = 3;

/**
 * Why a task that is sent back once more won't get better, or null when another round makes sense. Counts from
 * the owner's last word or the Town's second try. On 29 Dec 2026 the paper desk handed in the same text every
 * 15 seconds and every review was paid; a task's own allowance does not cover reviews.
 */
async function noUseSendingBack(tx: pg.PoolClient, taskId: string): Promise<string | null> {
  const r = (await tx.query<{ back: number; same: boolean }>(
    `WITH since AS (
       SELECT COALESCE(max(occurred_at), '-infinity'::timestamptz) AS at FROM audit_events
        WHERE target_type = 'task' AND target_id = $1 AND outcome = 'succeeded'
          AND ((action = 'task.transition' AND actor_type = 'owner') OR action = 'task.second_try')),
     last AS (SELECT body_md, created_at, row_number() OVER (ORDER BY version DESC) AS n FROM task_reports WHERE task_id = $1::uuid)
     SELECT (SELECT count(*)::int FROM audit_events, since
              WHERE target_type = 'task' AND target_id = $1 AND action = 'task.transition' AND actor_type = 'agent' AND outcome = 'succeeded'
                AND args_summary->>'from' = 'review' AND args_summary->>'to' = 'in_progress' AND occurred_at > since.at) AS back,
            COALESCE((SELECT btrim(a.body_md) = btrim(b.body_md) FROM last a JOIN last b ON b.n = 2 WHERE a.n = 1), false) AS same`, [taskId])).rows[0]!;
  if (r.back && r.same) return "Ended here: the agent handed in the same text again, so another round would only cost money.";
  if (r.back >= SEND_BACKS) return `Ended here: it was sent back ${r.back} times and still doesn't pass.`;
  return null;
}

/** The single place a task changes state. Runs inside the caller's transaction. */
async function transition(
  tx: pg.PoolClient,
  stopFile: string,
  taskId: string,
  to: TaskState,
  actor: TaskActor | ((t: TaskRow) => TaskActor),
  actorAudit: { actorType: "owner" | "agent" | "system"; actorId: string | null },
  reviewerOutcome?: z.infer<typeof ReviewerOutcome>,
  note?: string,
): Promise<{ ok: true; from: TaskState; to: TaskState } | { ok: false; status: number; reason: string }> {
  const r = await tx.query<TaskRow>(
    "SELECT id, status, lead_agent_id, assignees, department_id, project_id, required_gates, reviewer_outcome FROM tasks WHERE id = $1 FOR UPDATE",
    [taskId],
  );
  const task = r.rows[0];
  if (!task) return { ok: false, status: 404, reason: "task_not_found" };
  const who = typeof actor === "function" ? actor(task) : actor;
  // A task that waits for another one isn't handed out before that one is accepted.
  if (task.status === "ready" && to === "assigned" && await mustWait(tx, taskId)) return { ok: false, status: 409, reason: "waits_for_another_task" };
  const gates = await tx.query<{ gate: string }>(
    "SELECT DISTINCT gate FROM approval_requests WHERE task_id = $1 AND (status = 'consumed' OR (status = 'approved' AND expires_at > now()))",
    [taskId],
  );
  // When the owner sends an answer back to be redone, or rejects it (in review, or overruling one already accepted),
  // their notes replace the old verdict, so the agent redoing it reads the owner's notes instead of the Auditor's "accepted".
  const overrules = who.kind === "owner" && ["review", "approved", "completed"].includes(task.status) && (to === "in_progress" || to === "rejected");
  const ownerSaid = overrules ? (reviewerOutcome?.notes || note || "").trim() : "";
  if (overrules) {
    const notes = ownerSaid || "The owner was not happy with this answer and sent it back.";
    reviewerOutcome = { verdict: to === "rejected" ? "rejected" : "changes_requested", notes: `From the owner: ${notes}` };
  }
  if (who.kind === "agent" && task.status === "review" && to === "in_progress" && reviewerOutcome) {
    const why = await noUseSendingBack(tx, taskId);
    if (why) {
      to = "rejected";
      reviewerOutcome = { verdict: "rejected", notes: `${why}\n\n${reviewerOutcome.notes}`.slice(0, 4000) };
    }
  }
  const recordsReview = (task.status === "review" || overrules) && reviewerOutcome !== undefined;
  // Gates that don't stop the start of work in this department (see start-gates.ts) count as satisfied here.
  const startGates = await ownerGatesAtStart(tx, task.department_id, task.required_gates);
  const decision = checkTransition({
    from: task.status,
    to,
    actor: who,
    requiredGates: startGates,
    satisfiedGates: gates.rows.map((g) => g.gate),
    hasReviewerOutcome: ((recordsReview ? reviewerOutcome : task.reviewer_outcome) as { verdict?: string } | null)?.verdict === "accepted",
    stopped: await isStopped(tx, stopFile, task),
  });
  if (!decision.ok) {
    await recordAudit(tx, { ...actorAudit, action: "task.transition", targetType: "task", targetId: taskId, args: { from: task.status, to, reason: decision.reason }, outcome: "refused" });
    // An agent that wants to start gated work asks the owner, once per gate, in the approval inbox.
    if (decision.reason === "gates_not_satisfied" && who.kind === "agent" && actorAudit.actorId) {
      const filed = await requestStartApprovals(tx, taskId, actorAudit.actorId, startGates.filter((g) => !gates.rows.some((s) => s.gate === g)));
      void filed;
      return { ok: false, status: 409, reason: "awaiting_owner_approval" };
    }
    return { ok: false, status: 409, reason: decision.reason };
  }
  if (overrules) await rememberOwnerFeedback(tx, taskId, ownerSaid);
  if (recordsReview) {
    await tx.query("UPDATE tasks SET reviewer_outcome = $2, reviewed_by = $3 WHERE id = $1", [
      taskId,
      JSON.stringify(reviewerOutcome),
      `${actorAudit.actorType}:${actorAudit.actorId}`,
    ]);
  }
  if (overrules) await dropFactsOf(tx, taskId);
  // Sent back: nobody works on it this moment, so a colleague without work can go on with it.
  if (task.status === "review" && to === "in_progress") await passOn(tx, taskId);
  // A fresh trip into review needs a fresh review; an old verdict never carries over.
  if (to === "review") await tx.query("UPDATE tasks SET reviewer_outcome = NULL, reviewed_by = NULL WHERE id = $1", [taskId]);
  // Handed in, or over: the agent's saved step has done its job.
  if (["review", "approved", "completed", "rejected", "cancelled", "archived"].includes(to)) await dropStep(tx, taskId);
  // Why it stopped: shown on the task, and on work that was set aside.
  const statusNote = to === "blocked" || (to === "cancelled" && who.kind === "system") ? (note ?? "").slice(0, 500) : "";
  await tx.query("UPDATE tasks SET status = $2, status_note = $3, start_when_ready = false, updated_at = now() WHERE id = $1", [taskId, to, statusNote]);
  await recordAudit(tx, { ...actorAudit, action: "task.transition", targetType: "task", targetId: taskId, args: { from: task.status, to, review: reviewerOutcome ?? undefined, note: statusNote || undefined }, outcome: "succeeded" });
  return { ok: true, from: task.status, to };
}

/** Owner task routes: create, assign, move. */
const FINISHED = ["completed", "rejected", "cancelled", "archived"];
/** How many finished tasks the console's list holds; older ones stay in the database (?all=true). */
const FINISHED_SHOWN = 500;

export function taskRoutes({ config, db }: AppDeps): FastifyPluginAsync {
  return async (app) => {
    app.addHook("preHandler", requireOwner(db));
    const owner = (req: { principal: { id: string } | null }) => req.principal!.id;

    app.get("/tasks", async (req) => {
      const q = z.object({ status: z.enum(TASK_STATES).optional(), all: z.enum(["true", "false"]).optional() }).parse(req.query);
      if (q.status) return (await db.query("SELECT * FROM tasks WHERE status = $1 ORDER BY priority, created_at", [q.status])).rows;
      if (q.all === "true") return (await db.query("SELECT * FROM tasks ORDER BY priority, created_at")).rows;
      // The console asks for this on every change, so it gets all open work but only the latest finished tasks.
      return (await db.query(
        `SELECT * FROM tasks WHERE NOT (status = ANY($1))
         UNION ALL (SELECT * FROM tasks WHERE status = ANY($1) ORDER BY updated_at DESC, id LIMIT $2)
         ORDER BY priority, created_at`, [FINISHED, FINISHED_SHOWN],
      )).rows;
    });

    // One task with everything the owner needs to judge it: latest report, its checks, sources and cost.
    app.get("/tasks/:id", async (req, reply) => {
      const { id } = Uuid.parse(req.params);
      const t = await db.query("SELECT * FROM tasks WHERE id = $1", [id]);
      if (!t.rowCount) return reply.code(404).send({ error: "task_not_found" });
      const report = await db.query("SELECT id, version, author_id, body_md, checks, created_at FROM task_reports WHERE task_id = $1 ORDER BY version DESC LIMIT 1", [id]);
      const sources = await db.query("SELECT id, url, final_url, title, length(content) AS chars, fetched_at FROM task_sources WHERE task_id = $1 ORDER BY fetched_at", [id]);
      const cost = await db.query<{ usd: string; calls: string }>("SELECT COALESCE(sum(amount), 0) AS usd, count(*) AS calls FROM cost_entries WHERE task_id = $1 AND kind = 'actual' AND currency = 'USD'", [id]);
      const saved = await savedStep(db, id);
      return { task: t.rows[0], waitsFor: await waitsFor(db, id), stuck: await stuckView(db, id), memory: await memoryOfTask(db, id), savedStep: saved ? { step: saved.step, savedAt: saved.savedAt } : null, report: report.rows[0] ?? null, sources: sources.rows, cost: { usd: Number(cost.rows[0]!.usd), modelCalls: Number(cost.rows[0]!.calls) } };
    });

    // Spend this month against every budget, plus the most expensive tasks.
    app.get("/costs", async () => {
      await rollMonthlyBudgets(db);
      const budgets = await db.query(
        `SELECT b.scope_type, b.scope_id, a.display_name AS name, b.period, b.currency, b.limit_amount, b.spent_actual, b.committed, b.warn_at_pct, b.hard_stop, b.period_start, b.reset_at
           FROM budgets b LEFT JOIN agents a ON b.scope_type = 'agent' AND a.id::text = b.scope_id WHERE b.status = 'active' ORDER BY b.scope_type, b.scope_id`,
      );
      // From the cost records, so it still counts what was spent before a reset.
      const month = await db.query<{ usd: string }>(
        "SELECT COALESCE(sum(amount), 0) AS usd FROM cost_entries WHERE kind = 'actual' AND currency = 'USD' AND provider = 'anthropic' AND occurred_at >= date_trunc('month', now())",
      );
      const tasks = await db.query(
        `SELECT t.id, t.title, sum(c.amount) AS usd, count(*) AS calls FROM cost_entries c JOIN tasks t ON t.id = c.task_id
          WHERE c.kind = 'actual' AND c.currency = 'USD' AND c.occurred_at >= date_trunc('month', now())
          GROUP BY t.id, t.title ORDER BY usd DESC LIMIT 10`,
      );
      return { budgets: budgets.rows, topTasks: tasks.rows, modelUsdThisMonth: Number(month.rows[0]!.usd) };
    });

    // The owner topped up model credits: start the model cap again from zero. Owner only, audited.
    // Holds for calls still running stay, and the cost records are not changed.
    app.post("/costs/reset", async (req, reply) => {
      const done = await withTransaction(db, async (tx) => {
        const before = await tx.query<{ id: string; spent_actual: string; limit_amount: string }>(
          "SELECT id, spent_actual, limit_amount FROM budgets WHERE scope_type = 'provider' AND scope_id = 'anthropic' AND period = 'monthly' AND status = 'active' FOR UPDATE",
        );
        const b = before.rows[0];
        if (!b) return null;
        await tx.query("UPDATE budgets SET spent_actual = 0, period_start = date_trunc('month', now())::date, reset_at = now(), updated_at = now() WHERE id = $1", [b.id]);
        const spentBefore = Number(b.spent_actual);
        await recordAudit(tx, { actorType: "owner", actorId: owner(req), action: "budget.reset", targetType: "provider", targetId: "anthropic", args: { spentBefore, limit: Number(b.limit_amount) }, outcome: "succeeded" });
        return { ok: true, spentBefore, limit: Number(b.limit_amount) };
      });
      return done ?? reply.code(404).send({ error: "budget_not_found" });
    });

    app.post("/tasks", async (req, reply) => {
      const b = NewTask.parse(req.body);
      if ((await db.query("SELECT 1 FROM departments WHERE id = $1 AND status = 'archived'", [b.departmentId])).rowCount) return reply.code(409).send({ error: "department_is_closed" });
      const row = await withTransaction(db, async (tx) => {
        const r = await tx.query(
          `INSERT INTO tasks (title, purpose, requested_by, lead_agent_id, department_id, project_id, parent_task_id, priority,
                              risk_level, acceptance_criteria, required_gates, cost_ceiling, deadline)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
          [b.title, b.purpose, `owner:${owner(req)}`, b.leadAgentId, b.departmentId, b.projectId, b.parentTaskId, b.priority,
           b.riskLevel, b.acceptanceCriteria, b.requiredGates, b.costCeiling, b.deadline],
        );
        const t = r.rows[0] as { id: string };
        await recordAudit(tx, { actorType: "owner", actorId: owner(req), action: "task.create", targetType: "task", targetId: t.id, args: { title: b.title, requiredGates: b.requiredGates }, outcome: "succeeded" });
        return t;
      });
      return reply.code(201).send(row);
    });

    app.post("/tasks/:id/assign", async (req, reply) => {
      const { id } = Uuid.parse(req.params);
      const b = Assign.parse(req.body);
      const result = await withTransaction(db, async (tx) => {
        const active = await tx.query("SELECT count(*)::int AS n FROM agents WHERE id = ANY($1::uuid[]) AND status = 'active'", [b.assignees]);
        if (active.rows[0].n !== b.assignees.length) return { ok: false as const, status: 400, reason: "assignees_must_be_active_agents" };
        await tx.query("UPDATE tasks SET assignees = $2, lead_agent_id = COALESCE($3, lead_agent_id) WHERE id = $1", [id, b.assignees, b.leadAgentId ?? null]);
        const ready = (await tx.query("SELECT 1 FROM tasks WHERE id = $1 AND status = 'ready'", [id])).rowCount;
        if (ready && await mustWait(tx, id)) {
          await tx.query("UPDATE tasks SET start_when_ready = true, updated_at = now() WHERE id = $1", [id]);
          await recordAudit(tx, { actorType: "owner", actorId: owner(req), action: "task.assign_later", targetType: "task", targetId: id, args: { assignees: b.assignees }, outcome: "succeeded" });
          return { ok: true as const, waiting: true };
        }
        return transition(tx, config.STOP_FILE, id, "assigned", { kind: "owner" }, { actorType: "owner", actorId: owner(req) });
      });
      return result.ok ? result : reply.code(result.status).send({ error: result.reason });
    });

    // Which tasks must be accepted before this one starts; an empty list takes the wait away.
    app.put("/tasks/:id/waits-for", async (req, reply) => {
      const { id } = Uuid.parse(req.params);
      const { taskIds } = z.object({ taskIds: z.array(z.string().uuid()).max(MAX_WAITS) }).parse(req.body);
      const r = await withTransaction(db, async (tx) => {
        const done = await setWaits(tx, id, taskIds);
        if (done === "ok") await recordAudit(tx, { actorType: "owner", actorId: owner(req), action: "task.waits_for", targetType: "task", targetId: id, args: { taskIds }, outcome: "succeeded" });
        return done;
      });
      return r === "ok" ? { ok: true } : reply.code(r === "task_not_found" ? 404 : 409).send({ error: r });
    });

    app.post("/tasks/:id/transition", async (req, reply) => {
      const { id } = Uuid.parse(req.params);
      const b = Transition.parse(req.body);
      const result = await withTransaction(db, (tx) =>
        transition(tx, config.STOP_FILE, id, b.to, { kind: "owner" }, { actorType: "owner", actorId: owner(req) }, b.reviewerOutcome, b.note),
      );
      return result.ok ? result : reply.code(result.status).send({ error: result.reason });
    });
  };
}

/** Agent task routes: an agent moves tasks it leads, works on or audits, through the policy check first. */
export function agentTaskRoutes({ config, db }: AppDeps): FastifyPluginAsync {
  return async (app) => {
    app.addHook("preHandler", requireAgent(db));

    app.post("/tasks/:id/transition", async (req, reply) => {
      const agentId = req.principal!.id;
      const { id } = Uuid.parse(req.params);
      const b = Transition.parse(req.body);
      const result = await withTransaction(db, async (tx) => {
        const t = await tx.query<{ status: string; department_id: string; project_id: string | null }>("SELECT status, department_id, project_id FROM tasks WHERE id = $1", [id]);
        const task = t.rows[0];
        if (!task) return { ok: false as const, status: 404, reason: "task_not_found" };
        // Deciding a task in review is the auditor's dissent.record; everything else is task.update.
        const capability = task.status === "review" ? "dissent.record" : "task.update";
        // An agent's department grant covers that department's project tasks too; a grant scoped to the project
        // also works. The project's own kill switch and budget still apply through projectId (20 Dec 2026: the
        // Researcher was refused "Fill in the project plan" because it only had a department grant).
        const ask = (scope: { type: "department" | "project"; id: string }) =>
          loadPolicyInput(tx, agentId, { capability, scope, payloadHash: actionPayloadHash(capability, { taskId: id, to: b.to }), projectId: task.project_id }, config.STOP_FILE);
        let { input } = await ask({ type: "department", id: task.department_id });
        let decision = checkPolicy(input);
        if (task.project_id && decision.outcome === "deny" && decision.reason === "not_granted") {
          ({ input } = await ask({ type: "project", id: task.project_id }));
          decision = checkPolicy(input);
        }
        if (decision.outcome !== "allow") {
          const reason = decision.outcome === "deny" ? decision.reason : "needs_approval";
          await recordAudit(tx, { actorType: "agent", actorId: agentId, action: "task.transition", targetType: "task", targetId: id, args: { to: b.to, reason }, outcome: "refused" });
          return { ok: false as const, status: 403, reason };
        }
        const moved = await transition(
          tx, config.STOP_FILE, id, b.to,
          (row) => ({
            kind: "agent", agentId,
            isLead: row.lead_agent_id === agentId,
            isAssignee: row.assignees.includes(agentId),
            isAuditor: input.agent?.role === "auditor",
          }),
          { actorType: "agent", actorId: agentId },
          b.reviewerOutcome,
          b.note,
        );
        if (moved.ok && moved.from === "review" && b.reviewerOutcome && b.reviewerOutcome.verdict !== "accepted") await storeLesson(tx, agentId, id, b.lesson);
        if (moved.ok && moved.from === "review" && b.reviewerOutcome?.verdict === "accepted") {
          await storeFacts(tx, agentId, id, b.facts ?? []);
          await rememberWhatWorked(tx, id, b.lesson);
        }
        // Before any work on a task, the agent looks in its own memory.
        if (moved.ok && moved.from === "assigned" && moved.to === "in_progress") await checkMemory(tx, agentId, id);
        return moved;
      });
      return result.ok ? result : reply.code(result.status).send({ error: result.reason });
    });
  };
}

export { transition as transitionTask };
