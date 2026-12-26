import { spawn, spawnSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { existsSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadDotEnv } from "../env.js";
import { autostartFile, lockPath, rotatingLog, townLock, townUp, type Running } from "../town-up.js";

/**
 * pnpm town              starts Docker, the database and the Town, and keeps it running
 * pnpm town:stop         stops it (before an update, for example)
 * pnpm autostart on|off|status   start it by itself when the owner signs in to Windows
 */
loadDotEnv();
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const windows = process.platform === "win32";
const [what = "up", arg = "status"] = process.argv.slice(2);
const apiUrl = `http://127.0.0.1:${process.env.API_PORT ?? 4100}/health`;
const answers = () => fetch(apiUrl, { signal: AbortSignal.timeout(10_000) }).then((r) => r.ok, () => false);
const lock = await townLock(lockPath(root));

if (what === "stop") {
  if (!(await lock.askToStop())) {
    console.log("`pnpm town` is not running, so there is nothing to stop. A Town started with `pnpm dev` is stopped in its own window.");
  } else {
    const until = Date.now() + 60_000;
    while ((await answers()) && Date.now() < until) await new Promise((r) => setTimeout(r, 500));
    const still = await answers();
    console.log(still ? "The Town still answers after a minute. Run `pnpm town:stop` once more." : "The Town is stopped.");
    if (still) process.exitCode = 1;
  }
} else if (what === "autostart") {
  if (!windows) {
    console.error("This works on Windows only.");
    process.exit(1);
  }
  const f = autostartFile(root, process.env);
  if (arg === "on") writeFileSync(f.path, f.text);
  else if (arg === "off") rmSync(f.path, { force: true });
  console.log(existsSync(f.path) ? `On: the Town starts when you sign in to Windows (${f.path}).` : "Off: the Town starts only when you start it.");
} else {
  const ctl = new AbortController();
  const stop = () => ctl.abort();
  let pausedUntil = 0;
  const changed = new EventEmitter();
  const pause = (until: number) => { pausedUntil = until; changed.emit("pause"); };
  if (!(await lock.take(stop, (hours) => pause(Date.now() + hours * 3_600_000), () => pause(0)))) {
    console.log("The Town is already looked after in the background. If it was stopped for a while, it starts now.");
    process.exit(0);
  }
  for (const s of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(s, stop);
  const write = rotatingLog(path.join(root, ".rowjow", "town.log"));
  const say = (line: string) => {
    const text = `[town ${new Date().toISOString()}] ${line}\n`;
    process.stdout.write(text);
    write(text);
  };
  const ok = (args: string[]) => new Promise<boolean>((resolve) => {
    const c = spawn("docker", args, { cwd: root, stdio: "ignore", windowsHide: true });
    c.once("error", () => resolve(false));
    c.once("exit", (code) => resolve(code === 0));
  });
  // pnpm runs this file, so it says where it is itself; that needs no shell and works with corepack too.
  const pnpm = process.env.npm_execpath ?? "";
  const viaNode = /\.[cm]?js$/.test(pnpm);
  const runPnpm = (args: string[]) => {
    const how = { cwd: root, detached: !windows, stdio: ["ignore", "pipe", "pipe"] as ["ignore", "pipe", "pipe"] };
    const c = viaNode ? spawn(process.execPath, [pnpm, ...args], how) : spawn([windows ? "pnpm.cmd" : "pnpm", ...args].join(" "), { ...how, shell: true });
    for (const s of [c.stdout, c.stderr]) s.on("data", (x: Buffer) => { process.stdout.write(x); write(x); });
    const gone = new Promise<number>((resolve) => {
      c.once("error", (e) => { say(`Could not start: ${e.message}`); resolve(1); });
      c.once("exit", (code) => resolve(code ?? 1));
    });
    return { pid: c.pid, gone };
  };
  /**
   * The same as `pnpm dev`, but each part is started from here. When one part ended, `pnpm dev` ended
   * too and left the others running; a second set of agents next to the first would do paid work twice.
   */
  const startTown = (): Running => {
    let ended = false;
    let killed = false;
    const parts: Array<ReturnType<typeof runPnpm>> = [];
    const part = (args: string[]) => { const p = runPnpm(args); parts.push(p); return p.gone; };
    void (async () => {
      if (await part(["--filter", "@rowjow/policy", "--filter", "@rowjow/trading-lab", "run", "build"])) { ended = true; return; }
      if (killed) return;
      for (const app of ["api", "web", "worker"]) void part(["--filter", `@rowjow/${app}`, "run", "dev"]).then((code) => {
        // With AGENTS_AUTO=off the agents end at once, as asked; anything else that ends is a crash.
        if (code || app !== "worker") ended = true;
      });
    })();
    return {
      ended: () => ended,
      kill: async () => {
        killed = true;
        for (const { pid } of parts) {
          if (!pid) continue;
          if (windows) spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
          else try { process.kill(-pid, "SIGTERM"); } catch { /* gone already */ }
        }
        await Promise.race([Promise.all(parts.map((p) => p.gone)), new Promise((r) => setTimeout(r, 15_000))]);
      },
    };
  };
  const result = await townUp({
    say, answers, startTown, signal: ctl.signal,
    now: Date.now,
    pausedUntil: () => pausedUntil,
    sleep: (ms) => new Promise((resolve) => {
      const done = () => { clearTimeout(t); ctl.signal.removeEventListener("abort", done); changed.off("pause", done); resolve(); };
      const t = setTimeout(done, ms);
      changed.once("pause", done);
      if (ctl.signal.aborted) done(); else ctl.signal.addEventListener("abort", done);
    }),
    dockerRuns: () => ok(["info"]),
    startDocker: () => {
      const exe = path.join(process.env.ProgramFiles ?? "C:\\Program Files", "Docker", "Docker", "Docker Desktop.exe");
      if (windows && existsSync(exe)) spawn(exe, { detached: true, stdio: "ignore" }).on("error", () => {}).unref();
      else say("Docker is not running. Start it by hand; the Town waits for it.");
    },
    startDb: () => ok(["compose", "up", "-d", "--no-recreate", "--wait", "--wait-timeout", "180", "db"]),
  });
  say({
    already_running: "The Town runs already.", stopped: "The Town is stopped.",
    no_docker: "Docker did not start within ten minutes, so the Town can't start. Open Docker Desktop, then run `pnpm town`.",
    no_database: "The database did not start. Look at it in Docker Desktop, then run `pnpm town`.",
  }[result]);
  await lock.release();
  process.exit(result === "stopped" || result === "already_running" ? 0 : 1);
}
