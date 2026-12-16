import type { AddressInfo } from "node:net";
import { rmSync, writeFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ModelClient } from "../src/gateway/model.js";
import type { SearchClient, safeFetch } from "../src/gateway/web.js";
import { setupResearchDepartment } from "../src/setup-research.js";
import { townClient } from "../../worker/src/town.js";
import { workPass } from "../../worker/src/work.js";
import { login, setup, type TestCtx } from "./helpers.js";

/**
 * Phase 6 acceptance (build plan): "A Townhall run produces traceable
 * decisions and recorded dissent." End to end with a scripted model: an
 * approved report is tabled, the Chief of Staff routes it to departments, the
 * Auditor dissents on one proposal, the owner decides, and the approved
 * proposal becomes a task that the department's agent picks up.
 */
const model: ModelClient = {
  enabled: true,
  model: "claude-opus-5-5",
  complete: async (r) => {
    const user = r.messages[0]!.content;
    const dept = (name: string) => Number(new RegExp(`D(\\d+)\\. ${name}`).exec(user)![1]);
    let text: string;
    if (r.system.includes("You are the Chief of Staff")) {
      const item = Number(/<item n="(\d+)" kind="Approved report">/.exec(user)![1]);
      text = JSON.stringify({
        summary: "One report came in. I propose a follow-up study and a paid data feed.",
        proposals: [
          { item, department: dept("Research and Strategy"), kind: "implement", title: "Compare the two cheapest backtesting tools", purpose: "Check which tool fits our indicators.", gates: [], measure: "finished" },
          { item, department: dept("Trading Lab"), kind: "decide", title: "Buy a paid market data feed", purpose: "Better data for backtests.", gates: [] },
        ],
      });
    } else if (r.system.includes("reviewing the Chief of Staff's proposals")) {
      text = JSON.stringify({ notes: "The study is sound. The data feed costs money and lacks the spending gate.", positions: [{ proposal: 1, stance: "agree", reason: "" }, { proposal: 2, stance: "dissent", reason: "Spending money needs gate G1, and the report gives no price." }] });
    } else if (r.system.includes("Plan how to answer")) text = JSON.stringify({ questions: ["Which tools?"], queries: ["backtesting tools"] });
    else if (r.system.includes("choose which search results")) text = JSON.stringify({ read: [1, 2] });
    else if (r.system.includes("write research reports")) {
      const urls = [...user.matchAll(/<source n="(\d+)" url="([^"]+)">/g)].map((m) => ({ n: m[1], url: m[2] }));
      text = `# Backtesting tools\n\nTwo free tools cover most needs for crypto indicators [1]. Both run locally and import exchange data [2].\n\n## Tools\n\nThe first tool is open source and scriptable in Python, with good documentation [1]. The second is a hosted notebook with a free tier [2].\n\n## Sources\n\n${urls.map((u) => `[${u.n}] Source ${u.n} - ${u.url}`).join("\n")}\n`;
    } else if (r.system.includes("Audit & Review office")) text = JSON.stringify({ verdict: "accepted", notes: "Claims match the sources.", issues: [] });
    else throw new Error(`unexpected prompt: ${r.system.slice(0, 40)}`);
    return { id: `msg_${Math.random().toString(36).slice(2)}`, model: "claude-opus-5-5", text, stopReason: "end_turn", usage: { input_tokens: 4000, output_tokens: 600 } };
  },
};
const search: SearchClient = { enabled: true, search: async (q) => [1, 2].map((i) => ({ title: `${q} ${i}`, url: `https://tools${i}.example/`, snippet: "" })) };
const fetchPage: typeof safeFetch = async (url) => ({ url, finalUrl: url, title: `Page ${url}`, text: `About ${url}. `.repeat(40), truncated: false });

let ctx: TestCtx;
let cookie: string;
let api: string;
let staff: Awaited<ReturnType<typeof setupResearchDepartment>>;

beforeAll(async () => {
  ctx = await setup(`/tmp/rowjow-test-stop-p6-${process.pid}`, { model, search, fetchPage });
  cookie = await login(ctx.app);
  await ctx.app.listen({ port: 0, host: "127.0.0.1" });
  api = `http://127.0.0.1:${(ctx.app.server.address() as AddressInfo).port}`;
  staff = await setupResearchDepartment(ctx.ownerDb);
});
afterAll(async () => {
  rmSync(ctx.config.STOP_FILE, { force: true });
  await ctx.close();
});
const owner = (method: "GET" | "POST", url: string, payload?: Record<string, unknown>) => ctx.app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });
const team = () => ({
  researcher: townClient(api, staff.agents.researcher.token),
  auditor: townClient(api, staff.agents.auditor.token),
  chief: townClient(api, staff.agents.chief.token),
});
const pass = () => {
  const t = team();
  return workPass(t.researcher, t.auditor, () => {}, { chief: t.chief });
};

describe("Phase 6: the Townhall", () => {
  it("hires the Chief of Staff for the whole Town, outside any department", async () => {
    const a = await ctx.ownerDb.query("SELECT role, department_id FROM agents WHERE id = $1", [staff.agents.chief.id]);
    expect(a.rows[0]).toEqual({ role: "chief_of_staff", department_id: null });
    // Nobody else may be left without a department.
    await expect(ctx.ownerDb.query("UPDATE agents SET department_id = NULL WHERE id = $1", [staff.agents.researcher.id])).rejects.toThrow(/agents_department_required/);
  });

  it("runs a full meeting: agenda, proposals, dissent, decisions, follow-up task, minutes", async () => {
    // An approved report to discuss.
    const src = (await owner("POST", "/api/tasks", { title: "Best free backtesting tools for crypto indicators", departmentId: staff.departmentId })).json().id;
    await owner("POST", `/api/tasks/${src}/transition`, { to: "ready" });
    await owner("POST", `/api/tasks/${src}/assign`, { assignees: [staff.agents.researcher.id] });
    await pass(); // research, then review
    expect((await owner("GET", `/api/tasks/${src}`)).json().task.status).toBe("approved");

    // The owner calls a meeting; the agenda is built from records, not by a model.
    const called = await owner("POST", "/api/townhall", { title: "First Townhall" });
    expect(called.statusCode).toBe(201);
    const id = called.json().meeting.id as string;
    const items = called.json().items as Array<{ kind: string; title: string; source_task_id: string | null; body_md: string }>;
    // It opens with the look back (records only), then the money.
    expect(items[0]).toMatchObject({ kind: "review", title: "What worked, what didn't" });
    expect(items[0]!.body_md).toMatch(/Research and Strategy\*\*: results finished 1/);
    expect(items[1]).toMatchObject({ kind: "finance", title: "Money" });
    expect(items[1]!.body_md).toMatch(/actual/);
    expect(items.some((i) => i.kind === "department_report" && i.title === "Research and Strategy")).toBe(true);
    expect(items.find((i) => i.kind === "report")?.source_task_id).toBe(src);
    expect((await owner("POST", "/api/townhall", {})).statusCode).toBe(409); // one at a time

    // The owner cannot decide before the agents have done their part.
    const early = (await owner("GET", `/api/townhall/${id}`)).json();
    expect(early.meeting.status).toBe("preparing");

    // The Auditor cannot prepare, and the Chief of Staff cannot audit.
    const t = team();
    expect(await t.auditor.propose(id, { summary: "x", proposals: [] }).catch((e: { status: number }) => e.status)).toBe(404);

    await pass(); // Chief of Staff prepares, then the Auditor reviews, in one pass
    let v = (await owner("GET", `/api/townhall/${id}`)).json();
    expect(v.meeting.status).toBe("open");
    expect(v.meeting.chief_summary).toMatch(/One report came in/);
    expect(v.proposals).toHaveLength(2);
    const study = v.proposals.find((p: { kind: string }) => p.kind === "implement");
    const feed = v.proposals.find((p: { kind: string }) => p.kind === "decide");
    expect(study).toMatchObject({ department_name: "Research and Strategy", auditor_stance: "agree", decision: "pending", measure: "finished" });
    expect(feed).toMatchObject({ department_name: "Trading Lab", auditor_stance: "dissent" });
    expect(v.dissent).toHaveLength(1);
    expect(v.dissent[0]).toMatchObject({ proposal_id: feed.id, agent_id: staff.agents.auditor.id });
    expect(v.dissent[0].body).toMatch(/G1/);
    expect(v.cost.modelCalls).toBe(2);
    expect(v.cost.usd).toBeGreaterThan(0);

    // Dissent cannot be changed or removed.
    await expect(ctx.ownerDb.query("UPDATE townhall_dissent SET body = 'never mind'")).rejects.toThrow();
    await expect(ctx.ownerDb.query("DELETE FROM townhall_dissent")).rejects.toThrow();

    // Cannot close with undecided proposals.
    expect((await owner("POST", `/api/townhall/${id}/close`)).json().error).toBe("decide_every_proposal_first");

    // Approve the study: it becomes a task in Research, assigned to its Researcher, linked to the report.
    const ok = (await owner("POST", `/api/townhall/${id}/proposals/${study.id}/decide`, { decision: "approved" })).json();
    expect(ok.assignedTo).toBe(staff.agents.researcher.id);
    const follow = (await owner("GET", `/api/tasks/${ok.taskId}`)).json().task;
    expect(follow).toMatchObject({ status: "assigned", department_id: staff.departmentId, parent_task_id: src, title: "Compare the two cheapest backtesting tools" });
    expect(follow.purpose).toMatch(/Agreed at the Townhall/);
    expect((await owner("POST", `/api/townhall/${id}/proposals/${study.id}/decide`, { decision: "rejected" })).statusCode).toBe(409);

    // Reject the data feed, with a note.
    const no = (await owner("POST", `/api/townhall/${id}/proposals/${feed.id}/decide`, { decision: "rejected", note: "Agree with the auditor." })).json();
    expect(no.taskId).toBeNull();

    // Close: minutes record every decision and the dissent.
    const closed = (await owner("POST", `/api/townhall/${id}/close`)).json();
    expect(closed.meeting.status).toBe("closed");
    expect(closed.meeting.minutes_md).toMatch(/\*\*approved\*\* by joe: Compare the two cheapest backtesting tools/);
    expect(closed.meeting.minutes_md).toMatch(/\*\*rejected\*\* by joe: Buy a paid market data feed.*Agree with the auditor/);
    expect(closed.meeting.minutes_md).toMatch(/Dissent: Spending money needs gate G1/);

    // Traceable: every step is in the audit log, and the chain still verifies.
    const acts = (await ctx.ownerDb.query("SELECT action FROM audit_events WHERE target_id = $1 ORDER BY seq_no", [id])).rows.map((r) => r.action);
    expect(acts).toEqual(expect.arrayContaining(["townhall.call", "gateway.model.invoke", "townhall.propose", "townhall.audit", "townhall.decide", "townhall.close"]));
    expect((await ctx.ownerDb.query("SELECT * FROM audit_verify()")).rowCount).toBe(0);

    // The follow-up task is picked up like any other assigned task.
    expect((await team().researcher.myTasks()).map((x) => x.id)).toContain(ok.taskId);

    // A report is tabled once: the next meeting does not bring it back.
    const next = (await owner("POST", "/api/townhall", {})).json();
    expect(next.items.some((i: { source_task_id: string | null }) => i.source_task_id === src)).toBe(false);
    expect((await owner("POST", `/api/townhall/${next.meeting.id}/cancel`)).statusCode).toBe(200);
  });

  it("the emergency stop halts the Townhall too", async () => {
    const id = (await owner("POST", "/api/townhall", {})).json().meeting.id;
    writeFileSync(ctx.config.STOP_FILE, "stop");
    try {
      const r = await pass();
      expect(r.halted).toMatch(/emergency stop/);
      expect((await owner("GET", `/api/townhall/${id}`)).json().meeting.status).toBe("preparing");
    } finally {
      rmSync(ctx.config.STOP_FILE, { force: true });
    }
    await owner("POST", `/api/townhall/${id}/cancel`);
  });
});
