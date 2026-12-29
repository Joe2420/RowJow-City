import type { AddressInfo } from "node:net";
import { rmSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ModelClient } from "../src/gateway/model.js";
import type { SearchClient, safeFetch } from "../src/gateway/web.js";
import { setupResearchDepartment } from "../src/setup-research.js";
import { MAX_REVIEW_ROUNDS, runResearch } from "../../worker/src/research.js";
import { runReview } from "../../worker/src/review.js";
import { townClient } from "../../worker/src/town.js";
import { MAX_RETRIES, workPass } from "../../worker/src/work.js";
import { login, setup, type TestCtx } from "./helpers.js";

/**
 * Phase 5 acceptance, end to end with a scripted model: a research task runs
 * through assign, work, review, approve and store, and its costs are recorded.
 */
let reviewVerdict: "accepted" | "changes_requested" = "accepted";
let modelDown = false;
let drafts = 0;
const model: ModelClient = {
  enabled: true,
  model: "claude-opus-5-5",
  complete: async (r) => {
    if (modelDown) throw new Error("overloaded");
    const user = r.messages[0]!.content;
    let text: string;
    if (r.system.includes("Plan how to answer")) text = JSON.stringify({ questions: ["What applies?", "What does it cost?"], queries: user.includes("NOTHING") ? ["NOTHING"] : ["eu ai act sme", "ai act obligations small business"] });
    else if (r.system.includes("choose which search results")) text = JSON.stringify({ read: [1, 2, 3] });
    else if (r.system.includes("write research reports")) {
      const urls = [...user.matchAll(/<source n="(\d+)" url="([^"]+)">/g)].map((m) => ({ n: m[1], url: m[2] }));
      text = `# EU AI Act for small firms\n\nMost small firms using AI face light duties, mainly transparency, unless their system is high risk [1].\n\n## What applies\n\nObligations scale with the risk of the use case, and most office uses are minimal risk with no new duties [1]. Providers of high-risk systems carry the heavier load, including documentation and conformity checks [2].\n\n## Costs\n\nThe sources give no reliable figure for compliance costs for a firm this size, so none is given here (draft ${++drafts}) [2].\n\n## Sources\n\n${urls.map((u) => `[${u.n}] Source ${u.n} - ${u.url}`).filter((_, i) => i < 2).join("\n")}\n`;
    } else if (r.system.includes("Audit & Review office")) text = JSON.stringify({ verdict: reviewVerdict, notes: reviewVerdict === "accepted" ? "Claims match the sources." : "Claim in Costs is not in source 2.", issues: reviewVerdict === "accepted" ? [] : ["[2] does not discuss costs."] });
    else throw new Error(`unexpected prompt: ${r.system.slice(0, 40)}`);
    return { id: `msg_${Math.random().toString(36).slice(2)}`, model: "claude-opus-5-5", text, stopReason: "end_turn", usage: { input_tokens: 3000, output_tokens: 500 } };
  },
};
const search: SearchClient = {
  enabled: true,
  search: async (q) => q === "NOTHING" ? [] : [1, 2, 3].map((i) => ({ title: `${q} ${i}`, url: `https://source${i}.example/${encodeURIComponent(q)}`, snippet: "…" })),
};
const fetchPage: typeof safeFetch = async (url) => ({ url, finalUrl: url, title: `Page ${url}`, text: `Text of ${url}. `.repeat(40), truncated: false });

let ctx: TestCtx;
let cookie: string;
let api: string;

beforeAll(async () => {
  ctx = await setup(`/tmp/rowjow-test-stop-p5-${process.pid}`, { model, search, fetchPage });
  cookie = await login(ctx.app);
  await ctx.app.listen({ port: 0, host: "127.0.0.1" });
  api = `http://127.0.0.1:${(ctx.app.server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  rmSync(ctx.config.STOP_FILE, { force: true });
  await ctx.close();
});
const owner = (method: "GET" | "POST", url: string, payload?: Record<string, unknown>) => ctx.app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });

describe("Phase 5: first working department", () => {
  it("staffs Research & Strategy idempotently, with fresh tokens each run", async () => {
    const a = await setupResearchDepartment(ctx.ownerDb);
    const b = await setupResearchDepartment(ctx.ownerDb);
    expect(b.agents.researcher.id).toBe(a.agents.researcher.id);
    expect(b.agents.researcher.created).toBe(false);
    expect(b.agents.researcher.token).not.toBe(a.agents.researcher.token);
    // The old token no longer works.
    const res = await townClient(api, a.agents.researcher.token).myTasks().catch((e: { status: number }) => e.status);
    expect(res).toBe(401);
  });

  it("runs a brief through assign, work, review, approve and store, and records the cost", async () => {
    const staff = await setupResearchDepartment(ctx.ownerDb);
    const dept = staff.departmentId;
    const taskId = (await owner("POST", "/api/tasks", { title: "What does the EU AI Act mean for a one-person company?", purpose: "Decide if we need to do anything", departmentId: dept, leadAgentId: staff.agents.lead.id })).json().id;
    await owner("POST", `/api/tasks/${taskId}/transition`, { to: "ready" });
    expect((await owner("POST", `/api/tasks/${taskId}/assign`, { assignees: [staff.agents.researcher.id] })).statusCode).toBe(200);

    // Work, with a first review that sends it back.
    const researcher = townClient(api, staff.agents.researcher.token);
    const auditor = townClient(api, staff.agents.auditor.token);
    expect((await researcher.myTasks()).map((t) => t.id)).toContain(taskId);
    const r1 = await runResearch(researcher, taskId);
    expect(r1.check?.ok).toBe(true);
    expect((await owner("GET", `/api/tasks/${taskId}`)).json().task.status).toBe("review");

    // The researcher cannot review its own work.
    await expect(runReview(researcher, taskId)).rejects.toThrow();

    reviewVerdict = "changes_requested";
    expect((await runReview(auditor, taskId)).verdict).toBe("changes_requested");
    expect((await owner("GET", `/api/tasks/${taskId}`)).json().task.status).toBe("in_progress");

    // Second round: revise, then accepted.
    await runResearch(researcher, taskId);
    reviewVerdict = "accepted";
    expect((await runReview(auditor, taskId)).verdict).toBe("accepted");

    let detail = (await owner("GET", `/api/tasks/${taskId}`)).json();
    expect(detail.task.status).toBe("approved");
    expect(detail.task.reviewer_outcome.verdict).toBe("accepted");
    expect(detail.task.reviewed_by).toBe(`agent:${staff.agents.auditor.id}`);
    expect(detail.report.version).toBe(2);
    expect(detail.report.checks.ok).toBe(true);

    // The owner closes it; the report stays stored.
    expect((await owner("POST", `/api/tasks/${taskId}/transition`, { to: "completed" })).statusCode).toBe(200);
    detail = (await owner("GET", `/api/tasks/${taskId}`)).json();
    expect(detail.task.status).toBe("completed");
    // Round 1: plan, pick, write. Round 2 revises from the pages already read: one write. Plus 2 reviews.
    expect(detail.cost.modelCalls).toBe(6);
    const searches = await ctx.ownerDb.query("SELECT count(*)::int AS n FROM audit_events WHERE target_id = $1 AND action = 'gateway.web.search'", [taskId]);
    expect(searches.rows[0].n).toBe(2); // only round 1 searched
    expect(detail.cost.usd).toBeGreaterThan(0);

    // The owner is not happy after all: sent back with notes, the researcher reads them on the redo.
    expect((await owner("POST", `/api/tasks/${taskId}/transition`, { to: "in_progress", note: "Add what it costs to comply." })).statusCode).toBe(200);
    detail = (await owner("GET", `/api/tasks/${taskId}`)).json();
    expect(detail.task.status).toBe("in_progress");
    expect(detail.task.reviewer_outcome).toEqual({ verdict: "changes_requested", notes: "From the owner: Add what it costs to comply." });
    expect(detail.task.reviewed_by).toMatch(/^owner:/);
    expect((await researcher.myTasks()).map((t) => t.id)).toContain(taskId);
    expect((await researcher.task(taskId)).reviewerOutcome?.notes).toMatch(/costs to comply/);
    await runResearch(researcher, taskId);
    expect((await runReview(auditor, taskId)).verdict).toBe("accepted");
    // ...and once accepted again, the owner can still reject the answer outright. Agents cannot.
    await expect(researcher.move(taskId, "rejected")).rejects.toThrow();
    expect((await owner("GET", `/api/tasks/${taskId}`)).json().task.status).toBe("approved");
    expect((await owner("POST", `/api/tasks/${taskId}/transition`, { to: "rejected", note: "Not useful." })).statusCode).toBe(200);
    detail = (await owner("GET", `/api/tasks/${taskId}`)).json();
    expect(detail.task.status).toBe("rejected");
    expect(detail.task.reviewer_outcome.verdict).toBe("rejected");

    const audit = await ctx.ownerDb.query("SELECT count(*)::int AS n FROM audit_events WHERE target_id = $1 AND action LIKE 'gateway.%'", [taskId]);
    expect(audit.rows[0].n).toBeGreaterThan(10);
    expect((await ctx.ownerDb.query("SELECT * FROM audit_verify()")).rowCount).toBe(0);
  });

  it("auto-start: a task that cannot be done is parked as blocked with the reason; the owner can send it back", async () => {
    const staff = await setupResearchDepartment(ctx.ownerDb);
    const taskId = (await owner("POST", "/api/tasks", { title: "NOTHING to find here", departmentId: staff.departmentId })).json().id;
    await owner("POST", `/api/tasks/${taskId}/transition`, { to: "ready" });
    await owner("POST", `/api/tasks/${taskId}/assign`, { assignees: [staff.agents.researcher.id] });
    const lines: string[] = [];
    const r = await workPass(townClient(api, staff.agents.researcher.token), townClient(api, staff.agents.auditor.token), (l) => lines.push(l), { only: taskId });
    expect(r.halted).toBeNull();
    let t = (await owner("GET", `/api/tasks/${taskId}`)).json().task;
    expect(t.status).toBe("blocked");
    expect(t.status_note).toMatch(/No search results/);
    expect((await owner("POST", `/api/tasks/${taskId}/transition`, { to: "ready" })).statusCode).toBe(200);
    t = (await owner("GET", `/api/tasks/${taskId}`)).json().task;
    expect(t.status).toBe("ready");
    expect(t.status_note).toBe("");
  });

  it("the run stops cleanly when the budget is used up", async () => {
    const staff = await setupResearchDepartment(ctx.ownerDb);
    const taskId = (await owner("POST", "/api/tasks", { title: "Too expensive", departmentId: staff.departmentId })).json().id;
    await owner("POST", `/api/tasks/${taskId}/transition`, { to: "ready" });
    await owner("POST", `/api/tasks/${taskId}/assign`, { assignees: [staff.agents.researcher.id] });
    await ctx.ownerDb.query("UPDATE budgets SET spent_actual = 15 WHERE scope_type = 'provider'");
    await expect(runResearch(townClient(api, staff.agents.researcher.token), taskId)).rejects.toMatchObject({ code: "budget_exhausted" });
    await ctx.ownerDb.query("UPDATE budgets SET spent_actual = 0 WHERE scope_type = 'provider'");
  });

  it("a report the auditor never accepts stops after a few rounds and waits for the owner, instead of looping", async () => {
    const staff = await setupResearchDepartment(ctx.ownerDb);
    const taskId = (await owner("POST", "/api/tasks", { title: "A brief the auditor will never accept", departmentId: staff.departmentId })).json().id;
    await owner("POST", `/api/tasks/${taskId}/transition`, { to: "ready" });
    await owner("POST", `/api/tasks/${taskId}/assign`, { assignees: [staff.agents.researcher.id] });
    reviewVerdict = "changes_requested";
    const researcher = townClient(api, staff.agents.researcher.token);
    const auditor = townClient(api, staff.agents.auditor.token);
    // What auto-start does: pass after pass until nothing is left to do.
    let passes = 0;
    for (; passes < 20; passes++) {
      const r = await workPass(researcher, auditor, () => {}, { only: taskId });
      if (!r.did) break;
    }
    reviewVerdict = "accepted";
    expect(passes).toBeLessThanOrEqual(MAX_REVIEW_ROUNDS + 1);
    const detail = (await owner("GET", `/api/tasks/${taskId}`)).json();
    expect(detail.task.status).toBe("blocked");
    expect(detail.task.status_note).toMatch(/sent the report back 3 times/);
    expect(detail.report.version).toBe(MAX_REVIEW_ROUNDS);
    // 1 plan + 1 pick + 3 writes + 3 reviews, and one round of searching only.
    expect(detail.cost.modelCalls).toBe(8);
    const searches = await ctx.ownerDb.query("SELECT count(*)::int AS n FROM audit_events WHERE target_id = $1 AND action = 'gateway.web.search'", [taskId]);
    expect(searches.rows[0].n).toBe(2);

    // A redo the owner asks for is not stopped by the cap: it revises once more and goes to review.
    await ctx.ownerDb.query("UPDATE tasks SET status = 'in_progress', reviewer_outcome = $2 WHERE id = $1", [taskId, JSON.stringify({ verdict: "changes_requested", notes: "From the owner: shorter, please." })]);
    await runResearch(researcher, taskId);
    const after = (await owner("GET", `/api/tasks/${taskId}`)).json();
    expect(after.task.status).toBe("review");
    expect(after.report.version).toBe(MAX_REVIEW_ROUNDS + 1);
  });

  it("every task has its own call allowance; past it the task is parked and the owner can give it a fresh one", async () => {
    const staff = await setupResearchDepartment(ctx.ownerDb);
    const taskId = (await owner("POST", "/api/tasks", { title: "A task that has already made many calls", departmentId: staff.departmentId })).json().id;
    await owner("POST", `/api/tasks/${taskId}/transition`, { to: "ready" });
    await owner("POST", `/api/tasks/${taskId}/assign`, { assignees: [staff.agents.researcher.id] });
    const researcher = townClient(api, staff.agents.researcher.token);
    // Use up the allowance with searches (TASK_MAX_CALLS defaults to 40).
    for (let i = 0; i < ctx.config.TASK_MAX_CALLS; i++) await researcher.search(taskId, `query ${i}`);
    await expect(researcher.search(taskId, "one more")).rejects.toMatchObject({ status: 409, code: "task_limit_reached" });
    const refused = await ctx.ownerDb.query("SELECT args_summary FROM audit_events WHERE target_id = $1 AND outcome = 'refused' ORDER BY seq_no DESC LIMIT 1", [taskId]);
    expect(refused.rows[0].args_summary.reason).toBe("task_limit_reached");

    const r = await workPass(researcher, townClient(api, staff.agents.auditor.token), () => {}, { only: taskId });
    expect(r.halted).toBeNull(); // only this task stops, not the whole Town
    let t = (await owner("GET", `/api/tasks/${taskId}`)).json().task;
    expect(t.status).toBe("blocked");
    expect(t.status_note).toMatch(/allowance/);

    // The owner sends it back: a fresh allowance, and the work runs to review.
    await owner("POST", `/api/tasks/${taskId}/transition`, { to: "ready" });
    await owner("POST", `/api/tasks/${taskId}/assign`, { assignees: [staff.agents.researcher.id] });
    await runResearch(researcher, taskId);
    t = (await owner("GET", `/api/tasks/${taskId}`)).json().task;
    expect(t.status).toBe("review");
  });

  it("spend counts too: a task past TASK_MAX_USD is refused", async () => {
    const staff = await setupResearchDepartment(ctx.ownerDb);
    const taskId = (await owner("POST", "/api/tasks", { title: "A task that has spent its share", departmentId: staff.departmentId })).json().id;
    await owner("POST", `/api/tasks/${taskId}/transition`, { to: "ready" });
    await owner("POST", `/api/tasks/${taskId}/assign`, { assignees: [staff.agents.researcher.id] });
    await ctx.ownerDb.query("INSERT INTO cost_entries (kind, task_id, provider, amount, currency, source) VALUES ('actual', $1, 'anthropic', $2, 'USD', 'test')", [taskId, ctx.config.TASK_MAX_USD]);
    await expect(runResearch(townClient(api, staff.agents.researcher.token), taskId)).rejects.toMatchObject({ code: "task_limit_reached" });
  });

  it("a task that keeps failing on model hiccups is parked after a few tries, not retried forever", async () => {
    const staff = await setupResearchDepartment(ctx.ownerDb);
    const taskId = (await owner("POST", "/api/tasks", { title: "The model is down", departmentId: staff.departmentId })).json().id;
    await owner("POST", `/api/tasks/${taskId}/transition`, { to: "ready" });
    await owner("POST", `/api/tasks/${taskId}/assign`, { assignees: [staff.agents.researcher.id] });
    const retries = new Map<string, number>();
    const researcher = townClient(api, staff.agents.researcher.token);
    const auditor = townClient(api, staff.agents.auditor.token);
    modelDown = true;
    try {
      for (let i = 1; i < MAX_RETRIES; i++) {
        await workPass(researcher, auditor, () => {}, { only: taskId, retries });
        expect((await owner("GET", `/api/tasks/${taskId}`)).json().task.status).toBe("in_progress");
      }
      await workPass(researcher, auditor, () => {}, { only: taskId, retries });
    } finally {
      modelDown = false;
    }
    const t = (await owner("GET", `/api/tasks/${taskId}`)).json().task;
    expect(t.status).toBe("blocked");
    expect(t.status_note).toMatch(/failed 3 times in a row/);
  });
});

