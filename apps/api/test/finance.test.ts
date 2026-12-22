import type { AddressInfo } from "node:net";
import { rmSync, writeFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ModelClient } from "../src/gateway/model.js";
import { setupResearchDepartment } from "../src/setup-research.js";
import { townClient } from "../../worker/src/town.js";
import { workPass } from "../../worker/src/work.js";
import { login, setup, type TestCtx } from "./helpers.js";

/** Phase 7, Finance and Operations: a read-only Finance Analyst reporting on the Town's money. */

let analystSaw = "";
let auditorSaw = "";
const model: ModelClient = {
  enabled: true,
  model: "claude-opus-5-5",
  complete: async (r) => {
    let text: string;
    if (r.system.includes("You are the Finance Analyst")) {
      analystSaw = r.messages[0]!.content;
      text = "# Finance, this month\n\nResearch earned its first internal credit. Model spend is on pace. Demo trades are paper, not income.";
    } else if (r.system.includes("finance report written by the Finance Analyst")) {
      auditorSaw = r.messages[0]!.content;
      text = JSON.stringify({ verdict: "accepted", notes: "Numbers match the figures.", issues: [] });
    } else throw new Error(`unexpected prompt: ${r.system.slice(0, 50)}`);
    return { id: `msg_${Math.random().toString(36).slice(2)}`, model: "claude-opus-5-5", text, stopReason: "end_turn", usage: { input_tokens: 2000, output_tokens: 300 } };
  },
};

let ctx: TestCtx;
let cookie: string;
let api: string;
let staff: Awaited<ReturnType<typeof setupResearchDepartment>>;

beforeAll(async () => {
  ctx = await setup(`/tmp/rowjow-test-stop-finance-${process.pid}`, { model });
  cookie = await login(ctx.app);
  await ctx.app.listen({ port: 0, host: "127.0.0.1" });
  api = `http://127.0.0.1:${(ctx.app.server.address() as AddressInfo).port}`;
  staff = await setupResearchDepartment(ctx.ownerDb);
});
afterAll(async () => {
  rmSync(ctx.config.STOP_FILE, { force: true });
  await ctx.close();
});

const owner = (method: "GET" | "POST", url: string, payload?: Record<string, unknown>) =>
  ctx.app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });
const analyst = () => townClient(api, staff.agents.analyst.token);
const auditor = () => townClient(api, staff.agents.auditor.token);
const researcher = () => townClient(api, staff.agents.researcher.token);
const status = async (p: Promise<unknown>) => p.then(() => 200, (e: { status: number }) => e.status);

describe("Phase 7: Finance and Operations", () => {
  it("staffs Finance and Operations with a read-only Finance Lead and Finance Analyst", async () => {
    const a = await ctx.ownerDb.query("SELECT display_name, role FROM agents WHERE department_id = $1 ORDER BY display_name", [staff.financeId]);
    expect(a.rows).toEqual([{ display_name: "Finance Analyst", role: "specialist" }, { display_name: "Finance Lead", role: "department_head" }]);
    const g = await ctx.ownerDb.query("SELECT capability FROM permission_grants WHERE agent_id = $1 AND revoked_at IS NULL ORDER BY capability", [staff.agents.analyst.id]);
    expect(g.rows.map((x) => x.capability)).toEqual(["cost.read", "doc.draft", "model.invoke", "task.update"]);
    // Nobody may spend, move money or trade.
    const risky = await ctx.ownerDb.query("SELECT 1 FROM permission_grants WHERE capability IN ('spend.commit', 'budget.increase', 'funds.transfer', 'trade.place')");
    expect(risky.rowCount).toBe(0);
  });

  it("writes a monthly report from the Town's own figures, reviewed by the Auditor", async () => {
    // Money the owner recorded: an actual revenue and a forecast, kept apart.
    expect((await owner("POST", "/api/money/entries", { departmentId: staff.departmentId, kind: "revenue", status: "actual", amount: 12.5, source: "test payout", externalRef: "t-1" })).statusCode).toBe(201);
    expect((await owner("POST", "/api/money/entries", { departmentId: staff.departmentId, kind: "revenue", status: "forecast", amount: 40 })).statusCode).toBe(201);

    const r = await owner("POST", "/api/finance/report");
    expect(r.statusCode).toBe(201);
    expect(r.json().assigned).toBe(true);
    const id = r.json().taskId as string;
    const pass = await workPass(researcher(), auditor(), () => {}, { analyst: analyst() });
    expect(pass.halted).toBeNull();

    expect(analystSaw).toContain('"name": "Research and Strategy"');
    expect(analystSaw).toContain('"revenue": 12.5');
    expect(analystSaw).toContain('"forecastRevenue": 40');
    expect(analystSaw).toContain("Never income");

    const d = (await owner("GET", `/api/tasks/${id}`)).json();
    expect(d.task.status).toBe("approved");
    expect(d.report.checks).toMatchObject({ kind: "finance", ok: true });
    expect(d.report.body_md).toMatch(/^# Finance, this month/);
    expect(d.report.body_md).toMatch(/## Figures from the Town's records/);
    expect(d.report.body_md).toMatch(/Research and Strategy: revenue EUR 12\.50/);
    expect(d.report.body_md).toMatch(/Forecast revenue EUR 40\.00/);
    expect(d.report.body_md).toMatch(/Model spend: USD \d+\.\d\d over \d+ calls/);
    expect(d.report.body_md).toMatch(/Paper only, never income/);
    expect(auditorSaw).toContain("Research earned its first internal credit");
    // Writing the report was itself a paid call, yet the analyst, the report and the Auditor all see the same figures.
    const calls = (s: string) => ["spentUsd", "projectedUsd"].map((k) => new RegExp(`"${k}": ([\\d.]+)`).exec(s)![1]);
    expect(calls(auditorSaw)).toEqual(calls(analystSaw));
    expect(d.report.body_md).toContain(`Model spend: USD ${Number(calls(analystSaw)[0]).toFixed(2)} over`);
    expect(d.report.checks.figures.model.calls).toBe(0); // the report's own call came after the snapshot
    const acts = (await ctx.ownerDb.query("SELECT action FROM audit_events WHERE target_id = $1 ORDER BY seq_no", [id])).rows.map((x) => x.action);
    expect(acts).toEqual(expect.arrayContaining(["finance.read", "report.submit"]));
  });

  it("is read only and limited to finance tasks", async () => {
    // Agents cannot reach the owner's ledger routes, so they can never book money.
    for (const url of ["/api/money/pnl", "/api/money/entries"]) {
      const res = await ctx.app.inject({ method: "GET", url, headers: { authorization: `Bearer ${staff.agents.analyst.token}` } });
      expect([401, 403]).toContain(res.statusCode);
    }
    const post = await ctx.app.inject({ method: "POST", url: "/api/money/entries", headers: { authorization: `Bearer ${staff.agents.analyst.token}` }, payload: { departmentId: null, kind: "revenue", status: "actual", amount: 1, source: "x" } });
    expect([401, 403]).toContain(post.statusCode);
    // Another department's task gives no figures, even to its own worker.
    const other = (await owner("POST", "/api/tasks", { title: "Research something", departmentId: staff.departmentId })).json().id as string;
    await owner("POST", `/api/tasks/${other}/transition`, { to: "ready" });
    await owner("POST", `/api/tasks/${other}/assign`, { assignees: [staff.agents.researcher.id] });
    expect(await status(researcher().financeBrief(other))).toBe(403);
    // Someone else's finance task: nothing.
    const fin = (await owner("POST", "/api/finance/report")).json().taskId as string;
    expect(await status(researcher().financeBrief(fin))).toBe(404);
  });

  it("stops with the emergency stop", async () => {
    const fin = (await owner("POST", "/api/finance/report")).json().taskId as string;
    await ctx.ownerDb.query("UPDATE tasks SET status = 'in_progress' WHERE id = $1", [fin]);
    writeFileSync(ctx.config.STOP_FILE, "stop");
    expect(await status(analyst().financeBrief(fin))).toBe(409);
    rmSync(ctx.config.STOP_FILE, { force: true });
    expect(await status(analyst().financeBrief(fin))).toBe(200);
  });
});
