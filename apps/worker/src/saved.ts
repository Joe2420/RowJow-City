import type { Town } from "./town.js";

/**
 * An agent's last saved step of a task (kept by the Town). Only a help: when it can't be read or
 * saved, the work goes on as if there were none.
 */
export async function savedWork(town: Town, taskId: string, kind: string): Promise<Record<string, unknown> | null> {
  try {
    const s = await town.saved(taskId) as Record<string, unknown> | null;
    return s && s.kind === kind ? s : null;
  } catch {
    return null;
  }
}

export async function saveWork(town: Town, taskId: string, kind: string, step: string, state: Record<string, unknown>): Promise<void> {
  try { await town.save(taskId, step, { kind, ...state }); } catch { /* the next run starts over */ }
}

/** The saved step itself is at fault: the next run must not repeat it. */
export async function forgetWork(town: Town, taskId: string): Promise<void> {
  try { await town.save(taskId, "", null); } catch { /* nothing to forget */ }
}
