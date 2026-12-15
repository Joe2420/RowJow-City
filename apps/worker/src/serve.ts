import { loadAgents } from "./agents-config.js";
import { townClient } from "./town.js";
import { explain, workPass } from "./work.js";

/**
 * pnpm agents:serve (started by `pnpm dev`): the agents pick up work on
 * their own. Every few seconds it asks the Town API whether any agent has
 * work. Asking costs nothing; only real work makes model calls, and every
 * one of those still goes through the gateway's stop and budget checks.
 *
 * Set AGENTS_AUTO=off in .env to turn this off and use `pnpm agents:run` by hand.
 */
const POLL_MS = Math.max(3, Number(process.env.AGENT_POLL_SECONDS ?? 5)) * 1000;
const HALT_MS = 60_000; // after a stop or the budget cap: check again once a minute
const RETRY_MS = 10 * 60_000; // a review or model hiccup: try that task again after 10 minutes
const WAIT_MS = 30_000; // waiting for the owner's approval: look again every 30 seconds

const stamp = () => new Date().toLocaleTimeString("en-GB", { hour12: false });
const log = (line: string) => console.log(`[agents ${stamp()}] ${line}`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function serve(opts: { once?: boolean } = {}): Promise<void> {
  if ((process.env.AGENTS_AUTO ?? "on").toLowerCase() === "off") {
    log("Auto-start is off (AGENTS_AUTO=off). Use `pnpm agents:run` to run waiting work.");
    return;
  }
  const retryAt = new Map<string, number>();
  const retries = new Map<string, number>();
  let lastNote = "";
  const note = (s: string) => {
    if (s !== lastNote) log(s);
    lastNote = s;
  };
  log("Watching for assigned tasks and Townhall meetings. Agents start on their own.");
  for (;;) {
    const cfg = loadAgents();
    if (!cfg) {
      note("No agent keys yet. Run `pnpm agents:setup` once; they are picked up automatically.");
      if (opts.once) return;
      await sleep(POLL_MS * 3);
      continue;
    }
    const apiUrl = process.env.TOWN_API ?? cfg.apiUrl;
    const now = Date.now();
    for (const [id, at] of retryAt) if (at <= now) retryAt.delete(id);
    let wait = POLL_MS;
    try {
      const r = await workPass(townClient(apiUrl, cfg.researcher.token), townClient(apiUrl, cfg.auditor.token), log, {
        skip: new Set(retryAt.keys()),
        onFail: (id) => retryAt.set(id, Date.now() + RETRY_MS),
        onWait: (id) => retryAt.set(id, Date.now() + WAIT_MS),
        retries,
        chief: cfg.chief ? townClient(apiUrl, cfg.chief.token) : null,
        engineer: cfg.engineer ? townClient(apiUrl, cfg.engineer.token) : null,
        producer: cfg.producer ? townClient(apiUrl, cfg.producer.token) : null,
        paperTrader: cfg.paperTrader ? townClient(apiUrl, cfg.paperTrader.token) : null,
        analyst: cfg.analyst ? townClient(apiUrl, cfg.analyst.token) : null,
      });
      if (r.did) {
        log(`Finished. Model cost: $${r.costUsd.toFixed(4)}.`);
        lastNote = "";
      }
      if (r.halted) {
        note(`${r.halted} Checking again every minute.`);
        wait = HALT_MS;
      }
    } catch (e) {
      const offline = e instanceof TypeError && /fetch failed/i.test(String((e as Error).message));
      note(offline ? `Waiting for the Town API at ${apiUrl}...` : explain(e));
      if (!offline) wait = HALT_MS;
    }
    if (opts.once) return;
    await sleep(wait);
  }
}

if (process.argv[1]?.match(/serve\.(ts|js)$/)) {
  for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => process.exit(0));
  void serve();
}
