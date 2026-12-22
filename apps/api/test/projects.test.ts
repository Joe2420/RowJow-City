import { rmSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ModelClient } from "../src/gateway/model.js";
import type { SearchClient } from "../src/gateway/web.js";
import { applyResearchResults, parsePlanFields } from "../src/project-fill.js";
import { checkStopRules, stopRule } from "../src/projects.js";
import { lastAudit, login, setup, type TestCtx } from "./helpers.js";

/**
 * Phase 8 groundwork: the opportunity pipeline and projects with a budget,
 * an owner, a target problem, a validation milestone, success metrics, risks
 * and a stop rule. The Town pauses a project by itself; only the owner
 * resumes or kills it. Nothing here reaches outside the Town.
 */

const model: ModelClient = { enabled: true, model: "claude-opus-5-5", complete: async () => ({ id: "m", model: "claude-opus-5-5", text: "ok", stopReason: "end_turn", usage: { input_tokens: 10, output_tokens: 10 } }) };
const search: SearchClient = { enabled: true, search: async (q) => [{ title: q, url: "https://example.org/a", snippet: "" }] };

let ctx: TestCtx;
let cookie: string;
let research: string;
let media: string;
const owner = (method: "GET" | "POST" | "PATCH", url: string, payload?: unknown, headers: Record<string, string> = { cookie }) =>
  ctx.app.inject({ method, url, headers, ...(payload ? { payload: payload as object } : {}) });

beforeAll(async () => {
  ctx = await setup(`/tmp/rowjow-test-stop-projects-${process.pid}`, { model, search });
  cookie = await login(ctx.app);
  const depts = (await owner("GET", "/api/departments")).json() as Array<{ id: string; name: string }>;
  research = depts.find((d) => d.name === "Research and Strategy")!.id;
  media = depts.find((d) => d.name === "Video and Media")!.id;
});
afterAll(async () => {
  rmSync(ctx.config.STOP_FILE, { force: true });
  await ctx.close();
});

const project = (extra: Record<string, unknown> = {}) => ({
  name: "Trading psychology shorts channel",
  departmentId: media,
  targetProblem: "New traders blow accounts through tilt and overtrading.",
  ownerName: "joe",
  validationMilestone: "1,000 followers or 3 shorts over 40% watched within 4 weeks.",
  successMetrics: ["average % watched", "followers"],
  risks: ["YouTube rules on AI voices in finance", "no financial advice"],
  killCriteria: "Stop if no short beats 30% watched after 12 posts.",
  killBy: "2027-02-15",
  maxSpendEur: 20,
  monthlyBudgetEur: 5,
  ...extra,
});

describe("opportunity pipeline", () => {
  it("is owner only", async () => {
    expect((await owner("GET", "/api/opportunities", undefined, {})).statusCode).toBe(401);
    expect((await owner("POST", "/api/projects", project(), {})).statusCode).toBe(401);
  });

  it("collects an idea with evidence and estimates, and sends it to Research", async () => {
    const o = await owner("POST", "/api/opportunities", {
      title: "Shorts channel on trading psychology", problem: "Traders lose money to tilt.", customer: "New retail traders",
      evidence: [{ note: "Tilt threads get thousands of replies", url: "https://example.org/forum" }], confidence: "medium", expectedCostEur: 12.5,
      risks: ["Finance content rules"], validationSteps: ["Post 12 shorts", "Check % watched"],
    });
    expect(o.statusCode).toBe(201);
    const id = o.json().id as string;
    expect(o.json()).toMatchObject({ status: "idea", confidence: "medium", expected_cost_eur: "12.50", evidence: [{ note: "Tilt threads get thousands of replies", url: "https://example.org/forum", taskId: null }] });
    expect(await lastAudit(ctx.ownerDb)).toMatchObject({ action: "opportunity.create", target_id: id });

    const r = await owner("POST", `/api/opportunities/${id}/research`, {});
    expect(r.statusCode).toBe(201);
    const task = (await ctx.ownerDb.query("SELECT title, department_id, inputs, acceptance_criteria FROM tasks WHERE id = $1", [r.json().taskId])).rows[0];
    expect(task).toMatchObject({ department_id: research, inputs: { opportunityId: id } });
    expect(task.acceptance_criteria).toContain("needs a licence");
    // One research task at a time.
    expect((await owner("POST", `/api/opportunities/${id}/research`, {})).json().error).toBe("research_running");
    const list = (await owner("GET", "/api/opportunities")).json();
    expect(list[0]).toMatchObject({ id, status: "researching", research_task_id: r.json().taskId });

    const parked = await owner("PATCH", `/api/opportunities/${id}`, { status: "parked", decisionNote: "Wait for January credits." });
    expect(parked.json()).toMatchObject({ status: "parked", decision_note: "Wait for January credits." });
    expect((await owner("PATCH", `/api/opportunities/${id}`, { status: "approved" })).statusCode).toBe(400);
  });
});

describe("projects", () => {
  it("needs only a name: Research fills in what is left empty, and it can't be approved until the plan is whole", async () => {
    expect((await owner("POST", "/api/projects", { name: "" })).statusCode).toBe(400);
    expect((await owner("POST", "/api/projects", project({ monthlyBudgetEur: 30 }))).statusCode).toBe(400);
    // A Researcher to pick the work up.
    const researcher = (await owner("POST", "/api/agents", { displayName: "Plan researcher", departmentId: research, role: "specialist" })).json().id as string;
    await owner("POST", `/api/agents/${researcher}/status`, { status: "active" });

    // joe's case: an idea already checked by Research, then "Make it a project" with only the name and the problem.
    const opp = (await owner("POST", "/api/opportunities", { title: "Animated robot fights", problem: "A video niche I used to watch." })).json().id as string;
    const check = (await owner("POST", `/api/opportunities/${opp}/research`, {})).json().taskId as string;
    await ctx.ownerDb.query("UPDATE tasks SET status = 'approved', reviewer_outcome = '{\"verdict\":\"accepted\"}' WHERE id = $1", [check]);
    await ctx.ownerDb.query("INSERT INTO task_reports (task_id, version, author_id, body_md) VALUES ($1, 1, $2, $3)", [check, researcher, "# Robot fights\n\nDemand is unproven; test with a cheap 2 to 4 week trailer first [1]."]);
    expect((await applyResearchResults(ctx.db)).ideas).toEqual(["Animated robot fights"]);
    const idea = (await owner("GET", "/api/opportunities")).json().find((o: { id: string }) => o.id === opp);
    expect(idea.status).toBe("validating");
    expect(idea.evidence.at(-1)).toMatchObject({ taskId: check });

    const p = await owner("POST", "/api/projects", { opportunityId: opp, name: "Animated Robot fights", departmentId: media, targetProblem: "This is a video niche that I used to watch.", killBy: "", maxSpendEur: "" });
    expect(p.statusCode, p.body).toBe(201);
    const id = p.json().id as string;
    expect(p.json().research.missing).toEqual(["validationMilestone", "successMetrics", "risks", "killCriteria", "killBy", "maxSpendEur", "monthlyBudgetEur"]);
    const task = (await ctx.ownerDb.query("SELECT title, status, department_id, project_id, inputs, purpose, acceptance_criteria, assignees FROM tasks WHERE id = $1", [p.json().research.taskId])).rows[0];
    expect(task).toMatchObject({ title: "Fill in the project plan: Animated Robot fights", status: "assigned", department_id: research, project_id: id, assignees: [researcher] });
    expect(task.inputs.projectFill.projectId).toBe(id);
    // The Researcher's department grant covers the project's task (it was refused on 20 Dec 2026).
    await owner("POST", `/api/agents/${researcher}/grants`, { capability: "task.update", scopeType: "department", scopeId: research });
    const rtoken = (await owner("POST", `/api/agents/${researcher}/tokens`)).json().token as string;
    const start = await ctx.app.inject({ method: "POST", url: `/agent/tasks/${p.json().research.taskId}/transition`, headers: { authorization: `Bearer ${rtoken}` }, payload: { to: "in_progress" } });
    expect(start.statusCode, start.body).toBe(200);
    // It builds on the idea's accepted research, keeps what joe wrote, and asks for the plan in a fixed shape.
    expect(task.purpose).toContain("cheap 2 to 4 week trailer");
    expect(task.purpose).toContain("Problem: This is a video niche that I used to watch.");
    expect(task.acceptance_criteria).toContain("## Project plan");
    expect(task.acceptance_criteria).toContain("### Spend at most in total (EUR)");
    expect(task.acceptance_criteria).not.toContain("### Problem and who has it");

    const listed = () => owner("GET", "/api/projects").then((r) => r.json().find((x: { id: string }) => x.id === id));
    expect(await listed()).toMatchObject({ status: "proposed", researchStatus: "in_progress", status_note: expect.stringContaining("Research is filling in") });
    const early = await owner("POST", `/api/projects/${id}/approve`, {});
    expect(early.statusCode).toBe(409);
    expect(early.json()).toMatchObject({ error: "plan_incomplete" });
    expect((await owner("POST", `/api/projects/${id}/research`, {})).json().error).toBe("research_running");

    // Nothing is copied before the Auditor accepts the report.
    const report = [
      "# Plan", "", "Findings [1].", "", "## Project plan", "",
      "### It proves itself when", "The trailer gets 10,000 views and 300 sign-ups in 3 weeks [1].", "",
      "### Measured by", "- views per trailer [1]", "- sign-ups", "",
      "### Risks", "- Copyright on robot designs", "- Platform rules on violence", "",
      "### Stop it when", "Under 2,000 views after 3 trailers.", "",
      "### Proven by", "2027-02-10", "",
      "### Spend at most in total (EUR)", "EUR 12", "",
      "### Monthly budget (EUR)", "20", "",
      "## Sources", "[1] https://example.org/a",
    ].join("\n");
    await ctx.ownerDb.query("INSERT INTO task_reports (task_id, version, author_id, body_md) VALUES ($1, 1, $2, $3)", [p.json().research.taskId, researcher, report]);
    expect((await applyResearchResults(ctx.db)).filled).toEqual([]);
    await ctx.ownerDb.query("UPDATE tasks SET status = 'approved', reviewer_outcome = '{\"verdict\":\"accepted\"}' WHERE id = $1", [p.json().research.taskId]);
    expect((await applyResearchResults(ctx.db)).filled).toEqual(["Animated Robot fights"]);
    expect((await applyResearchResults(ctx.db)).filled).toEqual([]); // once only

    const filled = await listed();
    expect(filled).toMatchObject({
      target_problem: "This is a video niche that I used to watch.", // joe's words stay
      validation_milestone: "The trailer gets 10,000 views and 300 sign-ups in 3 weeks.",
      success_metrics: ["views per trailer", "sign-ups"],
      risk_register: ["Copyright on robot designs", "Platform rules on violence"],
      kill_criteria: "Under 2,000 views after 3 trailers.",
      kill_by: "2027-02-10", max_spend_eur: "12.00",
      monthly_budget_eur: "12.00", // never above the total limit
      missing: [],
    });
    expect(filled.status_note).toContain("Research filled in");
    expect(await lastAudit(ctx.ownerDb)).toMatchObject({ action: "project.fill", target_id: id });

    // joe can still change it before approving; then it may spend.
    expect((await owner("PATCH", `/api/projects/${id}`, { monthlyBudgetEur: 13 })).json().error).toBe("monthly_budget_over_total");
    expect((await owner("PATCH", `/api/projects/${id}`, { maxSpendEur: 15, monthlyBudgetEur: 5 })).json()).toEqual({ ok: true, missing: [] });
    expect((await owner("PATCH", `/api/projects/${id}`, { risks: [] })).json().missing).toEqual(["risks"]);
    expect((await owner("POST", `/api/projects/${id}/approve`, {})).json().error).toBe("plan_incomplete");
    await owner("PATCH", `/api/projects/${id}`, { risks: ["Copyright on robot designs"] });
    expect((await owner("POST", `/api/projects/${id}/approve`, {})).json()).toEqual({ ok: true });
    expect((await owner("PATCH", `/api/projects/${id}`, { name: "Changed" })).json().error).toBe("project_is_active");
    await owner("POST", `/api/projects/${id}/kill`, { reason: "test done" });
  });

  it("reads the plan section and leaves out anything malformed", () => {
    const md = (body: string) => `# R\n\nText.\n\n## Project plan\n\n${body}\n\n## Sources\n[1] https://x.org`;
    expect(parsePlanFields("# No plan here")).toEqual({});
    expect(parsePlanFields(md("### Proven by\n2026-01-01\n\n### Spend at most in total (EUR)\nabout nothing\n\n### Risks\nno bullets here"), "2026-12-20")).toEqual({});
    expect(parsePlanFields(md("### **Problem and who has it:**\nTraders tilt **a lot** [2].\n\n### Monthly budget (EUR)\n€1,250.50 a month\n\n### Measured by\n1. views\n2) shares"), "2026-12-20")).toEqual({
      targetProblem: "Traders tilt a lot.", monthlyBudgetEur: 1250.5, successMetrics: ["views", "shares"],
    });
  });

  it("spends nothing until approved, then only inside its own budget; pause and kill stop its agents", async () => {
    const opp = (await owner("POST", "/api/opportunities", { title: "Shorts channel" })).json().id as string;
    const p = await owner("POST", "/api/projects", project({ opportunityId: opp }));
    expect(p.statusCode).toBe(201);
    const id = p.json().id as string;
    expect(p.json().status).toBe("proposed");
    expect((await ctx.ownerDb.query("SELECT 1 FROM budgets WHERE scope_type = 'project' AND scope_id = $1", [id])).rowCount).toBe(0);

    expect((await owner("POST", `/api/projects/${id}/approve`, {})).json()).toEqual({ ok: true });
    expect((await ctx.ownerDb.query("SELECT limit_amount, currency, hard_stop FROM budgets WHERE scope_type = 'project' AND scope_id = $1", [id])).rows[0]).toEqual({ limit_amount: "5.0000", currency: "EUR", hard_stop: true });
    expect((await ctx.ownerDb.query("SELECT status, project_id FROM opportunities WHERE id = $1", [opp])).rows[0]).toEqual({ status: "approved", project_id: id });
    expect((await owner("POST", `/api/projects/${id}/approve`, {})).json().error).toBe("project_is_active");

    // An agent working on the project's task.
    const a = (await owner("POST", "/api/agents", { displayName: "Proj worker", departmentId: media, role: "specialist" })).json().id as string;
    await owner("POST", `/api/agents/${a}/status`, { status: "active" });
    await owner("POST", `/api/agents/${a}/grants`, { capability: "web.search" });
    const token = (await owner("POST", `/api/agents/${a}/tokens`)).json().token as string;
    const task = (await owner("POST", "/api/tasks", { title: "First short", departmentId: media, projectId: id })).json().id as string;
    await owner("POST", `/api/tasks/${task}/transition`, { to: "ready" });
    await owner("POST", `/api/tasks/${task}/assign`, { assignees: [a] });
    const searchNow = () => ctx.app.inject({ method: "POST", url: "/agent/web/search", headers: { authorization: `Bearer ${token}` }, payload: { taskId: task, query: "tilt" } });
    expect((await searchNow()).statusCode).toBe(200);

    expect((await owner("POST", `/api/projects/${id}/pause`, { reason: "Checking the first numbers" })).json()).toEqual({ ok: true });
    // The project's kill switch stops its agents like an emergency stop scoped to the project.
    expect((await searchNow()).json()).toEqual({ error: "emergency_stop" });
    expect((await owner("POST", `/api/projects/${id}/resume`, {})).json()).toEqual({ ok: true });
    expect((await searchNow()).statusCode).toBe(200);

    const listed = (await owner("GET", "/api/projects")).json().find((x: { id: string }) => x.id === id);
    expect(listed).toMatchObject({ status: "active", stopped: false, openTasks: 1, spend: { totalEur: 0, monthEur: 0 }, stopRule: null });

    const k = await owner("POST", `/api/projects/${id}/kill`, { reason: "Not worth it" });
    expect(k.json()).toEqual({ ok: true, cancelledTasks: 1 });
    expect((await searchNow()).statusCode).not.toBe(200);
    expect((await ctx.ownerDb.query("SELECT status FROM budgets WHERE scope_type = 'project' AND scope_id = $1", [id])).rows[0].status).toBe("closed");
    expect((await owner("POST", `/api/projects/${id}/resume`, {})).json().error).toBe("project_is_killed");
    expect(await lastAudit(ctx.ownerDb)).toMatchObject({ action: "project.kill", target_id: id });
  });

  it("pauses itself when its stop rule is hit, and won't resume until the rule is changed", async () => {
    const id = (await owner("POST", "/api/projects", project({ name: "Deadline project", killBy: "2026-12-01" }))).json().id as string;
    await owner("POST", `/api/projects/${id}/approve`, {});
    const spender = (await owner("POST", "/api/projects", project({ name: "Spender", maxSpendEur: 1, monthlyBudgetEur: 1 }))).json().id as string;
    await owner("POST", `/api/projects/${spender}/approve`, {});
    const t = (await owner("POST", "/api/tasks", { title: "Spend", departmentId: media, projectId: spender })).json().id as string;
    await ctx.ownerDb.query("INSERT INTO cost_entries (kind, task_id, amount, currency, source) VALUES ('actual', $1, 1.21, 'USD', 'test')", [t]);
    const validated = (await owner("POST", "/api/projects", project({ name: "Validated", killBy: "2026-12-01" }))).json().id as string;
    await owner("POST", `/api/projects/${validated}/approve`, {});
    await owner("POST", `/api/projects/${validated}/validate`, { note: "Hit 1,200 followers in week 3." });

    const paused = await checkStopRules(ctx.db, 1.1, new Date(Date.now() + 60_000));
    expect(paused.map((p) => [p.name, p.reason]).sort()).toEqual([
      ["Deadline project", "missed its validation deadline (2026-12-01)"],
      ["Spender", "spent EUR 1.10 of its EUR 1.00 limit"],
    ]);
    expect((await ctx.ownerDb.query("SELECT status, status_note FROM projects WHERE id = $1", [id])).rows[0]).toMatchObject({ status: "paused" });
    expect((await ctx.ownerDb.query("SELECT set_by FROM kill_switches WHERE active AND scope_type = 'project' AND scope_id = $1", [id])).rows).toEqual([{ set_by: "system:projects" }]);
    // Twice is the same as once.
    expect(await checkStopRules(ctx.db, 1.1, new Date(Date.now() + 60_000))).toEqual([]);

    const r = await owner("POST", `/api/projects/${id}/resume`, {});
    expect(r.statusCode).toBe(409);
    expect(r.json().detail).toContain("validation deadline");
    expect((await owner("POST", `/api/projects/${id}/resume`, { killBy: "2027-03-01", note: "One more month" })).json()).toEqual({ ok: true });
    expect((await ctx.ownerDb.query("SELECT status, kill_by::text FROM projects WHERE id = $1", [id])).rows[0]).toEqual({ status: "active", kill_by: "2027-03-01" });
  });

  it("states the stop rule in plain words", () => {
    const spend = { totalEur: 3, monthEur: 1 };
    expect(stopRule({ kill_by: "2027-01-31", max_spend_eur: "10", validated_at: null }, spend, new Date("2027-01-31T20:00:00Z"))).toBeNull();
    expect(stopRule({ kill_by: "2027-01-31", max_spend_eur: "10", validated_at: null }, spend, new Date("2027-02-01T00:00:00Z"))).toContain("deadline");
    expect(stopRule({ kill_by: "2027-01-31", max_spend_eur: "3", validated_at: new Date() }, spend)).toContain("spent EUR 3.00");
  });
});
