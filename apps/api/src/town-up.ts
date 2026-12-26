import { appendFileSync, mkdirSync, renameSync, rmSync, statSync } from "node:fs";
import net from "node:net";
import path from "node:path";

/**
 * Starts everything the Town needs after the PC starts (Docker, the
 * database, then the Town), and keeps it running: when it crashes or stops
 * answering, it is started again. `pnpm town` runs this; see cli/town.ts.
 */
export interface Running {
  /** True once any part of the Town (API, console or agents) has ended. */
  ended(): boolean;
  /** Ends every part that is left. */
  kill(): Promise<void>;
}
export interface UpDeps {
  say(line: string): void;
  now(): number;
  /** Returns early when the signal is aborted. */
  sleep(ms: number): Promise<void>;
  /** Does the Town API answer? */
  answers(): Promise<boolean>;
  dockerRuns(): Promise<boolean>;
  startDocker(): void;
  /** Starts the database if it isn't running, and waits until it takes connections. Never recreates it. */
  startDb(): Promise<boolean>;
  startTown(): Running;
  /** Aborted when the Town should stop. */
  signal: AbortSignal;
  /** The owner wants the PC for something else until then (ms, like now()); 0 when not. A sleep ends early when this changes. */
  pausedUntil(): number;
}
export type UpResult = "already_running" | "no_docker" | "no_database" | "stopped";

const DOCKER_MS = 10 * 60_000; // Docker Desktop can take minutes on a PC that just started
const LOOK_MS = 30_000;
const SILENT_LOOKS = 20; // ten minutes without an answer, counted in looks so that a sleeping PC doesn't count
const STEADY_MS = 30 * 60_000;
const restartWait = (crashes: number) => Math.min(15, 2 ** (crashes - 1)) * 60_000;

export async function townUp(d: UpDeps): Promise<UpResult> {
  if (await d.answers()) return "already_running";
  const problem = await prepare(d);
  if (problem) return problem;
  const paused = () => d.pausedUntil() > d.now();

  for (let crashes = 0; !d.signal.aborted;) {
    const began = d.now();
    const town = d.startTown();
    d.say("The Town is starting.");
    for (let silent = 0; !town.ended() && !d.signal.aborted && !paused();) {
      await d.sleep(LOOK_MS);
      silent = (await d.answers()) ? 0 : silent + 1;
      if (silent >= SILENT_LOOKS) {
        d.say("The Town has not answered for ten minutes.");
        break;
      }
    }
    await town.kill(); // also after a crash: what is left of it would work next to the new one
    if (d.signal.aborted) break;
    if (paused()) {
      d.say(`The Town is stopped until ${new Date(d.pausedUntil()).toISOString()}, as you asked.`);
      while (paused() && !d.signal.aborted) await d.sleep(Math.min(LOOK_MS, d.pausedUntil() - d.now()));
      if (d.signal.aborted) break;
      // Docker may have been closed too, to free the PC.
      const missing = await prepare(d);
      if (missing) return missing;
      crashes = 0;
      continue;
    }
    crashes = d.now() - began > STEADY_MS ? 1 : crashes + 1;
    d.say(`The Town stopped. Starting it again in ${restartWait(crashes) / 60_000} min.`);
    await d.sleep(restartWait(crashes));
  }
  return "stopped";
}

/** Docker and the database, or why they aren't there. */
async function prepare(d: UpDeps): Promise<UpResult | null> {
  if (!(await d.dockerRuns())) {
    d.say("Starting Docker...");
    d.startDocker();
    const until = d.now() + DOCKER_MS;
    while (!(await d.dockerRuns())) {
      if (d.signal.aborted) return "stopped";
      if (d.now() >= until) return "no_docker";
      await d.sleep(10_000);
    }
  }
  return (await d.startDb()) ? null : "no_database";
}

/**
 * Makes sure only one of these runs, and lets `pnpm town:stop` and the Settings page reach it. A
 * local pipe rather than a file with a process number: the system closes it
 * when the process ends, also at a power cut, and no web page can reach it.
 */
export interface Lock {
  /** False when another one runs already; that one is told to end its pause, if it has one. */
  take(onStop: () => void, onPause?: (hours: number) => void, onStart?: () => void): Promise<boolean>;
  running(): Promise<boolean>;
  askToStop(): Promise<boolean>;
  askToPause(hours: number): Promise<boolean>;
  release(): Promise<void>;
}

export const lockPath = (root: string): string => (process.platform === "win32" ? "\\\\.\\pipe\\rowjow-town" : path.join(root, ".rowjow-town.sock"));

export async function townLock(at: string): Promise<Lock> {
  let server: net.Server | null = null;
  const connect = (message: string) => new Promise<boolean>((resolve) => {
    const c = net.connect(at, () => { c.end(message, () => resolve(true)); });
    c.on("error", () => resolve(false));
  });
  return {
    async take(onStop, onPause = () => {}, onStart = () => {}) {
      if (await connect("start")) return false;
      if (process.platform !== "win32") rmSync(at, { force: true }); // left behind by a power cut
      const s = net.createServer((c) => {
        let said = "";
        c.on("data", (x) => { said = (said + x.toString()).slice(0, 20); });
        c.on("end", () => {
          const hours = Number(/^pause (\d{1,2})$/.exec(said)?.[1] ?? 0);
          if (said === "stop") onStop();
          else if (hours) onPause(hours);
          else if (said === "start") onStart();
        });
        c.on("error", () => {});
      });
      const ok = await new Promise<boolean>((resolve) => { s.once("error", () => resolve(false)); s.listen(at, () => resolve(true)); });
      if (ok) server = s;
      return ok;
    },
    running: () => connect("hello"),
    askToStop: () => connect("stop"),
    askToPause: (hours) => connect(`pause ${hours}`),
    release: () => new Promise((resolve) => { if (server) server.close(() => resolve()); else resolve(); server = null; }),
  };
}

/** The small file in the Windows Startup folder that starts the Town when the owner signs in. Needs no admin rights. */
export function autostartFile(root: string, env: { APPDATA?: string | undefined }): { path: string; text: string } {
  if (!env.APPDATA) throw new Error("There is no Windows Startup folder here (APPDATA is not set).");
  return {
    path: path.win32.join(env.APPDATA, "Microsoft\\Windows\\Start Menu\\Programs\\Startup", "Rowjow Town.cmd"),
    text: [
      "@echo off",
      "rem Starts Rowjow City when you sign in to Windows. Turn it off with: pnpm autostart off",
      `call "${path.win32.join(root, "Start the Town.cmd").replace(/%/g, "%%")}"`,
      "",
    ].join("\r\n"),
  };
}

/** Appends to a file; once it is full it becomes "<file>.1" and a new one begins, so two parts are kept. */
export function rotatingLog(file: string, max = 5_000_000): (text: string | Buffer) => void {
  mkdirSync(path.dirname(file), { recursive: true });
  let size = 0;
  try { size = statSync(file).size; } catch { /* no log yet */ }
  return (text) => {
    if (size >= max) {
      rmSync(`${file}.1`, { force: true });
      renameSync(file, `${file}.1`);
      size = 0;
    }
    appendFileSync(file, text);
    size += Buffer.byteLength(text);
  };
}
