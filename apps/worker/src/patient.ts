import { TownError, type Town } from "./town.js";
import { explain } from "./work.js";

/** Reasons that have nothing to do with the task and pass by themselves, or once the owner acts. */
const PASSES = new Set(["model_unavailable", "budget_exhausted", "daily_pace_reached"]);
/** An answer at half price mostly takes minutes, at most a day. Asking for it costs nothing and is not logged. */
const PENDING_MS = 30_000;
const FIRST_MS = 60_000;
const MAX_MS = 15 * 60_000; // it can last for weeks, and every refusal is written to the audit log

/** How long to wait after the nth refusal in a row: 1, 2, 4, 8, then 15 minutes. */
export const patienceMs = (times: number): number => Math.min(MAX_MS, FIRST_MS * 2 ** (times - 1));

/**
 * The same Town, but a model call that can't be made for now (no credit, a
 * busy provider, no internet, the month's budget) waits and asks again, right
 * where the agent is in its task. Starting the task over instead would pay for
 * its plan, its searches and its pages again at every try. An emergency stop
 * never waits here: it ends the work at once.
 */
export function patient(town: Town, say: (line: string) => void, sleep: (ms: number) => Promise<unknown> = (ms) => new Promise((r) => setTimeout(r, ms))): Town {
  return {
    ...town,
    hasty: town,
    async model(req) {
      let told = false;
      for (let times = 1; ; times++) {
        try {
          return await town.model(req);
        } catch (e) {
          if (e instanceof TownError && e.code === "answer_pending") {
            if (!told) {
              told = true;
              say(explain(e));
              if (req.taskId) await town.progress(req.taskId, "Waiting for an answer at half price, usually within the hour");
            }
            times = 0;
            await sleep(PENDING_MS);
            continue;
          }
          if (!(e instanceof TownError) || !PASSES.has(e.code)) throw e;
          if (times === 1) say(`${explain(e)} It waits and goes on from here by itself.`);
          await sleep(patienceMs(times));
        }
      }
    },
  };
}
