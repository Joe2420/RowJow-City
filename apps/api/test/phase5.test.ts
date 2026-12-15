import type { AddressInfo } from "node:net";
import { rmSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ModelClient } from "../src/gateway/model.js";
import type { SearchClient, safeFetch } from "../src/gateway/web.js";
import { setupResearchDepartment } from "../src/setup-research.js";
import { runResearch } from "../../worker/src/research.js";
import { runReview } from "../../worker/src/review.js";
import { townClient } from "../../worker/src/town.js";
import { workPass } from "../../worker/src/work.js";
import { login, setup, type TestCtx } from "./helpers.js";

/**
 * Phase 5 acceptance, end to end with a scripted model: a research task runs
 * through assign, work, review, approve and store, and its costs are recorded.
 */
let reviewVerdict: "accepted" | "changes_requested" = "accepted";
const model: ModelClient = {
  enabled: true,
  model: "claude-opus-5-5",
  complete: async (r) => {
    const user = r.messages[0]!.content;
    let text: string;
    if (r.system.includes("Plan how to answer")) text = JSON.stringify({ questions: ["What applies?", "What does it cost?"], queries: user.includes("NOTHING") ? ["NOTHING"] : ["eu ai act sme", "ai act obligations small business"] });
    else if (r.system.includes("choose which search results")) text = JSON.stringify({ read: [1, 2, 3] });
    else if (r.system.includes("write research reports")) {
      const urls = [...user.matchAll(/<source n="(\d+)" url="([^"]+)">/g)].map((m) => ({ n: m[1], url: m[2] }));
      text = `# EU AI Act for small firms\n\nMost small firms using AI face light duties, mainly transparency, unless their system is high risk [1].\n\n## What applies\n\nObligations scale with the risk of the use case, and most office uses are minimal risk with no new duties [1]. Providers of high-risk systems carry the heavier load, including documentation and conformity checks [2].\n\n## Costs\n\nThe sources give no reliable figure for compliance costs for a firm this size, so none is given here [2].\n\n## Sources\n\n${urls.map((u) => `[${u.n}] Source ${u.n} - ${u.url}`).filter((_, i) => i < 2).join("\n")}\n`;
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
    expect(detail.cost.modelCalls).toBeGreaterThanOrEqual(8); // 2 x (plan, pick, write) + 2 reviews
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
});
