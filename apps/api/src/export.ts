import { strToU8, zip, type Zippable } from "fflate";
import type { Db } from "./db.js";

/**
 * The owner's data in files any program can open: reports as text, lists for a
 * spreadsheet. It is for reading and moving, not for restoring; the database
 * backup does that. Logins, sessions and agent keys are never in it.
 */

const MAX_ACTIVITY = 50_000;

function cell(v: unknown): string {
  if (v === null || v === undefined) return "";
  let s = v instanceof Date ? v.toISOString() : typeof v === "object" ? JSON.stringify(v) : String(v);
  // A title from a web page must not run as a formula when the file is opened in a spreadsheet.
  if (typeof v === "string" && /^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** With a byte order mark, or Excel reads accents wrongly. */
export function csv(rows: Array<Record<string, unknown>>): string {
  if (!rows.length) return "\ufeff";
  const cols = Object.keys(rows[0]!);
  return `\ufeff${[cols.join(","), ...rows.map((r) => cols.map((c) => cell(r[c])).join(","))].join("\r\n")}\r\n`;
}

const LISTS: Array<[file: string, sql: string]> = [
  ["tasks.csv", "SELECT t.id, t.title, d.name AS department, p.name AS project, t.status, t.purpose, t.acceptance_criteria, t.requested_by, t.reviewer_outcome, t.status_note, t.created_at, t.updated_at FROM tasks t JOIN departments d ON d.id = t.department_id LEFT JOIN projects p ON p.id = t.project_id ORDER BY t.created_at"],
  ["repeats.csv", "SELECT r.id, r.title, r.purpose, d.name AS department, p.name AS project, r.every, r.first_on::text AS first_on, r.next_on::text AS next_on, r.active, r.runs, r.last_task_id, r.created_at, r.removed_at FROM task_repeats r JOIN departments d ON d.id = r.department_id LEFT JOIN projects p ON p.id = r.project_id ORDER BY r.created_at"],
  ["comments.csv", "SELECT c.task_id, t.title AS task, c.body, c.created_at FROM task_comments c JOIN tasks t ON t.id = c.task_id ORDER BY c.created_at"],
  ["pages-read.csv", "SELECT s.task_id, t.title AS task, s.title, s.final_url, s.fetched_at FROM task_sources s JOIN tasks t ON t.id = s.task_id ORDER BY s.fetched_at"],
  ["departments.csv", "SELECT id, name, purpose, success_metrics::text AS success_metrics, operating_rules, risk_notes, status, created_at FROM departments ORDER BY name"],
  ["agents.csv", "SELECT a.id, a.display_name, a.role, d.name AS department, a.mission, a.status, a.created_at FROM agents a LEFT JOIN departments d ON d.id = a.department_id ORDER BY a.display_name"],
  ["projects.csv", "SELECT p.id, p.name, d.name AS department, p.status, p.target_problem, p.validation_milestone, p.success_metrics, p.risk_register, p.kill_criteria, p.kill_by, p.max_spend_eur, p.monthly_budget_eur, p.validated_at, p.status_note, p.created_at FROM projects p JOIN departments d ON d.id = p.department_id ORDER BY p.created_at"],
  ["ideas.csv", "SELECT id, title, problem, customer, idea, confidence, status, decision_note, created_at FROM opportunities ORDER BY created_at"],
  ["meetings.csv", "SELECT id, title, status, period_start, period_end, minutes_md, created_at, closed_at FROM townhall_meetings ORDER BY created_at"],
  ["decisions.csv", "SELECT p.meeting_id, p.title, d.name AS department, p.kind, p.purpose, p.auditor_stance, p.decision, p.decision_note, p.decided_by, p.decided_at FROM townhall_proposals p JOIN departments d ON d.id = p.department_id ORDER BY p.created_at"],
  ["memories.csv", "SELECT a.display_name AS agent, m.kind, m.source, m.text, t.title AS from_task, m.created_at, m.removed_at, m.removed_why FROM agent_memories m JOIN agents a ON a.id = m.agent_id LEFT JOIN tasks t ON t.id = m.source_task_id ORDER BY m.created_at"],
  ["lessons.csv", "SELECT a.display_name AS agent, l.text, l.status, l.result, l.created_at FROM agent_lessons l JOIN agents a ON a.id = l.agent_id ORDER BY l.created_at"],
  ["knowledge.csv", "SELECT k.kind, k.text, d.name AS department, p.name AS project, k.source_url, t.title AS source_task, k.checked_at, k.check_by, k.corrected_at, k.removed_at, k.removed_why, k.created_at FROM knowledge k LEFT JOIN departments d ON d.id = k.department_id LEFT JOIN projects p ON p.id = k.project_id LEFT JOIN tasks t ON t.id = k.source_task_id ORDER BY k.created_at"],
  ["instructions.csv", "SELECT a.display_name AS agent, v.version_no AS version, v.system_instructions AS text, v.id = a.current_version_id AS in_use, v.created_at FROM agent_versions v JOIN agents a ON a.id = v.agent_id ORDER BY a.display_name, v.version_no"],
  ["costs.csv", "SELECT c.occurred_at, a.display_name AS agent, t.title AS task, c.provider, c.model, c.tokens_in, c.tokens_out, c.amount::float AS amount, c.currency FROM cost_entries c LEFT JOIN agents a ON a.id = c.agent_id LEFT JOIN tasks t ON t.id = c.task_id WHERE c.kind = 'actual' ORDER BY c.occurred_at"],
  ["money.csv", "SELECT l.occurred_at, d.name AS department, p.name AS project, l.kind, l.status, l.amount::float AS amount, l.currency, l.source, l.external_ref, l.note, l.reverses_id, l.id FROM ledger_entries l LEFT JOIN departments d ON d.id = l.department_id LEFT JOIN projects p ON p.id = l.project_id ORDER BY l.occurred_at"],
  ["video-results.csv", "SELECT * FROM media_results ORDER BY created_at"],
  ["paper-trades.csv", "SELECT p.*, c.closed_at, c.exit_price, c.reason, c.r, c.pnl_usd FROM paper_positions p LEFT JOIN paper_closes c ON c.position_id = p.id ORDER BY p.opened_at"],
  ["bot-trades.csv", "SELECT id, closed_at, trade FROM trading_lab_trades ORDER BY closed_at"],
  ["activity.csv", `SELECT * FROM (SELECT seq_no, occurred_at, actor_type, actor_id, action, target_type, target_id, args_summary, outcome FROM audit_events ORDER BY seq_no DESC LIMIT ${MAX_ACTIVITY}) e ORDER BY seq_no`],
];

/** A file name that works on Windows too. */
const safe = (s: string) => s.normalize("NFKD").replace(/[^\w.-]+/g, "-").replace(/\.{2,}/g, ".").replace(/^[-.]+|[-.]+$/g, "").slice(0, 60) || "untitled";

export async function exportZip(db: Db, now = new Date()): Promise<Uint8Array> {
  const files: Zippable = {
    "README.txt": strToU8([
      `Rowjow City, exported ${now.toISOString()}`, "",
      "reports/  the latest version of every report, as text (Markdown)",
      "files/    the files you added to tasks",
      "*.csv     lists that open in Excel or Google Sheets",
      "",
      "Bot trades are practice and evidence, not income. Text that could run as a formula starts with a '.",
      `activity.csv holds the latest ${MAX_ACTIVITY} entries. Videos stay in the videos folder.`,
      "This is a copy to read. To restore the Town, use a database backup.",
    ].join("\r\n")),
  };
  // One after the other: this is a big read, and the console should stay quick meanwhile.
  for (const [name, sql] of LISTS) files[name] = strToU8(csv((await db.query<Record<string, unknown>>(sql)).rows));
  const reports = await db.query<{ task_id: string; title: string; body_md: string; day: string }>(
    "SELECT DISTINCT ON (r.task_id) r.task_id, t.title, r.body_md, to_char(r.created_at, 'YYYY-MM-DD') AS day FROM task_reports r JOIN tasks t ON t.id = r.task_id ORDER BY r.task_id, r.version DESC");
  for (const r of reports.rows) files[`reports/${r.day}-${safe(r.title)}-${r.task_id.slice(0, 8)}.md`] = strToU8(r.body_md);
  const added = await db.query<{ id: string; task_id: string; name: string; content: Buffer }>("SELECT id, task_id, name, content FROM task_files ORDER BY created_at");
  for (const f of added.rows) files[`files/${f.task_id.slice(0, 8)}/${f.id.slice(0, 8)}-${safe(f.name)}`] = new Uint8Array(f.content);
  return new Promise((resolve, reject) => zip(files, { level: 6 }, (e, data) => (e ? reject(e) : resolve(data))));
}
