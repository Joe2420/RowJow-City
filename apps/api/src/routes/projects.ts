import type { FastifyPluginAsync } from "fastify";
import type pg from "pg";
import { z } from "zod";
import type { AppDeps } from "../app.js";
import { recordAudit } from "../audit.js";
import { requireOwner } from "../auth.js";
import { withTransaction } from "../db.js";
import { startIdeaResearch } from "../ideas.js";
import { labels, missingFields, startFill } from "../project-fill.js";
import { PROJECT_COLS, projectMoney, REINVEST_PAUSE_DAYS, reinvest, stopRule, type ProjectRow } from "../projects.js";
import { transitionTask } from "./tasks.js";

/**
 * Phase 8 groundwork, owner only: the opportunity pipeline and projects.
 *
 * An idea collects evidence (by hand, or from a Research task), then the owner
 * turns it into a project with everything the master prompt asks for. A
 * project spends nothing until the owner approves it; then it has its own
 * monthly budget (the gateway's budget chain enforces it) and a stop rule the
 * Town checks by itself. Pausing is reversible; killing is the owner's call.
 * Nothing here moves money or talks to anyone outside the Town.
 */

const Text = (max: number) => z.string().trim().max(max);
const Lines = z.array(z.string().trim().min(1).max(300)).max(20);
const Evidence = z.array(z.object({ note: Text(1000).min(3), url: z.string().url().max(500).nullable().default(null), taskId: z.string().uuid().nullable().default(null) })).max(30);
const Eur = z.coerce.number().min(0).max(1_000_000).transform((n) => Math.round(n * 100) / 100);

const OppFields = z.object({
  title: Text(200).min(3),
  problem: Text(2000).default(""),
  customer: Text(1000).default(""),
  idea: Text(2000).default(""),
  departmentId: z.string().uuid().nullable().default(null),
  evidence: Evidence.default([]),
  confidence: z.enum(["low", "medium", "high"]).default("low"),
  expectedCostEur: Eur.nullable().default(null),
  expectedUpside: Text(1000).default(""),
  risks: Lines.default([]),
  validationSteps: Lines.default([]),
});
const OppPatch = OppFields.partial().extend({
  // "approved" only happens by making a project from it.
  status: z.enum(["idea", "researching", "validating", "parked", "dropped"]).optional(),
  decisionNote: Text(2000).optional(),
});

// Only the name is needed (joe, 20 Dec 2026). Research fills in whatever is left empty; the owner still approves.
const Empty = (v: unknown) => (v === "" || v === null ? undefined : v);
const PlanFields = {
  targetProblem: Text(2000).default(""),
  validationMilestone: Text(1000).default(""),
  successMetrics: Lines.default([]),
  risks: Lines.default([]),
  killCriteria: Text(2000).default(""),
  killBy: z.preprocess(Empty, z.string().date().nullable().default(null)),
  maxSpendEur: z.preprocess(Empty, Eur.nullable().default(null)),
  monthlyBudgetEur: z.preprocess(Empty, Eur.nullable().default(null)),
};
const budgetFits = (p: { maxSpendEur?: number | null; monthlyBudgetEur?: number | null }) =>
  p.maxSpendEur == null || p.monthlyBudgetEur == null || p.monthlyBudgetEur <= p.maxSpendEur;
const FITS = { message: "the monthly budget can't be more than the total spend limit", path: ["monthlyBudgetEur"] };
const NewProject = z.object({
  opportunityId: z.string().uuid().nullable().default(null),
  name: Text(200).min(3),
  departmentId: z.preprocess(Empty, z.string().uuid().nullable().default(null)),
  ownerName: Text(100).default("owner"),
  ...PlanFields,
}).refine(budgetFits, FITS);
// Editing a proposed project's plan: only the fields sent change.
const EditProject = z.object({
  name: Text(200).min(3).optional(),
  departmentId: z.string().uuid().optional(),
  targetProblem: Text(2000).optional(),
  validationMilestone: Text(1000).optional(),
  successMetrics: Lines.optional(),
  risks: Lines.optional(),
  killCriteria: Text(2000).optional(),
  killBy: z.preprocess(Empty, z.string().date().nullable()).optional(),
  maxSpendEur: z.preprocess(Empty, Eur.nullable()).optional(),
  monthlyBudgetEur: z.preprocess(Empty, Eur.nullable()).optional(),
});
const EDIT_COLUMNS: Record<string, string> = {
  name: "name", departmentId: "department_id", targetProblem: "target_problem", validationMilestone: "validation_milestone",
  successMetrics: "success_metrics", risks: "risk_register", killCriteria: "kill_criteria", killBy: "kill_by", maxSpendEur: "max_spend_eur", monthlyBudgetEur: "monthly_budget_eur",
};

const Reason = z.object({ reason: Text(1000).min(3) });
const Resume = z.object({ killBy: z.string().date().optional(), maxSpendEur: Eur.optional(), note: Text(1000).default("") });
const Validate = z.object({ note: Text(2000).min(10) });
// The budget the owner saw, so a yes never lands on another figure.
const Answer = z.discriminatedUnion("accept", [z.object({ accept: z.literal(true), monthlyBudgetEur: z.number() }), z.object({ accept: z.literal(false) })]);
const Uuid = z.object({ id: z.string().uuid() });

const OPP_COLUMNS: Record<string, string> = {
  title: "title", problem: "problem", customer: "customer", idea: "idea", departmentId: "department_id", evidence: "evidence",
  confidence: "confidence", expectedCostEur: "expected_cost_eur", expectedUpside: "expected_upside", risks: "risks",
  validationSteps: "validation_steps", status: "status", decisionNote: "decision_note",
};
const JSON_COLS = new Set(["evidence", "risks", "validation_steps"]);

export function projectRoutes({ config, db }: AppDeps): FastifyPluginAsync {
  return async (app) => {
    app.addHook("preHandler", requireOwner(db));
    const owner = (req: { principal: { id: string } | null }) => req.principal!.id;
    const audit = (tx: pg.PoolClient, req: { principal: { id: string } | null }, action: string, type: string, id: string, args: Record<string, unknown>) =>
      recordAudit(tx, { actorType: "owner", actorId: owner(req), action, targetType: type, targetId: id, args, outcome: "succeeded" });

    // ---- Opportunity pipeline ------------------------------------------------
    app.get("/opportunities", async () => (await db.query(
      `SELECT o.*, d.name AS department_name, t.status AS research_status
         FROM opportunities o LEFT JOIN departments d ON d.id = o.department_id LEFT JOIN tasks t ON t.id = o.research_task_id
        ORDER BY (o.status IN ('parked','dropped','approved')), o.updated_at DESC LIMIT 200`,
    )).rows);

    app.post("/opportunities", async (req, reply) => {
      const b = OppFields.parse(req.body);
      const row = await withTransaction(db, async (tx) => {
        const r = await tx.query(
          `INSERT INTO opportunities (title, problem, customer, idea, department_id, evidence, confidence, expected_cost_eur, expected_upside, risks, validation_steps, created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
          [b.title, b.problem, b.customer, b.idea, b.departmentId, JSON.stringify(b.evidence), b.confidence, b.expectedCostEur, b.expectedUpside, JSON.stringify(b.risks), JSON.stringify(b.validationSteps), `owner:${owner(req)}`],
        );
        await audit(tx, req, "opportunity.create", "opportunity", r.rows[0].id, { title: b.title });
        return r.rows[0];
      });
      return reply.code(201).send(row);
    });

    app.patch("/opportunities/:id", async (req, reply) => {
      const { id } = Uuid.parse(req.params);
      const b = OppPatch.parse(req.body);
      const keys = Object.keys(b).filter((k) => (b as Record<string, unknown>)[k] !== undefined);
      if (!keys.length) return reply.code(400).send({ error: "nothing_to_change" });
      const row = await withTransaction(db, async (tx) => {
        const cur = (await tx.query<{ status: string }>("SELECT status FROM opportunities WHERE id = $1 FOR UPDATE", [id])).rows[0];
        if (!cur) return null;
        if (cur.status === "approved") return { error: "already_a_project" as const };
        const sets = keys.map((k, i) => `${OPP_COLUMNS[k]} = $${i + 2}`);
        const vals = keys.map((k) => { const v = (b as Record<string, unknown>)[k]; return JSON_COLS.has(OPP_COLUMNS[k]!) ? JSON.stringify(v) : v; });
        const r = await tx.query(`UPDATE opportunities SET ${sets.join(", ")}, updated_at = now() WHERE id = $1 RETURNING *`, [id, ...vals]);
        await audit(tx, req, "opportunity.update", "opportunity", id, { fields: keys, ...(b.status ? { status: b.status } : {}) });
        return r.rows[0];
      });
      if (!row) return reply.code(404).send({ error: "opportunity_not_found" });
      if ("error" in row) return reply.code(409).send(row);
      return row;
    });

    // Ask Research and Strategy to check the idea: demand, competitors, costs, risks, and how to test it cheaply.
    app.post("/opportunities/:id/research", async (req, reply) => {
      const { id } = Uuid.parse(req.params);
      const out = await withTransaction(db, async (tx) => {
        const o = (await tx.query<{ id: string; title: string; problem: string; customer: string; idea: string; department_id: string | null; created_by: string; project_id: string | null; status: string; research_task_id: string | null }>(
          "SELECT id, title, problem, customer, idea, department_id, created_by, project_id, status, research_task_id FROM opportunities WHERE id = $1 FOR UPDATE", [id])).rows[0];
        if (!o) return { code: 404, body: { error: "opportunity_not_found" } };
        if (["approved", "dropped"].includes(o.status)) return { code: 409, body: { error: "opportunity_closed" } };
        if (o.research_task_id) {
          const t = (await tx.query<{ status: string }>("SELECT status FROM tasks WHERE id = $1", [o.research_task_id])).rows[0];
          if (t && !["completed", "approved", "rejected", "cancelled", "archived"].includes(t.status)) return { code: 409, body: { error: "research_running", taskId: o.research_task_id } };
        }
        const made = await startIdeaResearch(tx, config.STOP_FILE, `owner:${owner(req)}`, o);
        if (!made.ok) return { code: 404, body: { error: made.error } };
        const { taskId, assigned } = made;
        return { code: 201, body: { taskId, assigned } };
      });
      return reply.code(out.code).send(out.body);
    });

    // ---- Projects --------------------------------------------------------------
    app.get("/projects", async () => {
      const rows = (await db.query<ProjectRow & { department_name: string }>(
        `SELECT ${PROJECT_COLS}, d.name AS department_name FROM projects p JOIN departments d ON d.id = p.department_id
          ORDER BY (p.status IN ('killed','archived','completed')), p.created_at DESC LIMIT 200`,
      )).rows;
      const money = await projectMoney(db, rows.map((p) => p.id), config.USD_PER_EUR);
      const tasks = (await db.query<{ project_id: string; open: string; done: string }>(
        `SELECT project_id, count(*) FILTER (WHERE status NOT IN ('completed','approved','rejected','cancelled','archived')) AS open,
                count(*) FILTER (WHERE status IN ('completed','approved')) AS done
           FROM tasks WHERE project_id = ANY($1::uuid[]) GROUP BY project_id`, [rows.map((p) => p.id)],
      )).rows;
      const switches = new Set((await db.query<{ scope_id: string }>("SELECT scope_id FROM kill_switches WHERE active AND scope_type = 'project'")).rows.map((r) => r.scope_id));
      const fills = new Map((await db.query<{ id: string; status: string }>("SELECT id, status FROM tasks WHERE id = ANY($1::uuid[])", [rows.map((p) => p.fill_task_id).filter(Boolean)])).rows.map((t) => [t.id, t.status]));
      return rows.map((p) => {
        const m = money.get(p.id)!;
        const s = { totalEur: m.totalEur, monthEur: m.monthEur };
        const cents = (n: number) => Math.round(n * 100) / 100;
        const t = tasks.find((x) => x.project_id === p.id);
        return { ...p, spend: s, money: { earnedEur: m.earnedEur, netEur: cents(m.earnedEur - m.totalEur), last30NetEur: cents(m.earned30Eur - m.spent30Eur) }, reinvest: reinvest(p, m), stopRule: p.status === "active" ? stopRule(p, s) : null, stopped: switches.has(p.id), openTasks: Number(t?.open ?? 0), doneTasks: Number(t?.done ?? 0),
          missing: missingFields(p), researchStatus: p.fill_task_id ? fills.get(p.fill_task_id) ?? null : null };
      });
    });

    app.post("/projects", async (req, reply) => {
      const b = NewProject.parse(req.body);
      const out = await withTransaction(db, async (tx) => {
        let opp: { department_id: string | null } | null = null;
        if (b.opportunityId) {
          const o = (await tx.query<{ status: string; project_id: string | null; department_id: string | null }>("SELECT status, project_id, department_id FROM opportunities WHERE id = $1 FOR UPDATE", [b.opportunityId])).rows[0];
          if (!o) return { code: 404, body: { error: "opportunity_not_found" } };
          if (o.project_id || ["approved", "dropped"].includes(o.status)) return { code: 409, body: { error: "opportunity_closed" } };
          opp = o;
        }
        // No department chosen: the idea's, or Research and Strategy.
        const departmentId = b.departmentId ?? opp?.department_id
          ?? (await tx.query<{ id: string }>("SELECT id FROM departments WHERE name = 'Research and Strategy'")).rows[0]?.id ?? null;
        if (!departmentId || !(await tx.query("SELECT 1 FROM departments WHERE id = $1 AND status <> 'archived'", [departmentId])).rowCount) return { code: 404, body: { error: "department_not_found" } };
        const r = await tx.query<{ id: string; status: string; name: string }>(
          `INSERT INTO projects (department_id, name, target_problem, status, success_metrics, risk_register, kill_criteria, created_by,
                                 opportunity_id, owner_name, validation_milestone, monthly_budget_eur, kill_by, max_spend_eur)
           VALUES ($1,$2,$3,'proposed',$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id, status, name`,
          [departmentId, b.name, b.targetProblem, JSON.stringify(b.successMetrics), JSON.stringify(b.risks), b.killCriteria, `owner:${owner(req)}`,
            b.opportunityId, b.ownerName || "owner", b.validationMilestone, b.monthlyBudgetEur, b.killBy, b.maxSpendEur],
        );
        const p = r.rows[0]!;
        if (b.opportunityId) await tx.query("UPDATE opportunities SET project_id = $2, updated_at = now() WHERE id = $1", [b.opportunityId, p.id]);
        await audit(tx, req, "project.create", "project", p.id, { name: b.name, monthlyBudgetEur: b.monthlyBudgetEur, maxSpendEur: b.maxSpendEur, killBy: b.killBy });
        // Whatever was left empty goes to Research.
        const fill = await startFill(tx, config.STOP_FILE, `owner:${owner(req)}`, p.id);
        const research = fill && "taskId" in fill ? { taskId: fill.taskId, missing: fill.missing } : null;
        return { code: 201, body: { ...p, research } };
      });
      return reply.code(out.code).send(out.body);
    });

    // Change a proposed project's plan, before approving it.
    app.patch("/projects/:id", async (req, reply) => {
      const { id } = Uuid.parse(req.params);
      const b = EditProject.parse(req.body);
      const keys = Object.keys(b).filter((k) => (b as Record<string, unknown>)[k] !== undefined);
      if (!keys.length) return reply.code(400).send({ error: "nothing_to_change" });
      const out = await withTransaction(db, async (tx) => {
        const p = await load(tx, id, ["proposed"]);
        if (!isRow(p)) return p;
        const max = b.maxSpendEur !== undefined ? b.maxSpendEur : p.max_spend_eur === null ? null : Number(p.max_spend_eur);
        const monthly = b.monthlyBudgetEur !== undefined ? b.monthlyBudgetEur : p.monthly_budget_eur === null ? null : Number(p.monthly_budget_eur);
        if (!budgetFits({ maxSpendEur: max, monthlyBudgetEur: monthly })) return { code: 400, body: { error: "monthly_budget_over_total" } };
        if (b.departmentId && !(await tx.query("SELECT 1 FROM departments WHERE id = $1 AND status <> 'archived'", [b.departmentId])).rowCount) return { code: 404, body: { error: "department_not_found" } };
        const vals = keys.map((k) => { const v = (b as Record<string, unknown>)[k]; return k === "successMetrics" || k === "risks" ? JSON.stringify(v) : v; });
        await tx.query(`UPDATE projects SET ${keys.map((k, i) => `${EDIT_COLUMNS[k]} = $${i + 2}`).join(", ")}, updated_at = now() WHERE id = $1`, [id, ...vals]);
        const now = (await tx.query<ProjectRow>(`SELECT ${PROJECT_COLS} FROM projects p WHERE p.id = $1`, [id])).rows[0]!;
        const missing = missingFields(now);
        await tx.query("UPDATE projects SET status_note = $2 WHERE id = $1", [id, missing.length ? `Still empty: ${labels(missing)}.` : ""]);
        await audit(tx, req, "project.update", "project", id, { fields: keys });
        return { code: 200, body: { ok: true, missing } };
      });
      return reply.code(out.code).send(out.body);
    });

    // Ask Research again for whatever is still empty.
    app.post("/projects/:id/research", async (req, reply) => {
      const { id } = Uuid.parse(req.params);
      const out = await withTransaction(db, async (tx) => {
        const p = await load(tx, id, ["proposed"]);
        if (!isRow(p)) return p;
        const running = (await tx.query<{ status: string }>("SELECT t.status FROM projects p JOIN tasks t ON t.id = p.fill_task_id WHERE p.id = $1", [id])).rows[0];
        if (running && !["approved", "completed", "rejected", "cancelled", "archived"].includes(running.status)) return { code: 409, body: { error: "research_running" } };
        const fill = await startFill(tx, config.STOP_FILE, `owner:${owner(req)}`, id);
        if (!fill) return { code: 409, body: { error: "nothing_missing" } };
        if ("error" in fill) return { code: 404, body: { error: fill.error } };
        return { code: 201, body: fill };
      });
      return reply.code(out.code).send(out.body);
    });

    /** Loads a project for a change, or answers 404/409. */
    async function load(tx: pg.PoolClient, id: string, allowed: string[]): Promise<ProjectRow | { code: number; body: { error: string } }> {
      const p = (await tx.query<ProjectRow>(`SELECT ${PROJECT_COLS} FROM projects p WHERE p.id = $1 FOR UPDATE`, [id])).rows[0];
      if (!p) return { code: 404, body: { error: "project_not_found" } };
      if (!allowed.includes(p.status)) return { code: 409, body: { error: `project_is_${p.status}` } };
      return p;
    }
    const isRow = (x: ProjectRow | { code: number }): x is ProjectRow => !("code" in x);

    // Approve: the project may now spend, inside its own monthly budget (hard stop).
    app.post("/projects/:id/approve", async (req, reply) => {
      const { id } = Uuid.parse(req.params);
      const out = await withTransaction(db, async (tx) => {
        const p = await load(tx, id, ["proposed"]);
        if (!isRow(p)) return p;
        // A project spends only with a full plan: a budget, a deadline and a stop rule.
        const missing = missingFields(p);
        if (missing.length) return { code: 409, body: { error: "plan_incomplete", missing, detail: `Still empty: ${labels(missing)}.` } };
        await tx.query("UPDATE projects SET status = 'active', approved_at = now(), status_note = '', updated_at = now() WHERE id = $1", [id]);
        await tx.query(
          `INSERT INTO budgets (scope_type, scope_id, period, currency, limit_amount, hard_stop, period_start)
           VALUES ('project', $1, 'monthly', 'EUR', $2, true, date_trunc('month', now())::date)
           ON CONFLICT (scope_type, scope_id, period) DO UPDATE SET limit_amount = EXCLUDED.limit_amount, status = 'active', updated_at = now()`,
          [id, p.monthly_budget_eur ?? 0],
        );
        if (p.opportunity_id) await tx.query("UPDATE opportunities SET status = 'approved', updated_at = now() WHERE id = $1", [p.opportunity_id]);
        await audit(tx, req, "project.approve", "project", id, { monthlyBudgetEur: Number(p.monthly_budget_eur ?? 0) });
        return { code: 200, body: { ok: true } };
      });
      return reply.code(out.code).send(out.body);
    });

    app.post("/projects/:id/pause", async (req, reply) => {
      const { id } = Uuid.parse(req.params);
      const { reason } = Reason.parse(req.body);
      const out = await withTransaction(db, async (tx) => {
        const p = await load(tx, id, ["active"]);
        if (!isRow(p)) return p;
        await tx.query("UPDATE projects SET status = 'paused', status_note = $2, updated_at = now() WHERE id = $1", [id, `Paused by the owner: ${reason}`]);
        await tx.query("INSERT INTO kill_switches (scope_type, scope_id, reason, set_by) VALUES ('project', $1, $2, $3)", [id, `Paused: ${reason}`, `owner:${owner(req)}`]);
        await audit(tx, req, "project.pause", "project", id, { reason });
        return { code: 200, body: { ok: true } };
      });
      return reply.code(out.code).send(out.body);
    });

    // Resume: clears the project's switches. Refused while its stop rule would pause it again.
    app.post("/projects/:id/resume", async (req, reply) => {
      const { id } = Uuid.parse(req.params);
      const b = Resume.parse(req.body ?? {});
      const out = await withTransaction(db, async (tx) => {
        const p = await load(tx, id, ["paused"]);
        if (!isRow(p)) return p;
        const next = { ...p, kill_by: b.killBy ?? p.kill_by, max_spend_eur: b.maxSpendEur !== undefined ? String(b.maxSpendEur) : p.max_spend_eur };
        const spend = (await projectMoney(tx, [id], config.USD_PER_EUR)).get(id)!;
        const still = stopRule(next, spend);
        if (still) return { code: 409, body: { error: "stop_rule_still_hit", detail: `It ${still}. Give a new deadline or spend limit to resume it.` } };
        await tx.query("UPDATE projects SET status = 'active', kill_by = $2, max_spend_eur = $3, status_note = $4, updated_at = now() WHERE id = $1", [id, next.kill_by, next.max_spend_eur, b.note ? `Resumed: ${b.note}` : ""]);
        await tx.query("UPDATE kill_switches SET active = false, cleared_at = now() WHERE active AND scope_type = 'project' AND scope_id = $1", [id]);
        await audit(tx, req, "project.resume", "project", id, { killBy: next.kill_by, maxSpendEur: next.max_spend_eur, note: b.note });
        return { code: 200, body: { ok: true } };
      });
      return reply.code(out.code).send(out.body);
    });

    // Answer the Town's suggestion to put more or less money into a project.
    app.post("/projects/:id/reinvest", async (req, reply) => {
      const { id } = Uuid.parse(req.params);
      const b = Answer.parse(req.body);
      const out = await withTransaction(db, async (tx) => {
        const p = await load(tx, id, ["active"]);
        if (!isRow(p)) return p;
        const now = reinvest(p, (await projectMoney(tx, [id], config.USD_PER_EUR)).get(id)!);
        if (!now || (b.accept && now.to !== b.monthlyBudgetEur)) return { code: 409, body: { error: "suggestion_changed", detail: "The project's numbers changed. Look at the new suggestion first." } };
        if (b.accept) {
          await tx.query("UPDATE projects SET monthly_budget_eur = $2, max_spend_eur = $3 WHERE id = $1", [id, now.to, now.maxSpendEur]);
          await tx.query("UPDATE budgets SET limit_amount = $2, updated_at = now() WHERE scope_type = 'project' AND scope_id = $1 AND period = 'monthly'", [id, now.to]);
        }
        await tx.query("UPDATE projects SET reinvest_after = now() + make_interval(days => $2), updated_at = now() WHERE id = $1", [id, REINVEST_PAUSE_DAYS]);
        await audit(tx, req, "project.reinvest", "project", id, { accepted: b.accept, ...now });
        return { code: 200, body: { ok: true } };
      });
      return reply.code(out.code).send(out.body);
    });

    app.post("/projects/:id/validate", async (req, reply) => {
      const { id } = Uuid.parse(req.params);
      const { note } = Validate.parse(req.body);
      const out = await withTransaction(db, async (tx) => {
        const p = await load(tx, id, ["active", "paused"]);
        if (!isRow(p)) return p;
        await tx.query("UPDATE projects SET validated_at = now(), validation_note = $2, updated_at = now() WHERE id = $1", [id, note]);
        await audit(tx, req, "project.validate", "project", id, { note: note.slice(0, 300) });
        return { code: 200, body: { ok: true } };
      });
      return reply.code(out.code).send(out.body);
    });

    // Kill: final. The project's switch stays on, its budget closes, open tasks are cancelled.
    app.post("/projects/:id/kill", async (req, reply) => {
      const { id } = Uuid.parse(req.params);
      const { reason } = Reason.parse(req.body);
      const out = await withTransaction(db, async (tx) => {
        const p = await load(tx, id, ["proposed", "active", "paused"]);
        if (!isRow(p)) return p;
        await tx.query("UPDATE projects SET status = 'killed', status_note = $2, updated_at = now() WHERE id = $1", [id, `Killed by the owner: ${reason}`]);
        if (!(await tx.query("SELECT 1 FROM kill_switches WHERE active AND scope_type = 'project' AND scope_id = $1", [id])).rowCount) {
          await tx.query("INSERT INTO kill_switches (scope_type, scope_id, reason, set_by) VALUES ('project', $1, $2, $3)", [id, `Killed: ${reason}`, `owner:${owner(req)}`]);
        }
        await tx.query("UPDATE budgets SET status = 'closed', updated_at = now() WHERE scope_type = 'project' AND scope_id = $1", [id]);
        // The idea behind it is dropped with the reason, so the Chief of Staff doesn't suggest it again.
        await tx.query("UPDATE opportunities SET status = 'dropped', decision_note = $2, updated_at = now() WHERE project_id = $1", [id, `The owner stopped the project: ${reason}`]);
        const open = (await tx.query<{ id: string }>("SELECT id FROM tasks WHERE project_id = $1 AND status NOT IN ('completed','approved','rejected','cancelled','archived')", [id])).rows;
        let cancelled = 0;
        for (const t of open) if ((await transitionTask(tx, config.STOP_FILE, t.id, "cancelled", { kind: "owner" }, { actorType: "owner", actorId: owner(req) })).ok) cancelled++;
        await audit(tx, req, "project.kill", "project", id, { reason, cancelledTasks: cancelled });
        return { code: 200, body: { ok: true, cancelledTasks: cancelled } };
      });
      return reply.code(out.code).send(out.body);
    });
  };
}

