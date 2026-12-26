import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { autopilotTick } from "../src/autopilot.js";
import { setupResearchDepartment, type StaffResult } from "../src/setup-research.js";
import { login, setup, type TestCtx } from "./helpers.js";

/** Finding things again: the owner's search, and earlier reports offered to an agent or used to stop a repeat. No model call. */
const STOP = `/tmp/rowjow-test-stop-search-${process.pid}`;
let ctx: TestCtx;
let cookie: string;
let staff: StaffResult;
const q = async <T extends Record<string, unknown>>(sql: string, args: unknown[] = []) => (await ctx.ownerDb.query<T>(sql, args)).rows;
interface Hit { kind: string; id: string; title: string; snippet: string; status: string; open: { kind: string; id?: string } }
const search = async (text: string) => (await ctx.app.inject({ method: "GET", url: `/api/search?q=${encodeURIComponent(text)}`, headers: { cookie } })).json() as Hit[];

async function task(title: string, o: { status?: string; verdict?: string; body?: string; kind?: string; dept?: string; ageDays?: number } = {}): Promise<string> {
  const id = (await q<{ id: string }>(
    `INSERT INTO tasks (title, requested_by, department_id, status, assignees, reviewer_outcome, created_at)
     VALUES ($1, 'owner', $2, $3, $4, $5, now() - $6 * interval '1 day') RETURNING id`,
    [title, o.dept ?? staff.departmentId, o.status ?? "completed", [staff.agents.researcher.id], JSON.stringify({ verdict: o.verdict ?? "accepted" }), o.ageDays ?? 0]))[0]!.id;
  if (o.body) {
    await q("INSERT INTO task_reports (task_id, version, author_id, body_md, checks, created_at) VALUES ($1, 1, $2, $3, $4, now() - $5 * interval '1 day')",
      [id, staff.agents.researcher.id, o.body, JSON.stringify({ ok: true, problems: [], ...(o.kind ? { kind: o.kind } : {}) }), o.ageDays ?? 0]);
  }
  return id;
}
const source = (taskId: string, url: string, title: string, content: string) =>
  q("INSERT INTO task_sources (task_id, url, final_url, title, content, sha256, fetched_by) VALUES ($1, $2, $2, $3, $4, 'x', $5)", [taskId, url, title, content, staff.agents.researcher.id]);

beforeAll(async () => {
  ctx = await setup(STOP);
  cookie = await login(ctx.app);
  staff = await setupResearchDepartment(ctx.ownerDb);
});
afterAll(async () => ctx.close());

describe("the owner's search", () => {
  it("finds a word wherever the Town wrote it down, and says what to open", async () => {
    const t = await task("Compare walrus feeders", { verdict: "accepted", body: "# Feeders\n\nThe cheapest walrus feeder costs EUR 40 [1]." });
    await source(t, "https://zoo.example/", "Zoo guide", "Everything about walruses and what they eat.");
    const p = (await q<{ id: string }>("INSERT INTO projects (department_id, name, target_problem, created_by) VALUES ($1, 'Walrus shop', 'Hungry walruses', 'owner') RETURNING id", [staff.departmentId]))[0]!.id;
    await q("INSERT INTO opportunities (title, problem, customer, idea, created_by) VALUES ('Walrus newsletter', 'p', 'c', 'i', 'owner')");
    const m = (await q<{ id: string }>("INSERT INTO townhall_meetings (title, status, called_by, period_start, period_end) VALUES ('Townhall', 'closed', 'owner', now(), now()) RETURNING id"))[0]!.id;
    await q("INSERT INTO townhall_proposals (meeting_id, proposed_by, department_id, kind, title, decision) VALUES ($1, $2, $3, 'decide', 'Feed the walrus twice', 'rejected')", [m, staff.agents.chief.id, staff.departmentId]);
    await q("INSERT INTO agent_lessons (agent_id, text) VALUES ($1, 'Name the walrus species.')", [staff.agents.researcher.id]);
    await q("INSERT INTO agent_memories (agent_id, kind, source, text) VALUES ($1, 'works', 'auditor', 'Weigh each walrus first.')", [staff.agents.researcher.id]);

    await q("INSERT INTO knowledge (kind, text) VALUES ('note', 'We only sell to walruses.')");

    const hits = await search("walrus");
    expect(hits.map((h) => h.kind).sort()).toEqual(["decision", "idea", "knowledge", "lesson", "memory", "project", "report", "source", "task"]);
    const by = Object.fromEntries(hits.map((h) => [h.kind, h]));
    expect(by.report).toMatchObject({ title: "Compare walrus feeders", open: { kind: "task", id: t } });
    expect(by.report!.snippet).toContain("cheapest walrus feeder");
    expect(by.source).toMatchObject({ title: "Zoo guide", open: { kind: "task", id: t } });
    expect(by.project).toMatchObject({ id: p, open: { kind: "projects" } });
    expect(by.decision).toMatchObject({ status: "rejected", open: { kind: "hall" } });
    expect(by.lesson!.open).toEqual({ kind: "agent", id: staff.agents.researcher.id });
  });

  it("needs every word, finds half-typed ones, and shows only a report's latest version", async () => {
    const t = await task("Otter habits", { body: "Otters sleep on their backs." });
    await q("INSERT INTO task_reports (task_id, version, author_id, body_md, checks) VALUES ($1, 2, $2, 'Otters hold hands.', '{}')", [t, staff.agents.researcher.id]);
    expect((await search("otter han")).map((h) => h.kind)).toEqual(["report"]);
    expect(await search("otter backs")).toEqual([]);
    expect(await search("otter giraffe")).toEqual([]);
  });

  it("takes any text without an error, and only from the owner", async () => {
    for (const text of ["!!! & | :* ('", "the", "\\\\", "💥💥", "a".repeat(200)]) expect(await search(text), text).toEqual([]);
    expect((await ctx.app.inject({ method: "GET", url: "/api/search?q=walrus" })).statusCode).toBe(401);
    expect((await ctx.app.inject({ method: "GET", url: "/api/search?q=x", headers: { cookie } })).statusCode).toBe(400);
  });

  it("still stores a very long page", async () => {
    const t = await task("Long page");
    const long = Array.from({ length: 200_000 }, (_, i) => `wörd${i}`).join(" ");
    await source(t, "https://long.example/", "Long", long);
    expect((await search("wörd12")).map((h) => h.title)).toEqual(["Long"]);
  });
});

describe("earlier reports", () => {
  const earlier = async (id: string, token = staff.agents.researcher.token) =>
    ctx.app.inject({ method: "GET", url: `/agent/tasks/${id}/earlier`, headers: { authorization: `Bearer ${token}` } });

  it("offers accepted research on the same subject, with the pages it cited", async () => {
    const old = await task("Research animated robot fights", { verdict: "accepted", ageDays: 5, body: "# Robots\n\nThey are popular [1].\n\n## Sources\n\n[1] Bots - https://bots.example/\n" });
    await source(old, "https://bots.example/", "Bots", "x".repeat(400));
    await source(old, "https://unused.example/", "Unused", "x".repeat(400));
    await task("Animated robot fights", { verdict: "rejected", status: "rejected", body: "Bad report." });
    await task("Animated robot fights video", { verdict: "accepted", body: "A script", kind: "media" });
    await task("Animated robot fights history", { verdict: "accepted", body: "Too old", ageDays: 400 });
    await task("Animated cartoons for children", { verdict: "accepted", body: "Something else" });
    const now = await task("Are robot fights, animated ones, still popular?", { status: "in_progress" });
    const list = (await earlier(now)).json();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ title: "Research animated robot fights", sources: [{ title: "Bots", url: "https://bots.example/" }] });
    expect(list[0].untrustedText).toContain("They are popular");
    expect(list[0].date).toMatch(/^\d{4}-\d\d-\d\d$/);
  });

  it("is only for the agent on the task", async () => {
    const t = await task("Someone else's robots", { status: "in_progress" });
    expect((await earlier(t, staff.agents.chief.token)).statusCode).toBe(404);
  });
});

describe("the Townhall doesn't pay twice for the same work", () => {
  it("turns down a follow-up when the same task was just done, and says so", async () => {
    await task("Compare the best penguin cameras", { verdict: "accepted", body: "Done.", ageDays: 3 });
    await task("List all parrot foods", { status: "cancelled" });
    await task("Rank the seal videos", { verdict: "accepted", body: "Done.", ageDays: 60 });
    const m = (await q<{ id: string }>("INSERT INTO townhall_meetings (title, status, called_by, period_start, period_end) VALUES ('T', 'open', 'system:townhall-autopilot', now(), now()) RETURNING id"))[0]!.id;
    for (const title of ["Compare best penguin camera", "List all parrot foods", "Rank the seal videos", "Compare penguin cameras under 100 euros"]) {
      await q("INSERT INTO townhall_proposals (meeting_id, proposed_by, department_id, kind, title, auditor_stance) VALUES ($1, $2, $3, 'implement', $4, 'agree')", [m, staff.agents.chief.id, staff.departmentId, title]);
    }
    await q("UPDATE townhall_settings SET idle_work = false");
    const r = await autopilotTick(ctx.db, STOP, 1.1, new Date("2026-12-14T12:00:00Z"));
    expect(r.approved.sort()).toEqual(["Compare penguin cameras under 100 euros", "List all parrot foods", "Rank the seal videos"]);
    expect(r.leftForJoe).toEqual([]);
    expect((await q("SELECT decision_note FROM townhall_proposals WHERE decision = 'rejected' AND title LIKE '%penguin%'"))[0]!.decision_note).toBe(`The Town already did this in the last 14 days: "Compare the best penguin cameras".`);
  });
});
