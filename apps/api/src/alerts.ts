import type { Db } from "./db.js";
import { BLOCKED_REASON_LIKE } from "./autopilot.js";
import { betterBefore } from "./instructions.js";
import { AUTOPILOT } from "./routes/townhall.js";
import { nextFor, stuckTasks } from "./second-try.js";
import { readStop } from "./stop.js";
import { stuckWaits } from "./waits.js";

/**
 * What needs the owner, or went wrong, right now. Worked out from the Town's
 * own records each time, so an alert goes away by itself once it is solved.
 */
export interface Alert {
  /** Stays the same while the situation is the same, so the console knows which ones the owner has seen. */
  id: string;
  level: "urgent" | "warn" | "info";
  title: string;
  detail: string;
  open: { kind: "task"; id: string } | { kind: "agent"; id: string } | { kind: "department"; id: string } | { kind: "hall" } | { kind: "projects" } | { kind: "settings" };
}

const EACH = 3; // up to this many of one kind get a line each; more are counted in one line
/** Below this share of the limit nothing paid fits any more: every call first holds its worst-case price. */
const USED_UP = 0.97;
/** Proposals that only wait for room start by themselves later. */
const QUEUED = ["the daily limit for automatic tasks is reached", "the month's model budget is ahead of pace"];
const many = (n: number, one: string, more: string) => (n === 1 ? one : `${n} ${more}`);

/** Why the agents wait on the model provider, and what the owner can do about it. */
const PROVIDER: Record<string, { title: string; detail: string }> = {
  credit: { title: "The agents wait: no model credit left", detail: "The Anthropic account has no credit, or reached its own spend limit. Add credit or raise the limit in the Anthropic Console; the agents go on by themselves." },
  key: { title: "The agents wait: the model key is refused", detail: "Anthropic doesn't accept the Town's key. Put a working ANTHROPIC_API_KEY in .env and restart the Town." },
  model: { title: "The agents wait: a model is gone", detail: "Anthropic doesn't know a model that the Town asks for. Check the AGENT_MODEL lines in .env." },
  busy: { title: "The models have been too busy for a while", detail: "Nothing for you to do. The agents keep asking and go on by themselves." },
  offline: { title: "The models can't be reached", detail: "Check the internet connection. The agents keep asking and go on by themselves." },
};
const PASSING = ["busy", "offline"]; // normal for a moment: only told when it lasts

export async function townAlerts(db: Db, stopFile: string): Promise<Alert[]> {
  const out: Alert[] = [];
  const stop = await readStop(db, stopFile);
  if (stop.globalStop || stop.stopFile) {
    out.push({ id: `stop:${stop.setAt ? new Date(stop.setAt).toISOString() : "file"}`, level: "urgent", title: "The emergency stop is on", detail: "No agent does anything until you clear it.", open: { kind: "hall" } });
  }

  const backup = (await db.query<{ id: string; outcome: string; error: string | null }>(
    "SELECT id, outcome, args_summary->>'error' AS error FROM audit_events WHERE action = 'backup.run' ORDER BY seq_no DESC LIMIT 1")).rows[0];
  if (backup?.outcome === "failed") {
    out.push({ id: "backup", level: "urgent", title: "The last backup failed", detail: `${backup.error || "No reason was recorded."} The Town tries again every hour.`, open: { kind: "settings" } });
  }

  // Per model, whether its latest answer was "not for anyone", and since when it has been that way.
  const down = (await db.query<{ cause: string; since: string; lasting: boolean }>(
    `WITH calls AS (SELECT seq_no, occurred_at, outcome, args_summary->>'model' AS model, args_summary->>'provider' AS cause
                      FROM audit_events WHERE action = 'gateway.model.invoke' AND outcome IN ('succeeded', 'failed') AND occurred_at > now() - interval '1 day'),
          latest AS (SELECT DISTINCT ON (model) model, cause FROM calls ORDER BY model, seq_no DESC),
          began AS (SELECT l.cause, min(c.occurred_at) AS since FROM latest l JOIN calls c ON c.model IS NOT DISTINCT FROM l.model AND c.cause IS NOT NULL
                      AND c.seq_no > COALESCE((SELECT max(k.seq_no) FROM calls k WHERE k.model IS NOT DISTINCT FROM l.model AND k.cause IS NULL), 0)
                     WHERE l.cause IS NOT NULL GROUP BY l.cause)
     SELECT cause, since::text AS since, since < now() - interval '30 minutes' AS lasting FROM began`)).rows
    .filter((d) => PROVIDER[d.cause] && (d.lasting || !PASSING.includes(d.cause)));
  for (const d of down) out.push({ id: `provider:${d.cause}:${d.since}`, level: PASSING.includes(d.cause) ? "warn" : "urgent", ...PROVIDER[d.cause]!, open: { kind: "settings" } });

  const approvals = (await db.query<{ n: number; last: string | null }>(
    "SELECT count(*)::int AS n, max(created_at)::text AS last FROM approval_requests WHERE status = 'pending' AND expires_at > now()")).rows[0]!;
  if (approvals.n) out.push({ id: `approvals:${approvals.last}`, level: "warn", title: many(approvals.n, "A request needs your OK", "requests need your OK"), detail: "The work behind it waits until you decide.", open: { kind: "hall" } });

  const waiting = (await db.query<{ n: number; last: string | null }>(
    `SELECT count(*)::int AS n, max(p.created_at)::text AS last FROM townhall_proposals p JOIN townhall_meetings m ON m.id = p.meeting_id
      WHERE p.decision = 'pending' AND NOT (p.waiting_reason = ANY($2)) AND p.waiting_reason NOT LIKE $3 AND ((m.status = 'open' AND m.called_by <> $1) OR (m.status = 'closed' AND m.called_by = $1))`, [AUTOPILOT, QUEUED, BLOCKED_REASON_LIKE])).rows[0]!;
  if (waiting.n) out.push({ id: `townhall:${waiting.last}`, level: "warn", title: many(waiting.n, "A Townhall decision waits for you", "Townhall decisions wait for you"), detail: "The Townhall didn't decide this by itself.", open: { kind: "hall" } });

  let broke = false;
  const budgets = (await db.query<{ scope_type: string; scope_id: string; currency: string; spent: number; lim: number; warn: number; month: string; agent: string | null }>(
    `SELECT scope_type, scope_id, currency, (spent_actual + committed)::float AS spent, limit_amount::float AS lim, warn_at_pct AS warn, to_char(now(), 'YYYY-MM') AS month,
            (SELECT display_name FROM agents a WHERE scope_type = 'agent' AND a.id::text = scope_id) AS agent
       FROM budgets WHERE status = 'active' AND limit_amount > 0 AND (period <> 'monthly' OR period_start >= date_trunc('month', now() AT TIME ZONE 'utc')::date)`)).rows;
  for (const b of budgets) {
    const share = b.spent / b.lim;
    if (share * 100 < b.warn) continue;
    const name = b.scope_type === "provider" ? "the model budget" : b.agent ? `${b.agent}'s own budget` : `the ${b.scope_type} budget`;
    const start = name[0]!.toUpperCase() + name.slice(1);
    const sym = b.currency === "USD" ? "$" : "€";
    const used = `${sym}${b.spent.toFixed(2)} of ${sym}${b.lim.toFixed(2)} this month.`;
    const full = share >= USED_UP;
    if (full && b.scope_type === "provider") broke = true;
    out.push({
      id: `budget:${b.scope_type}:${b.scope_id}:${b.month}:${b.lim}:${full ? "full" : "warn"}`, level: "warn",
      title: full ? `${start} is used up` : `${Math.round(share * 100)}% of ${name} is used`,
      detail: full ? `${used} Paid work waits until next month, or until you change the limit.` : used,
      open: b.agent ? { kind: "agent", id: b.scope_id } : { kind: "settings" },
    });
  }

  // Work that should take minutes and got nowhere for a day. With the budget or the models gone, that is the reason and already said.
  if (!broke && !down.length && !stop.globalStop && !stop.stopFile) {
    const hall = (await db.query<{ id: string }>("SELECT id FROM townhall_meetings WHERE status IN ('preparing', 'auditing') AND created_at < now() - interval '1 day' LIMIT 1")).rows[0];
    if (hall) out.push({ id: `hall-stuck:${hall.id}`, level: "warn", title: "The Townhall has been stuck for over a day", detail: "No new Townhall starts until this one is done. Check that the agents are running, or cancel it.", open: { kind: "hall" } });
    const late = (await db.query<{ id: string; title: string; n: number }>(
      "SELECT id, title, count(*) OVER ()::int AS n FROM tasks WHERE status = 'review' AND updated_at < now() - interval '1 day' ORDER BY updated_at LIMIT 1")).rows[0];
    if (late) out.push({ id: `review-stuck:${late.id}:${late.n}`, level: "warn", title: many(late.n, "A report has waited over a day for the Auditor", "reports have waited over a day for the Auditor"), detail: `The oldest: ${late.title}`, open: { kind: "task", id: late.id } });
  }

  // Only what the Town doesn't solve by itself.
  const autopilot = (await db.query<{ autopilot: boolean }>("SELECT autopilot FROM townhall_settings WHERE id")).rows[0]?.autopilot;
  const blocked = (await stuckTasks(db)).filter((t) => !autopilot || ["owner", "new month"].includes(nextFor(t)));
  if (blocked.length > EACH) out.push({ id: `blocked:${blocked[0]!.at}`, level: "warn", title: `${blocked.length} tasks are blocked`, detail: `The latest: ${blocked[0]!.title}`, open: { kind: "task", id: blocked[0]!.id } });
  else for (const t of blocked) out.push({ id: `blocked:${t.id}:${t.at}`, level: "warn", title: `Blocked: ${t.title}`, detail: t.status_note || "No reason was given.", open: { kind: "task", id: t.id } });

  for (const w of await stuckWaits(db)) {
    out.push({ id: `waits:${w.id}:${w.otherId}`, level: "warn", title: `Can't start: ${w.title}`, detail: `It waits for "${w.other}", which was stopped. Take the wait away, or cancel this task too.`, open: { kind: "task", id: w.id } });
  }

  const projects = (await db.query<{ id: string; name: string; status: string; status_note: string }>(
    "SELECT id, name, status, status_note FROM projects WHERE status IN ('paused', 'proposed') ORDER BY status, created_at")).rows;
  for (const p of projects) {
    out.push(p.status === "paused"
      ? { id: `project:${p.id}:paused`, level: "warn", title: `Project paused: ${p.name}`, detail: p.status_note, open: { kind: "projects" } }
      : { id: `project:${p.id}:proposed`, level: "info", title: `Project waiting for your approval: ${p.name}`, detail: "It spends nothing until you approve it.", open: { kind: "projects" } });
  }

  const named = (no: number | null) => (no ? `version ${no}` : "no instructions");
  for (const b of await betterBefore(db)) {
    out.push({
      id: `instructions:${b.agentId}:${b.versionId}`, level: "info", title: `${b.name} did better with other instructions`,
      detail: `Sent back with ${named(b.current.no)}: ${b.current.back} of ${b.current.tasks} tasks. With ${named(b.best.no)}: ${b.best.back} of ${b.best.tasks}. You can go back in its Instructions tab.`,
      open: { kind: "agent", id: b.agentId },
    });
  }

  out.push(...await channelAlerts(db));

  const order = { urgent: 0, warn: 1, info: 2 };
  return out.sort((a, b) => order[a.level] - order[b.level]);
}

/** What the channel desk can't solve by itself. */
async function channelAlerts(db: Db): Promise<Alert[]> {
  const s = (await db.query<{ auto_publish: boolean; auto_make: boolean; platforms: string[]; service: { accounts: Array<{ platform: string; ok: boolean; problem: string | null }>; error: string | null } | null; dept: string | null }>(
    "SELECT auto_publish, auto_make, platforms, service, (SELECT id FROM departments WHERE name = 'Video and Media') AS dept FROM channel_settings")).rows[0];
  // Nothing to tell before the posting service was ever reached for.
  if (!s?.service || !s.dept) return [];
  const open = { kind: "department" as const, id: s.dept };
  const out: Alert[] = [];
  if (s.service.error) out.push({ id: `channel:service:${s.service.error}`, level: "warn", title: "Videos can't be posted", detail: s.service.error, open });
  else for (const p of s.platforms) {
    const name = p === "tiktok" ? "TikTok" : "YouTube";
    const mine = s.service.accounts.filter((a) => a.platform === p);
    if (!mine.some((a) => a.ok)) out.push({ id: `channel:${p}:${mine[0]?.problem ?? "none"}`, level: "warn", title: `${name} is not ready for posting`, detail: mine.length ? `The ${name} account ${mine[0]!.problem}.` : `Connect the ${name} account in Buffer. The Town looks again every hour.`, open });
  }
  const failed = (await db.query<{ post_id: string; platform: string; title: string; error: string | null }>(
    "SELECT d.post_id, d.platform, p.title, d.error FROM channel_deliveries d JOIN channel_posts p ON p.id = d.post_id WHERE p.state = 'queued' AND (d.status = 'failed' OR (d.status = 'scheduled' AND d.error IS NOT NULL)) ORDER BY p.goes_at DESC LIMIT 3")).rows;
  for (const f of failed) out.push({ id: `channel:failed:${f.post_id}:${f.platform}:${f.error}`, level: "warn", title: `"${f.title}" was not posted`, detail: f.error ?? "No reason was given.", open });
  const look = (await db.query<{ id: string; title: string; look_first: string | null }>(
    "SELECT id, title, look_first FROM channel_posts WHERE state = 'queued' AND approved_at IS NULL AND goes_at BETWEEN now() AND now() + interval '3 days' AND (look_first IS NOT NULL OR NOT $1) ORDER BY goes_at LIMIT 3", [s.auto_publish])).rows;
  for (const l of look) out.push({ id: `channel:look:${l.id}`, level: "warn", title: `"${l.title}" waits for your OK`, detail: l.look_first ? `Watch it first: ${l.look_first}.` : "It goes out on its date once you approve it.", open });
  const ready = (await db.query("SELECT 1 FROM channel_posts WHERE state = 'queued' AND goes_at > now() LIMIT 1")).rowCount;
  if (!ready) out.push({ id: "channel:empty", level: "info", title: "No video is ready for the channel", detail: s.auto_make ? "The Town makes one when the PC is on and free in the morning hours. You can also start one now." : "Making videos by itself is off. Start one, or switch it on.", open });
  return out;
}
