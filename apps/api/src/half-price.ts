import { createHash } from "node:crypto";
import type pg from "pg";
import { recordAudit } from "./audit.js";
import { AUTOPILOT } from "./routes/townhall.js";
import { withTransaction, type Db } from "./db.js";
import type { ModelClient, ModelResult } from "./gateway/model.js";
import { costUsd } from "./pricing.js";

/**
 * Model calls at half price. Anthropic's batch service answers within a day, mostly within the
 * hour, for half of the normal price. The Town's own work can wait that long, so its calls go there.
 * The gateway sends one and tells the agent "on its way"; the agent asks again now and then. The
 * answer is fetched, booked and kept here once a minute, whether or not the agent is there.
 */
export const HALF = 0.5;
export type HalfPrice = "town" | "all" | "off";
/** Anthropic keeps answers for 29 days. */
const KEEP_DAYS = 28;

export interface Ask { agentId: string; taskId?: string | undefined; meetingId?: string | undefined; purpose: string; request: unknown }
export const askHash = (a: Ask): string => createHash("sha256").update(JSON.stringify([a.agentId, a.taskId ?? null, a.meetingId ?? null, a.purpose, a.request])).digest("hex");

export async function halfPriceMode(q: Db | pg.PoolClient): Promise<HalfPrice> {
  return (await q.query<{ m: HalfPrice }>("SELECT half_price AS m FROM townhall_settings WHERE id")).rows[0]?.m ?? "off";
}

/** Whether this work can wait an hour: nobody asked for it by hand, or the owner said all of it can. */
export async function canWait(q: Db | pg.PoolClient, a: Pick<Ask, "taskId" | "meetingId">): Promise<boolean> {
  const mode = await halfPriceMode(q);
  if (mode !== "town") return mode === "all";
  const r = a.taskId
    ? await q.query("SELECT 1 FROM tasks WHERE id = $1 AND requested_by NOT LIKE 'owner%' AND COALESCE(reviewer_outcome->>'notes', '') NOT LIKE 'From the owner:%'", [a.taskId])
    : await q.query("SELECT 1 FROM townhall_meetings WHERE id = $1 AND called_by = $2", [a.meetingId, AUTOPILOT]);
  return !!r.rowCount;
}

export interface Sent { id: string; status: "sending" | "waiting" | "ready" | "failed"; answer: ModelResult | null; cost: number }
/** The same question, already sent and not picked up yet. */
export async function openAsk(q: Db | pg.PoolClient, hash: string): Promise<Sent | null> {
  const r = (await q.query<{ id: string; status: Sent["status"]; answer: ModelResult | null }>(
    "SELECT id, status, answer FROM model_batches WHERE request_hash = $1 AND used_at IS NULL", [hash])).rows[0];
  return r ? { ...r, cost: r.answer ? HALF * costUsd(r.answer.model, r.answer.usage) : 0 } : null;
}
/** An answer is handed out once: asking the same again after that is a new question. */
export async function pickUp(q: Db | pg.PoolClient, id: string): Promise<boolean> {
  return !!(await q.query("UPDATE model_batches SET used_at = now() WHERE id = $1 AND used_at IS NULL AND status IN ('ready', 'failed')", [id])).rowCount;
}

async function release(tx: pg.PoolClient, holds: Array<{ id: string; amount: number }>): Promise<void> {
  for (const h of holds) await tx.query("UPDATE budgets SET committed = GREATEST(0, committed - $2), updated_at = now() WHERE id = $1", [h.id, h.amount]);
}

/** A call that was never sent: its money is free again, and the row is gone. */
export async function takeBack(db: Db, id: string): Promise<void> {
  await withTransaction(db, async (tx) => {
    const r = (await tx.query<{ holds: Array<{ id: string; amount: number }> }>("DELETE FROM model_batches WHERE id = $1 RETURNING holds", [id])).rows[0];
    if (r) await release(tx, r.holds);
  });
}

interface Row { id: string; batch_id: string; agent_id: string; task_id: string | null; meeting_id: string | null; purpose: string; args: Record<string, unknown>; holds: Array<{ id: string; amount: number }>; sent_at: Date }

/** Fetches the answers that are in, books them at half price and keeps them for their agents. */
export async function settleBatches(db: Db, model: ModelClient, usdPerEur: number): Promise<{ ready: number; failed: number }> {
  const out = { ready: 0, failed: 0 };
  if (!model.batch) return out;
  await db.query(`DELETE FROM model_batches WHERE status IN ('ready', 'failed') AND sent_at < now() - interval '${KEEP_DAYS} days'`);
  const waiting = (await db.query<Row>("SELECT * FROM model_batches WHERE status = 'waiting' ORDER BY sent_at LIMIT 50")).rows;
  for (const w of waiting) {
    let got: Awaited<ReturnType<typeof model.batch.collect>>;
    try {
      got = await model.batch.collect(w.batch_id);
    } catch {
      // No internet or a busy provider: look again in a minute. After two days nothing will come any more.
      if (Date.now() - w.sent_at.getTime() < 48 * 3_600_000) continue;
      got = { error: "No answer within two days." };
    }
    if (!got) continue;
    const answer = "error" in got ? null : got.result;
    const error = "error" in got ? got.error : got.refused ? "The model declined." : null;
    const usd = answer ? HALF * costUsd(answer.model, answer.usage) : 0;
    const booked = await withTransaction(db, async (tx) => {
      const mine = await tx.query("UPDATE model_batches SET status = $2, answer = $3, ended_at = now() WHERE id = $1 AND status = 'waiting'", [w.id, error ? "failed" : "ready", answer ? JSON.stringify(answer) : null]);
      if (!mine.rowCount) return false;
      await release(tx, w.holds);
      if (answer) {
        for (const h of w.holds) {
          await tx.query("UPDATE budgets SET spent_actual = spent_actual + $2 / CASE WHEN currency = 'USD' THEN 1 ELSE $3::numeric END, updated_at = now() WHERE id = $1", [h.id, usd, usdPerEur]);
        }
        await tx.query(
          `INSERT INTO cost_entries (kind, agent_id, task_id, meeting_id, provider, model, tokens_in, tokens_out, runtime_ms, amount, currency, source)
           VALUES ('actual', $1, $2, $3, 'anthropic', $4, $5, $6, $7, $8, 'USD', $9)`,
          [w.agent_id, w.task_id, w.meeting_id, answer.model,
           answer.usage.input_tokens + (answer.usage.cache_read_input_tokens ?? 0) + (answer.usage.cache_creation_input_tokens ?? 0),
           answer.usage.output_tokens, Math.min(2_147_483_647, Date.now() - w.sent_at.getTime()), usd.toFixed(6), `anthropic batch usage, message ${answer.id}`],
        );
      }
      await recordAudit(tx, {
        actorType: "agent", actorId: w.agent_id, action: "gateway.model.invoke", targetType: w.task_id ? "task" : "townhall", targetId: (w.task_id ?? w.meeting_id)!,
        args: { ...w.args, purpose: w.purpose, ...(answer ? { model: answer.model } : {}), halfPrice: true, costUsd: Number(usd.toFixed(6)), tokensOut: answer?.usage.output_tokens ?? 0, ...(error ? { error } : {}) },
        outcome: error ? "failed" : "succeeded",
      });
      return true;
    });
    if (booked) out[error ? "failed" : "ready"]++;
  }
  return out;
}
