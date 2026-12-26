import { rmSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { writersRoom } from "../src/media/room.js";
import { ollamaWriter } from "../src/media/writer.js";
import { compareViews, hostViews, nextOpening, scoreRules, updateRules, viewScores } from "../src/media/videolab.js";
import { setupResearchDepartment, type StaffResult } from "../src/setup-research.js";
import { setup, type TestCtx } from "./helpers.js";

/** The Video Lab learns from the views the channel desk reads, since the posting service has no "% watched". */
const STOP = `/tmp/rowjow-views-stop-${process.pid}`;
let ctx: TestCtx;
let staff: StaffResult;
const q = async <T extends Record<string, unknown>>(sql: string, args: unknown[] = []) => (await ctx.ownerDb.query<T>(sql, args)).rows;
const START = Date.parse("2026-11-02T17:00:00Z");
const DAY = 86_400_000;

/** A video posted on day n, with daily readings (running totals) that reach `views` after a week. */
async function posted(day: number, views: number, o: { rules?: string[]; who?: string; platform?: string; ages?: number[]; task?: string } = {}): Promise<string> {
  const task = o.task ?? (await q<{ id: string }>("INSERT INTO tasks (title, requested_by, department_id, status) VALUES ('V', 'system:channel', $1, 'approved') RETURNING id", [staff.mediaId]))[0]!.id;
  if (!o.task) {
    await q("INSERT INTO task_media_renders (task_id, agent_id, version, title, script, voice, script_hash, ok, duration_ms, format) VALUES ($1,$2,1,'V','[]',$3,'h',true,20000,'vertical')", [task, staff.agents.producer.id, o.who ?? "rex"]);
    for (const r of o.rules ?? []) await q("INSERT INTO media_render_rules (task_id, version, rule_key, role) VALUES ($1,1,$2,'test')", [task, r]);
  }
  for (const age of o.ages ?? [1, 3, 7, 20]) {
    await q("INSERT INTO media_results (task_id, version, platform, views, hours_live, entered_by, created_at) VALUES ($1,1,$2,$3,$4,'system:channel',$5)",
      [task, o.platform ?? "tiktok", Math.round(views * (age === 7 ? 1 : age < 7 ? age / 10 : 50)), age * 24, new Date(START + (day + age) * DAY)]);
  }
  return task;
}
const rule = async (key: string) => (await scoreRules(ctx.db)).find((r) => r.key === key)!;

beforeAll(async () => { ctx = await setup(STOP); staff = await setupResearchDepartment(ctx.ownerDb); });
afterAll(async () => { rmSync(STOP, { force: true }); await ctx.close(); });
beforeEach(async () => {
  await q("TRUNCATE media_results, media_render_rules, task_media_renders CASCADE");
  await q("UPDATE media_rules SET status = 'testing', trend_lift = NULL, reason = ''");
});

describe("learning from views", () => {
  it("compares videos after one week, not by their newest total", async () => {
    // The first one is a month older by now; at one week all three did the same.
    await posted(0, 1000); await posted(2, 1000, { ages: [1, 7] }); await posted(4, 1000, { ages: [7] });
    expect((await viewScores(ctx.db)).map((v) => Math.abs(v.score) < 1e-9)).toEqual([true, true, true]);
    // Not a week old yet, or the PC was off that whole time: no score.
    await posted(6, 9000, { ages: [1, 2, 5] }); await posted(8, 9000, { ages: [2, 14] });
    expect(await viewScores(ctx.db)).toHaveLength(3);
  });

  it("proves an opening that gets clearly more views, and drops one that gets fewer", async () => {
    for (let i = 0; i < 12; i++) await posted(i * 2, (i % 2 ? 2400 : 800) + i * 10, { rules: [i % 2 ? "hook_question" : "hook_warning"] });
    const changes = await updateRules(ctx.db);
    expect(changes.join("\n")).toMatch(/question: testing -> keep \([\d.]+x the views with it after a week \(6 videos with it, 6 without\)\)/);
    expect(changes.join("\n")).toMatch(/Warning hook.*testing -> dump/);
    expect(await rule("hook_question")).toMatchObject({ by: "views", status: "keep", withVideos: 6 });
  });

  it("does not call luck a win: too few videos, or one hit among ordinary ones", async () => {
    for (let i = 0; i < 8; i++) await posted(i * 2, i % 2 ? 5000 : 500, { rules: i % 2 ? ["hook_question"] : [] });
    expect(await rule("hook_question")).toMatchObject({ status: "testing", reason: "needs a week of views from 5 videos with it and 5 without (has 4 and 4)" });
    const ordinary = [0.1, -0.2, 0.3, -0.1, 0];
    expect(compareViews([4.5, -0.3, 0.1, -0.2, 0.2], ordinary).status).toBe("testing");
    expect(compareViews([0.2, 0.3, 0.25, 0.2, 0.3], [0, 0, 0.05, 0, 0]).status).toBe("testing");
    expect(compareViews([0.9, 1.1, 1, 0.8, 1.2], ordinary).status).toBe("keep");
  });

  it("does not credit an opening for a channel that grew", async () => {
    // Every later video gets more views; the question openings came last.
    for (let i = 0; i < 14; i++) await posted(i * 2, 100 * 1.35 ** i, { rules: i >= 7 ? ["hook_question"] : [] });
    expect((await rule("hook_question")).status).toBe("testing");
  });

  it("keeps platforms apart and goes by the part watched once there is enough of it", async () => {
    const ids: string[] = [];
    for (let i = 0; i < 10; i++) ids.push(await posted(i * 2, i % 2 ? 900 : 300, { rules: i % 2 ? ["hook_question"] : [] }));
    for (const [i, id] of ids.entries()) await posted(i * 2, i % 2 ? 90_000 : 30_000, { platform: "youtube", task: id });
    expect(await viewScores(ctx.db)).toHaveLength(10);
    expect((await rule("hook_question")).status).toBe("keep");
    for (const [i, id] of ids.entries()) if (i < 6) await q("INSERT INTO media_results (task_id, version, platform, views, avg_view_pct, entered_by) VALUES ($1,1,'tiktok',1,$2,'owner:x')", [id, i % 2 ? 40 : 70]);
    expect(await rule("hook_question")).toMatchObject({ by: "watched", status: "dump" });
  });

  it("shows Rex next to Koda", async () => {
    for (let i = 0; i < 4; i++) await posted(i * 2, 500, { who: i % 2 ? "koda" : "rex" });
    expect((await hostViews(ctx.db)).said).toBe("needs a week of views from 5 videos of each (Rex has 2, Koda 2)");
    for (let i = 4; i < 12; i++) await posted(i * 2, i % 2 ? 2000 : 500, { who: i % 2 ? "koda" : "rex" });
    for (let i = 12; i < 24; i++) await posted(i * 2, i % 2 ? 2000 : 500, { who: i % 2 ? "koda" : "rex" });
    // Four times the views, and shown as about that although they alternate.
    const said = (await hostViews(ctx.db)).said;
    expect(said).toMatch(/^Koda gets [\d.]+x the views$/);
    expect(Number(/([\d.]+)x/.exec(said)![1])).toBeGreaterThan(3);
    expect(Number(/([\d.]+)x/.exec(said)![1])).toBeLessThan(6);
  });
});

describe("the next script", () => {
  it("tries the openings in turn, uses the proven one mostly, and never a dropped one", async () => {
    const first = (await nextOpening(ctx.db))!.key;
    await posted(0, 1, { rules: [first] });
    const second = (await nextOpening(ctx.db))!.key;
    expect(second).not.toBe(first);
    await q("UPDATE media_rules SET status = 'keep' WHERE key = 'hook_question'");
    await q("UPDATE media_rules SET status = 'dump' WHERE key = 'hook_how'");
    const got: string[] = [];
    for (let i = 0; i < 8; i++) { const o = (await nextOpening(ctx.db))!; got.push(o.key); await posted(2 + i, 1, { rules: [o.key] }); }
    expect(got.filter((k) => k === "hook_question")).toHaveLength(6);
    expect(got.filter((k) => k === "hook_warning")).toHaveLength(2);
    await q("UPDATE media_rules SET status = 'dump'");
    expect(await nextOpening(ctx.db)).toBeNull();
  });

  it("reaches the scriptwriter in every draft", async () => {
    const asked: string[] = [];
    const scenes = Array.from({ length: 5 }, (_, i) => ({ heading: `Line ${"abcde"[i]}`, narration: `Part ${"abcde"[i]} begins with your phone on the ${["table", "bed", "desk", "floor", "shelf"][i]} and then something quite different happens to you, slowly at first, so you wait and look around the quiet room.` }));
    const fake = (async (_u: string, init?: { body?: string }) => {
      const b = JSON.parse(init?.body ?? "{}") as { messages?: Array<{ content: string }> };
      if (b.messages) asked.push(b.messages.at(-1)!.content);
      return new Response(JSON.stringify({ message: { content: JSON.stringify({ title: "T", music: "calm", scenes, angles: [{ hook: "h", insight: "i", payoff: "p", score: 9 }], best: 0, scores: { hook: 5 }, fixes: [] }) } }));
    }) as unknown as typeof fetch;
    await ollamaWriter("http://o", "m", { fetchImpl: fake }).write("Phones", "");
    expect(asked.at(-1)).not.toContain("Scene 1's heading is");
    asked.length = 0;
    await writersRoom("http://o", "m", { fetchImpl: fake }).write("Phones", "", undefined, "a direct question");
    expect(asked[0]).toContain("Every hook is a direct question.");
    const drafts = asked.filter((a) => a.includes("A new script on this topic"));
    expect(drafts.length).toBeGreaterThanOrEqual(2);
    for (const d of drafts) expect(d).toContain("Scene 1's heading is a direct question.");
  });
});
