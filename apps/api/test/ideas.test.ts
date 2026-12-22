import type { AddressInfo } from "node:net";
import { rmSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { autopilotTick, waitReason } from "../src/autopilot.js";
import type { ModelClient } from "../src/gateway/model.js";
import type { SearchClient, safeFetch } from "../src/gateway/web.js";
import { needsLicence, parseVerdict, sameIdea } from "../src/ideas.js";
import { applyResearchResults } from "../src/project-fill.js";
import { setupResearchDepartment, type StaffResult } from "../src/setup-research.js";
import { townClient } from "../../worker/src/town.js";
import { workPass } from "../../worker/src/work.js";
import { login, setup, type TestCtx } from "./helpers.js";

/**
 * The Town finds its own ideas: Townhall -> Auditor -> Research -> a proposed
 * project or a dropped idea. The owner's click is still what lets a project
 * spend; after it, the project gets its next steps by itself. End to end with
 * a scripted model; nothing is paid.
 */
const draft = (title: string, idea: string, confidence = "medium") => ({ item: 0, department: 0, title, problem: "New traders overtrade.", customer: "Retail traders", idea, confidence });
let chiefIdeas = [draft("Weekly video about overtrading", "A weekly short.", "low"), draft("Free tilt checklist page", "A printable checklist.", "high")];
let auditIdeas = [{ idea: 1, stance: "dissent", reason: "Too vague to test." }, { idea: 2, stance: "agree", reason: "" }];
let chiefPrompt = "";
let auditPrompt = "";

const model: ModelClient = {
  enabled: true,
  model: "claude-opus-5-5",
  complete: async (r) => {
    const user = r.messages[0]!.content;
    let text = "";
    if (r.system.includes("You are the Chief of Staff")) {
      chiefPrompt = user;
      const item = Number(/<item n="(\d+)" kind="Approved report">/.exec(user)![1]);
      const department = Number(/D(\d+)\. Research and Strategy/.exec(user)![1]);
      text = JSON.stringify({ summary: "One report came in.", proposals: [], ideas: chiefIdeas.map((i) => ({ ...i, item, department })) });
    } else {
      auditPrompt = user;
      text = JSON.stringify({ notes: "One idea is worth testing.", positions: [], ideas: auditIdeas });
    }
    return { id: `msg_${Math.random().toString(36).slice(2)}`, model: "claude-opus-5-5", text, stopReason: "end_turn", usage: { input_tokens: 400, output_tokens: 60 } };
  },
};
const search: SearchClient = { enabled: true, search: async () => [] };
const fetchPage: typeof safeFetch = async (url) => ({ url, finalUrl: url, title: "x", text: "x", truncated: false });

let ctx: TestCtx;
let cookie: string;
let api: string;
let staff: StaffResult;
const now = () => new Date();
const tick = () => autopilotTick(ctx.db, ctx.config.STOP_FILE, 1.1, now());
const owner = (method: "GET" | "POST" | "PATCH", url: string, payload?: Record<string, unknown>) => ctx.app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });
const q = async <T extends Record<string, unknown>>(sql: string, args: unknown[] = []) => (await ctx.ownerDb.query<T>(sql, args)).rows;
const agents = () => workPass(null, townClient(api, staff.agents.auditor.token), () => {}, { chief: townClient(api, staff.agents.chief.token) });

async function report(title: string, projectId: string | null = null): Promise<string> {
  const id = (await q<{ id: string }>(
    `INSERT INTO tasks (title, requested_by, department_id, status, assignees, reviewer_outcome, project_id)
     VALUES ($1, 'owner', $2, 'approved', $3, '{"verdict":"accepted"}', $4) RETURNING id`, [title, staff.departmentId, [staff.agents.researcher.id], projectId]))[0]!.id;
  await write(id, "# Report\n\nFindings.");
  return id;
}
const write = (taskId: string, body: string) => q("INSERT INTO task_reports (task_id, version, author_id, body_md) VALUES ($1, 1, $2, $3)", [taskId, staff.agents.researcher.id, body]);
const accept = (taskId: string) => q("UPDATE tasks SET status = 'completed', reviewer_outcome = '{\"verdict\":\"accepted\"}' WHERE id = $1", [taskId]);
const ideaRow = async (title: string) => (await q("SELECT * FROM opportunities WHERE title = $1", [title]))[0]!;
/** One whole Townhall: called, prepared, audited, closed. */
async function townhall(): Promise<string> {
  const id = (await tick()).calledMeeting!;
  expect(id).toBeTruthy();
  await agents();
  // Close it without starting new work.
  await q("UPDATE townhall_settings SET max_auto_tasks_per_day = 0");
  expect((await tick()).closedMeeting).toBe(id);
  await q("UPDATE townhall_settings SET max_auto_tasks_per_day = 20");
  return id;
}

const PLAN = [
  "# Check", "", "Demand is real [1].", "", "## Verdict", "Test it. Forums ask for this weekly [1].", "", "## Project plan", "",
  "### Problem and who has it", "New traders overtrade after a loss.", "", "### It proves itself when", "200 downloads in 3 weeks.", "",
  "### Measured by", "- downloads", "", "### Risks", "- Finance content rules", "", "### Stop it when", "Under 50 downloads.", "",
  "### Proven by", "2099-02-10", "", "### Spend at most in total (EUR)", "6", "", "### Monthly budget (EUR)", "9", "", "## Sources", "[1] https://example.org/a",
].join("\n");

beforeAll(async () => {
  ctx = await setup(`/tmp/rowjow-test-stop-ideas-${process.pid}`, { model, search, fetchPage });
  cookie = await login(ctx.app);
  await ctx.app.listen({ port: 0, host: "127.0.0.1" });
  api = `http://127.0.0.1:${(ctx.app.server.address() as AddressInfo).port}`;
  staff = await setupResearchDepartment(ctx.ownerDb);
  // Only Research is staffed for work here, and the month's budget is wide open.
  await q("UPDATE agents SET status = 'paused' WHERE role = 'specialist' AND id <> $1", [staff.agents.researcher.id]);
  await q("UPDATE budgets SET limit_amount = 1000 WHERE scope_type = 'provider' AND scope_id = 'anthropic'");
  await q("UPDATE townhall_settings SET max_auto_tasks_per_day = 20");
});
afterAll(async () => {
  rmSync(ctx.config.STOP_FILE, { force: true });
  await ctx.close();
});

describe("the Town's own ideas", () => {
  it("come from the Townhall's usual two model calls; the Auditor parks the weak one", async () => {
    await report("Why traders overtrade");
    const id = await townhall();
    expect(chiefPrompt).toContain("New ideas welcome: up to 2.");
    expect(auditPrompt).toContain("I2. Free tilt checklist page");
    expect(await ideaRow("Weekly video about overtrading")).toMatchObject({ status: "parked", auditor_stance: "dissent", decision_note: "The Auditor disagreed: Too vague to test." });
    expect(await ideaRow("Free tilt checklist page")).toMatchObject({ status: "idea", auditor_stance: "agree", meeting_id: id, created_by: `agent:${staff.agents.chief.id}`, evidence: [{ note: expect.stringContaining("Why traders overtrade") }] });
    const v = (await owner("GET", `/api/townhall/${id}`)).json();
    expect(v.cost.modelCalls).toBe(2);
    expect(v.meeting.minutes_md).toContain("## Ideas");
  });

  it("an idle Research tests the best one, in a single task that also writes the plan", async () => {
    const r = await tick();
    expect(r.ideaResearched).toBe("Free tilt checklist page");
    expect(r.idleTasks).toEqual([]); // instead of made-up improvement work
    const t = (await q("SELECT t.* FROM tasks t JOIN opportunities o ON o.research_task_id = t.id"))[0]!;
    expect(t).toMatchObject({ status: "assigned", requested_by: "system:townhall-autopilot", department_id: staff.departmentId });
    expect(t.acceptance_criteria).toContain("## Verdict");
    expect(t.acceptance_criteria).toContain("### Spend at most in total (EUR)");
    expect(await tick()).toMatchObject({ ideaResearched: null });
  });

  it("'Test it' becomes a project that waits for the owner, plan filled in", async () => {
    const task = String((await ideaRow("Free tilt checklist page")).research_task_id);
    await write(task, PLAN);
    expect((await applyResearchResults(ctx.db)).proposed).toEqual([]); // not before the Auditor accepts it
    await accept(task);
    expect((await applyResearchResults(ctx.db)).proposed).toEqual(["Free tilt checklist page"]);
    expect((await applyResearchResults(ctx.db)).proposed).toEqual([]);
    const p = (await owner("GET", "/api/projects")).json()[0];
    expect(p).toMatchObject({
      name: "Free tilt checklist page", status: "proposed", missing: [], max_spend_eur: "6.00", monthly_budget_eur: "6.00", kill_by: "2099-02-10",
      status_note: expect.stringContaining("Research says test it: Forums ask for this weekly."),
    });
    expect(await ideaRow("Free tilt checklist page")).toMatchObject({ status: "validating", project_id: p.id });
    // It gets no work and no budget until the owner approves it.
    await q("UPDATE tasks SET status = 'archived', updated_at = now() - interval '30 days'");
    expect((await tick()).projectSteps).toEqual([]);
    expect(await q("SELECT 1 FROM budgets WHERE scope_type = 'project'")).toEqual([]);
  });

  it("an approved project gets one step at a time, and follow-ups stay inside it", async () => {
    await q("UPDATE townhall_settings SET idle_work = false");
    await q("UPDATE tasks SET status = 'cancelled', updated_at = now() - interval '30 days'");
    const id = String((await ideaRow("Free tilt checklist page")).project_id);
    expect((await owner("POST", `/api/projects/${id}/approve`, {})).json()).toEqual({ ok: true });
    expect((await tick()).projectSteps).toEqual(["Free tilt checklist page"]);
    const step = (await q<{ id: string; title: string; purpose: string; acceptance_criteria: string }>("SELECT * FROM tasks WHERE project_id = $1 AND inputs ? 'projectStep'", [id]))[0]!;
    expect(step.title).toBe("First step for the project: Free tilt checklist page");
    expect(step.purpose).toContain("200 downloads in 3 weeks.");
    expect(step.acceptance_criteria).toContain("Do not spend money, publish");
    expect((await tick()).projectSteps).toEqual([]); // one at a time

    // Once it's done the next step builds on it.
    await accept(step.id);
    expect((await tick()).projectSteps).toHaveLength(1);
    const next = (await q<{ id: string; purpose: string }>("SELECT id, purpose FROM tasks WHERE project_id = $1 AND title LIKE 'Next step%'", [id]))[0]!;
    expect(next.purpose).toContain("- First step for the project");

    // Not while its month's budget is used up.
    await accept(next.id);
    await q("UPDATE budgets SET spent_actual = limit_amount WHERE scope_type = 'project'");
    expect((await tick()).projectSteps).toEqual([]);
    await q("UPDATE budgets SET spent_actual = 0 WHERE scope_type = 'project'");

    // A Townhall follow-up of a project's report belongs to the project; a stopped project's never starts.
    const src = await report("Checklist draft", id);
    const follow = async (title: string) => {
      const m = (await q<{ id: string }>("INSERT INTO townhall_meetings (title, called_by, status, period_start) VALUES ('T', 'system:townhall-autopilot', 'open', now()) RETURNING id"))[0]!.id;
      const item = (await q<{ id: string }>("INSERT INTO townhall_items (meeting_id, position, kind, department_id, source_task_id, title, body_md) VALUES ($1, 1, 'report', $2, $3, 'r', 'r') RETURNING id", [m, staff.departmentId, src]))[0]!.id;
      await q("INSERT INTO townhall_proposals (meeting_id, item_id, proposed_by, department_id, kind, title, auditor_stance) VALUES ($1, $2, $3, $4, 'implement', $5, 'agree')", [m, item, staff.agents.chief.id, staff.departmentId, title]);
    };
    await follow("Shorten the checklist");
    expect((await tick()).approved).toEqual(["Shorten the checklist"]);
    expect((await q("SELECT project_id FROM tasks WHERE title = 'Shorten the checklist'"))[0]).toEqual({ project_id: id });

    await owner("POST", `/api/projects/${id}/pause`, { reason: "Looking at it" });
    await follow("Add a second page");
    expect((await tick()).leftForJoe).toEqual(["Add a second page"]);
    await owner("POST", `/api/projects/${id}/kill`, { reason: "Nobody wants it" });
    expect(await tick()).toMatchObject({ approved: [], projectSteps: [] });
    expect((await q("SELECT decision FROM townhall_proposals WHERE title = 'Add a second page'"))[0]).toEqual({ decision: "rejected" });
    // The Town remembers why.
    expect(await ideaRow("Free tilt checklist page")).toMatchObject({ status: "dropped", decision_note: "The owner stopped the project: Nobody wants it" });
  });

  it("'Drop it' is remembered; repeats and licensed business never enter the list", async () => {
    chiefIdeas = [draft("Free checklist page for tilt", "Again."), draft("Trading buddy", "A subscription for our best indicators."), draft("Compare broker fees", "A yearly table.")];
    auditIdeas = [{ idea: 1, stance: "agree", reason: "" }];
    await q("UPDATE tasks SET status = 'archived', updated_at = now() - interval '30 days' WHERE status <> 'archived'");
    const pipeline = async () => {
      await report("Broker costs");
      return townhall();
    };
    // The worker keeps only as many as are welcome, so the third is left out before the Town even sees it.
    await pipeline();
    expect(chiefPrompt).toContain("Free tilt checklist page (dropped: The owner stopped the project: Nobody wants it)");
    expect((await q<{ title: string }>("SELECT title FROM opportunities ORDER BY created_at")).map((r) => r.title)).toEqual(["Weekly video about overtrading", "Free tilt checklist page"]);
    expect((await q<{ args_summary: { skipped: unknown } }>("SELECT args_summary FROM audit_events WHERE action = 'opportunity.skip'"))[0]!.args_summary.skipped).toEqual([
      { title: "Free checklist page for tilt", why: "already in the list" }, { title: "Trading buddy", why: "needs a financial licence" },
    ]);

    chiefIdeas = [draft("Compare broker fees", "A yearly table.")];
    await pipeline();
    await q("UPDATE townhall_settings SET idle_work = true");
    expect((await tick()).ideaResearched).toBe("Compare broker fees");
    const task = String((await ideaRow("Compare broker fees")).research_task_id);
    await write(task, "# Check\n\nText.\n\n## Verdict\n**Drop it.** Free tables exist already [1].\n\n## Sources\n[1] https://example.org");
    await accept(task);
    expect((await applyResearchResults(ctx.db)).dropped).toEqual(["Compare broker fees"]);
    expect(await ideaRow("Compare broker fees")).toMatchObject({ status: "dropped", project_id: null, decision_note: "Research said no: Free tables exist already." });
  });

  it("an idea whose research was cancelled is parked, so the next one isn't held up", async () => {
    await q("INSERT INTO opportunities (title, created_by, auditor_stance) VALUES ('Tax sheet', $1, 'agree')", [`agent:${staff.agents.chief.id}`]);
    await q("UPDATE tasks SET status = 'archived', updated_at = now() - interval '30 days' WHERE status <> 'archived'");
    expect((await tick()).ideaResearched).toBe("Tax sheet");
    await owner("POST", `/api/tasks/${String((await ideaRow("Tax sheet")).research_task_id)}/transition`, { to: "cancelled" });
    await applyResearchResults(ctx.db);
    expect(await ideaRow("Tax sheet")).toMatchObject({ status: "parked" });
  });

  it("small rules", () => {
    expect(sameIdea("Shorts channel on trading psychology", "Trading psychology shorts channel")).toBe(true);
    expect(sameIdea("Shorts channel on trading psychology", "Trading journal for beginners")).toBe(false);
    expect(needsLicence({ title: "Premium signals group", idea: "" })).toBe(true);
    expect(needsLicence({ title: "Copy-trading page", idea: "" })).toBe(true);
    expect(needsLicence({ title: "Video on why indicators fail", idea: "A free short." })).toBe(false);
    expect(parseVerdict("## Verdict\n\nMaybe later")).toBeNull();
    expect(parseVerdict("no section")).toBeNull();
    expect(waitReason({ kind: "implement", required_gates: [], auditor_stance: "agree" }, { killed: false, roomToday: true, paceOk: true, project: "proposed" })).toContain("isn't running");
  });
});
