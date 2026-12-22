import type pg from "pg";
import { recordAudit } from "./audit.js";
import { withTransaction, type Db } from "./db.js";

/**
 * Phase 8 groundwork: projects that spend only inside their own budget and
 * stop themselves when their stop rule is hit (master prompt: "Every project
 * needs an approved budget, owner, target customer/problem, validation
 * milestone, success metrics, risk register and kill criteria").
 *
 * The Town may PAUSE a project (reversible: a kill switch on the project, so
 * no agent can spend for it). Only the owner can resume or kill one.
 */

type Q = Db | pg.PoolClient;

export interface ProjectRow {
  id: string; name: string; department_id: string; target_problem: string; status: string; owner_name: string;
  validation_milestone: string; success_metrics: string[]; risk_register: string[]; kill_criteria: string;
  monthly_budget_eur: string | null; kill_by: string | null; max_spend_eur: string | null; validated_at: Date | null;
  validation_note: string; approved_at: Date | null; status_note: string; opportunity_id: string | null; created_at: Date; fill_task_id: string | null;
}

/** Project columns, with dates as plain "YYYY-MM-DD" text so no time zone can shift a deadline. */
export const PROJECT_COLS = `p.id, p.name, p.department_id, p.target_problem, p.status, p.owner_name, p.validation_milestone, p.success_metrics,
  p.risk_register, p.kill_criteria, p.monthly_budget_eur, p.kill_by::text AS kill_by, p.max_spend_eur, p.validated_at, p.validation_note,
  p.approved_at, p.status_note, p.opportunity_id, p.created_at, p.updated_at, p.fill_task_id`;

export interface Spend { totalEur: number; monthEur: number }

/** What a project's tasks really cost (actual model, search and tool costs), in EUR. */
export async function projectSpend(q: Q, projectIds: string[], usdPerEur: number, now = new Date()): Promise<Map<string, Spend>> {
  const out = new Map<string, Spend>(projectIds.map((id) => [id, { totalEur: 0, monthEur: 0 }]));
  if (!projectIds.length) return out;
  const r = await q.query<{ project_id: string; currency: string; total: string; month: string }>(
    `SELECT t.project_id, c.currency, sum(c.amount) AS total,
            sum(c.amount) FILTER (WHERE c.occurred_at >= date_trunc('month', $2::timestamptz)) AS month
       FROM cost_entries c JOIN tasks t ON t.id = c.task_id
      WHERE c.kind = 'actual' AND t.project_id = ANY($1::uuid[]) AND c.occurred_at <= $2::timestamptz
      GROUP BY t.project_id, c.currency`,
    [projectIds, now.toISOString()],
  );
  for (const row of r.rows) {
    const k = row.currency === "USD" ? 1 / usdPerEur : 1;
    const s = out.get(row.project_id)!;
    s.totalEur += Number(row.total ?? 0) * k;
    s.monthEur += Number(row.month ?? 0) * k;
  }
  for (const s of out.values()) { s.totalEur = Math.round(s.totalEur * 100) / 100; s.monthEur = Math.round(s.monthEur * 100) / 100; }
  return out;
}

/** Whether a project's stop rule is hit, and why, in plain words. Validated projects are past the deadline part. */
export function stopRule(p: Pick<ProjectRow, "kill_by" | "max_spend_eur" | "validated_at">, spend: Spend, now = new Date()): string | null {
  const today = now.toISOString().slice(0, 10);
  if (p.max_spend_eur !== null && spend.totalEur >= Number(p.max_spend_eur)) return `spent EUR ${spend.totalEur.toFixed(2)} of its EUR ${Number(p.max_spend_eur).toFixed(2)} limit`;
  if (p.kill_by && !p.validated_at && today > String(p.kill_by).slice(0, 10)) return `missed its validation deadline (${String(p.kill_by).slice(0, 10)})`;
  return null;
}

/**
 * The next task of an approved project that has nothing under way: one small
 * step toward the number it must reach, built on what it already finished.
 */
export function nextStepBrief(p: Pick<ProjectRow, "name" | "target_problem" | "validation_milestone" | "success_metrics" | "risk_register" | "kill_criteria" | "kill_by" | "max_spend_eur">, done: string[]): { title: string; purpose: string; acceptance: string } {
  return {
    title: `${done.length ? "Next step" : "First step"} for the project: ${p.name}`.slice(0, 200),
    purpose: [
      `The owner approved the project "${p.name}". Problem: ${p.target_problem}`,
      `It proves itself when: ${p.validation_milestone} Deadline: ${p.kill_by ?? "none"}. Stop it when: ${p.kill_criteria} It may spend EUR ${p.max_spend_eur ?? 0} in total.`,
      p.success_metrics.length ? `Measured by: ${p.success_metrics.join("; ")}` : "",
      p.risk_register.length ? `Risks: ${p.risk_register.join("; ")}` : "",
      done.length ? `Finished so far (build on it, don't repeat it):\n${done.map((t) => `- ${t}`).join("\n")}` : "Nothing has been done for it yet.",
      "Do the one small step that brings it closest to proving itself, with this department's own tools.",
    ].filter(Boolean).join("\n\n").slice(0, 6000),
    acceptance: "One finished, usable result that moves the project toward its number, small enough for one task. Do not spend money, publish, post, send messages or create accounts: if the next step needs that, prepare everything and say exactly what the owner has to do. Never present estimates as results.",
  };
}

export const STOP_RULE_BY = "system:projects";

/**
 * Pauses every active project whose stop rule is hit: a kill switch on the
 * project (so nothing more is spent for it) and a note for the owner. Runs
 * with the autopilot; costs nothing.
 */
export async function checkStopRules(db: Db, usdPerEur: number, now = new Date()): Promise<Array<{ id: string; name: string; reason: string }>> {
  const active = (await db.query<ProjectRow>(`SELECT ${PROJECT_COLS} FROM projects p WHERE p.status = 'active'`)).rows;
  const spend = await projectSpend(db, active.map((p) => p.id), usdPerEur, now);
  const paused: Array<{ id: string; name: string; reason: string }> = [];
  for (const p of active) {
    const reason = stopRule(p, spend.get(p.id)!, now);
    if (!reason) continue;
    const done = await withTransaction(db, async (tx) => {
      const u = await tx.query("UPDATE projects SET status = 'paused', status_note = $2, updated_at = now() WHERE id = $1 AND status = 'active'", [p.id, `Stop rule: ${reason}. Waiting for the owner to resume or kill it.`]);
      if (!u.rowCount) return false;
      await tx.query("INSERT INTO kill_switches (scope_type, scope_id, reason, set_by) VALUES ('project', $1, $2, $3)", [p.id, `Stop rule: ${reason}`, STOP_RULE_BY]);
      await recordAudit(tx, { actorType: "system", action: "project.pause", targetType: "project", targetId: p.id, args: { reason, by: "stop_rule" }, outcome: "succeeded" });
      return true;
    });
    if (done) paused.push({ id: p.id, name: p.name, reason });
  }
  return paused;
}
