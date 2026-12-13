import type { Queryable } from "./db.js";

export type ActorType = "owner" | "agent" | "system" | "anonymous";
export type Outcome = "allowed" | "refused" | "needs_approval" | "succeeded" | "failed";

export interface AuditEntry {
  actorType: ActorType;
  actorId?: string | null;
  action: string;
  targetType?: string | null;
  targetId?: string | null;
  args?: Record<string, unknown>;
  approvalId?: string | null;
  outcome: Outcome;
  confirmedByTarget?: boolean;
}

const SECRET_KEY = /pass(word)?|secret|token|api[-_]?key|authorization|cookie|credential|private[-_]?key/i;
const SECRET_VALUE = /\b(sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})/g;

/** Removes secrets before anything reaches the audit log. */
export function redact(value: unknown, depth = 0): unknown {
  if (depth > 8) return "[truncated]";
  if (typeof value === "string") {
    const masked = value.replace(SECRET_VALUE, "[redacted]");
    return masked.length > 2000 ? `${masked.slice(0, 2000)}…[truncated]` : masked;
  }
  if (Array.isArray(value)) return value.slice(0, 100).map((v) => redact(v, depth + 1));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = SECRET_KEY.test(k) ? "[redacted]" : redact(v, depth + 1);
    return out;
  }
  return value;
}

/** seq_no, occurred_at, prev_hash and hash are set by the database trigger, never by the app. */
export async function recordAudit(db: Queryable, e: AuditEntry): Promise<{ id: string; seqNo: number }> {
  const res = await db.query<{ id: string; seq_no: string }>(
    `INSERT INTO audit_events (actor_type, actor_id, action, target_type, target_id, args_summary,
                               approval_id, outcome, confirmed_by_target)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     RETURNING id, seq_no`,
    [
      e.actorType,
      e.actorId ?? null,
      e.action,
      e.targetType ?? null,
      e.targetId ?? null,
      JSON.stringify(redact(e.args ?? {})),
      e.approvalId ?? null,
      e.outcome,
      e.confirmedByTarget ?? false,
    ],
  );
  const row = res.rows[0]!;
  return { id: row.id, seqNo: Number(row.seq_no) };
}
