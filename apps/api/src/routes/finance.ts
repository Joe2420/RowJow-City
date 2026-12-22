import { createHash } from "node:crypto";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import type { AppDeps } from "../app.js";
import { recordAudit } from "../audit.js";
import { requireAgent, requireOwner } from "../auth.js";
import type { Queryable } from "../db.js";
import { withTransaction } from "../db.js";
import { departmentPnl, monthRange, type MoneyFigures } from "../ledger.js";
import { allStats } from "../paper/desk.js";
import { transitionTask } from "./tasks.js";
import { authorise, refuse, taskFor, taskTarget } from "./gateway.js";

/**
 * Finance and Operations (Phase 7). The Finance Analyst reads the Town's
 * money records and writes a plain report for the owner: what each
 * department earned and spent, how fast the model budget is going, and the
 * paper results kept apart from real money. Read only: agents can never
 * write to the ledger (income booking stays with the owner), and no finance
 * capability spends or moves money.
 */

export const FINANCE = "Finance and Operations";
const Uuid = z.object({ id: z.string().uuid() });
const SubmitBody = z.object({ summaryMd: z.string().min(20).max(20_000) });

export const FINANCE_TASK = {
  title: "Finance report: this month so far",
  purpose: "A short, honest picture of the Town's money for the owner: what each department earned and spent, the model budget pace, and paper results kept apart from real money.",
  acceptance: [
    "Use only the figures the Town gives you; never estimate a number it does not give.",
    "Keep actual, forecast and paper apart, and say plainly that paper and demo results are not income.",
    "Say whether the model budget is on pace for the month, and which departments and tasks used the most.",
    "End with up to 3 suggestions that need no new spending.",
  ].join("\n"),
};

const nonzero = (f: MoneyFigures) => Object.values(f).some((v) => Math.abs(v) >= 0.005);

/** Everything the analyst may see, gathered by the Town. The same object is shown to the Auditor and summarised in the report. */
export async function financeFigures(db: Queryable, usdPerEur: number, now = new Date()) {
  const month = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
  const { from, to } = monthRange(month);
  const prev = monthRange(undefined, new Date(from.getTime() - 86_400_000));
  const pnl = await departmentPnl(db, from, to, usdPerEur);
  const last = await departmentPnl(db, prev.from, prev.to, usdPerEur);

  const spend = await db.query<{ usd: string; calls: string }>(
    "SELECT COALESCE(sum(amount), 0) AS usd, count(*) AS calls FROM cost_entries WHERE currency = 'USD' AND provider = 'anthropic' AND occurred_at >= $1 AND occurred_at < $2",
    [from, to],
  );
  const cap = await db.query<{ limit_amount: string }>(
    "SELECT limit_amount FROM budgets WHERE scope_type = 'provider' AND scope_id = 'anthropic' AND currency = 'USD' AND period = 'monthly' AND status = 'active' LIMIT 1",
  );
  const byDept = await db.query<{ name: string | null; usd: string; tasks: string }>(
    `SELECT d.name, sum(c.amount) AS usd, count(DISTINCT c.task_id) AS tasks
       FROM cost_entries c LEFT JOIN tasks t ON t.id = c.task_id LEFT JOIN departments d ON d.id = t.department_id
      WHERE c.currency = 'USD' AND c.occurred_at >= $1 AND c.occurred_at < $2
      GROUP BY d.name ORDER BY sum(c.amount) DESC`,
    [from, to],
  );
  const topTasks = await db.query<{ title: string; status: string; usd: string; calls: string }>(
    `SELECT t.title, t.status, sum(c.amount) AS usd, count(*) AS calls
       FROM cost_entries c JOIN tasks t ON t.id = c.task_id
      WHERE c.currency = 'USD' AND c.occurred_at >= $1 AND c.occurred_at < $2
      GROUP BY t.id, t.title, t.status ORDER BY sum(c.amount) DESC LIMIT 5`,
    [from, to],
  );
  const usd = Number(spend.rows[0]?.usd ?? 0);
  const capUsd = cap.rows[0] ? Number(cap.rows[0].limit_amount) : null;
  const daysIn = Math.round((to.getTime() - from.getTime()) / 86_400_000);
  const daysGone = Math.min(daysIn, Math.max(1, (now.getTime() - from.getTime()) / 86_400_000));
  const projected = (usd / daysGone) * daysIn;
  const r2 = (x: number) => Math.round(x * 100) / 100;

  return {
    month,
    currency: "EUR" as const,
    note: "Money in EUR from the ledger (USD converted at the Town's estimate). Model costs are tracked in USD.",
    departments: pnl.departments.filter((d) => nonzero(d.own)).map((d) => ({ name: d.name, ...d.own, trailing30Net: d.trailing30Net })),
    town: pnl.town,
    lastMonth: { month: prev.from.toISOString().slice(0, 7), town: last.town },
    model: {
      spentUsd: r2(usd),
      calls: Number(spend.rows[0]?.calls ?? 0),
      capUsd,
      projectedUsd: r2(projected),
      onPace: capUsd === null ? null : projected <= capUsd,
      daysGone: Math.floor(daysGone),
      daysInMonth: daysIn,
      byDepartment: byDept.rows.map((r) => ({ department: r.name ?? "Town (no task)", usd: r2(Number(r.usd)), tasks: Number(r.tasks) })),
      topTasks: topTasks.rows.map((r) => ({ title: r.title, status: r.status, usd: r2(Number(r.usd)), calls: Number(r.calls) })),
    },
    paper: {
      note: "Paper and demo results. Never income.",
      botDemoTrades: { trades: pnl.paper.trades, winRate: pnl.paper.winRate, pnl: pnl.paper.pnl },
      paperDesk: await allStats(db),
    },
  };
}
export type FinanceFigures = Awaited<ReturnType<typeof financeFigures>>;

/** The figures as Markdown, written by the Town (not the model) and appended to every finance report. */
export function figuresMd(f: FinanceFigures): string {
  const e = (n: number) => `EUR ${n.toFixed(2)}`;
  const m = f.model;
  return [
    `## Figures from the Town's records (${f.month})`,
    `- Town, actual: revenue ${e(f.town.revenue)}, costs ${e(f.town.costs)}, net ${e(f.town.net)}. Forecast revenue ${e(f.town.forecastRevenue)}, forecast costs ${e(f.town.forecastCosts)}.`,
    `- Last month (${f.lastMonth.month}), actual net: ${e(f.lastMonth.town.net)}.`,
    ...f.departments.map((d) => `- ${d.name}: revenue ${e(d.revenue)}, costs ${e(d.costs)}, internal in ${e(d.internalIn)}, internal out ${e(d.internalOut)}, net ${e(d.net)}.`),
    `- Model spend: USD ${m.spentUsd.toFixed(2)} over ${m.calls} calls in ${m.daysGone} of ${m.daysInMonth} days; on this pace USD ${m.projectedUsd.toFixed(2)} for the month${m.capUsd !== null ? ` against the USD ${m.capUsd.toFixed(2)} cap (${m.onPace ? "on pace" : "ahead of pace"})` : ""}.`,
    ...m.byDepartment.map((d) => `  - ${d.department}: USD ${d.usd.toFixed(2)} over ${d.tasks} task(s)`),
    `- Paper only, never income: bot demo trades ${f.paper.botDemoTrades.trades} (${Math.round(f.paper.botDemoTrades.winRate)}% won); paper desk ${f.paper.paperDesk.trades} closed, total ${f.paper.paperDesk.totalR} R.`,
  ].join("\n");
}

export function agentFinanceRoutes({ config, db }: AppDeps): FastifyPluginAsync {
  const usdPerEur = config.USD_PER_EUR;
  /**
   * The figures each analyst is writing from. Writing the report is a model call that itself costs
   * money, and other agents spend meanwhile, so figures read again at hand-in never match the text
   * and the Auditor would send every report back (20 Dec 2026). Text, appended figures and review
   * all use this one snapshot.
   */
  const working = new Map<string, FinanceFigures>();
  return async (app) => {
    app.addHook("preHandler", requireAgent(db));
    const me = (req: { principal: { id: string } | null }) => req.principal!.id;

    // The figures. The analyst on the task, or the Auditor reviewing it. Read only.
    app.get("/finance/:id/brief", async (req, reply) => {
      const agentId = me(req);
      const { id } = Uuid.parse(req.params);
      const ok = await withTransaction(db, async (tx) => {
        const on = await taskFor(tx, agentId, id);
        if (!on) return { ok: false as const, reason: "task_not_found_or_not_yours" };
        const dept = await tx.query<{ name: string }>("SELECT name FROM departments WHERE id = $1", [on.task.department_id]);
        if (dept.rows[0]?.name !== FINANCE) return { ok: false as const, reason: "not_a_finance_task" };
        if (on.reviewing) {
          const rep = await tx.query<{ figures: FinanceFigures | null }>("SELECT checks->'figures' AS figures FROM task_reports WHERE task_id = $1 ORDER BY version DESC LIMIT 1", [id]);
          return { ok: true as const, reviewing: rep.rows[0]?.figures ?? null };
        }
        const a = await authorise(tx, agentId, config.STOP_FILE, usdPerEur, { capability: "cost.read", scope: { type: "global", id: "*" }, payload: { taskId: id, op: "finance.brief" }, target: taskTarget(on.task) });
        return a.ok ? { ok: true as const, reviewing: undefined } : a;
      });
      if (!ok.ok) return refuse(reply, ok.reason);
      await recordAudit(db, { actorType: "agent", actorId: agentId, action: "finance.read", targetType: "task", targetId: id, args: {}, outcome: "succeeded" });
      if (ok.reviewing) return ok.reviewing;
      const figures = await financeFigures(db, usdPerEur);
      if (ok.reviewing === undefined) working.set(id, figures);
      return figures;
    });

    // Hand in: the analyst's text plus the figures, written by the Town.
    app.post("/finance/:id/submit", async (req, reply) => {
      const agentId = me(req);
      const { id } = Uuid.parse(req.params);
      const b = SubmitBody.parse(req.body);
      const on = await withTransaction(db, async (tx) => {
        const t = await taskFor(tx, agentId, id);
        if (!t || t.reviewing || !["assigned", "in_progress"].includes(t.task.status)) return { ok: false as const, reason: "task_not_found_or_not_yours" };
        const a = await authorise(tx, agentId, config.STOP_FILE, usdPerEur, { capability: "doc.draft", scope: { type: "department", id: t.task.department_id }, payload: { taskId: id, op: "submit" }, target: taskTarget(t.task) });
        return a.ok ? { ok: true as const } : a;
      });
      if (!on.ok) return refuse(reply, on.reason);
      const f = working.get(id) ?? await financeFigures(db, usdPerEur);
      const body = `${b.summaryMd.trim()}\n\n${figuresMd(f)}`;
      const checks = { kind: "finance" as const, ok: true, problems: [] as string[], month: f.month, figuresHash: createHash("sha256").update(JSON.stringify(f)).digest("hex"), figures: f };
      const row = await withTransaction(db, async (tx) => {
        const v = await tx.query<{ n: number }>("SELECT COALESCE(max(version), 0) + 1 AS n FROM task_reports WHERE task_id = $1", [id]);
        const r = await tx.query("INSERT INTO task_reports (task_id, version, author_id, body_md, checks) VALUES ($1, $2, $3, $4, $5) RETURNING id, version, checks", [id, v.rows[0]!.n, agentId, body, JSON.stringify(checks)]);
        await recordAudit(tx, { actorType: "agent", actorId: agentId, action: "report.submit", targetType: "task", targetId: id, args: { version: v.rows[0]!.n, kind: "finance", month: f.month }, outcome: "succeeded" });
        return r.rows[0];
      });
      working.delete(id);
      return reply.code(201).send(row);
    });
  };
}

export function ownerFinanceRoutes({ config, db }: AppDeps): FastifyPluginAsync {
  return async (app) => {
    app.addHook("preHandler", requireOwner(db));
    const owner = (req: { principal: { id: string } | null }) => req.principal!.id;

    // Ask the Finance Analyst for this month's report now.
    app.post("/finance/report", async (req, reply) => {
      const out = await withTransaction(db, async (tx) => {
        const d = await tx.query<{ id: string }>("SELECT id FROM departments WHERE name = $1", [FINANCE]);
        if (!d.rows[0]) return null;
        const t = await tx.query<{ id: string }>(
          "INSERT INTO tasks (title, purpose, acceptance_criteria, requested_by, department_id) VALUES ($1, $2, $3, $4, $5) RETURNING id",
          [FINANCE_TASK.title, FINANCE_TASK.purpose, FINANCE_TASK.acceptance, `owner:${owner(req)}`, d.rows[0].id],
        );
        const id = t.rows[0]!.id;
        await recordAudit(tx, { actorType: "owner", actorId: owner(req), action: "task.create", targetType: "task", targetId: id, args: { title: FINANCE_TASK.title, via: "finance.report" }, outcome: "succeeded" });
        const ready = await transitionTask(tx, config.STOP_FILE, id, "ready", { kind: "owner" }, { actorType: "owner", actorId: owner(req) });
        const worker = await tx.query<{ id: string }>("SELECT id FROM agents WHERE department_id = $1 AND status = 'active' AND role = 'specialist' ORDER BY created_at LIMIT 1", [d.rows[0].id]);
        let assigned = false;
        if (ready.ok && worker.rows[0]) {
          await tx.query("UPDATE tasks SET assignees = $2 WHERE id = $1", [id, [worker.rows[0].id]]);
          assigned = (await transitionTask(tx, config.STOP_FILE, id, "assigned", { kind: "owner" }, { actorType: "owner", actorId: owner(req) })).ok;
        }
        return { taskId: id, assigned };
      });
      if (!out) return reply.code(404).send({ error: "no_finance_department" });
      return reply.code(201).send(out);
    });
  };
}
