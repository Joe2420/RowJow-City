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
}
export type UpResult = "already_running" | "no_docker" | "no_database" | "stopped";

const DOCKER_MS = 10 * 60_000; // Docker Desktop can take minutes on a PC that just started
const LOOK_MS = 30_000;
const SILENT_LOOKS = 20; // ten minutes without an answer, counted in looks so that a sleeping PC doesn't count
const STEADY_MS = 30 * 60_000;
const restartWait = (crashes: number) => Math.min(15, 2 ** (crashes - 1)) * 60_000;

export async function townUp(d: UpDeps): Promise<UpResult> {
  if (await d.answers()) return "already_running";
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
  if (!(await d.startDb())) return "no_database";

  for (let crashes = 0; !d.signal.aborted;) {
    const began = d.now();
    const town = d.startTown();
    d.say("The Town is starting.");
    for (let silent = 0; !town.ended() && !d.signal.aborted;) {
      await d.sleep(LOOK_MS);
      silent = (await d.answers()) ? 0 : silent + 1;
      if (silent >= SILENT_LOOKS) {
        d.say("The Town has not answered for ten minutes.");
        break;
      }
    }
    await town.kill(); // also after a crash: what is left of it would work next to the new one
    if (d.signal.aborted) break;
    crashes = d.now() - began > STEADY_MS ? 1 : crashes + 1;
    d.say(`The Town stopped. Starting it again in ${restartWait(crashes) / 60_000} min.`);
    await d.sleep(restartWait(crashes));
  }
  return "stopped";
}

/**
 * Makes sure only one of these runs, and lets `pnpm town:stop` reach it. A
 * local pipe rather than a file with a process number: the system closes it
 * when the process ends, also at a power cut, and no web page can reach it.
 */
export interface Lock { take(onStop: () => void): Promise<boolean>; askToStop(): Promise<boolean>; release(): Promise<void> }

export async function townLock(at: string): Promise<Lock> {
  let server: net.Server | null = null;
  const connect = (message: string) => new Promise<boolean>((resolve) => {
    const c = net.connect(at, () => { c.end(message, () => resolve(true)); });
    c.on("error", () => resolve(false));
  });
  return {
    async take(onStop) {
      if (await connect("hello")) return false;
      if (process.platform !== "win32") rmSync(at, { force: true }); // left behind by a power cut
      const s = net.createServer((c) => {
        let said = "";
        c.on("data", (x) => { said = (said + x.toString()).slice(0, 20); });
        c.on("end", () => { if (said === "stop") onStop(); });
        c.on("error", () => {});
      });
      const ok = await new Promise<boolean>((resolve) => { s.once("error", () => resolve(false)); s.listen(at, () => resolve(true)); });
      if (ok) server = s;
      return ok;
    },
    askToStop: () => connect("stop"),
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
      'if not "%~1"=="min" (',
      '  start "Rowjow Town" /min cmd /c ""%~f0" min"',
      "  exit /b",
      ")",
      "chcp 65001 >nul",
      "title Rowjow Town - closing this window stops the Town",
      `cd /d "${root.replace(/%/g, "%%")}"`,
      "call pnpm.cmd town",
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
