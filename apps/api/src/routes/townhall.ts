import { ownerGatesAtStart } from "../start-gates.js";
import { actionPayloadHash, checkPolicy } from "@rowjow/policy";
import type { FastifyPluginAsync } from "fastify";
import type pg from "pg";
import { z } from "zod";
import type { AppDeps } from "../app.js";
import { recordAudit } from "../audit.js";
import { requireAgent, requireOwner } from "../auth.js";
import { rememberOutcome, rememberTurnedDown } from "../memory.js";
import { withTransaction } from "../db.js";
import { loadPolicyInput } from "../facts.js";
import { auditIdea, IdeaInput, pipelineForChief, storeIdeas } from "../ideas.js";
import { departmentPnl, eur } from "../ledger.js";
import { checkDecisions, computeScorecards, MEASURES, previousScorecards, reviewText } from "../scorecard.js";
import { transitionTask } from "./tasks.js";

/**
 * Phase 6: the Townhall (build plan: "agenda, department reports, auditor
 * review with dissent, financial summary, owner decisions that create
 * follow-up tasks").
 *
 *   owner calls a meeting -> agenda built from real records (no model)
 *   Chief of Staff proposes follow-ups, each routed to a department
 *   Auditor agrees or records dissent on each
 *   owner approves, rejects or defers; an approval becomes a task there
 *   owner closes the meeting -> minutes
 *
 * Every step is an audit event, so each decision traces back to the report,
 * the proposal, the dissent and the task it created.
 */

const Uuid = z.object({ id: z.string().uuid() });
const Decide = z.object({ decision: z.enum(["approved", "rejected", "deferred"]), note: z.string().max(1000).default("") });
const Propose = z.object({
  summary: z.string().min(1).max(4000),
  proposals: z.array(z.object({
    itemId: z.string().uuid().nullable().optional(),
    departmentId: z.string().uuid(),
    kind: z.enum(["implement", "decide"]),
    title: z.string().trim().min(3).max(200),
    purpose: z.string().max(2000).default(""),
    gates: z.array(z.enum(["G1", "G2", "G3", "G4", "G5", "G7"])).max(6).default([]),
    measure: z.enum(MEASURES).nullable().optional(),
  })).max(12),
  ideas: z.array(IdeaInput).max(5).default([]),
});
const Audit = z.object({
  notes: z.string().min(1).max(4000),
  positions: z.array(z.object({
    proposalId: z.string().uuid(),
    stance: z.enum(["agree", "dissent"]),
    reason: z.string().max(2000).default(""),
  })).max(12),
  ideas: z.array(z.object({ ideaId: z.string().uuid(), stance: z.enum(["agree", "dissent"]), reason: z.string().max(1900).default("") })).max(5).default([]),
});

const REPORT_CHARS = 15_000;
const DEFAULT_PERIOD_DAYS = 30;

interface Row { [k: string]: unknown }

const usd = (n: number) => `$${n.toFixed(2)}`;

/** Builds the agenda from the database alone: what worked, department activity, money, and approved reports not yet discussed. */
async function buildAgenda(tx: pg.PoolClient, meetingId: string, since: Date, usdPerEur: number): Promise<{ finance: Row; items: number }> {
  let pos = 0;
  const add = (kind: string, title: string, body: string, departmentId: string | null = null, sourceTaskId: string | null = null) =>
    tx.query("INSERT INTO townhall_items (meeting_id, position, kind, department_id, source_task_id, title, body_md) VALUES ($1,$2,$3,$4,$5,$6,$7)",
      [meetingId, ++pos, kind, departmentId, sourceTaskId, title, body]);

  // Look back first: scorecards against the last Townhall, and a check of every earlier decision.
  const cards = await computeScorecards(tx, since, new Date());
  const prev = await previousScorecards(tx, meetingId);
  const checks = await checkDecisions(tx, meetingId, cards);
  for (const c of cards) {
    await tx.query("INSERT INTO townhall_scorecards (meeting_id, department_id, metrics) VALUES ($1, $2, $3)", [meetingId, c.departmentId, JSON.stringify(c)]);
  }
  for (const c of checks) await rememberOutcome(tx, c);
  await add("review", "What worked, what didn't", reviewText(cards, prev, checks));

  // Money: actual spending from provider usage, this month and since the last Townhall. Never forecasts.
  const budgets = (await tx.query<{ scope_type: string; scope_id: string; currency: string; limit_amount: string; spent_actual: string; committed: string }>(
    "SELECT scope_type, scope_id, currency, limit_amount, spent_actual, committed FROM budgets WHERE status = 'active' ORDER BY scope_type, scope_id",
  )).rows;
  const byDept = (await tx.query<{ name: string; usd: string; calls: string }>(
    `SELECT COALESCE(d.name, 'Townhall') AS name, sum(c.amount) AS usd, count(*) AS calls
       FROM cost_entries c LEFT JOIN tasks t ON t.id = c.task_id LEFT JOIN departments d ON d.id = t.department_id
      WHERE c.kind = 'actual' AND c.currency = 'USD' AND c.occurred_at >= $1
      GROUP BY 1 ORDER BY 2 DESC`, [since],
  )).rows;
  const sinceTotal = byDept.reduce((n, r) => n + Number(r.usd), 0);
  const finance = {
    label: "actual",
    since: since.toISOString(),
    spentSinceUsd: Number(sinceTotal.toFixed(6)),
    byDepartment: byDept.map((r) => ({ name: r.name, usd: Number(Number(r.usd).toFixed(6)), calls: Number(r.calls) })),
    budgets: budgets.map((b) => ({ scope: `${b.scope_type}:${b.scope_id}`, currency: b.currency, limit: Number(b.limit_amount), spent: Number(b.spent_actual), committed: Number(b.committed) })),
  };
  const finLines = [
    `All figures are **actual** costs from provider usage records, not estimates or forecasts.`,
    "",
    `Spent since the last Townhall: **${usd(sinceTotal)}**.`,
    ...byDept.map((r) => `- ${r.name}: ${usd(Number(r.usd))} over ${r.calls} model call(s)`),
    "",
    "Budgets this month:",
    ...budgets.map((b) => `- ${b.scope_type} ${b.scope_id}: ${b.currency} ${Number(b.spent_actual).toFixed(2)} spent of ${Number(b.limit_amount).toFixed(2)}${Number(b.committed) > 0 ? `, ${Number(b.committed).toFixed(2)} on hold` : ""}`),
  ];
  // Profit and loss per department from the ledger (income stage E1), actual rows only; forecasts listed apart.
  const pnl = await departmentPnl(tx, since, new Date(), usdPerEur);
  const active = pnl.departments.filter((d) => {
    const o = d.own;
    return o.revenue || o.costs || o.internalIn || o.internalOut || o.avoidedCost || o.ownerTransfers || o.forecastRevenue || o.forecastCosts;
  });
  (finance as Row).pnl = { currency: "EUR", town: pnl.town, departments: active.map((d) => ({ name: d.name, ...d.own })) };
  finLines.push("", "Profit and loss since the last Townhall (EUR, actual only):");
  if (!active.length) finLines.push("- Nothing recorded yet.");
  for (const d of active) {
    const o = d.own;
    finLines.push(`- ${d.name}: net ${eur(o.net)} (earned ${eur(o.revenue)}, spent ${eur(o.costs)}${o.internalIn || o.internalOut ? `, internal ${eur(o.internalIn - o.internalOut)}` : ""})`
      + `${o.forecastRevenue || o.forecastCosts ? `; forecast, not counted: +${eur(o.forecastRevenue)} / -${eur(o.forecastCosts)}` : ""}`);
  }
  finLines.push(`Town total: net ${eur(pnl.town.net)}, earned ${eur(pnl.town.revenue)}.`);
  const losing = pnl.departments.filter((d) => d.departmentId && d.trailing30Net < 0 && d.total.revenue === 0 && d.total.costs > 0);
  if (losing.length) finLines.push(`Spending with no income yet over the last 30 days: ${losing.map((d) => d.name).join(", ")}.`);
  const pp = pnl.paper;
  (finance as Row).paper = pp;
  if (pp.trades) {
    finLines.push("", `Bot paper results (demo accounts, sum in each account's currency, **not income**): ${pp.trades} trades, ${pp.winRate.toFixed(0)}% won, ${pp.pnl >= 0 ? "+" : ""}${pp.pnl.toFixed(2)}.`,
      ...(pp.markedReal ? [`(${pp.markedReal} of these say "real" or "live" in the account name; still not counted until the feed marks accounts reliably.)`] : []),
      ...pp.byAsset.slice(0, 8).map((a) => `- ${a.asset}: ${a.trades} trades, ${a.winRate.toFixed(0)}% won, ${a.pnl >= 0 ? "+" : ""}${a.pnl.toFixed(2)}`));
  }
  if (pnl.town.ownerTransfers || pnl.town.avoidedCost) finLines.push(`Not income: money put in by you ${eur(pnl.town.ownerTransfers)}, savings found ${eur(pnl.town.avoidedCost)}.`);
  await add("finance", "Money", finLines.join("\n"));

  // Department reports: what moved since the last Townhall.
  const depts = (await tx.query<{ id: string; name: string }>("SELECT id, name FROM departments WHERE status <> 'archived' ORDER BY parent_id NULLS FIRST, name")).rows;
  for (const d of depts) {
    const t = (await tx.query<{ title: string; status: string; status_note: string; has_agent: boolean }>(
      `SELECT t.title, t.status, t.status_note,
              EXISTS (SELECT 1 FROM agents a WHERE a.department_id = t.department_id AND a.status = 'active' AND a.role IN ('specialist','project_lead')) AS has_agent
         FROM tasks t WHERE t.department_id = $1 AND (t.updated_at >= $2 OR t.status IN ('ready','assigned','in_progress','blocked','review'))
        ORDER BY t.updated_at`, [d.id, since],
    )).rows;
    if (!t.length) continue;
    const group = (s: string[]) => t.filter((x) => s.includes(x.status));
    const lines: string[] = [];
    const done = group(["approved", "completed"]);
    const open = group(["ready", "assigned", "in_progress", "review"]);
    const blocked = group(["blocked"]);
    if (done.length) lines.push(`Finished (${done.length}):`, ...done.map((x) => `- ${x.title}`));
    if (open.length) lines.push(`Open (${open.length}):`, ...open.map((x) => `- ${x.title} (${x.status.replace("_", " ")}${x.status === "ready" && !x.has_agent ? ", no agent in this department yet" : ""})`));
    if (blocked.length) lines.push(`Blocked (${blocked.length}):`, ...blocked.map((x) => `- ${x.title}${x.status_note ? `: ${x.status_note}` : ""}`));
    const aside = t.filter((x) => x.status === "cancelled" && x.status_note);
    if (aside.length) lines.push(`Set aside (${aside.length}), don't propose the same again unless it is made smaller or done another way:`, ...aside.map((x) => `- ${x.title}: ${x.status_note}`));
    const other = t.length - done.length - open.length - blocked.length - aside.length;
    if (other) lines.push(`Other changes: ${other} (cancelled, rejected or archived).`);
    await add("department_report", d.name, lines.join("\n"), d.id);
  }

  // Approved reports not yet discussed at any Townhall: the Chief of Staff routes these to departments.
  const reports = (await tx.query<{ id: string; title: string; department_id: string; body_md: string; reviewer_outcome: { verdict?: string; notes?: string } | null }>(
    `SELECT t.id, t.title, t.department_id, r.body_md, t.reviewer_outcome
       FROM tasks t JOIN LATERAL (SELECT body_md FROM task_reports WHERE task_id = t.id ORDER BY version DESC LIMIT 1) r ON true
      WHERE ${UNDISCUSSED_SQL}
      ORDER BY t.updated_at`,
  )).rows;
  for (const r of reports) {
    const body = r.body_md.length > REPORT_CHARS ? `${r.body_md.slice(0, REPORT_CHARS)}\n[…truncated]` : r.body_md;
    const verdict = r.reviewer_outcome?.notes ? `\n\n---\nAuditor's notes when it was approved: ${r.reviewer_outcome.notes}` : "";
    await add("report", r.title, body + verdict, r.department_id, r.id);
  }
  return { finance, items: pos };
}

/** Since when a meeting's half-price answer is on its way; null when nothing is asked. */
const WAITING_SQL = "(SELECT min(b.sent_at) FROM model_batches b WHERE b.meeting_id = m.id AND b.status IN ('sending', 'waiting') AND b.used_at IS NULL)";

async function meetingView(db: pg.PoolClient | AppDeps["db"], id: string, owner: boolean) {
  const m = await db.query("SELECT * FROM townhall_meetings WHERE id = $1", [id]);
  if (!m.rowCount) return null;
  const items = await db.query("SELECT id, position, kind, department_id, source_task_id, title, body_md FROM townhall_items WHERE meeting_id = $1 ORDER BY position", [id]);
  const proposals = await db.query(
    `SELECT p.id, p.item_id, p.department_id, d.name AS department_name, p.kind, p.title, p.purpose, p.required_gates, p.auditor_stance,
            p.decision, p.decision_note, p.decided_at, p.follow_up_task_id, p.proposed_by, p.decided_by, p.waiting_reason, p.measure
       FROM townhall_proposals p JOIN departments d ON d.id = p.department_id WHERE p.meeting_id = $1 ORDER BY p.created_at`, [id],
  );
  const scorecards = await db.query("SELECT department_id, metrics FROM townhall_scorecards WHERE meeting_id = $1", [id]);
  const checks = await db.query(
    `SELECT c.proposal_id, c.outcome, c.body, p.title, d.name AS department_name FROM townhall_decision_checks c
       JOIN townhall_proposals p ON p.id = c.proposal_id JOIN departments d ON d.id = p.department_id
      WHERE c.meeting_id = $1 ORDER BY c.created_at`, [id]);
  const dissent = await db.query("SELECT id, proposal_id, agent_id, body, created_at FROM townhall_dissent WHERE meeting_id = $1 ORDER BY created_at", [id]);
  const ideas = await db.query(
    `SELECT o.id, o.title, o.problem, o.customer, o.idea, o.confidence, o.status, o.auditor_stance, o.decision_note, d.name AS department_name
       FROM opportunities o LEFT JOIN departments d ON d.id = o.department_id WHERE o.meeting_id = $1 ORDER BY o.created_at, o.id`, [id]);
  const out: Row = { meeting: m.rows[0], items: items.rows, proposals: proposals.rows, ideas: ideas.rows, dissent: dissent.rows, scorecards: scorecards.rows, checks: checks.rows };
  if (owner) {
    const c = await db.query<{ usd: string; calls: string }>("SELECT COALESCE(sum(amount),0) AS usd, count(*) AS calls FROM cost_entries WHERE meeting_id = $1 AND kind = 'actual'", [id]);
    out.waitingSince = (await db.query<{ at: Date | null }>(`SELECT ${WAITING_SQL} AS at FROM townhall_meetings m WHERE m.id = $1`, [id])).rows[0]!.at;
    out.cost = { usd: Number(c.rows[0]!.usd), modelCalls: Number(c.rows[0]!.calls) };
  }
  return out;
}

function minutes(view: Row): string {
  const m = view.meeting as Row;
  const props = view.proposals as Row[];
  const dissent = view.dissent as Row[];
  const lines = [
    `# ${String(m.title)}`,
    "",
    `Held ${new Date(String(m.created_at)).toISOString().slice(0, 16).replace("T", " ")} UTC, closed ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC.`,
    "",
    "## Chief of Staff",
    String(m.chief_summary || "(no summary)"),
    "",
    "## Auditor",
    String(m.audit_notes || "(no notes)"),
    "",
    "## Decisions",
    ...props.map((p) => {
      const d = dissent.filter((x) => x.proposal_id === p.id).map((x) => `  - Dissent: ${String(x.body)}`);
      const who = p.decided_by === "townhall" ? " by the Townhall" : p.decided_by === "owner" ? " by joe" : p.decision === "pending" ? ` (waiting for joe${p.waiting_reason ? `: ${String(p.waiting_reason)}` : ""})` : "";
      return [`- **${String(p.decision)}**${who}: ${String(p.title)} (${String(p.department_name)}, ${String(p.kind)}${p.measure ? `, should move: ${String(p.measure)}` : ""})${p.decision_note ? `. Note: ${String(p.decision_note)}` : ""}${p.follow_up_task_id ? `. Task ${String(p.follow_up_task_id)}` : ""}`, ...d].join("\n");
    }),
  ];
  const ideas = (view.ideas as Row[] | undefined) ?? [];
  if (ideas.length) lines.push("", "## Ideas", ...ideas.map((i) => `- ${String(i.title)}: ${i.auditor_stance === "dissent" ? String(i.decision_note) : i.auditor_stance === "agree" ? "the Auditor agreed; Research tests it when there is room" : "not reviewed"}`));
  const checks = (view.checks as Row[] | undefined) ?? [];
  if (checks.length) lines.push("", "## Earlier decisions checked", ...checks.map((c) => `- ${String(c.title)} (${String(c.department_name)}): ${String(c.outcome).replace("_", " ")}. ${String(c.body)}`));
  const general = dissent.filter((x) => !x.proposal_id);
  if (general.length) lines.push("", "## Other dissent", ...general.map((x) => `- ${String(x.body)}`));
  return lines.join("\n");
}

/** Who acts: joe, or the Townhall autopilot (the Town itself). */
export type TownhallActor = { kind: "owner"; id: string } | { kind: "townhall" };
export const AUTOPILOT = "system:townhall-autopilot";

/**
 * Finished work a Townhall should discuss: accepted by the Auditor, approved or completed. Work the owner
 * archived after the Auditor accepted it still counts for a week, so tidying the list never drops a
 * finished plan before a Townhall has turned it into next steps (joe, 20 Dec 2026). Use with alias t.
 */
export const FINISHED_SQL = `(t.status IN ('approved','completed')
  OR (t.status = 'archived' AND t.reviewer_outcome->>'verdict' = 'accepted' AND t.updated_at > now() - interval '7 days'))`;
/** ...and not yet on the agenda of a Townhall that wasn't cancelled. Use with alias t. */
export const UNDISCUSSED_SQL = `${FINISHED_SQL}
  AND EXISTS (SELECT 1 FROM task_reports r WHERE r.task_id = t.id)
  AND NOT EXISTS (SELECT 1 FROM townhall_items i JOIN townhall_meetings m ON m.id = i.meeting_id
                   WHERE i.source_task_id = t.id AND i.kind = 'report' AND m.status <> 'cancelled')`;
const auditActor = (by: TownhallActor) => (by.kind === "owner" ? { actorType: "owner" as const, actorId: by.id } : { actorType: "system" as const, actorId: null });

type Fail = { ok: false; status: number; reason: string };

/** Calls a Townhall: agenda from records only. Only one meeting can be live at a time. */
export async function callMeeting(tx: pg.PoolClient, usdPerEur: number, by: TownhallActor, title?: string): Promise<{ ok: true; id: string } | Fail> {
  const live = await tx.query("SELECT id FROM townhall_meetings WHERE status IN ('preparing','auditing','open')");
  if (live.rowCount) return { ok: false, status: 409, reason: "townhall_already_in_progress" };
  const last = await tx.query<{ period_end: Date }>("SELECT period_end FROM townhall_meetings WHERE status = 'closed' ORDER BY closed_at DESC LIMIT 1");
  const since = last.rows[0]?.period_end ?? new Date(Date.now() - DEFAULT_PERIOD_DAYS * 86_400_000);
  const t = title ?? `${by.kind === "townhall" ? "Townhall (autopilot)" : "Townhall"} ${new Date().toISOString().slice(0, 16).replace("T", " ")}`;
  const m = await tx.query<{ id: string }>("INSERT INTO townhall_meetings (title, period_start, called_by) VALUES ($1, $2, $3) RETURNING id",
    [t, since, by.kind === "owner" ? `owner:${by.id}` : AUTOPILOT]);
  const id = m.rows[0]!.id;
  const agenda = await buildAgenda(tx, id, since, usdPerEur);
  await tx.query("UPDATE townhall_meetings SET finance = $2 WHERE id = $1", [id, JSON.stringify(agenda.finance)]);
  await recordAudit(tx, { ...auditActor(by), action: "townhall.call", targetType: "townhall", targetId: id, args: { title: t, items: agenda.items }, outcome: "succeeded" });
  return { ok: true, id };
}

/**
 * Decides one proposal. An approval creates the follow-up task; "implement"
 * work with no gates goes straight to the department's agent. joe can decide
 * in an open meeting, or a proposal the autopilot left for him in a closed one.
 */
export async function decideProposal(
  tx: pg.PoolClient, stopFile: string, meetingId: string, pid: string,
  decision: "approved" | "rejected" | "deferred", note: string, by: TownhallActor,
): Promise<{ ok: true; taskId: string | null; assignedTo: string | null } | Fail> {
  const m = await tx.query<{ status: string; called_by: string }>("SELECT status, called_by FROM townhall_meetings WHERE id = $1 FOR UPDATE", [meetingId]);
  const meeting = m.rows[0];
  const leftForOwner = meeting?.status === "closed" && meeting.called_by === AUTOPILOT && by.kind === "owner";
  if (meeting?.status !== "open" && !leftForOwner && !(by.kind === "townhall" && meeting?.status === "closed" && meeting.called_by === AUTOPILOT)) {
    return { ok: false, status: 409, reason: "townhall_not_open_for_decisions" };
  }
  const p = await tx.query<{ id: string; item_id: string | null; department_id: string; title: string; purpose: string; kind: string; required_gates: string[]; decision: string }>(
    "SELECT id, item_id, department_id, title, purpose, kind, required_gates, decision FROM townhall_proposals WHERE id = $1 AND meeting_id = $2 FOR UPDATE", [pid, meetingId],
  );
  const prop = p.rows[0];
  if (!prop) return { ok: false, status: 404, reason: "proposal_not_found" };
  if (prop.decision !== "pending") return { ok: false, status: 409, reason: "already_decided" };
  const actor = auditActor(by);
  let taskId: string | null = null;
  let assignedTo: string | null = null;
  if (decision === "approved") {
    // Work that follows from a project's report belongs to that project, so it counts against its budget and stop rule.
    const from = prop.item_id ? (await tx.query<{ source_task_id: string | null; project_id: string | null }>(
      "SELECT i.source_task_id, t.project_id FROM townhall_items i LEFT JOIN tasks t ON t.id = i.source_task_id WHERE i.id = $1", [prop.item_id])).rows[0] : undefined;
    const src = from?.source_task_id ?? null;
    const agreed = by.kind === "owner" ? `Agreed at the Townhall (proposal ${prop.id}).` : `Agreed by the Townhall itself: the Chief of Staff proposed it and the Auditor agreed (proposal ${prop.id}).`;
    const purpose = [prop.purpose, prop.kind === "decide" ? "This needs a decision from the owner before any work is done." : "", agreed].filter(Boolean).join("\n\n");
    const t = await tx.query<{ id: string }>(
      `INSERT INTO tasks (title, purpose, requested_by, department_id, parent_task_id, required_gates, project_id) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [prop.title, purpose, by.kind === "owner" ? `owner:${by.id}` : AUTOPILOT, prop.department_id, src, prop.required_gates, from?.project_id ?? null],
    );
    taskId = t.rows[0]!.id;
    await recordAudit(tx, { ...actor, action: "task.create", targetType: "task", targetId: taskId, args: { title: prop.title, via: "townhall", proposalId: prop.id }, outcome: "succeeded" });
    // "Implement" work with no approval gate at its start goes straight to the department and its agent.
    // A "decide" item, or work behind a gate, stays proposed: the owner moves it on by hand.
    if (prop.kind === "implement" && (await ownerGatesAtStart(tx, prop.department_id, prop.required_gates)).length === 0) {
      assignedTo = await startTask(tx, stopFile, taskId, prop.department_id, by);
    }
  }
  await tx.query("UPDATE townhall_proposals SET decision = $2, decision_note = $3, decided_at = now(), follow_up_task_id = $4, decided_by = $5 WHERE id = $1",
    [pid, decision, note, taskId, by.kind]);
  if (decision === "rejected" && by.kind === "owner") await rememberTurnedDown(tx, pid, note);
  await recordAudit(tx, { ...actor, action: "townhall.decide", targetType: "townhall", targetId: meetingId, args: { proposalId: pid, decision, taskId, assignedTo, by: by.kind }, outcome: "succeeded" });
  return { ok: true, taskId, assignedTo };
}

/** Moves a new ungated task to ready and assigns it to the department's specialist, if it has one. */
export async function startTask(tx: pg.PoolClient, stopFile: string, taskId: string, departmentId: string, by: TownhallActor, prefer: string[] = []): Promise<string | null> {
  const who = by.kind === "owner" ? { kind: "owner" as const } : { kind: "system" as const };
  const ready = await transitionTask(tx, stopFile, taskId, "ready", who, auditActor(by));
  const worker = await tx.query<{ id: string }>(
    "SELECT id FROM agents WHERE department_id = $1 AND status = 'active' AND role = 'specialist' ORDER BY id = ANY($2::uuid[]) DESC, created_at LIMIT 1", [departmentId, prefer],
  );
  if (!ready.ok || !worker.rows[0]) return null;
  const assignedTo = worker.rows[0].id;
  await tx.query("UPDATE tasks SET assignees = $2 WHERE id = $1", [taskId, [assignedTo]]);
  const assigned = await transitionTask(tx, stopFile, taskId, "assigned", who, auditActor(by));
  return assigned.ok ? assignedTo : null;
}

/** Closes an open meeting. joe must decide everything first; the autopilot may leave items for him. */
export async function closeMeeting(tx: pg.PoolClient, id: string, by: TownhallActor): Promise<{ ok: true } | Fail> {
  const m = await tx.query<{ status: string }>("SELECT status FROM townhall_meetings WHERE id = $1 FOR UPDATE", [id]);
  const status = m.rows[0]?.status;
  if (!status) return { ok: false, status: 404, reason: "townhall_not_found" };
  if (status !== "open") return { ok: false, status: 409, reason: "townhall_not_open" };
  if (by.kind === "owner") {
    const pending = await tx.query("SELECT 1 FROM townhall_proposals WHERE meeting_id = $1 AND decision = 'pending'", [id]);
    if (pending.rowCount) return { ok: false, status: 409, reason: "decide_every_proposal_first" };
  }
  const view = await meetingView(tx, id, false);
  await tx.query("UPDATE townhall_meetings SET status = 'closed', closed_at = now(), period_end = now(), minutes_md = $2 WHERE id = $1", [id, minutes(view!)]);
  await recordAudit(tx, { ...auditActor(by), action: "townhall.close", targetType: "townhall", targetId: id, args: {}, outcome: "succeeded" });
  return { ok: true };
}

/** Owner routes: call, read, decide, close. */
export function townhallRoutes({ config, db }: AppDeps): FastifyPluginAsync {
  return async (app) => {
    app.addHook("preHandler", requireOwner(db));
    const owner = (req: { principal: { id: string } | null }) => req.principal!.id;

    app.get("/townhall", async () => {
      return (await db.query(
        `SELECT m.id, m.title, m.status, m.created_at, m.closed_at, ${WAITING_SQL} AS waiting_since,
                (SELECT count(*)::int FROM townhall_proposals p WHERE p.meeting_id = m.id) AS proposals,
                (SELECT count(*)::int FROM townhall_proposals p WHERE p.meeting_id = m.id AND p.decision = 'pending') AS pending,
                (SELECT count(*)::int FROM townhall_dissent x WHERE x.meeting_id = m.id) AS dissent
           FROM townhall_meetings m ORDER BY m.created_at DESC LIMIT 20`,
      )).rows;
    });

    app.post("/townhall", async (req, reply) => {
      const b = z.object({ title: z.string().trim().min(3).max(120).optional() }).parse(req.body ?? {});
      const out = await withTransaction(db, (tx) => callMeeting(tx, config.USD_PER_EUR, { kind: "owner", id: owner(req) }, b.title));
      if (!out.ok) return reply.code(out.status).send({ error: out.reason });
      return reply.code(201).send(await meetingView(db, out.id, true));
    });

    app.get("/townhall/:id", async (req, reply) => {
      const { id } = Uuid.parse(req.params);
      const v = await meetingView(db, id, true);
      return v ?? reply.code(404).send({ error: "townhall_not_found" });
    });

    app.post("/townhall/:id/proposals/:pid/decide", async (req, reply) => {
      const { id } = Uuid.parse(req.params);
      const { pid } = z.object({ pid: z.string().uuid() }).parse(req.params);
      const b = Decide.parse(req.body);
      const out = await withTransaction(db, (tx) => decideProposal(tx, config.STOP_FILE, id, pid, b.decision, b.note, { kind: "owner", id: owner(req) }));
      if (!out.ok) return reply.code(out.status).send({ error: out.reason });
      return { taskId: out.taskId, assignedTo: out.assignedTo };
    });

    // Everything the Townhall left for joe: undecided proposals in the open meeting or in a closed autopilot meeting.
    app.get("/townhall-waiting", async () => {
      return (await db.query(
        `SELECT p.id, p.meeting_id, m.title AS meeting_title, m.status AS meeting_status, p.department_id, d.name AS department_name,
                p.kind, p.title, p.purpose, p.required_gates, p.auditor_stance, p.waiting_reason, p.created_at
           FROM townhall_proposals p JOIN townhall_meetings m ON m.id = p.meeting_id JOIN departments d ON d.id = p.department_id
          WHERE p.decision = 'pending' AND (m.status = 'open' OR (m.status = 'closed' AND m.called_by = $1))
          ORDER BY p.created_at`, [AUTOPILOT],
      )).rows;
    });

    app.post("/townhall/:id/close", async (req, reply) => {
      const { id } = Uuid.parse(req.params);
      const out = await withTransaction(db, (tx) => closeMeeting(tx, id, { kind: "owner", id: owner(req) }));
      if (!out.ok) return reply.code(out.status).send({ error: out.reason });
      return meetingView(db, id, true);
    });

    app.post("/townhall/:id/cancel", async (req, reply) => {
      const { id } = Uuid.parse(req.params);
      const r = await db.query("UPDATE townhall_meetings SET status = 'cancelled', closed_at = now() WHERE id = $1 AND status IN ('preparing','auditing','open') RETURNING id", [id]);
      if (!r.rowCount) return reply.code(409).send({ error: "townhall_not_in_progress" });
      // Reports tabled at a cancelled meeting go back on the next agenda (see buildAgenda).
      await recordAudit(db, { actorType: "owner", actorId: owner(req), action: "townhall.cancel", targetType: "townhall", targetId: id, args: {}, outcome: "succeeded" });
      return { ok: true };
    });
  };
}

/** Agent routes: the Chief of Staff prepares, the Auditor reviews. */
export function agentTownhallRoutes({ config, db }: AppDeps): FastifyPluginAsync {
  return async (app) => {
    app.addHook("preHandler", requireAgent(db));
    const me = (req: { principal: { id: string } | null }) => req.principal!.id;

    async function allowed(tx: pg.PoolClient, agentId: string, meetingId: string, capability: "townhall.draft" | "dissent.record"): Promise<string | null> {
      const { input } = await loadPolicyInput(tx, agentId, { capability, scope: { type: "global", id: "*" }, payloadHash: actionPayloadHash(capability, { meetingId }) }, config.STOP_FILE);
      const d = checkPolicy(input);
      if (d.outcome === "allow") return null;
      const reason = d.outcome === "deny" ? d.reason : "needs_approval";
      await recordAudit(tx, { actorType: "agent", actorId: agentId, action: capability === "townhall.draft" ? "townhall.propose" : "townhall.dissent", targetType: "townhall", targetId: meetingId, args: { reason }, outcome: "refused" });
      return reason;
    }
    const roleOf = async (id: string) => (await db.query<{ role: string }>("SELECT role FROM agents WHERE id = $1", [id])).rows[0]?.role;
    const wants = (role: string | undefined) => (role === "chief_of_staff" ? "preparing" : role === "auditor" ? "auditing" : null);

    app.get("/townhall", async (req) => {
      const status = wants(await roleOf(me(req)));
      if (!status) return [];
      return (await db.query("SELECT id, title, status FROM townhall_meetings WHERE status = $1 ORDER BY created_at", [status])).rows;
    });

    app.get("/townhall/:id", async (req, reply) => {
      const { id } = Uuid.parse(req.params);
      const status = wants(await roleOf(me(req)));
      const m = await db.query<{ status: string }>("SELECT status FROM townhall_meetings WHERE id = $1", [id]);
      if (!status || m.rows[0]?.status !== status) return reply.code(404).send({ error: "townhall_not_found_or_not_yours" });
      const v = await meetingView(db, id, false);
      const depts = await db.query("SELECT d.id, d.name, d.purpose, p.name AS parent, EXISTS (SELECT 1 FROM agents a WHERE a.department_id = d.id AND a.status = 'active' AND a.role = 'specialist') AS staffed FROM departments d LEFT JOIN departments p ON p.id = d.parent_id WHERE d.status <> 'archived' ORDER BY d.name");
      return { ...v, departments: depts.rows, ...(status === "preparing" ? { pipeline: await pipelineForChief(db) } : {}) };
    });

    app.post("/townhall/:id/proposals", async (req, reply) => {
      const agentId = me(req);
      const { id } = Uuid.parse(req.params);
      const b = Propose.parse(req.body);
      const out = await withTransaction(db, async (tx) => {
        const m = await tx.query<{ status: string }>("SELECT status FROM townhall_meetings WHERE id = $1 FOR UPDATE", [id]);
        if ((await roleOf(agentId)) !== "chief_of_staff" || m.rows[0]?.status !== "preparing") return { ok: false as const, status: 404, reason: "townhall_not_found_or_not_yours" };
        const denied = await allowed(tx, agentId, id, "townhall.draft");
        if (denied) return { ok: false as const, status: denied === "emergency_stop" ? 409 : 403, reason: denied };
        const items = new Set((await tx.query<{ id: string }>("SELECT id FROM townhall_items WHERE meeting_id = $1", [id])).rows.map((r) => r.id));
        const depts = new Set((await tx.query<{ id: string }>("SELECT id FROM departments WHERE status <> 'archived'")).rows.map((r) => r.id));
        // Checked before anything is stored, so a refused answer leaves nothing behind.
        for (const i of b.ideas) {
          if (!depts.has(i.departmentId)) return { ok: false as const, status: 400, reason: "unknown_department" };
          if (i.itemId && !items.has(i.itemId)) return { ok: false as const, status: 400, reason: "unknown_agenda_item" };
        }
        for (const p of b.proposals) {
          if (!depts.has(p.departmentId)) return { ok: false as const, status: 400, reason: "unknown_department" };
          if (p.itemId && !items.has(p.itemId)) return { ok: false as const, status: 400, reason: "unknown_agenda_item" };
          await tx.query(
            "INSERT INTO townhall_proposals (meeting_id, item_id, proposed_by, department_id, kind, title, purpose, required_gates, measure) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)",
            [id, p.itemId ?? null, agentId, p.departmentId, p.kind, p.title, p.purpose, p.gates, p.measure ?? null],
          );
        }
        const ideas = await storeIdeas(tx, id, agentId, b.ideas);
        await tx.query("UPDATE townhall_meetings SET chief_summary = $2, status = 'auditing' WHERE id = $1", [id, b.summary]);
        await recordAudit(tx, { actorType: "agent", actorId: agentId, action: "townhall.propose", targetType: "townhall", targetId: id, args: { proposals: b.proposals.length, ideas }, outcome: "succeeded" });
        return { ok: true as const };
      });
      if (!out.ok) return reply.code(out.status).send({ error: out.reason });
      return { ok: true, proposals: b.proposals.length };
    });

    app.post("/townhall/:id/audit", async (req, reply) => {
      const agentId = me(req);
      const { id } = Uuid.parse(req.params);
      const b = Audit.parse(req.body);
      const out = await withTransaction(db, async (tx) => {
        const m = await tx.query<{ status: string }>("SELECT status FROM townhall_meetings WHERE id = $1 FOR UPDATE", [id]);
        if ((await roleOf(agentId)) !== "auditor" || m.rows[0]?.status !== "auditing") return { ok: false as const, status: 404, reason: "townhall_not_found_or_not_yours" };
        const denied = await allowed(tx, agentId, id, "dissent.record");
        if (denied) return { ok: false as const, status: denied === "emergency_stop" ? 409 : 403, reason: denied };
        const props = new Set((await tx.query<{ id: string }>("SELECT id FROM townhall_proposals WHERE meeting_id = $1", [id])).rows.map((r) => r.id));
        const ideas = new Set((await tx.query<{ id: string }>("SELECT id FROM opportunities WHERE meeting_id = $1", [id])).rows.map((r) => r.id));
        if (b.ideas.some((i) => !ideas.has(i.ideaId))) return { ok: false as const, status: 400, reason: "unknown_idea" };
        let dissent = 0;
        for (const p of b.positions) {
          if (!props.has(p.proposalId)) return { ok: false as const, status: 400, reason: "unknown_proposal" };
          await tx.query("UPDATE townhall_proposals SET auditor_stance = $2 WHERE id = $1", [p.proposalId, p.stance]);
          if (p.stance === "dissent") {
            await tx.query("INSERT INTO townhall_dissent (meeting_id, proposal_id, agent_id, body) VALUES ($1,$2,$3,$4)", [id, p.proposalId, agentId, p.reason || "Dissent recorded without a reason."]);
            dissent++;
          }
        }
        for (const i of b.ideas) await auditIdea(tx, i.ideaId, i.stance, i.reason);
        await tx.query("UPDATE townhall_meetings SET audit_notes = $2, status = 'open' WHERE id = $1", [id, b.notes]);
        await recordAudit(tx, { actorType: "agent", actorId: agentId, action: "townhall.audit", targetType: "townhall", targetId: id, args: { positions: b.positions.length, dissent }, outcome: "succeeded" });
        return { ok: true as const, dissent };
      });
      if (!out.ok) return reply.code(out.status).send({ error: out.reason });
      return out;
    });
  };
}
