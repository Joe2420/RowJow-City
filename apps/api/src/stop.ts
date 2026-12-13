import { existsSync } from "node:fs";
import type { Queryable } from "./db.js";

export interface StopState {
  globalStop: boolean;
  /** Set when the out-of-band stop file exists; works even if the database is unreachable. */
  stopFile: boolean;
  setBy: string | null;
  setAt: Date | null;
  reason: string | null;
}

export function stopFileExists(stopFile: string): boolean {
  return existsSync(stopFile);
}

export async function readStop(db: Queryable, stopFile: string): Promise<StopState> {
  const res = await db.query<{ global_stop: boolean; set_by: string | null; set_at: Date | null; reason: string | null }>(
    "SELECT global_stop, set_by, set_at, reason FROM system_control",
  );
  const row = res.rows[0]!;
  return {
    globalStop: row.global_stop,
    stopFile: stopFileExists(stopFile),
    setBy: row.set_by,
    setAt: row.set_at,
    reason: row.reason,
  };
}
