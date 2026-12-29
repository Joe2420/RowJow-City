import { secondTryNote } from "../second-try.js";
import { ownerNotes } from "../task-notes.js";
import { waitedResults } from "../waits.js";
import { MAX_SAVED_BYTES, savedStep, saveStep } from "../saved-steps.js";
import { earlierReports } from "../search.js";
import { checkCitations, checkPolicy, actionPayloadHash, type BudgetFacts, type ScopeType } from "@rowjow/policy";
import { createHash } from "node:crypto";
import type { FastifyPluginAsync, FastifyReply } from "fastify";
import type pg from "pg";
import { z } from "zod";
import type { AppDeps } from "../app.js";
import { recordAudit } from "../audit.js";
import { rollMonthlyBudgets } from "../budgets.js";
import { budgetPace } from "../autopilot.js";
import { requireAgent } from "../auth.js";
import { withTransaction, type Db } from "../db.js";
import { loadPolicyInput } from "../facts.js";
import { instructionsFor, recordVersion, withInstructions } from "../instructions.js";
import { factsFor, notesFor, withFacts, withNotes } from "../knowledge.js";
import { activeLessons, recordUses, withLessons } from "../lessons.js";
import { memoryFor, withMemory } from "../memory.js";
import { ModelUnavailable, providerProblem, type ModelResult } from "../gateway/model.js";
import { LocalDown } from "../gateway/local.js";
import { brief } from "../department-draft.js";
import { BUILT_IN } from "../departments.js";
import { GatewayError } from "../gateway/web.js";
import { costUsd, upperBoundUsd } from "../pricing.js";
import { askHash, canWait, HALF, openAsk, pickUp, takeBack } from "../half-price.js";

/**
 * The tool gateway (ARCHITECTURE "Tool gateway"). Agents hold no keys and no
 * network rights of their own: every model call, search and page fetch is
 * asked for here, checked by the policy engine first, paid from the budget
 * chain, and logged. Fetched pages are stored with the task as untrusted data.
 */

const TaskRef = z.object({ taskId: z.string().uuid() });
/**
 * Simple, structured steps that a small model does as well as a large one, at about a fortieth
 * of the price. The Town picks the model from the step's purpose; an agent cannot ask for one.
 * Writing, coding, reviews and Townhall proposals stay on the main model.
 */
export const LIGHT_PURPOSES: ReadonlySet<string> = new Set(["plan", "pick sources"]);
/**
 * Reviews: checking a hand-in against its task, its sources and fixed rules. Sonnet 5.5 does this
 * well at half the Opus price (joe's "smart split", 20 Dec 2026). Writing (code, reports, video
 * scripts, finance reports) and the Chief of Staff's Townhall proposals stay on the main model.
 */
export const REVIEW_PURPOSES: ReadonlySet<string> = new Set([
  "audit review", "code review", "media review", "paper desk review", "finance review", "townhall audit",
]);

/** The model for one step, chosen by the Town from the step's purpose. Undefined = the main model. */
export function modelFor(purpose: string, cfg: { AGENT_MODEL_LIGHT?: string | undefined; AGENT_MODEL_REVIEW?: string | undefined }): string | undefined {
  if (cfg.AGENT_MODEL_LIGHT && LIGHT_PURPOSES.has(purpose)) return cfg.AGENT_MODEL_LIGHT;
  if (cfg.AGENT_MODEL_REVIEW && REVIEW_PURPOSES.has(purpose)) return cfg.AGENT_MODEL_REVIEW;
  return undefined;
}

/**
 * Basic work the free local model tries first (joe, 24 Dec 2026): planning searches and picking
 * sources. A real test on the owner's PC (24 Dec) showed qwen3:8b writing poor reports (claims its
 * sources didn't support, ads taken as facts, the same answer in every section), so writing stays on
 * Claude unless AGENT_LOCAL_WRITING=on (for a stronger local model later). The Auditor still reviews
 * every hand-in on Claude, and once it has sent a task's work back, the redo is written on Claude.
 */
export const LOCAL_FIRST_PURPOSES: ReadonlySet<string> = new Set(["plan", "pick sources"]);
/** Writing the local model may do too, only with AGENT_LOCAL_WRITING=on. */
export const LOCAL_WRITING_PURPOSES: ReadonlySet<string> = new Set(["write report", "revise report", "write finance report"]);
/** Hard work: code. Once the Auditor has sent it back, the redo is written on the stronger model. */
export const HARD_PURPOSES: ReadonlySet<string> = new Set(["plan code change", "write code change", "fix code change"]);

export interface Route {
  /** Try the free local model first. */
  local: boolean;
  /** The Claude model to use (or fall back to): undefined = the main model. */
  claude: string | undefined;
  why: string;
}

/**
 * Who does one step. `sentBack` is how many of this task's hand-ins came before this call, so 0 is a
 * first try and 1 or more is a redo after the Auditor (or the owner) sent the work back.
 */
export function routeFor(
  purpose: string, sentBack: number,
  cfg: { AGENT_MODEL_LIGHT?: string | undefined; AGENT_MODEL_REVIEW?: string | undefined; AGENT_MODEL_STRONG?: string | undefined; AGENT_LOCAL_WRITING?: string | undefined; localEnabled: boolean },
): Route {
  const claude = modelFor(purpose, cfg);
  if (REVIEW_PURPOSES.has(purpose)) return { local: false, claude, why: "review" };
  if (LOCAL_FIRST_PURPOSES.has(purpose) || (cfg.AGENT_LOCAL_WRITING === "on" && LOCAL_WRITING_PURPOSES.has(purpose))) {
    if (sentBack === 0 && cfg.localEnabled) return { local: true, claude, why: "first try, basic work" };
    return { local: false, claude, why: sentBack ? "redo after the work was sent back" : "no local model" };
  }
  if (HARD_PURPOSES.has(purpose) && sentBack > 0 && cfg.AGENT_MODEL_STRONG) return { local: false, claude: cfg.AGENT_MODEL_STRONG, why: "redo of hard work" };
  return { local: false, claude, why: "main model" };
}

/** What writing a change again takes in answers, thinking included: the plan, the code and a small fix. */
const REDO_TOKENS = 20_000;

/**
 * Code that was sent back, against what is left of the task's own allowance. On 29 Dec 2026 one redo on the
 * stronger model cost USD 0.72 of 0.75, and another paid for a new plan with nothing left to write the code.
 * So the stronger model is for tasks that can pay for a whole redo on it, and no redo starts that can't be finished.
 */
export function redoRoom(inputChars: number, leftUsd: number, main: string, strong: string | undefined): { strong: boolean; start: boolean } {
  const whole = (m: string) => upperBoundUsd(m, inputChars, REDO_TOKENS);
  return { strong: !!strong && leftUsd >= whole(strong), start: leftUsd >= whole(main) };
}

const ModelBody = z.object({
  taskId: z.string().uuid().optional(),
  meetingId: z.string().uuid().optional(),
  purpose: z.string().min(1).max(100),
  system: z.string().min(1).max(20_000),
  messages: z.array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().min(1).max(400_000) })).min(1).max(20),
  // 32k for code: the model's thinking counts too, and 16k cut code changes off half way (blocked tasks in Dec 2026).
  maxTokens: z.number().int().min(256).max(32_000).default(8_000),
  effort: z.enum(["low", "medium", "high"]).default("medium"),
  jsonSchema: z.record(z.string(), z.unknown()).optional(),
  /** The first that many characters of the first message stay the same on this task's next call (e.g. its sources): cache them. */
  cacheChars: z.number().int().min(0).max(400_000).optional(),
});
const SearchBody = TaskRef.extend({ query: z.string().trim().min(2).max(300), max: z.number().int().min(1).max(10).default(8) });
const FetchBody = TaskRef.extend({ url: z.string().url().max(2000) });
const ReportBody = z.object({ bodyMd: z.string().min(50).max(200_000) });
const SavedBody = z.object({ step: z.string().trim().max(200), state: z.record(z.string(), z.unknown()).nullable() });
const Uuid = z.object({ id: z.string().uuid() });

export interface TaskRow { id: string; title: string; purpose: string; acceptance_criteria: string; status: string; department_id: string; project_id: string | null; lead_agent_id: string | null; assignees: string[] }

/** May this agent work on this task? Lead and assignees while it is open; auditors while it is in review. */
export async function taskFor(db: pg.PoolClient | Db, agentId: string, taskId: string): Promise<{ task: TaskRow; reviewing: boolean } | null> {
  const t = await db.query<TaskRow>("SELECT id, title, purpose, acceptance_criteria, status, department_id, project_id, lead_agent_id, assignees FROM tasks WHERE id = $1", [taskId]);
  const task = t.rows[0];
  if (!task) return null;
  const a = await db.query<{ role: string }>("SELECT role FROM agents WHERE id = $1", [agentId]);
  const working = (task.lead_agent_id === agentId || task.assignees.includes(agentId)) && ["assigned", "in_progress", "review"].includes(task.status);
  const reviewing = a.rows[0]?.role === "auditor" && task.status === "review" && task.lead_agent_id !== agentId && !task.assignees.includes(agentId);
  return working || reviewing ? { task, reviewing } : null;
}

/**
 * A task's own allowance: how many paid or outbound gateway calls it has made, and what its model
 * calls cost, since the owner last moved it or the Town gave it a second try. Past either limit the call is refused, so a task that
 * keeps going round (a review that never passes, a step that keeps failing) stops and waits for
 * the owner instead of spending the month's budget. Asking while the model provider is down doesn't count.
 */
export async function taskAllowance(db: pg.PoolClient | Db, taskId: string, limits: { maxCalls: number; maxUsd: number }): Promise<{ calls: number; usd: number; over: boolean }> {
  const r = await db.query<{ calls: number; usd: string }>(
    `WITH since AS (
       SELECT COALESCE(max(occurred_at), '-infinity'::timestamptz) AS at FROM audit_events
        WHERE target_type = 'task' AND target_id = $1 AND outcome = 'succeeded'
          AND ((action = 'task.transition' AND actor_type = 'owner') OR action = 'task.second_try'))
     SELECT (SELECT count(*)::int FROM audit_events, since
              WHERE target_type = 'task' AND target_id = $1 AND occurred_at > since.at
                AND action IN ('gateway.model.invoke', 'gateway.web.search', 'gateway.web.fetch') AND outcome IN ('succeeded', 'failed')
                AND NOT args_summary ? 'provider') AS calls,
            (SELECT COALESCE(sum(amount), 0) FROM cost_entries, since
              WHERE task_id = $1::uuid AND kind = 'actual' AND occurred_at > since.at) AS usd`,
    [taskId],
  );
  const calls = r.rows[0]?.calls ?? 0;
  const usd = Number(r.rows[0]?.usd ?? 0);
  return { calls, usd, over: calls >= limits.maxCalls || usd >= limits.maxUsd };
}

/** Refuses and audits the call when the task has used its allowance, or has too little left to finish what it would start (`short`). Auditors reviewing are let through. */
async function checkAllowance(tx: pg.PoolClient, agentId: string, capability: string, taskId: string, limits: { maxCalls: number; maxUsd: number }, short = false): Promise<{ ok: true } | { ok: false; reason: string }> {
  const a = await taskAllowance(tx, taskId, limits);
  // A task that has paid for nothing yet always starts, however small its limit is.
  if (!a.over && !(short && a.usd > 0)) return { ok: true };
  await recordAudit(tx, {
    actorType: "agent", actorId: agentId, action: `gateway.${capability}`, targetType: "task", targetId: taskId,
    args: { reason: "task_limit_reached", calls: a.calls, usd: Number(a.usd.toFixed(4)), maxCalls: limits.maxCalls, maxUsd: limits.maxUsd, ...(a.over ? {} : { short: true }) }, outcome: "refused",
  });
  return { ok: false, reason: "task_limit_reached" };
}

/** What a gateway call is for: a task, or a Townhall meeting being prepared or audited. */
export interface Target { type: "task" | "townhall"; id: string; projectId: string | null }
export const taskTarget = (t: TaskRow): Target => ({ type: "task", id: t.id, projectId: t.project_id });

/** The Chief of Staff while a meeting is being prepared; an auditor while it is being audited. */
async function meetingFor(db: pg.PoolClient | Db, agentId: string, meetingId: string): Promise<Target | null> {
  const m = await db.query<{ status: string }>("SELECT status FROM townhall_meetings WHERE id = $1", [meetingId]);
  const a = await db.query<{ role: string }>("SELECT role FROM agents WHERE id = $1", [agentId]);
  const status = m.rows[0]?.status;
  const role = a.rows[0]?.role;
  const ok = (role === "chief_of_staff" && status === "preparing") || (role === "auditor" && status === "auditing");
  return ok ? { type: "townhall", id: meetingId, projectId: null } : null;
}

interface Authorised { budgets: Array<BudgetFacts & { currency: string }> }

/**
 * Runs the policy check for one gateway call and audits a refusal.
 * EUR budgets on the chain are compared after converting the USD estimate.
 */
export async function authorise(
  tx: pg.PoolClient, agentId: string, stopFile: string, usdPerEur: number,
  req: { capability: string; scope: { type: ScopeType; id: string }; payload: unknown; target: Target; provider?: string; costUsd?: number },
): Promise<{ ok: true; value: Authorised } | { ok: false; reason: string }> {
  // Agents work at the same time: two paid calls must not both read the budget before either holds its worst case.
  if (req.costUsd !== undefined) await tx.query("SELECT pg_advisory_xact_lock(hashtext('rowjow.budget'))");
  await rollMonthlyBudgets(tx);
  const { input } = await loadPolicyInput(tx, agentId, {
    capability: req.capability, scope: req.scope, payloadHash: actionPayloadHash(req.capability, req.payload),
    ...(req.costUsd !== undefined ? { costEstimate: req.costUsd } : {}),
    projectId: req.target.projectId, provider: req.provider ?? null,
  }, stopFile);
  const cur = await tx.query<{ id: string; currency: string; scope_type: string }>("SELECT id, currency, scope_type FROM budgets WHERE id = ANY($1::uuid[])", [input.budgets.map((b) => b.id)]);
  const currency = new Map(cur.rows.map((r) => [r.id, r.currency]));
  // Express every budget in USD for the check (the estimate is in USD).
  const budgets = input.budgets.map((b) => {
    const c = currency.get(b.id) ?? "EUR";
    const k = c === "USD" ? 1 : usdPerEur;
    return { ...b, currency: c, limitAmount: b.limitAmount * k, spentActual: b.spentActual * k, committed: b.committed * k };
  });
  const decision = checkPolicy({ ...input, budgets });
  if (decision.outcome !== "allow") {
    let reason: string = decision.outcome === "deny" ? decision.reason : "needs_approval";
    // Only this project is out of money: that is about its own work, so the agent goes on with its other tasks.
    if (reason === "budget_exhausted") {
      const ofProject = new Set(cur.rows.filter((r) => r.scope_type === "project").map((r) => r.id));
      const rest = checkPolicy({ ...input, budgets: budgets.filter((b) => !ofProject.has(b.id)) });
      if (rest.outcome !== "deny") reason = "project_budget_used_up";
    }
    await recordAudit(tx, { actorType: "agent", actorId: agentId, action: `gateway.${req.capability}`, targetType: req.target.type, targetId: req.target.id, args: { reason }, outcome: "refused" });
    return { ok: false, reason };
  }
  return { ok: true, value: { budgets } };
}

/**
 * Finish first (joe, 25 Dec 2026: "not only about lasting but actually getting work done"). Paid money that
 * stops half way buys nothing, so work already under way (a task that has paid calls, a review of a hand-in,
 * a Townhall being prepared) may go up to FINISH_SLACK_USD past the day's share to reach its hand-in, and new
 * work starts only when the share has room for a whole small task (START_ROOM_USD).
 */
export const FINISH_SLACK_USD = 0.75;
export const START_ROOM_USD = 0.5;

export function paceRefusal(pace: { spent: number; allowedByToday: number; cap: number | null }, work: Work): string | null {
  if (pace.cap === null) return null;
  if (work === "under way") return pace.spent < pace.allowedByToday + FINISH_SLACK_USD ? null : "work under way waits for the next share";
  // Then work for a project joe approved, the Town's way to earn: it starts as soon as the share allows.
  if (work === "project") return pace.spent < pace.allowedByToday ? null : "new project work waits for the next share";
  return pace.allowedByToday - pace.spent >= START_ROOM_USD ? null : "new work waits until the share has room to finish it";
}
type Work = "under way" | "project" | "new";

/**
 * Under way: already paid for, a review of a hand-in, or a Townhall that finishes earlier work.
 * Project: new work for a project joe approved and that is running, or a Video and Media task. New: everything else.
 */
async function workKind(tx: pg.PoolClient, target: Target, taskId: string | undefined): Promise<Work> {
  if (target.type === "townhall") return "under way";
  if (!taskId) return "new";
  // Video and Media counts as project work: joe chose "only grow the channel" (26 Dec 2026), three videos a
  // week from 11 Jan, and its paid part is only the script and its review (rendering is free on the PC).
  const r = await tx.query<{ status: string; paid: boolean; project: boolean }>(
    `SELECT t.status, EXISTS (SELECT 1 FROM cost_entries c WHERE c.task_id = t.id AND c.provider = 'anthropic' AND c.amount > 0) AS paid,
            EXISTS (SELECT 1 FROM projects p WHERE p.id = t.project_id AND p.status = 'active')
              OR EXISTS (SELECT 1 FROM departments d WHERE d.id = t.department_id AND d.name = 'Video and Media') AS project
       FROM tasks t WHERE t.id = $1`, [taskId]);
  const t = r.rows[0];
  if (!t) return "new";
  if (t.status === "review" || t.paid) return "under way";
  return t.project ? "project" : "new";
}

export function refuse(reply: FastifyReply, reason: string) {
  const status = reason === "task_not_found_or_not_yours" ? 404 : reason === "budget_exhausted" || reason === "daily_pace_reached" || reason === "project_budget_used_up" || reason === "emergency_stop" || reason === "task_limit_reached" ? 409 : 403;
  return reply.code(status).send({ error: reason });
}

export function gatewayRoutes({ config, db, model, local, clock, search, fetchPage, tracer }: AppDeps): FastifyPluginAsync {
  const usdPerEur = config.USD_PER_EUR;
  const limits = { maxCalls: config.TASK_MAX_CALLS, maxUsd: config.TASK_MAX_USD };
  return async (app) => {
    app.addHook("preHandler", requireAgent(db));
    const me = (req: { principal: { id: string } | null }) => req.principal!.id;

    // ---- Model calls -------------------------------------------------------
    app.post("/model", async (req, reply) => {
      const agentId = me(req);
      const b = ModelBody.parse(req.body);
      if (!b.taskId === !b.meetingId) return reply.code(400).send({ error: "give_task_or_meeting" });
      // The owner's notes and instructions, and what the agent learned from work that was sent back go in here, so an agent can neither skip nor change them.
      const told = await instructionsFor(db, agentId, b.taskId, REVIEW_PURPOSES.has(b.purpose));
      const lessons = b.taskId ? await activeLessons(db, agentId, b.purpose) : [];
      const notes = await notesFor(db, b.taskId);
      const facts = await factsFor(db, b.taskId, b.purpose);
      const system = withLessons(withInstructions(withNotes(b.system, notes), told), lessons);
      const memory = await memoryFor(db, agentId, b, b.purpose);
      const messages = withMemory(withFacts(b.messages, facts), memory);
      const inputChars = system.length + messages.reduce((n, m) => n + m.content.length, 0);
      const sentBack = b.taskId && (LOCAL_FIRST_PURPOSES.has(b.purpose) || HARD_PURPOSES.has(b.purpose))
        ? Number((await db.query<{ n: string }>("SELECT count(*) AS n FROM task_reports WHERE task_id = $1", [b.taskId])).rows[0]?.n ?? 0)
        : 0;
      const redo = b.taskId && sentBack > 0 && HARD_PURPOSES.has(b.purpose)
        ? redoRoom(inputChars, limits.maxUsd - (await taskAllowance(db, b.taskId, limits)).usd, model.model, config.AGENT_MODEL_STRONG)
        : null;
      const route = routeFor(b.purpose, sentBack, { ...config, ...(redo && !redo.strong ? { AGENT_MODEL_STRONG: "" } : {}), localEnabled: local.enabled });

      // 0. Basic work: the free local model first. Nothing is reserved or spent; the agent's rights and the stop still apply.
      if (route.local) {
        if (await local.busy()) return reply.code(503).send({ error: "model_unavailable", detail: "The graphics card is busy with a video render; the local model waits for it." });
        const pre = await withTransaction(db, async (tx) => {
          let target: Target | null = null;
          if (b.taskId) {
            const on = await taskFor(tx, agentId, b.taskId);
            target = on ? taskTarget(on.task) : null;
            if (on && !on.reviewing) {
              const allowed = await checkAllowance(tx, agentId, "model.invoke", b.taskId, limits);
              if (!allowed.ok) return allowed;
            }
          } else target = await meetingFor(tx, agentId, b.meetingId!);
          if (!target) return { ok: false as const, reason: "task_not_found_or_not_yours" };
          return authorise(tx, agentId, config.STOP_FILE, usdPerEur, {
            capability: "model.invoke", scope: { type: "provider", id: "anthropic" }, payload: { purpose: b.purpose, model: local.model },
            target, provider: "ollama",
          });
        });
        if (!pre.ok) return refuse(reply, pre.reason);
        const started = Date.now();
        try {
          const r = await local.complete({ system, messages, maxTokens: b.maxTokens, effort: b.effort, jsonSchema: b.jsonSchema });
          await withTransaction(db, async (tx) => {
            if (b.taskId) {
              await recordUses(tx, lessons, b.taskId);
              await recordVersion(tx, agentId, b.taskId, b.purpose, told.own?.id ?? null);
            }
            await tx.query(
              `INSERT INTO cost_entries (kind, agent_id, task_id, meeting_id, provider, model, tokens_in, tokens_out, runtime_ms, amount, currency, source)
               VALUES ('actual', $1, $2, $3, 'ollama', $4, $5, $6, $7, 0, 'USD', 'local model on the owner''s PC, free')`,
              [agentId, b.taskId ?? null, b.meetingId ?? null, r.model, r.usage.input_tokens, r.usage.output_tokens, Date.now() - started],
            );
            await recordAudit(tx, {
              actorType: "agent", actorId: agentId, action: "gateway.model.invoke", targetType: b.taskId ? "task" : "townhall", targetId: (b.taskId ?? b.meetingId)!,
              args: { purpose: b.purpose, model: r.model, local: true, ...(told.own ? { instructions: told.own.no } : {}), ...(lessons.length ? { lessons: lessons.map((l) => l.id) } : {}), ...(notes.length ? { notes: notes.length } : {}), ...(facts.length ? { facts: facts.map((f) => f.id) } : {}), ...(memory.length ? { memory: memory.map((m) => m.id) } : {}), costUsd: 0, tokensOut: r.usage.output_tokens },
              outcome: "succeeded",
            });
          });
          if (tracer.enabled) tracer.record({ agentId, taskId: b.taskId ?? null, meetingId: b.meetingId ?? null, purpose: b.purpose, start: started, end: Date.now(), input: { system, messages }, model: r.model, usage: { input: r.usage.input_tokens, output: r.usage.output_tokens, cacheRead: 0, cacheWrite: 0 }, costUsd: 0, output: r.text });
          return { text: r.text, model: r.model, stopReason: r.stopReason, costUsd: 0, local: true };
        } catch (e) {
          // Not there, or no usable answer: say so in the log, then do the step on Claude as before.
          await recordAudit(db, {
            actorType: "agent", actorId: agentId, action: "gateway.model.invoke", targetType: b.taskId ? "task" : "townhall", targetId: (b.taskId ?? b.meetingId)!,
            args: { purpose: b.purpose, model: local.model, local: true, costUsd: 0, error: (e as Error).message, fallback: route.claude ?? model.model, ...(e instanceof LocalDown ? { provider: "local_down" } : {}) },
            outcome: "failed",
          });
        }
      }
      const routed = route.claude;
      const audited = { ...(told.own ? { instructions: told.own.no } : {}), ...(lessons.length ? { lessons: lessons.map((l) => l.id) } : {}), ...(notes.length ? { notes: notes.length } : {}), ...(facts.length ? { facts: facts.map((f) => f.id) } : {}), ...(memory.length ? { memory: memory.map((m) => m.id) } : {}) };

      // Half price: was this very call sent before? Then its answer is here, or on its way.
      const { purpose, taskId, meetingId, ...request } = b;
      const hash = askHash({ agentId, taskId, meetingId, purpose, request });
      const sent = await openAsk(db, hash);
      if (sent) {
        const may = await withTransaction(db, async (tx) => {
          const target = b.taskId ? await taskFor(tx, agentId, b.taskId).then((on) => (on ? taskTarget(on.task) : null)) : await meetingFor(tx, agentId, b.meetingId!);
          if (!target) return { ok: false as const, reason: "task_not_found_or_not_yours" };
          return authorise(tx, agentId, config.STOP_FILE, usdPerEur, { capability: "model.invoke", scope: { type: "provider", id: "anthropic" }, payload: { purpose: b.purpose, pickUp: true }, target });
        });
        if (!may.ok) return refuse(reply, may.reason);
        if (sent.status === "sending" || sent.status === "waiting") return reply.code(202).send({ pending: true });
        const mine = await pickUp(db, sent.id);
        if (mine && sent.status === "ready" && sent.answer) return { text: sent.answer.text, model: sent.answer.model, stopReason: sent.answer.stopReason, costUsd: Number(sent.cost.toFixed(6)) };
      }
      // Planning and picking pages cost next to nothing on the light model, so they never wait. A call that failed at half price is made now.
      const later = !sent && !!model.batch && !LIGHT_PURPOSES.has(b.purpose) && await canWait(db, b);
      // Worst case: a decline on a cheaper routed model (Haiku or Sonnet) is done again on the main model.
      const estimate = later ? HALF * upperBoundUsd(routed ?? model.model, inputChars, b.maxTokens)
        : upperBoundUsd(model.model, inputChars, b.maxTokens) + (routed ? upperBoundUsd(routed, inputChars, b.maxTokens) : 0);

      // 1. Check and reserve the worst case on every budget in the chain.
      const pre = await withTransaction(db, async (tx) => {
        let target: Target | null = null;
        if (b.taskId) {
          const on = await taskFor(tx, agentId, b.taskId);
          target = on ? taskTarget(on.task) : null;
          if (on && !on.reviewing) {
            const allowed = await checkAllowance(tx, agentId, "model.invoke", b.taskId, limits, b.purpose === "plan code change" && redo?.start === false);
            if (!allowed.ok) return allowed;
          }
        } else target = await meetingFor(tx, agentId, b.meetingId!);
        if (!target) return { ok: false as const, reason: "task_not_found_or_not_yours" };
        const auth = await authorise(tx, agentId, config.STOP_FILE, usdPerEur, {
          capability: "model.invoke", scope: { type: "provider", id: "anthropic" }, payload: { purpose: b.purpose, model: routed ?? model.model },
          target, provider: "anthropic", costUsd: estimate,
        });
        if (!auth.ok) return auth;
        // The day's share: what is spent and held this month is compared with what the month allows by now,
        // before this call's own hold, so one big call still fits on the 1st. Free local calls never get here.
        if (config.DAILY_PACE === "on") {
          const pace = await budgetPace(tx, clock());
          const why = paceRefusal(pace, await workKind(tx, target, b.taskId));
          if (why) {
            await recordAudit(tx, {
              actorType: "agent", actorId: agentId, action: "gateway.model.invoke", targetType: target.type, targetId: target.id,
              args: { reason: "daily_pace_reached", why, purpose: b.purpose, spent: pace.spent, allowedByNow: pace.allowedByToday }, outcome: "refused",
            });
            return { ok: false as const, reason: "daily_pace_reached" };
          }
        }
        for (const bud of auth.value.budgets) {
          await tx.query("UPDATE budgets SET committed = committed + $2, updated_at = now() WHERE id = $1", [bud.id, bud.currency === "USD" ? estimate : estimate / usdPerEur]);
        }
        let laterId: string | null = null;
        if (later) {
          const holds = auth.value.budgets.map((bud) => ({ id: bud.id, amount: bud.currency === "USD" ? estimate : estimate / usdPerEur }));
          laterId = (await tx.query<{ id: string }>(
            `INSERT INTO model_batches (agent_id, task_id, meeting_id, purpose, request_hash, args, holds) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
            [agentId, b.taskId ?? null, b.meetingId ?? null, b.purpose, hash, JSON.stringify({ model: routed ?? model.model, ...audited }), JSON.stringify(holds)])).rows[0]!.id;
        }
        return { ok: true as const, budgets: auth.value.budgets, laterId };
      });
      if (!pre.ok) return refuse(reply, pre.reason);

      if (pre.laterId) {
        try {
          const batchId = await model.batch!.submit({ system, messages, maxTokens: b.maxTokens, effort: b.effort, jsonSchema: b.jsonSchema, model: routed });
          await withTransaction(db, async (tx) => {
            await tx.query("UPDATE model_batches SET status = 'waiting', batch_id = $2 WHERE id = $1", [pre.laterId, batchId]);
            if (b.taskId) {
              await recordUses(tx, lessons, b.taskId);
              await recordVersion(tx, agentId, b.taskId, b.purpose, told.own?.id ?? null);
            }
          });
          return reply.code(202).send({ pending: true });
        } catch (e) {
          await takeBack(db, pre.laterId);
          const down = providerProblem(e);
          const failure = down?.detail ?? `Model call failed: ${(e as Error).message}`;
          await recordAudit(db, {
            actorType: "agent", actorId: agentId, action: "gateway.model.invoke", targetType: b.taskId ? "task" : "townhall", targetId: (b.taskId ?? b.meetingId)!,
            args: { purpose: b.purpose, model: routed ?? model.model, halfPrice: true, costUsd: 0, error: failure, ...(down ? { provider: down.cause } : {}) }, outcome: "failed",
          });
          return down ? reply.code(503).send({ error: "model_unavailable", detail: down.detail }) : reply.code(502).send({ error: "model_failed", detail: failure });
        }
      }

      // 2. Call the model outside the transaction.
      const started = Date.now();
      let result: Awaited<ReturnType<typeof model.complete>> | null = null;
      let failure: string | null = null;
      let down: ReturnType<typeof providerProblem> = null;
      /** Declined calls are billed too; they are booked alongside the answer. */
      const declined: Array<{ model: string; usage: ModelResult["usage"] }> = [];
      const ask = (m: string | undefined) => model.complete({ system, messages, maxTokens: b.maxTokens, effort: b.effort, jsonSchema: b.jsonSchema, model: m, cacheChars: b.cacheChars });
      for (const m of routed ? [routed, undefined] : [undefined]) {
        try {
          result = await ask(m);
          failure = null;
          break;
        } catch (e) {
          down = providerProblem(e);
          failure = down ? down.detail : e instanceof ModelUnavailable ? e.message : `Model call failed: ${(e as Error).message}`;
          if (e instanceof ModelUnavailable && e.spent) declined.push(e.spent);
          // Only a safety decline on the cheaper routed model moves the step up to the main model.
          if (!(m && e instanceof ModelUnavailable && e.refusal)) break;
        }
      }

      // 3. Release the reservation, book what it really cost, log it.
      const declinedUsd = declined.reduce((n, d) => n + costUsd(d.model, d.usage), 0);
      const actual = (result ? costUsd(result.model, result.usage) : 0) + declinedUsd;
      await withTransaction(db, async (tx) => {
        for (const bud of pre.budgets) {
          const k = bud.currency === "USD" ? 1 : 1 / usdPerEur;
          await tx.query(
            "UPDATE budgets SET committed = GREATEST(0, committed - $2), spent_actual = spent_actual + $3, updated_at = now() WHERE id = $1",
            [bud.id, estimate * k, actual * k],
          );
        }
        for (const d of declined) {
          await tx.query(
            `INSERT INTO cost_entries (kind, agent_id, task_id, meeting_id, provider, model, tokens_in, tokens_out, runtime_ms, amount, currency, source)
             VALUES ('actual', $1, $2, $7, 'anthropic', $3, $4, $5, 0, $6, 'USD', 'anthropic usage, declined call')`,
            [agentId, b.taskId ?? null, d.model, d.usage.input_tokens + (d.usage.cache_read_input_tokens ?? 0) + (d.usage.cache_creation_input_tokens ?? 0),
             d.usage.output_tokens, costUsd(d.model, d.usage).toFixed(6), b.meetingId ?? null],
          );
        }
        if (result) {
          if (b.taskId) {
            await recordUses(tx, lessons, b.taskId);
            await recordVersion(tx, agentId, b.taskId, b.purpose, told.own?.id ?? null);
          }
          await tx.query(
            `INSERT INTO cost_entries (kind, agent_id, task_id, meeting_id, provider, model, tokens_in, tokens_out, runtime_ms, amount, currency, source)
             VALUES ('actual', $1, $2, $9, 'anthropic', $3, $4, $5, $6, $7, 'USD', $8)`,
            [agentId, b.taskId ?? null, result.model,
             result.usage.input_tokens + (result.usage.cache_read_input_tokens ?? 0) + (result.usage.cache_creation_input_tokens ?? 0),
             result.usage.output_tokens, Date.now() - started, costUsd(result.model, result.usage).toFixed(6), `anthropic usage, message ${result.id}`, b.meetingId ?? null],
          );
        }
        await recordAudit(tx, {
          actorType: "agent", actorId: agentId, action: "gateway.model.invoke", targetType: b.taskId ? "task" : "townhall", targetId: (b.taskId ?? b.meetingId)!,
          args: { purpose: b.purpose, model: result?.model ?? routed ?? model.model, ...audited, ...(declined.length ? { declinedOn: declined.map((d) => d.model) } : {}), costUsd: Number(actual.toFixed(6)), tokensOut: result?.usage.output_tokens ?? 0, ...(failure ? { error: failure } : {}), ...(down ? { provider: down.cause } : {}) },
          outcome: result ? "succeeded" : "failed",
        });
      });
      if (tracer.enabled) {
        const ended = Date.now();
        const base = { agentId, taskId: b.taskId ?? null, meetingId: b.meetingId ?? null, purpose: b.purpose, start: started, end: ended, input: { system, messages } };
        const usage = (u: ModelResult["usage"]) => ({ input: u.input_tokens, output: u.output_tokens, cacheRead: u.cache_read_input_tokens ?? 0, cacheWrite: u.cache_creation_input_tokens ?? 0 });
        for (const d of declined) tracer.record({ ...base, model: d.model, usage: usage(d.usage), costUsd: costUsd(d.model, d.usage), declined: true });
        if (result) tracer.record({ ...base, model: result.model, usage: usage(result.usage), costUsd: costUsd(result.model, result.usage), output: result.text });
        else tracer.record({ ...base, model: routed ?? model.model, usage: { input: 0, output: 0 }, costUsd: 0, error: failure });
      }
      // The provider answers nobody: the agent waits and asks again, and nothing is wrong with its task.
      if (down) return reply.code(503).send({ error: "model_unavailable", detail: down.detail });
      if (!result) return reply.code(502).send({ error: "model_failed", detail: failure });
      return { text: result.text, model: result.model, stopReason: result.stopReason, costUsd: Number(actual.toFixed(6)) };
    });

    // ---- Web search ----------------------------------------------------------
    app.post("/web/search", async (req, reply) => {
      const agentId = me(req);
      const b = SearchBody.parse(req.body);
      const pre = await withTransaction(db, async (tx) => {
        const on = await taskFor(tx, agentId, b.taskId);
        if (!on) return { ok: false as const, reason: "task_not_found_or_not_yours" };
        const allowed = await checkAllowance(tx, agentId, "web.search", b.taskId, limits);
        if (!allowed.ok) return allowed;
        return authorise(tx, agentId, config.STOP_FILE, usdPerEur, { capability: "web.search", scope: { type: "global", id: "*" }, payload: { query: b.query }, target: taskTarget(on.task) });
      });
      if (!pre.ok) return refuse(reply, pre.reason);
      try {
        const hits = await search.search(b.query, b.max);
        await recordAudit(db, { actorType: "agent", actorId: agentId, action: "gateway.web.search", targetType: "task", targetId: b.taskId, args: { query: b.query, results: hits.length }, outcome: "succeeded" });
        return { results: hits };
      } catch (e) {
        const code = e instanceof GatewayError ? e.code : "search_failed";
        await recordAudit(db, { actorType: "agent", actorId: agentId, action: "gateway.web.search", targetType: "task", targetId: b.taskId, args: { query: b.query, error: code }, outcome: "failed" });
        return reply.code(502).send({ error: code, detail: (e as Error).message });
      }
    });

    // ---- Web fetch -----------------------------------------------------------
    app.post("/web/fetch", async (req, reply) => {
      const agentId = me(req);
      const b = FetchBody.parse(req.body);
      let host = "";
      try { host = new URL(b.url).hostname; } catch { /* zod checked */ }
      const pre = await withTransaction(db, async (tx) => {
        const on = await taskFor(tx, agentId, b.taskId);
        if (!on) return { ok: false as const, reason: "task_not_found_or_not_yours" };
        const allowed = await checkAllowance(tx, agentId, "web.fetch", b.taskId, limits);
        if (!allowed.ok) return allowed;
        return authorise(tx, agentId, config.STOP_FILE, usdPerEur, { capability: "web.fetch", scope: { type: "domain", id: host }, payload: { url: b.url }, target: taskTarget(on.task) });
      });
      if (!pre.ok) return refuse(reply, pre.reason);
      try {
        const page = await fetchPage(b.url);
        const row = await db.query<{ id: string }>(
          `INSERT INTO task_sources (task_id, url, final_url, title, content, sha256, fetched_by) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
          [b.taskId, page.url, page.finalUrl, page.title, page.text, createHash("sha256").update(page.text).digest("hex"), agentId],
        );
        await recordAudit(db, { actorType: "agent", actorId: agentId, action: "gateway.web.fetch", targetType: "task", targetId: b.taskId, args: { url: page.finalUrl, chars: page.text.length, ...(page.reader ? { reader: page.reader } : {}) }, outcome: "succeeded" });
        return { sourceId: row.rows[0]!.id, url: page.url, finalUrl: page.finalUrl, title: page.title, truncated: page.truncated, untrustedText: page.text };
      } catch (e) {
        const code = e instanceof GatewayError ? e.code : "fetch_failed";
        await recordAudit(db, { actorType: "agent", actorId: agentId, action: "gateway.web.fetch", targetType: "task", targetId: b.taskId, args: { url: b.url, error: code }, outcome: code === "private_address" ? "refused" : "failed" });
        return reply.code(code === "private_address" || code === "bad_url" ? 400 : 502).send({ error: code, detail: (e as Error).message });
      }
    });

    // ---- Task context, sources and reports --------------------------------
    // Work waiting for this agent: tasks it leads or is assigned (open), or reviews (auditors).
    // Work of a project that is paused or has spent its budget is held back: offered, it would only be
    // refused, and an agent stops at a refusal, so all its other tasks would wait behind it.
    // The same for a paused agent (the Chief of Staff waits until nobody has open work), and for a stopped department: its hand-ins could be reviewed (and paid) but the verdict not saved.
    const heldBack = `EXISTS (SELECT 1 FROM kill_switches k WHERE k.active AND ((k.scope_type = 'project' AND k.scope_id = project_id::text) OR (k.scope_type = 'department' AND k.scope_id = department_id::text) OR (k.scope_type = 'agent' AND k.scope_id = $1::text)))
        OR EXISTS (SELECT 1 FROM budgets b WHERE b.status = 'active' AND b.hard_stop AND b.scope_type = 'project' AND b.scope_id = project_id::text AND b.spent_actual >= b.limit_amount)`;
    app.get("/tasks", async (req) => {
      const agentId = me(req);
      const a = await db.query<{ role: string }>("SELECT role FROM agents WHERE id = $1", [agentId]);
      if (a.rows[0]?.role === "auditor") {
        return (await db.query(
          `SELECT id, title, status FROM tasks WHERE status = 'review' AND NOT ($1 = ANY(assignees)) AND lead_agent_id IS DISTINCT FROM $1 AND NOT (${heldBack}) ORDER BY priority, updated_at`,
          [agentId],
        )).rows;
      }
      return (await db.query(
        `SELECT id, title, status FROM tasks WHERE status IN ('assigned','in_progress') AND $1 = ANY(assignees) AND NOT (${heldBack}) ORDER BY priority, updated_at`,
        [agentId],
      )).rows;
    });

    app.get("/tasks/:id", async (req, reply) => {
      const { id } = Uuid.parse(req.params);
      const on = await taskFor(db, me(req), id);
      if (!on) return refuse(reply, "task_not_found_or_not_yours");
      const { task } = on;
      const fb = await db.query<{ reviewer_outcome: unknown }>("SELECT reviewer_outcome FROM tasks WHERE id = $1", [id]);
      // The built-in departments' agents know their job; a department the owner made has to be explained.
      const d = (await db.query<{ name: string; purpose: string; success_metrics: string[]; operating_rules: string }>("SELECT name, purpose, success_metrics, operating_rules FROM departments WHERE id = $1", [task.department_id])).rows[0]!;
      return { ...(BUILT_IN.has(d.name) ? {} : { department: { name: d.name, purpose: brief(d) } }), id: task.id, title: task.title, purpose: `${task.purpose ?? ""}${await ownerNotes(db, id)}${await waitedResults(db, id)}${await secondTryNote(db, id)}`, acceptanceCriteria: task.acceptance_criteria, status: task.status, reviewing: on.reviewing, reviewerOutcome: fb.rows[0]?.reviewer_outcome ?? null };
    });

    // What the Town already found out on this subject, so the agent looks for what is still missing.
    app.get("/tasks/:id/earlier", async (req, reply) => {
      const { id } = Uuid.parse(req.params);
      const on = await taskFor(db, me(req), id);
      if (!on) return refuse(reply, "task_not_found_or_not_yours");
      return earlierReports(db, id, on.task.title);
    });

    // Where the agent was in this task when it was cut off, and saving where it is now.
    app.get("/tasks/:id/saved", async (req, reply) => {
      const { id } = Uuid.parse(req.params);
      const on = await taskFor(db, me(req), id);
      if (!on || on.reviewing) return refuse(reply, "task_not_found_or_not_yours");
      return { state: (await savedStep(db, id, me(req)))?.state ?? null };
    });
    app.put("/tasks/:id/saved", { bodyLimit: MAX_SAVED_BYTES }, async (req, reply) => {
      const { id } = Uuid.parse(req.params);
      const b = SavedBody.parse(req.body);
      const done = await withTransaction(db, async (tx) => {
        // The lock keeps a step from being saved right after the task was handed in or cancelled.
        await tx.query("SELECT 1 FROM tasks WHERE id = $1 FOR UPDATE", [id]);
        const on = await taskFor(tx, me(req), id);
        if (!on || on.reviewing || on.task.status === "review") return false;
        await saveStep(tx, id, me(req), b.step || "A step", b.state);
        return true;
      });
      return done ? { ok: true } : refuse(reply, "task_not_found_or_not_yours");
    });

    app.get("/tasks/:id/sources", async (req, reply) => {
      const { id } = Uuid.parse(req.params);
      if (!(await taskFor(db, me(req), id))) return refuse(reply, "task_not_found_or_not_yours");
      return (await db.query("SELECT id, url, final_url, title, content AS untrusted_text, fetched_at FROM task_sources WHERE task_id = $1 ORDER BY fetched_at", [id])).rows;
    });

    app.get("/tasks/:id/report", async (req, reply) => {
      const { id } = Uuid.parse(req.params);
      if (!(await taskFor(db, me(req), id))) return refuse(reply, "task_not_found_or_not_yours");
      const r = await db.query("SELECT * FROM task_reports WHERE task_id = $1 ORDER BY version DESC LIMIT 1", [id]);
      return r.rows[0] ?? reply.code(404).send({ error: "no_report_yet" });
    });

    app.post("/tasks/:id/report", async (req, reply) => {
      const agentId = me(req);
      const { id } = Uuid.parse(req.params);
      const b = ReportBody.parse(req.body);
      const result = await withTransaction(db, async (tx) => {
        const on = await taskFor(tx, agentId, id);
        if (!on || on.reviewing) return { ok: false as const, reason: "task_not_found_or_not_yours" };
        const auth = await authorise(tx, agentId, config.STOP_FILE, usdPerEur, { capability: "doc.draft", scope: { type: "department", id: on.task.department_id }, payload: { taskId: id }, target: taskTarget(on.task) });
        if (!auth.ok) return auth;
        const src = await tx.query<{ id: string; url: string; final_url: string }>("SELECT id, url, final_url FROM task_sources WHERE task_id = $1", [id]);
        const checks = checkCitations(b.bodyMd, src.rows.flatMap((s) => [s.url, s.final_url]));
        const v = await tx.query<{ n: number }>("SELECT COALESCE(max(version), 0) + 1 AS n FROM task_reports WHERE task_id = $1", [id]);
        const row = await tx.query(
          `INSERT INTO task_reports (task_id, version, author_id, body_md, source_ids, checks) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, version, checks`,
          [id, v.rows[0]!.n, agentId, b.bodyMd, src.rows.map((s) => s.id), JSON.stringify(checks)],
        );
        await recordAudit(tx, { actorType: "agent", actorId: agentId, action: "report.submit", targetType: "task", targetId: id, args: { version: v.rows[0]!.n, citationsOk: checks.ok, problems: checks.problems.length }, outcome: "succeeded" });
        return { ok: true as const, row: row.rows[0] };
      });
      if (!result.ok) return refuse(reply, result.reason);
      return reply.code(201).send(result.row);
    });
  };
}

