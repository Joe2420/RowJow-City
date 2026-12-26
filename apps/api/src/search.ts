import type pg from "pg";
import type { Db } from "./db.js";
import { words } from "./ideas.js";

/**
 * The Town's memory of its own work:
 *   - the owner's search over tasks, reports, pages read, projects, ideas,
 *     Townhall decisions, lessons and what the Town knows;
 *   - earlier accepted reports, offered to an agent that starts on the same subject;
 *   - a check that stops the Townhall from paying for the same task twice.
 * All of it is plain Postgres text search and word matching; no model is asked.
 */

type Q = Db | pg.PoolClient;

export interface Hit {
  kind: "task" | "report" | "source" | "project" | "idea" | "decision" | "lesson" | "memory" | "knowledge" | "comment" | "file";
  id: string;
  title: string;
  snippet: string;
  status: string;
  at: Date;
  /** What the console opens for it. */
  open: { kind: "task" | "agent"; id: string } | { kind: "hall" } | { kind: "projects" } | { kind: "knowledge" };
}

const PER_KIND = 8;

/** Every word must be there; each may be half-typed. Null when there is nothing to look for. */
export function toQuery(text: string): string | null {
  const w = text.toLowerCase().match(/[\p{L}\p{N}]+/gu)?.slice(0, 10);
  return w?.length ? w.map((x) => `${x}:*`).join(" & ") : null;
}

/** One SELECT per kind: what is searched, what is shown, and what opens. `ref` is the id to open. */
const PARTS: Array<{ kind: Hit["kind"]; open: Hit["open"]["kind"]; text: string; cols: string; from: string }> = [
  { kind: "task", open: "task", text: "t.title || ' ' || coalesce(t.purpose, '')", cols: "t.id, t.title, t.status, t.updated_at AS at, t.id AS ref", from: "tasks t" },
  {
    kind: "report", open: "task", text: "r.body_md", cols: "r.id, t.title, t.status, r.created_at AS at, t.id AS ref",
    from: "task_reports r JOIN tasks t ON t.id = r.task_id AND NOT EXISTS (SELECT 1 FROM task_reports n WHERE n.task_id = r.task_id AND n.version > r.version)",
  },
  { kind: "source", open: "task", text: "s.title || ' ' || s.content", cols: "s.id, coalesce(nullif(s.title, ''), s.final_url) AS title, '' AS status, s.fetched_at AS at, s.task_id AS ref", from: "task_sources s" },
  {
    kind: "project", open: "projects", text: "concat_ws(' ', p.name, p.target_problem, p.validation_milestone, p.status_note)",
    cols: "p.id, p.name AS title, p.status, p.updated_at AS at, p.id AS ref", from: "projects p",
  },
  {
    kind: "idea", open: "projects", text: "concat_ws(' ', o.title, o.problem, o.customer, o.idea, o.decision_note)",
    cols: "o.id, o.title, o.status, o.updated_at AS at, o.id AS ref", from: "opportunities o",
  },
  {
    kind: "decision", open: "hall", text: "concat_ws(' ', d.title, d.purpose, d.decision_note)",
    cols: "d.id, d.title, d.decision AS status, coalesce(d.decided_at, d.created_at) AS at, d.meeting_id AS ref", from: "townhall_proposals d",
  },
  { kind: "comment", open: "task", text: "c.body", cols: "c.id, t.title, '' AS status, c.created_at AS at, t.id AS ref", from: "task_comments c JOIN tasks t ON t.id = c.task_id" },
  { kind: "file", open: "task", text: "f.name || ' ' || f.text", cols: "f.id, f.name AS title, '' AS status, f.created_at AS at, f.task_id AS ref", from: "task_files f" },
  {
    kind: "knowledge", open: "knowledge", text: "k.text",
    cols: "k.id, CASE k.kind WHEN 'note' THEN 'Your note' ELSE 'Checked fact' END AS title, '' AS status, coalesce(k.checked_at, k.created_at) AS at, k.id AS ref", from: "(SELECT * FROM knowledge WHERE removed_at IS NULL) k",
  },
  { kind: "lesson", open: "agent", text: "l.text", cols: "l.id, a.display_name AS title, l.status, l.created_at AS at, l.agent_id AS ref", from: "agent_lessons l JOIN agents a ON a.id = l.agent_id" },
  { kind: "memory", open: "agent", text: "m.text", cols: "m.id, a.display_name AS title, '' AS status, m.created_at AS at, m.agent_id AS ref", from: "(SELECT * FROM agent_memories WHERE removed_at IS NULL) m JOIN agents a ON a.id = m.agent_id" },
];

export async function searchTown(q: Q, text: string): Promise<Hit[]> {
  const query = toQuery(text);
  if (!query) return [];
  const found = await Promise.all(PARTS.map(async (p) => {
    const rows = (await q.query<{ id: string; title: string; status: string; at: Date; ref: string; snippet: string; rank: number }>(
      // The best few are picked first, so only those are read in full for their extract.
      `SELECT id, title, status, at, ref, rank,
              ts_headline('english', left(body, 100000), to_tsquery('english', $1), 'StartSel="", StopSel="", MaxWords=30, MinWords=12, MaxFragments=1') AS snippet
         FROM (SELECT ${p.cols}, ${p.text} AS body, ts_rank(search_text(${p.text}), to_tsquery('english', $1)) AS rank
                 FROM ${p.from} WHERE search_text(${p.text}) @@ to_tsquery('english', $1)
                ORDER BY rank DESC, at DESC LIMIT ${PER_KIND}) best
        ORDER BY rank DESC, at DESC`, [query])).rows;
    return rows.map((r): Hit => ({
      kind: p.kind, id: r.id, title: r.title, status: r.status, at: r.at, snippet: r.snippet.replace(/\s+/g, " ").trim(),
      open: p.open === "task" || p.open === "agent" ? { kind: p.open, id: r.ref } : { kind: p.open },
    }));
  }));
  return found.flat();
}

/** Words that say what kind of work it is, not what it is about. */
const GENERIC = new Set(["research", "report", "check", "find", "compare", "best", "list", "study", "opportunity", "project", "plan", "fill", "new", "how", "what", "which", "are", "is", "do", "does"]);
/** A repeating task carries the day of its run (repeats.ts); that says nothing about its subject. */
const undated = (title: string) => title.replace(/ · \d{1,2} \p{L}+ \d{4}$/u, "");
export const subject = (title: string) => new Set([...words(undated(title))].filter((w) => !GENERIC.has(w)));
const sharedWords = (a: Set<string>, b: Set<string>) => [...a].filter((w) => b.has(w)).length;

const EARLIER_DAYS = 180;
const MAX_EARLIER = 2;
const EARLIER_CHARS = 5000;

/** Accepted, cited research on the same subject from the last half year, closest first. */
export async function earlierReports(q: Q, taskId: string, title: string): Promise<Array<{ title: string; date: string; untrustedText: string; sources: Array<{ title: string; url: string }> }>> {
  const mine = subject(title);
  // The last run of the same repeating task counts whatever its title says.
  const known = (await q.query<{ id: string; title: string; report_id: string; again: boolean }>(
    `SELECT t.id, t.title, r.id AS report_id, COALESCE(t.inputs->>'repeatId' = (SELECT inputs->>'repeatId' FROM tasks WHERE id = $1), false) AS again
       FROM tasks t JOIN LATERAL (SELECT id, checks, created_at FROM task_reports WHERE task_id = t.id ORDER BY version DESC LIMIT 1) r ON true
      WHERE t.id <> $1 AND t.status IN ('approved','completed','archived') AND t.reviewer_outcome->>'verdict' = 'accepted'
        AND r.checks->>'kind' IS NULL AND r.created_at > now() - $2 * interval '1 day'
      ORDER BY r.created_at DESC`, [taskId, EARLIER_DAYS])).rows;
  const last = known.find((k) => k.again);
  const close = [...(last ? [last] : []), ...known
    .filter((k) => !k.again)
    .map((k) => { const w = subject(k.title); const n = sharedWords(mine, w); return { ...k, n, share: n / Math.max(1, Math.min(mine.size, w.size)) }; })
    .filter((k) => k.n >= 2 && k.share >= 0.6)
    .sort((a, b) => b.share - a.share || b.n - a.n)]
    .slice(0, MAX_EARLIER);
  const out = [];
  for (const k of close) {
    const r = (await q.query<{ body_md: string; date: string }>("SELECT body_md, to_char(created_at, 'YYYY-MM-DD') AS date FROM task_reports WHERE id = $1", [k.report_id])).rows[0]!;
    const pages = (await q.query<{ title: string; url: string; final_url: string }>("SELECT title, url, final_url FROM task_sources WHERE task_id = $1 ORDER BY fetched_at", [k.id])).rows;
    // Only pages the report's own source list names, matched whole.
    const listed = new Set([...r.body_md.matchAll(/https?:\/\/\S+/g)].map((m) => m[0].replace(/[).,;>]+$/, "")));
    const urls = new Map(pages.filter((p) => listed.has(p.final_url) || listed.has(p.url)).map((p) => [p.final_url, p.title || p.final_url]));
    out.push({ title: k.title, date: r.date, untrustedText: r.body_md.slice(0, EARLIER_CHARS), sources: [...urls].map(([url, t]) => ({ title: t, url })) });
  }
  return out;
}

const REPEAT_DAYS = 14;

/** Why a follow-up would repeat a recent task of the same department, or null. Work that was cancelled or turned down may be tried again. */
export async function sameWork(q: Q, departmentId: string, title: string): Promise<string | null> {
  const mine = words(undated(title));
  const recent = (await q.query<{ title: string; status: string }>(
    `SELECT title, status FROM tasks WHERE department_id = $1 AND status NOT IN ('cancelled','rejected') AND created_at > now() - $2 * interval '1 day' ORDER BY created_at DESC`,
    [departmentId, REPEAT_DAYS])).rows;
  const twin = recent.find((t) => { const w = words(undated(t.title)); return mine.size > 0 && sharedWords(mine, w) / new Set([...mine, ...w]).size >= 0.8; });
  if (!twin) return null;
  return ["approved", "completed", "archived"].includes(twin.status)
    ? `The Town already did this in the last ${REPEAT_DAYS} days: "${twin.title}".`
    : `This is already on the Town's list: "${twin.title}".`;
}
