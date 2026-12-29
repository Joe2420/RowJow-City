import { budgetPace, loadSettings, townhallTrigger } from "./autopilot.js";
import { mayGoOut, settingsOf, type Post } from "./channel/desk.js";
import type { Db } from "./db.js";
import { departmentPnl, monthRange } from "./ledger.js";
import { listRepeats } from "./repeats.js";
import { makingVideo } from "./routes/media.js";
import { AUTOPILOT } from "./routes/townhall.js";
import { readStop } from "./stop.js";

/**
 * The Town at a glance: what runs right now, whether a restart would cost anything, what comes next and
 * what holds it up, and whether the weeks get better. Read from the Town's own records; no model is asked.
 */
export interface Running { kind: "video" | "task" | "review" | "townhall" | "answers"; title: string; who: string | null; since: string | null; taskId: string | null }
export interface Next { what: string; when: string | null; why: string }
export interface Week { week: string; finished: number; back: number; costUsd: number; posted: number; views: number }
export interface Trend { word: "better" | "worse" | "mixed" | "the same" | "too early"; said: string }

const WEEKS = 8;
/** Fewer finished tasks than this in either half, and the difference is mostly luck. */
const ENOUGH = 5;
const many = (n: number, one: string, more: string) => `${n} ${n === 1 ? one : more}`;

/** The last four weeks against the four before: how much was sent back, and what a finished task cost. */
export function trendOf(weeks: Week[]): Trend {
  const sum = (l: Week[]) => l.reduce((a, w) => ({ finished: a.finished + w.finished, back: a.back + w.back, costUsd: a.costUsd + w.costUsd }), { finished: 0, back: 0, costUsd: 0 });
  const before = sum(weeks.slice(-8, -4)), after = sum(weeks.slice(-4));
  if (before.finished < ENOUGH || after.finished < ENOUGH) {
    return { word: "too early", said: `Too early to say whether the work gets better: ${after.finished} tasks finished in the last four weeks and ${before.finished} in the four before. It takes at least ${ENOUGH} in each.` };
  }
  const back = (s: typeof before) => s.back / s.finished, cost = (s: typeof before) => s.costUsd / s.finished;
  // +1 is better, -1 worse, 0 no real difference.
  const quality = Math.abs(back(after) - back(before)) < 0.1 ? 0 : back(after) < back(before) ? 1 : -1;
  const price = Math.abs(cost(after) - cost(before)) <= Math.max(0.02, 0.15 * cost(before)) ? 0 : cost(after) < cost(before) ? 1 : -1;
  const word = quality * price < 0 ? "mixed" : quality + price > 0 ? "better" : quality + price < 0 ? "worse" : "the same";
  const per10 = (s: typeof before) => Math.round(back(s) * 10);
  return { word, said: `Last four weeks against the four before: sent back ${per10(after)} for every 10 finished (was ${per10(before)}), and $${cost(after).toFixed(2)} for each finished task (was $${cost(before).toFixed(2)}).` };
}

async function runningNow(db: Db): Promise<Running[]> {
  const out: Running[] = [];
  if (makingVideo()) out.push({ kind: "video", title: "A video is being made", who: "Video and Media", since: null, taskId: null });
  const hall = (await db.query<{ status: string; at: Date }>("SELECT status, created_at AS at FROM townhall_meetings WHERE status IN ('preparing', 'auditing', 'open') ORDER BY created_at LIMIT 1")).rows[0];
  if (hall) out.push({ kind: "townhall", title: hall.status === "open" ? "A Townhall is open" : "A Townhall is being prepared", who: null, since: hall.at.toISOString(), taskId: null });
  const tasks = (await db.query<{ id: string; title: string; status: string; at: Date; who: string | null }>(
    `SELECT t.id, t.title, t.status, t.updated_at AS at, (SELECT string_agg(a.display_name, ', ' ORDER BY a.display_name) FROM agents a WHERE a.id = ANY(t.assignees)) AS who
       FROM tasks t WHERE t.status IN ('assigned', 'in_progress', 'review') ORDER BY t.status = 'review', t.updated_at DESC LIMIT 20`)).rows;
  for (const t of tasks) out.push({ kind: t.status === "review" ? "review" : "task", title: t.title, who: t.who, since: t.at.toISOString(), taskId: t.id });
  const answers = (await db.query<{ n: number; at: Date | null }>("SELECT count(*)::int AS n, min(sent_at) AS at FROM model_batches WHERE status IN ('sending', 'waiting')")).rows[0]!;
  if (answers.n) out.push({ kind: "answers", title: many(answers.n, "half-price answer is on its way", "half-price answers are on their way"), who: null, since: answers.at?.toISOString() ?? null, taskId: null });
  return out;
}

/** Whether stopping the Town this minute loses something. Saved steps and half-price answers survive it. */
async function restartNow(db: Db, running: Running[]): Promise<{ ok: boolean; why: string }> {
  if (running.some((r) => r.kind === "video")) return { ok: false, why: "A video is being made. A restart now loses it, so wait until it is done." };
  // A paid call holds its price until the answer is in. What the batch service holds is kept there.
  const held = (await db.query<{ usd: number }>(
    `SELECT (b.committed - COALESCE((SELECT sum((h->>'amount')::numeric) FROM model_batches m, jsonb_array_elements(m.holds) h WHERE m.status IN ('sending', 'waiting') AND h->>'id' = b.id::text), 0))::float AS usd
       FROM budgets b WHERE b.scope_type = 'provider' AND b.scope_id = 'anthropic' AND b.status = 'active' LIMIT 1`)).rows[0]?.usd ?? 0;
  if (held > 0.0001) return { ok: false, why: "An agent waits for an answer that is already paid for. Give it a few minutes, or it is asked and paid for again." };
  if (running.some((r) => r.kind === "task" || r.kind === "review")) return { ok: true, why: "Yes. The agents go on with their tasks afterwards." };
  return { ok: true, why: "Yes. Nothing is running that a restart would lose." };
}

async function whatsNext(db: Db, stopFile: string, now: Date): Promise<Next[]> {
  const out: Next[] = [];
  const stop = await readStop(db, stopFile);
  if (stop.globalStop || stop.stopFile) out.push({ what: "Everything waits", when: null, why: "The emergency stop is on. Nothing starts until you clear it." });

  const s = await settingsOf(db);
  const post = (await db.query<Post>("SELECT * FROM channel_posts WHERE state = 'queued' AND goes_at > $1 ORDER BY goes_at LIMIT 1", [now])).rows[0];
  if (post) out.push({ what: `Video: ${post.title}`, when: post.goes_at.toISOString(), why: mayGoOut(s, post) ? "Goes out by itself." : "Waits for your OK in Video and Media." });

  const pace = await budgetPace(db, now);
  const settings = await loadSettings(db);
  if (pace.cap !== null && !pace.ok) {
    const full = pace.spent >= 0.97 * pace.cap || pace.allowedByToday >= pace.cap;
    const money = `$${pace.spent.toFixed(2)} of $${pace.cap.toFixed(2)}`;
    out.push(full
      ? { what: "Paid work", when: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString(), why: `This month's model budget is as good as used up (${money}). Free work goes on.` }
      : { what: "Paid work", when: null, why: `It is ahead of the month's pace (${money} spent, $${pace.allowedByToday.toFixed(2)} allowed by today). It goes on as the month catches up.` });
  }

  const ready = (await db.query<{ n: number; first: string | null }>("SELECT count(*)::int AS n, (array_agg(title ORDER BY priority, created_at))[1] AS first FROM tasks WHERE status = 'ready'")).rows[0]!;
  if (ready.n) out.push({ what: many(ready.n, "task ready to start", "tasks ready to start"), when: null, why: `First: ${ready.first}` });
  out.push({ what: "The next Townhall", when: null, why: settings.autopilot ? (await townhallTrigger(db, pace, now)).why : "The autopilot is off: you call each Townhall yourself." });
  const queued = (await db.query<{ n: number; why: string }>(
    `SELECT count(*)::int AS n, p.waiting_reason AS why FROM townhall_proposals p JOIN townhall_meetings m ON m.id = p.meeting_id
      WHERE p.decision = 'pending' AND p.waiting_reason <> '' AND m.status = 'closed' AND m.called_by = $1 GROUP BY 2 ORDER BY 1 DESC LIMIT 3`, [AUTOPILOT])).rows;
  for (const p of queued) out.push({ what: many(p.n, "Townhall proposal", "Townhall proposals"), when: null, why: `Held back: ${p.why}.` });

  const repeat = (await listRepeats(db, now)).filter((r) => r.active).sort((a, b) => a.nextOn.localeCompare(b.nextOn))[0];
  if (repeat) out.push({ what: `Repeating: ${repeat.title}`, when: `${repeat.nextOn}T00:00:00.000Z`, why: repeat.waits ? `Waits: ${repeat.waits}.` : "Starts by itself." });
  return out;
}

async function weeksOf(db: Db): Promise<Week[]> {
  return (await db.query<Week>(
    `WITH w AS (SELECT generate_series(date_trunc('week', now()) - make_interval(weeks => $1 - 1), date_trunc('week', now()), interval '1 week') AS at),
          moves AS (SELECT date_trunc('week', occurred_at) AS at, target_id, args_summary->>'to' = 'approved' AS done,
                           args_summary->>'to' = 'in_progress' AND args_summary->>'from' IN ('review', 'approved', 'completed') AS back
                      FROM audit_events WHERE action = 'task.transition' AND outcome = 'succeeded' AND target_type = 'task' AND occurred_at >= (SELECT min(at) FROM w)),
          posts AS (SELECT date_trunc('week', d.posted_at) AS at, (SELECT max(m.views) FROM media_results m WHERE m.task_id = p.task_id AND m.version = p.version AND m.platform = d.platform) AS views, d.post_id
                      FROM channel_deliveries d JOIN channel_posts p ON p.id = d.post_id WHERE d.status = 'posted')
     SELECT to_char(w.at, 'YYYY-MM-DD') AS week,
            (SELECT count(DISTINCT target_id)::int FROM moves m WHERE m.at = w.at AND m.done) AS finished,
            (SELECT count(DISTINCT target_id)::int FROM moves m WHERE m.at = w.at AND m.back) AS back,
            (SELECT COALESCE(sum(amount), 0)::float FROM cost_entries c WHERE c.kind = 'actual' AND c.currency = 'USD' AND c.occurred_at >= w.at AND c.occurred_at < w.at + interval '1 week') AS "costUsd",
            (SELECT count(DISTINCT post_id)::int FROM posts p WHERE p.at = w.at) AS posted,
            (SELECT COALESCE(sum(views), 0)::int FROM posts p WHERE p.at = w.at) AS views
       FROM w ORDER BY w.at`, [WEEKS])).rows;
}

export async function townNow(db: Db, stopFile: string, usdPerEur: number, now = new Date()) {
  const running = await runningNow(db);
  const weeks = await weeksOf(db);
  const { from, to } = monthRange(undefined, now);
  const { revenue, costs, net } = (await departmentPnl(db, from, to, usdPerEur)).town;
  const done = (await db.query<{ taskId: string; title: string; at: Date }>(
    `SELECT t.id AS "taskId", t.title, max(e.occurred_at) AS at FROM audit_events e JOIN tasks t ON t.id::text = e.target_id
      WHERE e.action = 'task.transition' AND e.outcome = 'succeeded' AND e.args_summary->>'to' = 'approved' AND e.occurred_at > now() - interval '7 days'
      GROUP BY t.id ORDER BY at DESC LIMIT 5`)).rows;
  return { at: now.toISOString(), running, restart: await restartNow(db, running), next: await whatsNext(db, stopFile, now), done, weeks, trend: trendOf(weeks), money: { revenue, costs, net } };
}
