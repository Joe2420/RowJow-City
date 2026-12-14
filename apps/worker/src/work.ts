import { runEngineering } from "./engineer.js";
import { runResearch } from "./research.js";
import { runReview } from "./review.js";
import { TownError, type Town } from "./town.js";
import { auditTownhall, prepareTownhall } from "./townhall.js";

/**
 * One pass over all waiting work: the Researcher works its assigned tasks,
 * then the Auditor reviews what is in review, then the Chief of Staff
 * prepares and the Auditor reviews any Townhall that is waiting for them. Shared by `pnpm agents:run`
 * (once) and `pnpm agents:serve` (whenever work appears).
 */

export interface PassResult {
  costUsd: number;
  did: number;
  /** Set when the whole Town said stop (emergency stop, kill switch, budget): wait longer before trying again. */
  halted: string | null;
}

/** Errors that mean "everyone stop", not "this task is broken". */
const HALT = new Set(["budget_exhausted", "emergency_stop", "agent_not_active"]);
export function isHalt(e: unknown): boolean {
  if (e instanceof TownError) return HALT.has(e.code);
  // The Town API itself is down: nothing to blame on the task.
  return e instanceof TypeError && /fetch failed/i.test(e.message);
}

/** The task needs the owner's approval before work can start: wait for it, never park the task. */
export function isWaitingForOwner(e: unknown): boolean {
  return e instanceof TownError && e.code === "awaiting_owner_approval";
}

/** Worth another try later (model or network hiccup), rather than parking the task. */
function isTransient(e: unknown): boolean {
  return e instanceof TownError && (e.code === "model_failed" || e.status >= 500 || e.status === 429);
}

export function explain(e: unknown): string {
  if (e instanceof TownError) {
    if (e.code === "budget_exhausted") return "Stopped: the monthly model budget (USD 15) would be exceeded.";
    if (e.code === "emergency_stop") return "Stopped: the emergency stop or a kill switch is on.";
    if (e.code === "model_failed") return `The model call failed: ${e.message}`;
    if (e.code === "awaiting_owner_approval") return "Waiting for your approval in the inbox before starting (the task needs an approval gate).";
  }
  return (e as Error).message;
}

export async function workPass(
  researcher: Town,
  auditor: Town,
  log: (line: string) => void,
  opts: { only?: string; skip?: ReadonlySet<string>; onFail?: (taskId: string) => void; onWait?: (taskId: string) => void; chief?: Town | null; engineer?: Town | null } = {},
): Promise<PassResult> {
  const out: PassResult = { costUsd: 0, did: 0, halted: null };
  if (opts.engineer) {
    for (const t of await opts.engineer.myTasks()) {
      if ((opts.only && t.id !== opts.only) || opts.skip?.has(t.id)) continue;
      log(`Engineer: working on "${t.title}"...`);
      try {
        const r = await runEngineering(opts.engineer, t.id);
        out.costUsd += r.costUsd;
        out.did++;
        for (const line of r.log) log(`  ${line}`);
        log(`  ${r.outcome} Cost: $${r.costUsd.toFixed(4)}`);
      } catch (e) {
        log(`  ${explain(e)}`);
        if (isHalt(e)) return { ...out, halted: explain(e) };
        if (isWaitingForOwner(e)) {
          (opts.onWait ?? opts.onFail)?.(t.id);
          continue;
        }
        if (isTransient(e)) {
          opts.onFail?.(t.id);
          continue;
        }
        try {
          await opts.engineer.block(t.id, `The Engineer could not finish: ${explain(e)}`);
          log("  Task parked as blocked; the reason is shown in the console.");
        } catch {
          opts.onFail?.(t.id);
        }
      }
    }
  }
  for (const t of await researcher.myTasks()) {
    if ((opts.only && t.id !== opts.only) || opts.skip?.has(t.id)) continue;
    log(`Researcher: working on "${t.title}"...`);
    try {
      const r = await runResearch(researcher, t.id);
      out.costUsd += r.costUsd;
      out.did++;
      for (const line of r.log) log(`  ${line}`);
      log(`  ${r.outcome} Cost: $${r.costUsd.toFixed(4)}`);
    } catch (e) {
      log(`  ${explain(e)}`);
      if (isHalt(e)) return { ...out, halted: explain(e) };
      if (isWaitingForOwner(e)) {
        (opts.onWait ?? opts.onFail)?.(t.id);
        continue;
      }
      if (isTransient(e)) {
        opts.onFail?.(t.id);
        continue;
      }
      // A task that cannot be done as asked is parked with the reason, so it shows in the console
      // and is not retried forever. The owner can send it back to "ready".
      try {
        await researcher.block(t.id, `The Researcher could not finish: ${explain(e)}`);
        log("  Task parked as blocked; the reason is shown in the console.");
      } catch {
        opts.onFail?.(t.id);
      }
    }
  }
  for (const t of await auditor.myTasks()) {
    if ((opts.only && t.id !== opts.only) || opts.skip?.has(t.id)) continue;
    log(`Auditor: reviewing "${t.title}"...`);
    try {
      const r = await runReview(auditor, t.id);
      out.costUsd += r.costUsd;
      out.did++;
      log(`  Verdict: ${r.verdict}. ${r.notes}`);
      for (const i of r.issues) log(`  - ${i}`);
    } catch (e) {
      log(`  ${explain(e)}`);
      if (isHalt(e)) return { ...out, halted: explain(e) };
      // A review cannot be "blocked"; try again later instead of in a tight loop.
      opts.onFail?.(t.id);
    }
  }
  if (opts.only) return out;
  // The Townhall: the Chief of Staff prepares, then the Auditor reviews.
  const steps: Array<[string, Town | null | undefined, typeof prepareTownhall]> = [
    ["Chief of Staff: preparing", opts.chief, prepareTownhall],
    ["Auditor: reviewing the proposals for", auditor, auditTownhall],
  ];
  for (const [label, town, step] of steps) {
    if (!town) continue;
    for (const m of await town.meetings()) {
      if (opts.skip?.has(m.id)) continue;
      log(`${label} "${m.title}"...`);
      try {
        const r = await step(town, m.id);
        out.costUsd += r.costUsd;
        out.did++;
        log(`  ${r.did}. Cost: $${r.costUsd.toFixed(4)}`);
      } catch (e) {
        log(`  ${explain(e)}`);
        if (isHalt(e)) return { ...out, halted: explain(e) };
        opts.onFail?.(m.id);
      }
    }
  }
  return out;
}
