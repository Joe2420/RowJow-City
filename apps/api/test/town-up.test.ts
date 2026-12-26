import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { autostartFile, rotatingLog, townLock, townUp, type UpDeps } from "../src/town-up.js";

/** A PC on paper: Docker, the database and the Town's processes, with a clock that only moves when somebody waits. */
function pc(o: { pause?: { at: number; until: number }; docker?: number; answers?: (min: number) => boolean; lives?: number[]; db?: number } = {}) {
  const did: string[] = [];
  let min = 0;
  let dockerUp = o.docker === undefined ? 0 : Infinity;
  const lives = [...(o.lives ?? [])];
  const ctl = new AbortController();
  const deps: UpDeps = {
    say: () => {},
    now: () => min * 60_000,
    sleep: async (ms) => { min += ms / 60_000; if (min > 600) ctl.abort(); },
    answers: async () => (o.answers ? o.answers(min) : false),
    dockerRuns: async () => min >= dockerUp,
    startDocker: () => { did.push("docker"); dockerUp = min + o.docker!; },
    startDb: async () => { did.push("db"); return (o.db ?? 0) === 0; },
    startTown: () => {
      did.push(`town@${Math.round(min)}`);
      const until = min + (lives.shift() ?? Infinity);
      let killed = false;
      return { ended: () => killed || min >= until, kill: async () => { did.push("kill"); killed = true; } };
    },
    signal: ctl.signal,
    pausedUntil: () => (o.pause && min >= o.pause.at ? o.pause.until * 60_000 : 0),
  };
  return { deps, did };
}

describe("starting the Town after the PC starts", () => {
  it("starts Docker, waits for it, then the database, then the Town", async () => {
    const p = pc({ docker: 2, answers: (m) => m > 3 });
    await townUp(p.deps);
    expect(p.did.slice(0, 3)).toEqual(["docker", "db", "town@2"]);
    expect(p.did.filter((d) => d.startsWith("town"))).toHaveLength(1);
    expect(p.did.at(-1)).toBe("kill"); // asked to stop, it takes the Town with it
  });
  it("leaves a Town alone that already runs", async () => {
    const p = pc({ answers: () => true });
    expect(await townUp(p.deps)).toBe("already_running");
    expect(p.did).toEqual([]);
  });
  it("gives up with a reason when Docker or the database doesn't come up", async () => {
    expect(await townUp(pc({ docker: 1e9 }).deps)).toBe("no_docker");
    expect(await townUp(pc({ db: 1 }).deps)).toBe("no_database");
  });
  it("starts the Town again when it crashes, waiting longer each time", async () => {
    const p = pc({ lives: [1, 1, 1, 1] });
    await townUp(p.deps);
    const at = p.did.filter((d) => d.startsWith("town")).map((d) => Number(d.slice(5)));
    const gaps = at.slice(1, 5).map((x, i) => x - at[i]!);
    expect(gaps).toEqual([...gaps].sort((a, b) => a - b));
    expect(gaps[3]!).toBeGreaterThan(gaps[0]!);
  });
  it("stops for a while when asked, and then starts again, with Docker if that was closed too", async () => {
    const p = pc({ answers: (m) => m > 1, pause: { at: 30, until: 210 } });
    await townUp(p.deps);
    const starts = p.did.filter((d) => d.startsWith("town")).map((d) => Number(d.slice(5)));
    expect(starts).toHaveLength(2);
    expect(starts[1]).toBeGreaterThanOrEqual(210);
    expect(starts[1]).toBeLessThan(212);
    expect(p.did.slice(0, 4)).toEqual(["db", "town@0", "kill", "db"]);
  });
  it("restarts a Town that runs but has stopped answering", async () => {
    let since = 0;
    const p = pc({ answers: (m) => { since = m; return m > 1 && m < 60; } });
    await townUp(p.deps);
    expect(since).toBeGreaterThan(60);
    expect(p.did.slice(1, 4)).toEqual(["town@0", "kill", expect.stringMatching(/^town@7\d$/)]);
  });
});

describe("only one at a time", () => {
  it("knows that the Town is already being looked after, and can ask it to stop", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "rowjow-up-"));
    const at = process.platform === "win32" ? `\\\\.\\pipe\\rowjow-test-${process.pid}` : path.join(dir, "town.sock");
    let stops = 0;
    const lock = await townLock(at);
    expect(await lock.askToStop()).toBe(false); // nobody there
    expect(await lock.take(() => { stops++; })).toBe(true);
    const second = await townLock(at);
    expect(await second.take(() => {})).toBe(false);
    expect(await second.askToStop()).toBe(true);
    await expect.poll(() => stops).toBe(1);
    await lock.release();
    expect(await second.take(() => {})).toBe(true);
    await second.release();
    rmSync(dir, { recursive: true, force: true });
  });
});

describe("asking it to pause", () => {
  it("passes on a pause with its length, and a second start ends the pause", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "rowjow-pause-"));
    const at = process.platform === "win32" ? `\\\\.\\pipe\\rowjow-pause-${process.pid}` : path.join(dir, "town.sock");
    const heard: string[] = [];
    const lock = await townLock(at);
    expect(await lock.running()).toBe(false);
    await lock.take(() => heard.push("stop"), (hours) => heard.push(`pause ${hours}`), () => heard.push("start"));
    const other = await townLock(at);
    expect(await other.running()).toBe(true);
    expect(heard).toEqual([]);
    expect(await other.askToPause(3)).toBe(true);
    await expect.poll(() => heard).toEqual(["pause 3"]);
    expect(await other.take(() => {})).toBe(false);
    await expect.poll(() => heard).toEqual(["pause 3", "start"]);
    await lock.release();
    rmSync(dir, { recursive: true, force: true });
  });
});

describe("the Windows start-up file", () => {
  it("starts the Town without a window, also when its path has spaces or a percent sign", () => {
    const f = autostartFile("C:\\Users\\me\\100% Rowjow CIty", { APPDATA: "C:\\Users\\me\\AppData\\Roaming" });
    expect(f.path).toBe("C:\\Users\\me\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\Startup\\Rowjow Town.cmd");
    expect(f.text).toContain('call "C:\\Users\\me\\100%% Rowjow CIty\\Start the Town.cmd"');
    expect(f.text.split("\r\n").length).toBeGreaterThan(3);
  });
  it("has the file it calls, which hides the window", () => {
    const start = readFileSync(new URL("../../../Start the Town.cmd", import.meta.url), "utf8");
    expect(start).toContain('cd /d "%~dp0"');
    expect(start).toMatch(/Start-Process .*pnpm\.cmd town.*-WindowStyle Hidden/);
    expect(readFileSync(new URL("../../../Stop the Town.cmd", import.meta.url), "utf8")).toContain("pnpm.cmd town:stop");
  });
});

describe("the log", () => {
  it("keeps the last part and never grows without end", async () => {
    const { existsSync, statSync } = await import("node:fs");
    const dir = mkdtempSync(path.join(tmpdir(), "rowjow-log-"));
    const file = path.join(dir, "a", "town.log");
    const write = rotatingLog(file, 1000);
    for (let i = 0; i < 100; i++) write(`line ${i}\n`.padEnd(50, "."));
    expect(statSync(file).size).toBeLessThanOrEqual(1050);
    expect(existsSync(`${file}.1`)).toBe(true);
    rmSync(dir, { recursive: true, force: true });
  });
});
