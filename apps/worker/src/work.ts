import { runEngineering } from "./engineer.js";
import { runMedia } from "./producer.js";
import { runPaper } from "./paper-trader.js";
import { runFinance } from "./finance.js";
import { runResearch } from "./research.js";
import { runReview } from "./review.js";
import { TownError, type Town } from "./town.js";
import { auditTownhall, prepareTownhall } from "./townhall.js";

/** Refusals that pass by themselves (a busy model, the month's budget); patient.ts waits these out. */
const PASSES: ReadonlySet<string> = new Set(["model_unavailable", "budget_exhausted", "daily_pace_reached", "answer_pending"]);

/**
 * One pass over all waiting work: the Researcher works its assigned tasks,
 * then the Auditor reviews what is in review, then the Chief of Staff
 * prepares and the Auditor reviews any Townhall that is waiting for them. Shared by `pnpm agents:run`
 * (once, everyone in turn) and `pnpm agents:serve` (one pass per agent, side by side; a missing agent is skipped).
 */

export interface PassResult {
  costUsd: number;
  did: number;
  /** Set when the whole Town said stop (emergency stop, kill switch, budget): wait longer before trying again. */
  halted: string | null;
}

/** Errors that mean "everyone stop", not "this task is broken". */
const HALT = new Set(["budget_exhausted", "daily_pace_reached", "model_unavailable", "emergency_stop", "agent_not_active"]);
export function isHalt(e: unknown): boolean {
  if (e instanceof TownError) return HALT.has(e.code);
  // The Town API itself is down: nothing to blame on the task.
  return e instanceof TypeError && /fetch failed/i.test(e.message);
}

/** The task needs the owner's approval before work can start: wait for it, never park the task. */
export function isWaitingForOwner(e: unknown): boolean {
  return e instanceof TownError && e.code === "awaiting_owner_approval";
}

/** Model or network hiccups on one task before it is parked for the owner instead of retried again. */
export const MAX_RETRIES = 3;

/** Worth another try later (model or network hiccup), rather than parking the task. */
function isTransient(e: unknown): boolean {
  return e instanceof TownError && (e.code === "model_failed" || e.status >= 500 || e.status === 429);
}

/** The month's budget is not used up: today's share of it is (DAILY_PACE in the API). */
export const DAILY_PACE = "Today's share of the monthly model budget is spent, so paid work goes on as the month moves along (about USD 0.50 a day).";
export const BUDGET_USED_UP = "Stopped: the monthly model budget (USD 15) would be exceeded.";
export function explain(e: unknown): string {
  if (e instanceof TownError) {
    if (e.code === "budget_exhausted") return BUDGET_USED_UP;
    if (e.code === "daily_pace_reached") return DAILY_PACE;
    if (e.code === "answer_pending") return "The answer is on its way, at half price. It mostly takes less than an hour.";
    if (e.code === "emergency_stop") return "Stopped: the emergency stop or a kill switch is on.";
    if (e.code === "model_unavailable") return `The models can't be used right now: ${e.message.replace(/^.*model_unavailable /, "")}`;
    if (e.code === "project_budget_used_up") return "this project's own budget has no room for the next step. Raise the project's budget and send the task back to \"ready\", or leave it.";
    if (e.code === "model_failed") return `The model call failed: ${e.message}`;
    if (e.code === "task_limit_reached") return "Stopped: this task used up its own allowance of model calls or spend (TASK_MAX_CALLS / TASK_MAX_USD), or has too little left to finish, so it waits for you instead of using more of the monthly budget. Its work so far is on the task; send it back to \"ready\" to give it a fresh allowance.";
    if (e.code === "awaiting_owner_approval") return "Waiting for your approval in the inbox before starting (the task needs an approval gate).";
  }
  return (e as Error).message;
}

export async function workPass(
  researcher: Town | null,
  auditor: Town | null,
  log: (line: string) => void,
  opts: {
    only?: string; skip?: ReadonlySet<string>; onFail?: (taskId: string) => void; onWait?: (taskId: string) => void;
    /** A review waits for the budget or the day's share: try it again soon, it is not a failure. */
    onPause?: (taskId: string) => void;
    /** Townhall checks whose half-price answer is on its way (kept by the caller across passes), so it is said once. */
    waiting?: Set<string>;
    /** A task, review or Townhall step went well: its earlier failures no longer count. */
    onDone?: (id: string) => void;
    /** Hiccups per task so far (kept by the caller across passes); after MAX_RETRIES the task is parked, not retried. */
    retries?: Map<string, number>;
    /** Name of the agent in the researcher's place, when it is one hired for another department. */
    researcherName?: string;
    chief?: Town | null; engineer?: Town | null; engineer2?: Town | null; engineer3?: Town | null; producer?: Town | null; paperTrader?: Town | null; analyst?: Town | null;
  } = {},
): Promise<PassResult> {
  const out: PassResult = { costUsd: 0, did: 0, halted: null };
  type Job = (town: Town, id: string) => Promise<{ costUsd: number; log: string[]; outcome: string }>;
  /** One worker's open tasks. Returns the halt reason if the whole pass must stop. */
  async function workAs(name: string, town: Town, run: Job): Promise<string | null> {
    for (const t of await town.myTasks()) {
      if ((opts.only && t.id !== opts.only) || opts.skip?.has(t.id)) continue;
      log(`${name}: working on "${t.title}"...`);
      try {
        const r = await run(town, t.id);
        opts.retries?.delete(t.id);
        opts.onDone?.(t.id);
        out.costUsd += r.costUsd;
        out.did++;
        for (const line of r.log) log(`  ${line}`);
        log(`  ${r.outcome} Cost: $${r.costUsd.toFixed(4)}`);
      } catch (e) {
        log(`  ${explain(e)}`);
        if (isHalt(e)) return explain(e);
        if (isWaitingForOwner(e) || (e instanceof TownError && e.code === "answer_pending")) {
          (opts.onWait ?? opts.onFail)?.(t.id);
          continue;
        }
        if (isTransient(e)) {
          // Each retry starts the task over and costs calls again, so a task that keeps hitting
          // hiccups is parked after a few tries rather than retried all night.
          const n = (opts.retries?.get(t.id) ?? 0) + 1;
          opts.retries?.set(t.id, n);
          if (!opts.retries || n < MAX_RETRIES) {
            opts.onFail?.(t.id);
            continue;
          }
          opts.retries.delete(t.id);
        }
        // A task that cannot be done as asked is parked with the reason, so it shows in the console
        // and is not retried forever. The owner can send it back to "ready".
        try {
          const why = isTransient(e) ? `it failed ${MAX_RETRIES} times in a row (last: ${explain(e)})` : explain(e);
          await town.block(t.id, `The ${name} could not finish: ${why}`);
          log("  Task parked as blocked; the reason is shown in the console.");
        } catch {
          opts.onFail?.(t.id);
        }
      }
    }
    return null;
  }
  const workers: Array<[string, Town | null | undefined, Job]> = [
    ["Engineer", opts.engineer, runEngineering],
    ["Engineer 2", opts.engineer2, runEngineering],
    ["Engineer 3", opts.engineer3, runEngineering],
    ["Producer", opts.producer, runMedia],
    ["Paper Trader", opts.paperTrader, runPaper],
    ["Finance Analyst", opts.analyst, runFinance],
    [opts.researcherName ?? "Researcher", researcher, runResearch],
  ];
  for (const [name, town, run] of workers) {
    if (!town) continue;
    const halted = await workAs(name, town, run);
    if (halted) return { ...out, halted };
  }
  for (const t of auditor ? await auditor.myTasks() : []) {
    if ((opts.only && t.id !== opts.only) || opts.skip?.has(t.id)) continue;
    log(`Auditor: reviewing "${t.title}"...`);
    try {
      // Without waiting: a review that needs Claude while the budget is used up is tried again
      // later, and the reviews after it (some need no model at all) go ahead now.
      const r = await runReview(auditor!.hasty ?? auditor!, t.id);
      opts.onDone?.(t.id);
      out.costUsd += r.costUsd;
      out.did++;
      log(`  Verdict: ${r.verdict}. ${r.notes}`);
      for (const i of r.issues) log(`  - ${i}`);
    } catch (e) {
      if (e instanceof TownError && PASSES.has(e.code)) {
        log(`  ${explain(e)} This review waits; the next one goes ahead.`);
        (opts.onPause ?? opts.onFail)?.(t.id);
        continue;
      }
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
      const again = opts.waiting?.has(m.id);
      if (!again) log(`${label} "${m.title}"...`);
      try {
        // The Auditor has reviews to do as well, so it never sits and waits for its Townhall answer.
        const r = await step(town === auditor ? town.hasty ?? town : town, m.id);
        opts.waiting?.delete(m.id);
        opts.onDone?.(m.id);
        out.costUsd += r.costUsd;
        out.did++;
        log(`  ${r.did}. Cost: $${r.costUsd.toFixed(4)}`);
      } catch (e) {
        if (e instanceof TownError && e.code === "answer_pending") {
          if (!again) log(`  ${explain(e)} Reviews go ahead meanwhile.`);
          opts.waiting?.add(m.id);
          (opts.onWait ?? opts.onFail)?.(m.id);
          continue;
        }
        opts.waiting?.delete(m.id);
        log(`  ${explain(e)}`);
        if (town === auditor && e instanceof TownError && PASSES.has(e.code)) {
          (opts.onPause ?? opts.onFail)?.(m.id);
          continue;
        }
        if (isHalt(e)) return { ...out, halted: explain(e) };
        opts.onFail?.(m.id);
      }
    }
  }
  return out;
}
