import type pg from "pg";
import { z } from "zod";
import { recordAudit } from "./audit.js";
import type { Db } from "./db.js";
import { fillAcceptance, labels, missingFields, parsePlanFields, PLAN_FIELDS, researchTask, type PlanValues } from "./project-fill.js";

/**
 * Ideas the Town finds itself (joe's goal: departments that earn, learn and
 * grow without his input).
 *
 *   Townhall: the Chief of Staff adds up to two ideas to its proposals (same
 *   model call), the Auditor agrees or disagrees (same model call)
 *   -> the autopilot sends the best agreed idea to Research, one at a time
 *   -> Research tests it, writes a verdict and, if it holds up, the plan
 *   -> "Test it" becomes a proposed project; "Drop it" is dropped with the reason
 *   -> the owner approves the project, or not
 *
 * What was dropped, and why, goes back to the Chief of Staff at the next
 * Townhall, so the Town doesn't come up with the same idea twice. No idea can
 * spend anything beyond its one research task until the owner approves it.
 */

type Q = Db | pg.PoolClient;

export const MAX_IDEAS_PER_MEETING = 2;
/** With this many untested ideas waiting, the Chief of Staff is asked for no more. */
export const MAX_UNTESTED_IDEAS = 6;
/** With this many of the Town's own projects waiting for the owner, no further idea is researched. */
export const MAX_PROJECTS_WAITING = 3;
/** Marks projects made from the Town's own ideas. */
export const IDEAS_BY = "system:ideas";

export const IdeaInput = z.object({
  itemId: z.string().uuid().nullable().optional(),
  departmentId: z.string().uuid(),
  title: z.string().trim().min(3).max(200),
  problem: z.string().max(2000).default(""),
  customer: z.string().max(1000).default(""),
  idea: z.string().max(2000).default(""),
  confidence: z.enum(["low", "medium", "high"]).default("low"),
});
export type IdeaInput = z.infer<typeof IdeaInput>;

const STOP_WORDS = new Set(["a", "an", "and", "for", "from", "in", "of", "on", "or", "our", "the", "to", "with", "that", "about"]);
export const words = (s: string) => new Set(s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1 && !STOP_WORDS.has(w)).map((w) => w.replace(/s$/, "")));

/** The same idea in other words: at least half of all the title words are shared. */
export function sameIdea(a: string, b: string): boolean {
  const x = words(a);
  const y = words(b);
  const shared = [...x].filter((w) => y.has(w)).length;
  const all = new Set([...x, ...y]).size;
  return all > 0 && shared / all >= 0.5;
}

const SELL = "(?:sell|selling|sale|paid|subscription|premium|monetis\\w*|monetiz\\w*|rent\\w*|charge\\w*)";
const SIGNALS = "(?:signals?|indicators?)";
const NEVER = [
  new RegExp(`\\b${SELL}\\b[^.]{0,60}\\b${SIGNALS}\\b`, "i"),
  new RegExp(`\\b${SIGNALS}\\b[^.]{0,60}\\b${SELL}\\b`, "i"),
  /\bcopy[- ]?trad/i,
  /\bmanag\w*\b[^.]{0,40}\b(?:clients?|customers?|other people|investors?)\b[^.]{0,20}\b(?:money|funds?|accounts?|capital)\b/i,
];
/** Needs a financial licence, so the Town never proposes it (joe, 16 Dec 2026). A backstop behind the prompts and the Auditor. */
export const needsLicence = (i: Pick<IdeaInput, "title" | "idea">) => NEVER.some((r) => r.test(`${i.title}. ${i.idea}`));

/** What the Chief of Staff should know before suggesting ideas: how many are welcome, and what was already tried. */
export async function pipelineForChief(q: Q): Promise<{ room: number; known: Array<{ title: string; status: string; note: string }> }> {
  const untested = Number((await q.query<{ n: string }>("SELECT count(*) AS n FROM opportunities WHERE status = 'idea' AND created_by LIKE 'agent:%'")).rows[0]!.n);
  const known = (await q.query<{ title: string; status: string; note: string }>(
    `SELECT o.title, CASE WHEN p.validated_at IS NOT NULL THEN 'proven' ELSE o.status END AS status,
            left(COALESCE(NULLIF(p.validation_note, ''), o.decision_note), 200) AS note
       FROM opportunities o LEFT JOIN projects p ON p.id = o.project_id
      ORDER BY o.updated_at DESC LIMIT 30`,
  )).rows;
  return { room: Math.max(0, Math.min(MAX_IDEAS_PER_MEETING, MAX_UNTESTED_IDEAS - untested)), known };
}

/** Stores a meeting's ideas. Repeats, licensed business and anything over the limit are left out, and the audit log says so. */
export async function storeIdeas(tx: pg.PoolClient, meetingId: string, agentId: string, ideas: IdeaInput[]): Promise<number> {
  if (!ideas.length) return 0;
  let { room } = await pipelineForChief(tx);
  const known = (await tx.query<{ title: string }>("SELECT title FROM opportunities")).rows.map((r) => r.title);
  const skipped: Array<{ title: string; why: string }> = [];
  let stored = 0;
  for (const i of ideas) {
    const why = needsLicence(i) ? "needs a financial licence" : known.some((k) => sameIdea(k, i.title)) ? "already in the list" : room <= 0 ? "enough ideas are waiting" : null;
    if (why) { skipped.push({ title: i.title, why }); continue; }
    const src = i.itemId ? (await tx.query<{ source_task_id: string | null; title: string }>("SELECT source_task_id, title FROM townhall_items WHERE id = $1 AND meeting_id = $2", [i.itemId, meetingId])).rows[0] : undefined;
    const evidence = src ? [{ note: `Came up at a Townhall, from "${src.title}".`, url: null, taskId: src.source_task_id }] : [];
    const r = await tx.query<{ id: string }>(
      `INSERT INTO opportunities (title, problem, customer, idea, department_id, evidence, confidence, created_by, meeting_id, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,clock_timestamp()) RETURNING id`,
      [i.title, i.problem, i.customer, i.idea, i.departmentId, JSON.stringify(evidence), i.confidence, `agent:${agentId}`, meetingId],
    );
    await recordAudit(tx, { actorType: "agent", actorId: agentId, action: "opportunity.create", targetType: "opportunity", targetId: r.rows[0]!.id, args: { title: i.title, meetingId }, outcome: "succeeded" });
    known.push(i.title);
    room--;
    stored++;
  }
  if (skipped.length) await recordAudit(tx, { actorType: "system", action: "opportunity.skip", targetType: "townhall", targetId: meetingId, args: { skipped }, outcome: "succeeded" });
  return stored;
}

/** The Auditor's view of one idea. Disagreement parks it with the reason; the owner can still take it up. */
export async function auditIdea(tx: pg.PoolClient, ideaId: string, stance: "agree" | "dissent", reason: string): Promise<void> {
  await tx.query(
    `UPDATE opportunities SET auditor_stance = $2, updated_at = now(),
            status = CASE WHEN $2 = 'dissent' AND status = 'idea' THEN 'parked' ELSE status END,
            decision_note = CASE WHEN $2 = 'dissent' AND status = 'idea' THEN $3 ELSE decision_note END
      WHERE id = $1`,
    [ideaId, stance, `The Auditor disagreed: ${reason || "no reason given"}`],
  );
}

interface IdeaRow { id: string; title: string; problem: string; customer: string; idea: string; department_id: string | null; created_by: string; project_id: string | null }

const CHECK = [
  "1. Is the problem real and how big is it? Evidence with sources (forums, reviews, search interest, competitors' traction). Say how sure you are.",
  "2. Who already solves it, how, and at what price.",
  "3. What it would cost us to try (tools, hours, fees) as estimates, clearly labelled as estimates.",
  "4. Risks: legal (licences, finance rules), platform rules, reputation. Selling trading signals or indicators needs a licence: flag anything close to that.",
  "5. The cheapest way to test demand in 2 to 4 weeks, with a clear pass/fail number.",
  "Never present estimates as results.",
];

/**
 * One research task that checks an idea. For the Town's own ideas the same
 * task also gives a verdict and the project plan, so an idea costs one
 * research task instead of two.
 */
export async function startIdeaResearch(tx: pg.PoolClient, stopFile: string, by: string, o: IdeaRow, today = new Date().toISOString().slice(0, 10)): ReturnType<typeof researchTask> {
  const own = o.created_by.startsWith("agent:");
  const about = `Problem: ${o.problem || "(not given)"}. Who has it: ${o.customer || "(not given)"}. Idea: ${o.idea || "(not given)"}`;
  const verdict = [
    'Add a section headed exactly "## Verdict". Its first line is exactly "Test it" or "Drop it", then 1 to 3 sentences with the main reason. Choose "Drop it" unless the evidence shows real demand and a test this small company can afford. A clear no is a good result.',
    `If the verdict is "Test it", also do this. ${fillAcceptance(PLAN_FIELDS.map((f) => f.key), today)}`,
  ];
  const made = await researchTask(tx, stopFile, by, {
    title: `Check the opportunity: ${o.title}`,
    purpose: `${own ? "The Townhall came up with a possible project." : "The owner is weighing a possible project."} Find evidence for and against it so the owner can decide. ${about}`.slice(0, 2000),
    acceptance: [CHECK.join("\n"), ...(own ? verdict : [])].join("\n\n"),
    inputs: { opportunityId: o.id },
  });
  if (made.ok) await tx.query("UPDATE opportunities SET status = 'researching', research_task_id = $2, updated_at = now() WHERE id = $1", [o.id, made.taskId]);
  return made;
}

/** The next of the Town's own ideas worth a research task, or null. The Auditor must have agreed with it. */
export async function nextIdea(tx: pg.PoolClient): Promise<IdeaRow | null> {
  const busy = await tx.query("SELECT 1 FROM opportunities WHERE status = 'researching' AND created_by LIKE 'agent:%' LIMIT 1");
  if (busy.rowCount) return null;
  const waiting = Number((await tx.query<{ n: string }>("SELECT count(*) AS n FROM projects WHERE status = 'proposed' AND created_by = $1", [IDEAS_BY])).rows[0]!.n);
  if (waiting >= MAX_PROJECTS_WAITING) return null;
  return (await tx.query<IdeaRow>(
    `SELECT id, title, problem, customer, idea, department_id, created_by, project_id FROM opportunities
      WHERE status = 'idea' AND auditor_stance = 'agree' AND created_by LIKE 'agent:%' AND project_id IS NULL
      ORDER BY array_position(ARRAY['high','medium','low'], confidence), created_at LIMIT 1 FOR UPDATE`,
  )).rows[0] ?? null;
}

/** Reads "## Verdict" from a report: its first line decides, the rest is the reason. Null when it isn't clear. */
export function parseVerdict(md: string): { test: boolean; reason: string } | null {
  const m = /^##[ \t]*Verdict[ \t]*$/im.exec(md);
  if (!m) return null;
  const rest = md.slice(m.index + m[0].length);
  const end = rest.search(/^#{1,2}[ \t]+\S/m);
  const text = (end < 0 ? rest : rest.slice(0, end)).replace(/\*\*/g, "").trim();
  const v = /^(test it|drop it)\b[\s.:,-]*/i.exec(text);
  if (!v) return null;
  return { test: v[1]!.toLowerCase() === "test it", reason: text.slice(v[0].length).replace(/\s*\[\d{1,3}\]/g, "").replace(/\s+/g, " ").trim().slice(0, 1000) };
}

/**
 * Acts on the accepted research of one of the Town's own ideas: "Drop it"
 * drops it with the reason; "Test it" makes a proposed project with the plan
 * filled in. Returns what happened, or null when the owner has to look
 * (no clear verdict, or he already made it a project).
 */
export async function applyVerdict(tx: pg.PoolClient, o: IdeaRow, taskId: string, reportMd: string): Promise<"dropped" | "project" | null> {
  const v = parseVerdict(reportMd);
  if (!v || o.project_id) return null;
  if (!v.test) {
    await tx.query("UPDATE opportunities SET status = 'dropped', decision_note = $2, updated_at = now() WHERE id = $1", [o.id, `Research said no: ${v.reason || "see the report"}`]);
    await recordAudit(tx, { actorType: "system", action: "opportunity.drop", targetType: "opportunity", targetId: o.id, args: { taskId, reason: v.reason.slice(0, 300) }, outcome: "succeeded" });
    return "dropped";
  }
  const dept = o.department_id ?? (await tx.query<{ id: string }>("SELECT id FROM departments WHERE name = 'Research and Strategy'")).rows[0]!.id;
  const p: PlanValues = parsePlanFields(reportMd);
  const max = p.maxSpendEur ?? null;
  const monthly = p.monthlyBudgetEur === undefined ? null : max === null ? p.monthlyBudgetEur : Math.min(p.monthlyBudgetEur, max);
  const missing = missingFields({
    target_problem: p.targetProblem ?? "", validation_milestone: p.validationMilestone ?? "", success_metrics: p.successMetrics ?? [], risk_register: p.risks ?? [],
    kill_criteria: p.killCriteria ?? "", kill_by: p.killBy ?? null, max_spend_eur: max === null ? null : String(max), monthly_budget_eur: monthly === null ? null : String(monthly),
  });
  const note = `The Town's own idea. Research says test it: ${v.reason || "see the report"} ${missing.length ? `Still empty: ${labels(missing)}.` : "Check the plan, then approve or stop it."}`;
  const id = (await tx.query<{ id: string }>(
    `INSERT INTO projects (department_id, name, target_problem, status, success_metrics, risk_register, kill_criteria, created_by,
                           opportunity_id, owner_name, validation_milestone, monthly_budget_eur, kill_by, max_spend_eur, status_note)
     VALUES ($1,$2,$3,'proposed',$4,$5,$6,$7,$8,'owner',$9,$10,$11,$12,$13) RETURNING id`,
    [dept, o.title, p.targetProblem ?? "", JSON.stringify(p.successMetrics ?? []), JSON.stringify(p.risks ?? []), p.killCriteria ?? "", IDEAS_BY,
      o.id, p.validationMilestone ?? "", monthly, p.killBy ?? null, max, note],
  )).rows[0]!.id;
  await tx.query("UPDATE opportunities SET status = 'validating', project_id = $2, decision_note = $3, updated_at = now() WHERE id = $1", [o.id, id, `Research said test it: ${v.reason || "see the report"}`]);
  await recordAudit(tx, { actorType: "system", action: "project.create", targetType: "project", targetId: id, args: { name: o.title, opportunityId: o.id, taskId, missing }, outcome: "succeeded" });
  return "project";
}
