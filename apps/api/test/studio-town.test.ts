import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { choiceLine, motionScript, progressNote, type MotionStudio } from "../src/media/motion.js";
import { ownRenders } from "../src/routes/media.js";
import type { ScriptWriter } from "../src/media/writer.js";
import { setupResearchDepartment } from "../src/setup-research.js";
import { login, setup, type TestCtx } from "./helpers.js";

/**
 * The Rex and Koda studio inside the Town (joe, 24 Dec 2026: "can this now be created in my town locally?").
 * The studio on the PC (sandbox/motion) is stood in for here; the Town's side is real.
 */
let ctx: TestCtx;
let cookie: string;
let mediaDir: string;
const made: Array<{ name: string; who: string; script: Record<string, unknown> }> = [];
const picks: string[] = [];
let fail = false;
const motion: MotionStudio = {
  enabled: true,
  make: async (dir, name, who, script, progress) => {
    made.push({ name, who, script });
    await progress("Rex: recording the voice");
    mkdirSync(dir, { recursive: true });
    if (fail) return { ok: false, videos: {}, log: `${who}: the voice server did not answer` };
    const f = path.join(dir, `${name}-${who.toUpperCase()}.mp4`);
    writeFileSync(f, `fake ${who} video`);
    return { ok: true, videos: { [who]: f }, log: "" };
  },
  remember: (c) => { picks.push(`${c.chosen}:${c.title}`); },
};
const writer: ScriptWriter = {
  enabled: true,
  write: async () => ({ title: "Not Yet", music: "calm", scenes: [{ heading: "Hook", narration: "Ever told yourself you can't?" }, { heading: "Fix", narration: "Add one word. I can't do this, yet." }] }),
};

beforeAll(async () => {
  mediaDir = mkdtempSync(path.join(tmpdir(), "rowjow-studio-"));
  ctx = await setup(`/tmp/rowjow-test-stop-studio-${process.pid}`, { motion, writer, mediaDir });
  await setupResearchDepartment(ctx.ownerDb);
  cookie = await login(ctx.app);
});
afterAll(async () => {
  await ctx.close();
  rmSync(mediaDir, { recursive: true, force: true });
});
const owner = (method: "GET" | "POST", url: string, payload?: Record<string, unknown>) => ctx.app.inject({ method, url, payload, headers: { cookie } });

describe("the Rex and Koda studio in the Town", () => {
  it("makes one video of your own script, starting with Rex, and keeps a pick", async () => {
    const r = await owner("POST", "/api/media/studio", { title: "Three breaths", scenes: [{ heading: "Hook", narration: "Stressed? Try *three* breaths." }, { heading: "How", narration: "In for four. Out for six." }] });
    expect(r.statusCode).toBe(202);
    const { taskId } = r.json();
    await Promise.all([...ownRenders]);
    expect(made.at(-1)!.name).toBe("three-breaths");
    expect(made.at(-1)!.script).toMatchObject({ title: "Three breaths", versions: ["rex"], scenes: [{ heading: "Hook", narration: "Stressed? Try *three* breaths." }, { heading: "How" }] });
    const t = (await ctx.ownerDb.query("SELECT status, status_note, inputs FROM tasks WHERE id = $1", [taskId])).rows[0];
    expect(t).toMatchObject({ status: "completed", inputs: { studio: true } });
    expect(t.status_note).toMatch(/ready, told by Rex/);
    const list = (await owner("GET", `/api/tasks/${taskId}/media`)).json();
    expect(list.map((v: { version: number; voice: string; ok: boolean }) => [v.version, v.voice, v.ok])).toEqual([[1, "rex", true]]);
    const v1 = await owner("GET", `/api/tasks/${taskId}/media/1/video`);
    expect(v1.statusCode).toBe(200);
    expect(v1.body).toBe("fake rex video");
    expect(readFileSync(path.join(mediaDir, taskId, "v1", "look.txt"), "utf8")).toBe("rex");

    expect((await owner("POST", `/api/media/studio/${taskId}/pick`, { who: "rex" })).json()).toEqual({ picked: "rex" });
    expect(picks.at(-1)).toBe("rex:Three breaths");
    expect((await owner("GET", `/api/media/studio/${taskId}`)).json()).toEqual({ pick: "rex" });
    expect((await ctx.ownerDb.query("SELECT inputs->>'studioPick' AS p FROM tasks WHERE id = $1", [taskId])).rows[0].p).toBe("rex");
    expect((await ctx.ownerDb.query("SELECT 1 FROM audit_events WHERE target_id = $1 AND action = 'media.studio_pick'", [taskId])).rowCount).toBe(1);
    expect((await owner("POST", `/api/media/studio/${taskId}/pick`, { who: "vexa" })).statusCode).toBe(400);
  });

  it("lets Rex and Koda take turns, unless you name one", async () => {
    const tell = async (b: Record<string, unknown> = {}) => {
      expect((await owner("POST", "/api/media/studio", { title: "Turns", scenes: [{ heading: "", narration: "Your turn." }], ...b })).statusCode).toBe(202);
      await Promise.all([...ownRenders]);
      return made.at(-1)!.who;
    };
    expect([await tell(), await tell(), await tell({ who: "rex" }), await tell()]).toEqual(["koda", "rex", "rex", "koda"]);
    expect((await owner("POST", "/api/media/studio", { topic: "abc", who: "vexa" })).statusCode).toBe(400);
  });

  it("writes the script from a topic with the free local writer first", async () => {
    const r = await owner("POST", "/api/media/studio", { topic: "the power of not yet" });
    expect(r.statusCode).toBe(202);
    await Promise.all([...ownRenders]);
    expect(made.at(-1)!.name).toBe("not-yet");
    expect(made.at(-1)!.script).toMatchObject({ title: "Not Yet", music: { koda: expect.stringMatching(/lo-fi/) } });
    expect((await ctx.ownerDb.query("SELECT title FROM tasks WHERE id = $1", [r.json().taskId])).rows[0].title).toBe("Not Yet");
  });

  it("says what failed, and gives the same character another go", async () => {
    fail = true;
    let who = "";
    try {
      const { taskId } = (await owner("POST", "/api/media/studio", { title: "Half", scenes: [{ heading: "", narration: "Nobody makes it." }] })).json();
      await Promise.all([...ownRenders]);
      who = made.at(-1)!.who;
      expect((await owner("GET", `/api/tasks/${taskId}/media/1/video`)).statusCode).toBe(404);
      expect((await ctx.ownerDb.query("SELECT status_note FROM tasks WHERE id = $1", [taskId])).rows[0].status_note).toMatch(/studio failed: \w+: the voice server/);
    } finally { fail = false; }
    await owner("POST", "/api/media/studio", { title: "Again", scenes: [{ heading: "", narration: "Now it works." }] });
    await Promise.all([...ownRenders]);
    expect(made.at(-1)!.who).toBe(who);
  });

  it("checks the request and refuses a pick on a task that is not a studio video", async () => {
    expect((await owner("POST", "/api/media/studio", {})).statusCode).toBe(400);
    expect((await owner("POST", "/api/media/studio", { topic: "x y z", title: "t", scenes: [{ narration: "a" }] })).statusCode).toBe(400);
    expect((await owner("POST", "/api/media/studio", { scenes: [{ narration: "no title" }] })).statusCode).toBe(400);
    expect((await ctx.app.inject({ method: "POST", url: "/api/media/studio", payload: { topic: "abc" } })).statusCode).toBe(401);
    const other = (await ctx.ownerDb.query("INSERT INTO tasks (title, requested_by, status, department_id) SELECT 'x', 'owner:t', 'proposed', id FROM departments LIMIT 1 RETURNING id")).rows[0].id;
    expect((await owner("POST", `/api/media/studio/${other}/pick`, { who: "koda" })).statusCode).toBe(404);
  });
});

describe("talking to the studio", () => {
  it("turns make.py's output into short progress notes and finds the videos", () => {
    expect(progressNote("==== koda: Not Yet", null)).toEqual({ who: "koda", note: "Koda: starting" });
    expect(progressNote("> voice", "rex")).toEqual({ note: "Rex: recording the voice" });
    expect(progressNote("video: C:\\out\\NOT-YET-REX.mp4", "rex")).toEqual({ video: "C:\\out\\NOT-YET-REX.mp4" });
    expect(progressNote("  some log line", "rex")).toBeNull();
  });
  it("gives each character its music and keeps joe's picks in the studio's own format", () => {
    expect(motionScript("T", [{ heading: "h", narration: "n" }], "tense", "rex").music).toMatchObject({ rex: expect.stringMatching(/tense funk/) });
    expect(JSON.parse(choiceLine({ script: "not-yet", title: "Not Yet", chosen: "koda" }, new Date("2026-12-24T12:00:00Z")))).toMatchObject({ day: "2026-12-24", chosen: "koda", over: "rex", via: "town" });
  });
  it("is off without the PC's Python", async () => {
    const { motionStudio } = await import("../src/media/motion.js");
    expect(motionStudio({ python: "", repo: "/x" }).enabled).toBe(false);
    expect(existsSync("/x/reference/choices.jsonl")).toBe(false);
  });
});
