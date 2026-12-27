import { rmSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { recordAudit } from "../src/audit.js";
import { trendOf } from "../src/town-now.js";
import { setupResearchDepartment, type StaffResult } from "../src/setup-research.js";
import { login, setup, type TestCtx } from "./helpers.js";

/** The Town at a glance: what runs, whether a restart is safe, what comes next, what the weeks brought. No model call. */
const STOP = `/tmp/rowjow-test-stop-now-${process.pid}`;
let ctx: TestCtx, cookie: string, staff: StaffResult;
const q = async <T extends Record<string, unknown>>(sql: string, args: unknown[] = []) => (await ctx.ownerDb.query<T>(sql, args)).rows;
interface Now {
  running: { kind: string; title: string; who: string | null; taskId: string | null }[];
  restart: { ok: boolean; why: string };
  next: { what: string; when: string | null; why: string }[];
  done: { taskId: string; title: string }[];
  weeks: { week: string; finished: number; back: number; costUsd: number; posted: number; views: number }[];
  trend: { word: string; said: string };
  money: { revenue: number; costs: number; net: number };
}
const now = async (): Promise<Now> => (await ctx.app.inject({ method: "GET", url: "/api/town-now", headers: { cookie } })).json() as Now;
const task = async (title: string, status: string, extra = "") => (await q<{ id: string }>(
  `INSERT INTO tasks (title, requested_by, department_id, status${extra ? ", assignees" : ""}) VALUES ($1, 'owner', $2, $3${extra ? `, ARRAY['${extra}']::uuid[]` : ""}) RETURNING id`, [title, staff.departmentId, status]))[0]!.id;
const move = (id: string, from: string, to: string) => recordAudit(ctx.ownerDb, { actorType: "system", action: "task.transition", targetType: "task", targetId: id, args: { from, to }, outcome: "succeeded" });

beforeAll(async () => { ctx = await setup(STOP); cookie = await login(ctx.app); staff = await setupResearchDepartment(ctx.ownerDb); });
beforeEach(async () => { await q("UPDATE tasks SET status = 'cancelled'"); await q("UPDATE budgets SET committed = 0"); });
afterAll(async () => { rmSync(STOP, { force: true }); await ctx.close(); });

describe("the Town now", () => {
  it("is for the owner only", async () => {
    expect((await ctx.app.inject({ method: "GET", url: "/api/town-now" })).statusCode).toBe(401);
  });

  it("says a restart is fine when nothing runs", async () => {
    const n = await now();
    expect(n.running).toEqual([]);
    expect(n.restart).toMatchObject({ ok: true });
    expect(n.weeks).toHaveLength(8);
    expect(n.money).toMatchObject({ revenue: 0 });
  });

  it("names the work under way and who does it; that work survives a restart", async () => {
    const agent = (await q<{ id: string; display_name: string }>("SELECT id, display_name FROM agents WHERE role = 'specialist' AND department_id = $1 LIMIT 1", [staff.departmentId]))[0]!;
    const id = await task("Compare fees", "in_progress", agent.id);
    await task("Read by the Auditor", "review");
    const n = await now();
    expect(n.running).toContainEqual(expect.objectContaining({ kind: "task", title: "Compare fees", who: agent.display_name, taskId: id }));
    expect(n.running).toContainEqual(expect.objectContaining({ kind: "review", title: "Read by the Auditor" }));
    expect(n.restart.ok).toBe(true);
    expect(n.restart.why).toMatch(/go on/);
  });

  it("asks to wait while a paid answer is on its way, but not for half-price answers", async () => {
    await q("UPDATE budgets SET committed = 0.4 WHERE scope_type = 'provider' AND scope_id = 'anthropic'");
    expect((await now()).restart).toMatchObject({ ok: false, why: expect.stringMatching(/paid/) });
    const t = await task("Waits for a cheap answer", "in_progress");
    const agent = (await q<{ id: string }>("SELECT id FROM agents LIMIT 1"))[0]!.id;
    const budget = (await q<{ id: string }>("SELECT id FROM budgets WHERE scope_type = 'provider' AND scope_id = 'anthropic'"))[0]!.id;
    await q("INSERT INTO model_batches (agent_id, task_id, purpose, request_hash, args, holds, status) VALUES ($1, $2, 'x', 'h', '{}', $3, 'waiting')", [agent, t, JSON.stringify([{ id: budget, amount: 0.4 }])]);
    const n = await now();
    expect(n.restart.ok).toBe(true);
    expect(n.running).toContainEqual(expect.objectContaining({ kind: "answers" }));
    await q("DELETE FROM model_batches");
  });

  it("tells what comes next and what holds it up", async () => {
    await task("Write the guide", "ready");
    await q("UPDATE budgets SET spent_actual = limit_amount WHERE scope_type = 'provider' AND scope_id = 'anthropic'");
    const n = await now();
    expect(n.next.map((x) => x.what)).toEqual(expect.arrayContaining(["The next Townhall", "1 task ready to start", "Paid work"]));
    expect(n.next.find((x) => x.what === "Paid work")).toMatchObject({ when: expect.stringMatching(/-01T00:00/), why: expect.stringMatching(/used up/) });
    await q("UPDATE budgets SET spent_actual = 0");
  });

  it("counts a task once a week, however often it went round", async () => {
    const id = await task("Report on fees", "approved");
    await move(id, "review", "in_progress"); await move(id, "review", "in_progress"); await move(id, "review", "approved");
    const n = await now();
    expect(n.weeks.at(-1)).toMatchObject({ finished: 1, back: 1 });
    expect(n.done).toEqual([expect.objectContaining({ taskId: id, title: "Report on fees" })]);
  });

  it("shows the next video and counts the newest views of what went out", async () => {
    const agent = staff.agents.producer.id;
    const video = async (title: string, goesAt: string) => {
      const id = await task(title, "approved");
      await q("INSERT INTO task_media_renders (task_id, agent_id, version, title, script, voice, script_hash, ok, duration_ms, format) VALUES ($1,$2,1,$3,'[]','rex','h',true,20000,'vertical')", [id, agent, title]);
      return { id, post: (await q<{ id: string }>(`INSERT INTO channel_posts (task_id, version, file_sha256, title, goes_at) VALUES ($1, 1, 'x', $2, ${goesAt}) RETURNING id`, [id, title]))[0]!.id };
    };
    await video("Lazy habits", "now() + interval '2 days'");
    const out = await video("Three breaths", "now()");
    await q("INSERT INTO channel_deliveries (post_id, platform, status, posted_at) VALUES ($1, 'tiktok', 'posted', now())", [out.post]);
    for (const v of [40, 250]) await q("INSERT INTO media_results (task_id, version, platform, views, entered_by) VALUES ($1, 1, 'tiktok', $2, 'system:channel')", [out.id, v]);
    const n = await now();
    expect(n.next[0]).toMatchObject({ what: "Video: Lazy habits", why: "Goes out by itself." });
    expect(n.weeks.at(-1)).toMatchObject({ posted: 1, views: 250 });
  });
});

describe("whether the results improve", () => {
  const weeks = (finished: number, back: number, costUsd: number) => Array.from({ length: 4 }, () => ({ week: "", finished, back, costUsd, posted: 0, views: 0 }));
  it("says nothing without enough finished work", () => expect(trendOf([...weeks(0, 0, 0), ...weeks(3, 0, 1)]).word).toBe("too early"));
  it("is better when less is sent back at no higher price", () => expect(trendOf([...weeks(4, 2, 2), ...weeks(4, 0, 2)]).word).toBe("better"));
  it("is worse when more is sent back", () => expect(trendOf([...weeks(4, 0, 2), ...weeks(4, 2, 2)]).word).toBe("worse"));
  it("is mixed when the two numbers disagree", () => expect(trendOf([...weeks(4, 2, 1), ...weeks(4, 0, 4)]).word).toBe("mixed"));
  it("is the same for small differences", () => expect(trendOf([...weeks(4, 1, 2), ...weeks(4, 1, 2.05)]).word).toBe("the same"));
});
