import { recordAudit, type ActorType } from "../audit.js";
import type { Db } from "../db.js";

/**
 * Runs one call against the agent runtime and audits what happened. Runtime
 * failures never undo a Town decision (a stop stays a stop); they are logged
 * and reported back to the owner.
 */
export async function mirrorToRuntime<T>(
  db: Db,
  who: { actorType: ActorType; actorId: string | null },
  action: string,
  target: { type: string; id: string },
  fn: () => Promise<T>,
): Promise<{ ok: true; value: T } | { ok: false; error: string }> {
  try {
    const value = await fn();
    await recordAudit(db, { ...who, action, targetType: target.type, targetId: target.id, args: { result: value ?? null }, outcome: "succeeded", confirmedByTarget: true });
    return { ok: true, value };
  } catch (err) {
    const error = (err as Error).message;
    await recordAudit(db, { ...who, action, targetType: target.type, targetId: target.id, args: { error }, outcome: "failed" });
    return { ok: false, error };
  }
}

export async function linkedRuntimeAgentIds(db: Db): Promise<string[]> {
  const r = await db.query<{ runtime_agent_id: string }>(
    "SELECT runtime_agent_id FROM agents WHERE runtime_agent_id IS NOT NULL AND status <> 'retired'",
  );
  return r.rows.map((x) => x.runtime_agent_id);
}
