import type pg from "pg";
import { recordAudit } from "./audit.js";
import { withTransaction, type Db } from "./db.js";
import { applyVerdict } from "./ideas.js";
import { transitionTask } from "./routes/tasks.js";

/**
 * Research fills in what the owner leaves empty (joe, 20 Dec 2026: "these
 * questions should be optional; if not filled out, make them research it").
 *
 * A project only needs a name. Every empty field of its plan goes to Research
 * and Strategy as one research task, with the idea and its research as
 * context. The report ends with a "Project plan" section in a fixed shape;
 * once the Auditor has accepted the report, the Town copies the answers into
 * the fields that are still empty. What the owner typed is never overwritten,
 * and the project still waits for the owner's approval before it can spend.
 *
 * The same pass moves an idea on once its research is accepted, so finished
 * research leads to the next step instead of sitting in a list.
 */

export type PlanField = "targetProblem" | "validationMilestone" | "successMetrics" | "risks" | "killCriteria" | "killBy" | "maxSpendEur" | "monthlyBudgetEur";

/** The plan's fields, in the form's order, with the heading Research must use for each. */
export const PLAN_FIELDS: ReadonlyArray<{ key: PlanField; heading: string; how: string; label: string }> = [
  { key: "targetProblem", heading: "Problem and who has it", label: "the problem", how: "2 to 4 sentences: the problem, who has it, and how big it is." },
  { key: "validationMilestone", heading: "It proves itself when", label: "when it proves itself", how: "One sentence with a number that shows real demand within the test period." },
  { key: "successMetrics", heading: "Measured by", label: "what it is measured by", how: "2 to 5 bullet points (- ...), one number each." },
  { key: "risks", heading: "Risks", label: "the risks", how: "2 to 6 bullet points (- ...): legal, platform rules, cost, reputation." },
  { key: "killCriteria", heading: "Stop it when", label: "when to stop it", how: "One or two sentences: the result that means stopping." },
  { key: "killBy", heading: "Proven by", label: "the deadline", how: "One date as YYYY-MM-DD, 2 to 8 weeks from today." },
  { key: "maxSpendEur", heading: "Spend at most in total (EUR)", label: "the total spend limit", how: "One number in euros. Keep it small: this is a cheap test, and the whole Town has about EUR 14 a month for models." },
  { key: "monthlyBudgetEur", heading: "Monthly budget (EUR)", label: "the monthly budget", how: "One number in euros, no more than the total above." },
];

export interface PlanValues {
  targetProblem?: string; validationMilestone?: string; successMetrics?: string[]; risks?: string[];
  killCriteria?: string; killBy?: string; maxSpendEur?: number; monthlyBudgetEur?: number;
}

/** The project row's plan, as the fields above. */
export interface PlanRow {
  target_problem: string; validation_milestone: string; success_metrics: string[]; risk_register: string[]; kill_criteria: string;
  kill_by: string | null; max_spend_eur: string | null; monthly_budget_eur: string | null;
}

export function missingFields(p: PlanRow): PlanField[] {
  const empty: Record<PlanField, boolean> = {
    targetProblem: !p.target_problem.trim(),
    validationMilestone: !p.validation_milestone.trim(),
    successMetrics: !(p.success_metrics ?? []).length,
    risks: !(p.risk_register ?? []).length,
    killCriteria: !p.kill_criteria.trim(),
    killBy: !p.kill_by,
    maxSpendEur: p.max_spend_eur === null,
    monthlyBudgetEur: p.monthly_budget_eur === null,
  };
  return PLAN_FIELDS.map((f) => f.key).filter((k) => empty[k]);
}

export const labels = (keys: readonly PlanField[]) => keys.map((k) => PLAN_FIELDS.find((f) => f.key === k)!.label).join(", ");

export function fillAcceptance(missing: readonly PlanField[], today: string): string {
  const parts = PLAN_FIELDS.filter((f) => missing.includes(f.key));
  return [
    "Research what the project plan still lacks, from sources, so the owner can decide on it. Today is " + today + ".",
    'End the report, just before "Sources", with a section headed exactly "## Project plan". Under it put these sub-headings, exactly as written and in this order, each followed by its answer:',
    ...parts.map((f) => `### ${f.heading}\n${f.how}`),
    "Cite sources in each answer where you can. Money and dates are estimates for a first cheap test, never results. Never propose real-money trading, selling trading signals or indicators (that needs a licence), or contacting anyone without the owner.",
  ].join("\n\n");
}

const strip = (s: string) => s.replace(/\s*\[\d{1,3}\]/g, "").replace(/\*\*/g, "").replace(/[ \t]+/g, " ").trim();

/** Reads the "Project plan" section of a report. Anything missing or malformed is left out. */
export function parsePlanFields(md: string, today = new Date().toISOString().slice(0, 10)): PlanValues {
  const start = md.search(/^##\s*Project plan\s*$/im);
  if (start < 0) return {};
  const rest = md.slice(start).split("\n").slice(1).join("\n");
  const end = rest.search(/^#{1,2}\s+\S/m);
  const section = end < 0 ? rest : rest.slice(0, end);
  const out: PlanValues = {};
  for (const block of section.split(/^###\s*/m).slice(1)) {
    const [head = "", ...body] = block.split("\n");
    const h = head.trim().toLowerCase().replace(/[*:]/g, "");
    const f = PLAN_FIELDS.find((x) => h.startsWith(x.heading.toLowerCase().split(" (")[0]!));
    if (!f) continue;
    const text = strip(body.join("\n"));
    if (!text) continue;
    const items = body.map((l) => /^\s*(?:[-*•]|\d+[.)])\s+(.*)$/.exec(l)?.[1]).filter((x): x is string => !!x).map(strip).filter((x) => x.length > 0).map((x) => x.slice(0, 300)).slice(0, 20);
    const num = () => {
      const m = /(\d+(?:[.,]\d+)?)/.exec(text.replace(/(\d),(\d{3})\b/g, "$1$2"));
      const n = m ? Number(m[1]!.replace(",", ".")) : NaN;
      return Number.isFinite(n) && n >= 0 && n <= 1_000_000 ? Math.round(n * 100) / 100 : undefined;
    };
    switch (f.key) {
      case "targetProblem": out.targetProblem = text.slice(0, 2000); break;
      case "validationMilestone": out.validationMilestone = text.slice(0, 1000); break;
      case "killCriteria": out.killCriteria = text.slice(0, 2000); break;
      case "successMetrics": if (items.length) out.successMetrics = items; break;
      case "risks": if (items.length) out.risks = items; break;
      case "killBy": {
        const d = /(\d{4}-\d{2}-\d{2})/.exec(text)?.[1];
        if (d && !Number.isNaN(Date.parse(d)) && d > today) out.killBy = d;
        break;
      }
      case "maxSpendEur": { const n = num(); if (n !== undefined) out.maxSpendEur = n; break; }
      case "monthlyBudgetEur": { const n = num(); if (n !== undefined) out.monthlyBudgetEur = n; break; }
    }
  }
  return out;
}

const RESEARCH = "Research and Strategy";
const DONE = ["approved", "completed"];

/** Creates a research task in Research and Strategy, ready and assigned to its Researcher if there is one. */
export async function researchTask(
  tx: pg.PoolClient, stopFile: string, by: string, t: { title: string; purpose: string; acceptance: string; inputs: Record<string, unknown>; projectId?: string | null },
): Promise<{ ok: true; taskId: string; assigned: boolean } | { ok: false; error: "no_research_department" }> {
  const d = (await tx.query<{ id: string }>("SELECT id FROM departments WHERE name = $1", [RESEARCH])).rows[0];
  if (!d) return { ok: false, error: "no_research_department" };
  const r = await tx.query<{ id: string }>(
    "INSERT INTO tasks (title, purpose, acceptance_criteria, requested_by, department_id, project_id, inputs) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id",
    [t.title.slice(0, 200), t.purpose.slice(0, 6000), t.acceptance, by, d.id, t.projectId ?? null, JSON.stringify(t.inputs)],
  );
  const taskId = r.rows[0]!.id;
  const actor = by.startsWith("owner:") ? { actorType: "owner" as const, actorId: by.slice(6) } : { actorType: "system" as const, actorId: null };
  await recordAudit(tx, { ...actor, action: "task.create", targetType: "task", targetId: taskId, args: { title: t.title, via: Object.keys(t.inputs)[0] }, outcome: "succeeded" });
  const who = by.startsWith("owner:") ? { kind: "owner" as const } : { kind: "system" as const };
  const ready = await transitionTask(tx, stopFile, taskId, "ready", who, actor);
  const worker = (await tx.query<{ id: string }>("SELECT id FROM agents WHERE department_id = $1 AND status = 'active' AND role = 'specialist' ORDER BY created_at LIMIT 1", [d.id])).rows[0];
  let assigned = false;
  if (ready.ok && worker) {
    await tx.query("UPDATE tasks SET assignees = $2 WHERE id = $1", [taskId, [worker.id]]);
    assigned = (await transitionTask(tx, stopFile, taskId, "assigned", who, actor)).ok;
  }
  return { ok: true, taskId, assigned };
}

/** What Research already knows about the idea behind a project: its notes and the accepted research report. */
async function ideaContext(tx: pg.PoolClient, opportunityId: string | null): Promise<string> {
  if (!opportunityId) return "";
  const o = (await tx.query<{ title: string; problem: string; customer: string; idea: string; research_task_id: string | null }>(
    "SELECT title, problem, customer, idea, research_task_id FROM opportunities WHERE id = $1", [opportunityId],
  )).rows[0];
  if (!o) return "";
  const lines = [`It comes from the idea "${o.title}". Problem: ${o.problem || "(not given)"}. Who has it: ${o.customer || "(not given)"}. Idea: ${o.idea || "(not given)"}.`];
  if (o.research_task_id) {
    const rep = (await tx.query<{ body_md: string; status: string }>(
      "SELECT r.body_md, t.status FROM task_reports r JOIN tasks t ON t.id = r.task_id WHERE r.task_id = $1 ORDER BY r.version DESC LIMIT 1", [o.research_task_id],
    )).rows[0];
    if (rep && DONE.includes(rep.status)) lines.push(`Research already checked the idea. Build on that report and don't repeat it:\n<earlier_report>\n${rep.body_md.slice(0, 4000)}\n</earlier_report>`);
  }
  return lines.join("\n\n");
}

/** Sends a project's empty plan fields to Research. Returns null when nothing is missing. */
export async function startFill(tx: pg.PoolClient, stopFile: string, by: string, projectId: string): Promise<{ taskId: string; missing: PlanField[] } | null | { error: string }> {
  const p = (await tx.query<PlanRow & { name: string; opportunity_id: string | null; department: string }>(
    `SELECT p.name, p.opportunity_id, d.name AS department, p.target_problem, p.validation_milestone, p.success_metrics, p.risk_register, p.kill_criteria,
            p.kill_by::text AS kill_by, p.max_spend_eur, p.monthly_budget_eur
       FROM projects p JOIN departments d ON d.id = p.department_id WHERE p.id = $1`, [projectId],
  )).rows[0];
  if (!p) return { error: "project_not_found" };
  const missing = missingFields(p);
  if (!missing.length) return null;
  const known = [
    p.target_problem && `Problem: ${p.target_problem}`,
    p.validation_milestone && `Proves itself when: ${p.validation_milestone}`,
    p.success_metrics.length && `Measured by: ${p.success_metrics.join("; ")}`,
    p.risk_register.length && `Risks: ${p.risk_register.join("; ")}`,
    p.kill_criteria && `Stop it when: ${p.kill_criteria}`,
    p.kill_by && `Proven by: ${p.kill_by}`,
    p.max_spend_eur !== null && `Spend at most: EUR ${p.max_spend_eur}`,
    p.monthly_budget_eur !== null && `Monthly budget: EUR ${p.monthly_budget_eur}`,
  ].filter(Boolean);
  const purpose = [
    `The owner proposed the project "${p.name}" for ${p.department} and left part of its plan empty. Research the missing parts (${labels(missing)}) so the owner can approve or drop it.`,
    known.length ? `What the owner already wrote (keep to it):\n${known.join("\n")}` : "",
    await ideaContext(tx, p.opportunity_id),
  ].filter(Boolean).join("\n\n");
  const r = await researchTask(tx, stopFile, by, {
    title: `Fill in the project plan: ${p.name}`, purpose, acceptance: fillAcceptance(missing, new Date().toISOString().slice(0, 10)),
    inputs: { projectFill: { projectId, missing } }, projectId,
  });
  if (!r.ok) return { error: r.error };
  await tx.query(
    "UPDATE projects SET fill_task_id = $2, fill_applied_at = NULL, status_note = $3, updated_at = now() WHERE id = $1",
    [projectId, r.taskId, `Research is filling in ${labels(missing)}.`],
  );
  return { taskId: r.taskId, missing };
}

/**
 * Once a minute, with the autopilot (no model calls):
 * - an accepted plan report fills the project's still-empty fields;
 * - an idea whose research was accepted moves on to "validating", with the report as evidence;
 * - for the Town's own ideas, the report's verdict decides: a proposed project, or dropped with the reason (ideas.ts);
 * - an idea whose research was rejected or cancelled is parked, so it doesn't block the next one.
 */
export async function applyResearchResults(db: Db): Promise<{ filled: string[]; ideas: string[]; dropped: string[]; proposed: string[] }> {
  const out = { filled: [] as string[], ideas: [] as string[], dropped: [] as string[], proposed: [] as string[] };
  const ready = (await db.query<{ id: string }>(
    `SELECT p.id FROM projects p JOIN tasks t ON t.id = p.fill_task_id
      WHERE p.fill_applied_at IS NULL AND t.status = ANY($1)`, [DONE],
  )).rows;
  for (const { id } of ready) {
    await withTransaction(db, async (tx) => {
      const p = (await tx.query<PlanRow & { name: string; status: string; fill_task_id: string; fill_applied_at: Date | null }>(
        `SELECT name, status, fill_task_id, fill_applied_at, target_problem, validation_milestone, success_metrics, risk_register, kill_criteria,
                kill_by::text AS kill_by, max_spend_eur, monthly_budget_eur FROM projects WHERE id = $1 FOR UPDATE`, [id],
      )).rows[0];
      if (!p || p.fill_applied_at) return;
      const rep = (await tx.query<{ body_md: string }>("SELECT body_md FROM task_reports WHERE task_id = $1 ORDER BY version DESC LIMIT 1", [p.fill_task_id])).rows[0];
      const before = missingFields(p);
      const v = rep ? parsePlanFields(rep.body_md) : {};
      // Only empty fields, and only while the owner hasn't approved it yet.
      const take = p.status === "proposed" ? before.filter((k) => v[k] !== undefined) : [];
      const set: Record<string, unknown> = {};
      for (const k of take) {
        if (k === "targetProblem") set.target_problem = v.targetProblem;
        if (k === "validationMilestone") set.validation_milestone = v.validationMilestone;
        if (k === "successMetrics") set.success_metrics = JSON.stringify(v.successMetrics);
        if (k === "risks") set.risk_register = JSON.stringify(v.risks);
        if (k === "killCriteria") set.kill_criteria = v.killCriteria;
        if (k === "killBy") set.kill_by = v.killBy;
        if (k === "maxSpendEur") set.max_spend_eur = v.maxSpendEur;
        if (k === "monthlyBudgetEur") set.monthly_budget_eur = v.monthlyBudgetEur;
      }
      // The monthly budget never above the total limit.
      const max = set.max_spend_eur ?? (p.max_spend_eur === null ? null : Number(p.max_spend_eur));
      const monthly = set.monthly_budget_eur ?? (p.monthly_budget_eur === null ? null : Number(p.monthly_budget_eur));
      if (typeof max === "number" && typeof monthly === "number" && monthly > max && "monthly_budget_eur" in set) set.monthly_budget_eur = max;
      const still = before.filter((k) => !take.includes(k));
      const note = p.status !== "proposed" ? "" : take.length
        ? `Research filled in ${labels(take)}. Check it, then approve.${still.length ? ` Still empty: ${labels(still)}. Fill it in yourself or ask Research again.` : ""}`
        : `Research couldn't fill in ${labels(still)}. Fill it in yourself or ask Research again.`;
      const cols = Object.keys(set);
      await tx.query(
        `UPDATE projects SET ${cols.map((c, i) => `${c} = $${i + 3}`).concat(["fill_applied_at = now()", "status_note = $2", "updated_at = now()"]).join(", ")} WHERE id = $1`,
        [id, note || "", ...cols.map((c) => set[c])],
      );
      await recordAudit(tx, { actorType: "system", action: "project.fill", targetType: "project", targetId: id, args: { taskId: p.fill_task_id, filled: take, stillMissing: still }, outcome: "succeeded" });
      out.filled.push(p.name);
    });
  }

  const ideas = (await db.query<{
    id: string; title: string; problem: string; customer: string; idea: string; department_id: string | null; created_by: string; project_id: string | null;
    research_task_id: string; task_title: string;
  }>(
    `SELECT o.id, o.title, o.problem, o.customer, o.idea, o.department_id, o.created_by, o.project_id, o.research_task_id, t.title AS task_title
       FROM opportunities o JOIN tasks t ON t.id = o.research_task_id
      WHERE o.status = 'researching' AND t.status = ANY($1)`, [DONE],
  )).rows;
  for (const o of ideas) {
    await withTransaction(db, async (tx) => {
      const u = await tx.query(
        `UPDATE opportunities SET status = 'validating', updated_at = now(),
                evidence = evidence || jsonb_build_array(jsonb_build_object('note', $2::text, 'url', NULL, 'taskId', $3::text))
          WHERE id = $1 AND status = 'researching'`,
        [o.id, `Research report accepted: "${o.task_title}".`, o.research_task_id],
      );
      if (!u.rowCount) return;
      await recordAudit(tx, { actorType: "system", action: "opportunity.researched", targetType: "opportunity", targetId: o.id, args: { taskId: o.research_task_id }, outcome: "succeeded" });
      out.ideas.push(o.title);
      if (!o.created_by.startsWith("agent:")) return;
      const rep = (await tx.query<{ body_md: string }>("SELECT body_md FROM task_reports WHERE task_id = $1 ORDER BY version DESC LIMIT 1", [o.research_task_id])).rows[0];
      const what = rep ? await applyVerdict(tx, o, o.research_task_id, rep.body_md) : null;
      if (what === "dropped") out.dropped.push(o.title);
      if (what === "project") out.proposed.push(o.title);
    });
  }

  const failed = (await db.query<{ id: string }>(
    `SELECT o.id FROM opportunities o JOIN tasks t ON t.id = o.research_task_id
      WHERE o.status = 'researching' AND o.created_by LIKE 'agent:%' AND t.status IN ('rejected','cancelled')`,
  )).rows;
  for (const { id } of failed) {
    await withTransaction(db, async (tx) => {
      const u = await tx.query("UPDATE opportunities SET status = 'parked', decision_note = 'Its research was rejected or cancelled.', updated_at = now() WHERE id = $1 AND status = 'researching'", [id]);
      if (u.rowCount) await recordAudit(tx, { actorType: "system", action: "opportunity.park", targetType: "opportunity", targetId: id, args: { reason: "research rejected or cancelled" }, outcome: "succeeded" });
    });
  }
  return out;
}
