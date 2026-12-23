import type { Db } from "./db.js";
import { AUTOPILOT } from "./routes/townhall.js";
import { readStop } from "./stop.js";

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
  open: { kind: "task"; id: string } | { kind: "hall" } | { kind: "projects" } | { kind: "settings" };
}

const EACH = 3; // up to this many of one kind get a line each; more are counted in one line
/** Below this share of the limit nothing paid fits any more: every call first holds its worst-case price. */
const USED_UP = 0.97;
/** Proposals that only wait for room start by themselves later. */
const QUEUED = ["the daily limit for automatic tasks is reached", "the month's model budget is ahead of pace"];
const many = (n: number, one: string, more: string) => (n === 1 ? one : `${n} ${more}`);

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

  const approvals = (await db.query<{ n: number; last: string | null }>(
    "SELECT count(*)::int AS n, max(created_at)::text AS last FROM approval_requests WHERE status = 'pending' AND expires_at > now()")).rows[0]!;
  if (approvals.n) out.push({ id: `approvals:${approvals.last}`, level: "warn", title: many(approvals.n, "A request needs your OK", "requests need your OK"), detail: "The work behind it waits until you decide.", open: { kind: "hall" } });

  const waiting = (await db.query<{ n: number; last: string | null }>(
    `SELECT count(*)::int AS n, max(p.created_at)::text AS last FROM townhall_proposals p JOIN townhall_meetings m ON m.id = p.meeting_id
      WHERE p.decision = 'pending' AND NOT (p.waiting_reason = ANY($2)) AND ((m.status = 'open' AND m.called_by <> $1) OR (m.status = 'closed' AND m.called_by = $1))`, [AUTOPILOT, QUEUED])).rows[0]!;
  if (waiting.n) out.push({ id: `townhall:${waiting.last}`, level: "warn", title: many(waiting.n, "A Townhall decision waits for you", "Townhall decisions wait for you"), detail: "The Townhall didn't decide this by itself.", open: { kind: "hall" } });

  const budgets = (await db.query<{ scope_type: string; scope_id: string; currency: string; spent: number; lim: number; warn: number; month: string }>(
    `SELECT scope_type, scope_id, currency, (spent_actual + committed)::float AS spent, limit_amount::float AS lim, warn_at_pct AS warn, to_char(now(), 'YYYY-MM') AS month
       FROM budgets WHERE status = 'active' AND limit_amount > 0 AND (period <> 'monthly' OR period_start >= date_trunc('month', now() AT TIME ZONE 'utc')::date)`)).rows;
  for (const b of budgets) {
    const share = b.spent / b.lim;
    if (share * 100 < b.warn) continue;
    const name = b.scope_type === "provider" ? "model budget" : `${b.scope_type} budget`;
    const sym = b.currency === "USD" ? "$" : "€";
    const used = `${sym}${b.spent.toFixed(2)} of ${sym}${b.lim.toFixed(2)} this month.`;
    const full = share >= USED_UP;
    out.push({
      id: `budget:${b.scope_type}:${b.scope_id}:${b.month}:${b.lim}:${full ? "full" : "warn"}`, level: "warn",
      title: full ? `The ${name} is used up` : `${Math.round(share * 100)}% of the ${name} is used`,
      detail: full ? `${used} Paid work waits until next month, or until you change the limit.` : used, open: { kind: "settings" },
    });
  }

  const blocked = (await db.query<{ id: string; title: string; status_note: string; at: string }>(
    "SELECT id, title, status_note, updated_at::text AS at FROM tasks WHERE status = 'blocked' ORDER BY updated_at DESC")).rows;
  if (blocked.length > EACH) out.push({ id: `blocked:${blocked[0]!.at}`, level: "warn", title: `${blocked.length} tasks are blocked`, detail: `The latest: ${blocked[0]!.title}`, open: { kind: "task", id: blocked[0]!.id } });
  else for (const t of blocked) out.push({ id: `blocked:${t.id}:${t.at}`, level: "warn", title: `Blocked: ${t.title}`, detail: t.status_note || "No reason was given.", open: { kind: "task", id: t.id } });

  const projects = (await db.query<{ id: string; name: string; status: string; status_note: string }>(
    "SELECT id, name, status, status_note FROM projects WHERE status IN ('paused', 'proposed') ORDER BY status, created_at")).rows;
  for (const p of projects) {
    out.push(p.status === "paused"
      ? { id: `project:${p.id}:paused`, level: "warn", title: `Project paused: ${p.name}`, detail: p.status_note, open: { kind: "projects" } }
      : { id: `project:${p.id}:proposed`, level: "info", title: `Project waiting for your approval: ${p.name}`, detail: "It spends nothing until you approve it.", open: { kind: "projects" } });
  }

  const order = { urgent: 0, warn: 1, info: 2 };
  return out.sort((a, b) => order[a.level] - order[b.level]);
}
