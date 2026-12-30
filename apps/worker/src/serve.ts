import { loadAgents, loadDepartmentAgents, type AgentsConfig } from "./agents-config.js";
import { patient, patienceMs } from "./patient.js";
import { TownError, townClient, type Town } from "./town.js";
import { BUDGET_USED_UP, DAILY_PACE, explain, workPass, type PassResult } from "./work.js";

/**
 * pnpm agents:serve (started by `pnpm dev`): the agents pick up work on
 * their own, all at the same time. Each has its own loop, so the Engineer's
 * long task never keeps the Researcher waiting. Every few seconds each loop
 * asks the Town API whether its agent has work. Asking costs nothing; only
 * real work makes model calls, and every one of those still goes through the
 * gateway's stop, task and budget checks.
 *
 * Set AGENTS_AUTO=off in .env to turn this off and use `pnpm agents:run` by hand.
 */
const POLL_MS = Math.max(3, Number(process.env.AGENT_POLL_SECONDS ?? 5)) * 1000;
const HALT_MS = 60_000; // after a stop: check again once a minute
const RETRY_MS = 10 * 60_000; // a review or model hiccup: try that task again after 10 minutes
const RETRY_MAX_MS = 24 * 60 * 60_000;
const WAIT_MS = 30_000; // waiting for the owner's approval: look again every 30 seconds
const PAUSE_MS = 15 * 60_000; // a review waiting for budget: look again in 15 minutes, never a day later

/** How long to wait after the nth halt in a row. A used-up budget is asked about less and less often. */
export function haltWait(reason: string, times: number): number {
  return reason === BUDGET_USED_UP || reason === DAILY_PACE ? patienceMs(times) : HALT_MS;
}

/**
 * How long to leave one item after its nth failure in a row: 10 minutes, then four times longer each
 * time, up to a day. A review or a Townhall can't be parked like a task, and every try is paid again.
 */
export const retryWait = (times: number): number => Math.min(RETRY_MAX_MS, RETRY_MS * 4 ** (times - 1));

const stamp = () => new Date().toLocaleTimeString("en-GB", { hour12: false });
const log = (line: string) => console.log(`[agents ${stamp()}] ${line}`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export const LANES = ["engineer", "engineer2", "engineer3", "producer", "paperTrader", "analyst", "researcher", "auditor", "chief"] as const;
export type Lane = (typeof LANES)[number];
export type Staff = Partial<Record<Lane, Town | null>>;
type PassOpts = NonNullable<Parameters<typeof workPass>[3]>;

/** An agent hired in the console for a department the owner made. */
export interface Hired { id?: string; name: string; town: Town }

/** The hired agents' waiting work, all of them at the same time. Halted only when every one of them is. */
export async function departmentPass(hired: Hired[], say: (line: string) => void, opts: Pick<PassOpts, "skip" | "onFail" | "onWait" | "onDone" | "retries"> = {}): Promise<PassResult> {
  const out: PassResult = { costUsd: 0, did: 0, halted: null };
  const halted: string[] = [];
  await Promise.all(hired.map(async (h) => {
    try {
      const r = await workPass(h.town, null, say, { ...opts, researcherName: h.name });
      out.costUsd += r.costUsd;
      out.did += r.did;
      if (r.halted) halted.push(r.halted);
    } catch (e) {
      // Paused, or its key was replaced: that is about this agent, not the others.
      if (!(e instanceof TownError)) throw e;
      halted.push(`${h.name}: ${explain(e)}`);
    }
  }));
  if (hired.length && halted.length === hired.length) out.halted = halted[0]!;
  return out;
}

/**
 * Keeps one loop running for every hired agent. Call it now and then: the owner can hire (or let go) an agent
 * at any time. A loop ends by itself once its agent is gone.
 */
export function hiredLanes(list: () => Array<{ id: string }>, start: (id: string) => Promise<void>): () => void {
  const running = new Set<string>();
  return () => {
    for (const { id } of list()) {
      if (running.has(id)) continue;
      running.add(id);
      void start(id).finally(() => running.delete(id));
    }
  };
}

/** One agent's own waiting work. */
export async function lanePass(lane: Lane, staff: Staff, say: (line: string) => void, opts: Pick<PassOpts, "skip" | "onFail" | "onWait" | "onDone" | "retries"> & { departments?: Hired[] } = {}): Promise<PassResult> {
  const me = staff[lane] ?? null;
  if (!me) return { costUsd: 0, did: 0, halted: null };
  // The Townhall discusses what the others finished, so the Chief of Staff prepares it once nobody has work left.
  if (lane === "chief") {
    for (const other of LANES) {
      if (other === "chief") continue;
      const open = (await staff[other]?.myTasks()) ?? [];
      if (open.some((t) => !opts.skip?.has(t.id))) return { costUsd: 0, did: 0, halted: null };
    }
    for (const h of opts.departments ?? []) {
      const open = await h.town.myTasks().catch((e: unknown) => { if (e instanceof TownError) return []; throw e; });
      if (open.some((t) => !opts.skip?.has(t.id))) return { costUsd: 0, did: 0, halted: null };
    }
  }
  const { departments: _hired, ...pass } = opts;
  return workPass(lane === "researcher" ? me : null, lane === "auditor" ? me : null, say, {
    ...pass,
    ...(lane === "researcher" || lane === "auditor" ? {} : { [lane]: me }),
  });
}

/** An agent's own line to the Town, which waits out a used-up budget or a model provider that doesn't answer. */
const client = (apiUrl: string, token: string, who: string): Town => patient(townClient(apiUrl, token), (l) => log(`(${who}) ${l}`));

function staffOf(cfg: AgentsConfig): Staff {
  const apiUrl = process.env.TOWN_API ?? cfg.apiUrl;
  return Object.fromEntries(LANES.map((l) => {
    const key = cfg[l];
    return [l, key ? client(apiUrl, key.token, l) : null];
  }));
}

const hiredOf = (cfg: AgentsConfig): Hired[] => {
  const apiUrl = process.env.TOWN_API ?? cfg.apiUrl;
  return loadDepartmentAgents().map((a) => ({ id: a.id, name: a.name, town: client(apiUrl, a.token, a.name) }));
};

/** An agent's own loop. With `hiredId` it is one hired in the console; its loop ends when that agent is gone. */
async function runLane(lane: Lane | null, retryAt: Map<string, number>, retries: Map<string, number>, failed: Map<string, number>, hiredId?: string): Promise<void> {
  let who: string = lane ?? "departments";
  let lastNote = "";
  const waiting = new Set<string>();
  let halts = 0;
  const note = (s: string) => {
    if (s !== lastNote) log(`(${who}) ${s}`);
    lastNote = s;
  };
  for (;;) {
    let wait = POLL_MS;
    try {
      const cfg = loadAgents();
      const mine = hiredId && cfg ? hiredOf(cfg).filter((h) => h.id === hiredId) : [];
      if (hiredId && cfg && !mine.length) return;
      if (mine[0]) who = mine[0].name;
      if (!cfg) {
        // Said once, not once per agent.
        if (lane === "researcher") note("No agent keys yet. Run `pnpm agents:setup` once; they are picked up automatically.");
        await sleep(POLL_MS * 3);
        continue;
      }
      const now = Date.now();
      for (const [id, at] of retryAt) if (at <= now) retryAt.delete(id);
      const say = (line: string) => log(`(${who}) ${line}`);
      const opts = {
        skip: new Set(retryAt.keys()),
        onFail: (id: string) => {
          const times = (failed.get(id) ?? 0) + 1;
          failed.set(id, times);
          retryAt.set(id, Date.now() + retryWait(times));
        },
        onDone: (id: string) => failed.delete(id),
        onWait: (id: string) => retryAt.set(id, Date.now() + WAIT_MS),
        onPause: (id: string) => retryAt.set(id, Date.now() + PAUSE_MS),
        retries,
        waiting,
      };
      const r = !lane ? await departmentPass(mine, say, opts)
        : await lanePass(lane, staffOf(cfg), say, { ...opts, ...(lane === "chief" ? { departments: hiredOf(cfg) } : {}) });
      if (r.did) {
        log(`(${who}) Finished. Model cost: $${r.costUsd.toFixed(4)}.`);
        lastNote = "";
      }
      if (r.halted) {
        wait = haltWait(r.halted, ++halts);
        note(`${r.halted} Checking again ${r.halted === BUDGET_USED_UP || r.halted === DAILY_PACE ? "now and then, at least every 15 minutes" : "every minute"}.`);
      } else halts = 0;
    } catch (e) {
      const offline = e instanceof TypeError && /fetch failed/i.test(e.message);
      note(offline ? "Waiting for the Town API..." : explain(e));
      if (!offline) wait = HALT_MS;
    }
    await sleep(wait);
  }
}

export async function serve(): Promise<void> {
  if ((process.env.AGENTS_AUTO ?? "on").toLowerCase() === "off") {
    log("Auto-start is off (AGENTS_AUTO=off). Use `pnpm agents:run` to run waiting work.");
    return;
  }
  log("Watching for assigned tasks and Townhall meetings. Agents start on their own and work at the same time.");
  const retryAt = new Map<string, number>();
  const retries = new Map<string, number>();
  const failed = new Map<string, number>();
  const tend = hiredLanes(() => loadDepartmentAgents(), (id) => runLane(null, retryAt, retries, failed, id));
  const look = () => { try { tend(); } catch (e) { log(`(departments) ${explain(e)}`); } };
  look();
  setInterval(look, POLL_MS);
  await Promise.all(LANES.map((lane) => runLane(lane, retryAt, retries, failed)));
}

if (process.argv[1]?.match(/serve\.(ts|js)$/)) {
  for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => process.exit(0));
  void serve();
}
