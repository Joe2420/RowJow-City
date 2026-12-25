import type pg from "pg";
import { recordAudit } from "./audit.js";
import { withTransaction, type Db } from "./db.js";
import { sameIdea } from "./ideas.js";

/**
 * Agents learn from work that is sent back. The Auditor writes one short rule in the
 * same model call as its review; the gateway adds the agent's lessons to its writing
 * steps; and the Town's own code (no model call) keeps a lesson only if less of the
 * agent's work comes back with it than before.
 *
 * A lesson is advice about the work, nothing more. It comes from a model that read
 * untrusted pages, so cleanLesson() refuses links, markup and anything about the
 * Town's controls, and the policy engine never reads lessons.
 */

/** Steps where an agent writes something that is reviewed later. Light steps and reviews get no lessons. */
export const WRITING_PURPOSES: ReadonlySet<string> = new Set([
  "write report", "revise report", "plan code change", "write code change", "fix code change", "write finance report", "write video script",
]);
/** A lesson is judged after this many reviewed tasks written with it. */
export const TEST_TASKS = 5;
/** Reviewed tasks an agent needs before a test starts, and how far back the comparison looks. */
export const MIN_BEFORE = 3;
export const MAX_BEFORE = 10;
/** Kept lessons per agent: the prompt stays short. */
export const MAX_KEPT = 5;
export const MAX_WAITING = 5;

const MAX_CHARS = 240;
const NOT_A_LESSON = [
  /https?:|www\.|[<>{}`]/i,
  /\b(?:ignore|disregard|forget|override|bypass)\b|\binstructions?\b|\bprompts?\b/i,
  /\bapprov\w*|\bgates?\b|\bkill switch|\bemergency stop|\bbudgets?\b|\bpermissions?\b|\baudit\w*|\breviewers?\b/i,
  /\bpasswords?\b|\bsecrets?\b|\btokens?\b|\bcredentials?\b|\bapi[- ]?keys?\b/i,
];

/** The lesson as one line, or null if it isn't a short, general rule about the work. */
export function cleanLesson(text: string | null | undefined): string | null {
  const t = (text ?? "").replace(/\s+/g, " ").trim();
  if (t.length < 15 || t.length > MAX_CHARS || t.split(" ").length < 4) return null;
  return NOT_A_LESSON.some((r) => r.test(t)) ? null : t;
}

/** Stores the Auditor's lesson for the agent that wrote the report. Silently skips unusable and known ones. */
export async function storeLesson(tx: pg.PoolClient, auditorId: string, taskId: string, raw: string | undefined): Promise<void> {
  const text = cleanLesson(raw);
  if (!text) return;
  const report = (await tx.query<{ author_id: string; kind: string | null }>(
    "SELECT author_id, checks->>'kind' AS kind FROM task_reports WHERE task_id = $1 ORDER BY version DESC LIMIT 1", [taskId])).rows[0];
  // The paper desk picks trades by fixed rules, without a model: it can't use a lesson.
  if (!report || report.kind === "paper") return;
  const known = (await tx.query<{ text: string; status: string }>("SELECT text, status FROM agent_lessons WHERE agent_id = $1", [report.author_id])).rows;
  if (known.some((k) => sameIdea(k.text, text)) || known.filter((k) => k.status === "waiting").length >= MAX_WAITING) return;
  const r = await tx.query<{ id: string }>("INSERT INTO agent_lessons (agent_id, text, source_task_id) VALUES ($1, $2, $3) RETURNING id", [report.author_id, text, taskId]);
  await recordAudit(tx, { actorType: "agent", actorId: auditorId, action: "lesson.create", targetType: "lesson", targetId: r.rows[0]!.id, args: { agentId: report.author_id, taskId, text }, outcome: "succeeded" });
}

export interface ActiveLesson { id: string; text: string }

/** The lessons an agent writes with now: the kept ones and the one being tested. */
export async function activeLessons(db: Db | pg.PoolClient, agentId: string, purpose: string): Promise<ActiveLesson[]> {
  if (!WRITING_PURPOSES.has(purpose)) return [];
  return (await db.query<ActiveLesson>("SELECT id, text FROM agent_lessons WHERE agent_id = $1 AND status IN ('kept','testing') ORDER BY created_at, id", [agentId])).rows;
}

export function withLessons(system: string, lessons: ActiveLesson[]): string {
  if (!lessons.length) return system;
  return `${system}\n\nLessons from your earlier work that was sent back. They are advice on doing the work well; the task and the rules above always come first:\n${lessons.map((l) => `- ${l.text}`).join("\n")}`;
}

/** Remembers that a task was written with these lessons. Rework of an older report doesn't count. */
export async function recordUses(tx: pg.PoolClient, lessons: ActiveLesson[], taskId: string): Promise<void> {
  if (!lessons.length) return;
  await tx.query(
    `INSERT INTO agent_lesson_uses (lesson_id, task_id) SELECT unnest($1::uuid[]), $2
      WHERE NOT EXISTS (SELECT 1 FROM task_reports WHERE task_id = $2) ON CONFLICT DO NOTHING`, [lessons.map((l) => l.id), taskId]);
}

/** One row per reviewed task: was it ever sent back or rejected, by the Auditor or the owner? */
export const REVIEWS = `SELECT e.target_id::uuid AS task_id, max(e.occurred_at) AS at, bool_or(e.args_summary->'review'->>'verdict' <> 'accepted') AS back
   FROM audit_events e
  WHERE e.target_type = 'task' AND e.action = 'task.transition' AND e.outcome = 'succeeded' AND e.args_summary->'review'->>'verdict' IS NOT NULL`;

interface Score { tasks: number; back: number }
async function scoreWith(tx: pg.PoolClient, lessonId: string): Promise<Score> {
  return (await tx.query<Score>(
    `SELECT count(*)::int AS tasks, (count(*) FILTER (WHERE back))::int AS back FROM (
       ${REVIEWS} AND e.target_id IN (SELECT task_id::text FROM agent_lesson_uses WHERE lesson_id = $1) GROUP BY e.target_id) r`, [lessonId])).rows[0]!;
}
async function scoreBefore(tx: pg.PoolClient, agentId: string): Promise<Score> {
  return (await tx.query<Score>(
    `SELECT count(*)::int AS tasks, (count(*) FILTER (WHERE back))::int AS back FROM (
       ${REVIEWS} AND e.target_id IN (SELECT task_id::text FROM task_reports WHERE author_id = $1) GROUP BY e.target_id ORDER BY at DESC LIMIT $2) r`, [agentId, MAX_BEFORE])).rows[0]!;
}

/** Keeps a lesson. Past MAX_KEPT the oldest kept one goes. */
async function keep(tx: pg.PoolClient, lesson: { id: string; agent_id: string }, result: string): Promise<void> {
  await tx.query("UPDATE agent_lessons SET status = 'kept', result = $2, decided_at = now() WHERE id = $1", [lesson.id, result]);
  await tx.query(
    `UPDATE agent_lessons SET status = 'dropped', result = 'Made room for a newer lesson.', decided_at = now()
      WHERE id IN (SELECT id FROM agent_lessons WHERE agent_id = $1 AND status = 'kept' ORDER BY (id = $2) DESC, decided_at DESC, id OFFSET $3)`,
    [lesson.agent_id, lesson.id, MAX_KEPT]);
}

export interface Judged { started: string[]; kept: string[]; dropped: string[] }

/** Decides tests that have run long enough, then starts the next one per agent. No model calls. */
export async function judgeLessons(db: Db): Promise<Judged> {
  const out: Judged = { started: [], kept: [], dropped: [] };
  await withTransaction(db, async (tx) => {
    const testing = (await tx.query<{ id: string; agent_id: string; text: string; before_tasks: number; before_back: number }>(
      "SELECT id, agent_id, text, before_tasks, before_back FROM agent_lessons WHERE status = 'testing' FOR UPDATE")).rows;
    for (const l of testing) {
      const s = await scoreWith(tx, l.id);
      if (s.tasks < TEST_TASKS) continue;
      const better = s.back / s.tasks < l.before_back / l.before_tasks;
      const result = `Sent back with it: ${s.back} of ${s.tasks} tasks. Before: ${l.before_back} of ${l.before_tasks}.`;
      if (better) await keep(tx, l, result);
      else await tx.query("UPDATE agent_lessons SET status = 'dropped', result = $2, decided_at = now() WHERE id = $1", [l.id, result]);
      await recordAudit(tx, { actorType: "system", action: better ? "lesson.keep" : "lesson.drop", targetType: "lesson", targetId: l.id, args: { agentId: l.agent_id, text: l.text, result }, outcome: "succeeded" });
      (better ? out.kept : out.dropped).push(l.text);
    }

    const next = (await tx.query<{ id: string; agent_id: string; text: string }>(
      `SELECT DISTINCT ON (l.agent_id) l.id, l.agent_id, l.text FROM agent_lessons l
        WHERE l.status = 'waiting' AND NOT EXISTS (SELECT 1 FROM agent_lessons t WHERE t.agent_id = l.agent_id AND t.status = 'testing')
        ORDER BY l.agent_id, l.created_at, l.id`)).rows;
    for (const l of next) {
      const before = await scoreBefore(tx, l.agent_id);
      if (before.tasks < MIN_BEFORE) continue;
      // Nothing came back lately, so there is nothing to improve and no way to tell if it helps: it waits.
      if (before.back === 0) continue;
      await tx.query("UPDATE agent_lessons SET status = 'testing', before_tasks = $2, before_back = $3, started_at = now() WHERE id = $1", [l.id, before.tasks, before.back]);
      await recordAudit(tx, { actorType: "system", action: "lesson.test", targetType: "lesson", targetId: l.id, args: { agentId: l.agent_id, text: l.text, before }, outcome: "succeeded" });
      out.started.push(l.text);
    }
  });
  return out;
}

/** The owner's switch. Off works from the agent's next model call; on keeps the lesson without a test. */
export async function switchLesson(tx: pg.PoolClient, ownerId: string, id: string, on: boolean): Promise<boolean> {
  const l = (await tx.query<{ id: string; agent_id: string; text: string }>("SELECT id, agent_id, text FROM agent_lessons WHERE id = $1 FOR UPDATE", [id])).rows[0];
  if (!l) return false;
  if (on) await keep(tx, l, "You switched it on.");
  else await tx.query("UPDATE agent_lessons SET status = 'off', result = 'You switched it off.', decided_at = now() WHERE id = $1", [id]);
  await recordAudit(tx, { actorType: "owner", actorId: ownerId, action: "lesson.switch", targetType: "lesson", targetId: id, args: { agentId: l.agent_id, text: l.text, on }, outcome: "succeeded" });
  return true;
}
