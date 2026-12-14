import { rmSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ModelClient, ModelRequest } from "../src/gateway/model.js";
import { GatewayError, htmlToText, isPrivateAddress, safeFetch, type SearchClient } from "../src/gateway/web.js";
import { costUsd } from "../src/pricing.js";
import { lastAudit, login, setup, type TestCtx } from "./helpers.js";

const seen: ModelRequest[] = [];
const model: ModelClient = {
  enabled: true,
  model: "claude-opus-5-5",
  complete: async (r) => {
    seen.push(r);
    return { id: "msg_test", model: "claude-opus-5-5", text: "ok", stopReason: "end_turn", usage: { input_tokens: 10_000, output_tokens: 2_000 } };
  },
};
const search: SearchClient = { enabled: true, search: async (q) => [{ title: `About ${q}`, url: "https://example.org/a", snippet: "…" }] };
const fetchPage: typeof safeFetch = async (url) => ({ url, finalUrl: url, title: "Example", text: "Example page text about the EU AI Act.", truncated: false });

let ctx: TestCtx;
let cookie: string;
let dept: string;
const owner = (method: "GET" | "POST", url: string, payload?: Record<string, unknown>) => ctx.app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });

beforeAll(async () => {
  ctx = await setup(`/tmp/rowjow-test-stop-gw-${process.pid}`, { model, search, fetchPage });
  cookie = await login(ctx.app);
  dept = (await owner("GET", "/api/departments")).json().find((d: { name: string }) => d.name === "Research and Strategy").id;
});
afterAll(async () => {
  rmSync(ctx.config.STOP_FILE, { force: true });
  await ctx.close();
});

async function agent(role: string, grants: Array<Record<string, unknown>>) {
  const id = (await owner("POST", "/api/agents", { displayName: `GW ${role}`, departmentId: dept, role })).json().id as string;
  await owner("POST", `/api/agents/${id}/status`, { status: "active" });
  for (const g of grants) { const gr = await owner("POST", `/api/agents/${id}/grants`, g); expect(gr.statusCode, `${JSON.stringify(g)} ${gr.body}`).toBe(201); }
  return { id, token: (await owner("POST", `/api/agents/${id}/tokens`)).json().token as string };
}
const researcherGrants = () => [
  { capability: "model.invoke", scopeType: "provider", scopeId: "anthropic" },
  { capability: "web.search" }, { capability: "web.fetch" },
  { capability: "task.update", scopeType: "department", scopeId: dept },
  { capability: "doc.draft", scopeType: "department", scopeId: dept },
];
async function taskFor(assignee: string) {
  const id = (await owner("POST", "/api/tasks", { title: "Brief: EU AI Act for small firms", departmentId: dept })).json().id as string;
  await owner("POST", `/api/tasks/${id}/transition`, { to: "ready" });
  await owner("POST", `/api/tasks/${id}/assign`, { assignees: [assignee] });
  return id;
}
const call = (token: string, url: string, payload: Record<string, unknown>) =>
  ctx.app.inject({ method: "POST", url, headers: { authorization: `Bearer ${token}` }, payload });

describe("tool gateway: model calls", () => {
  it("calls the model for an agent on the task and books the real cost", async () => {
    const r = await agent("specialist", researcherGrants());
    const taskId = await taskFor(r.id);
    const res = await call(r.token, "/agent/model", { taskId, purpose: "plan", system: "You plan research.", messages: [{ role: "user", content: "Plan it." }], maxTokens: 2000 });
    expect(res.statusCode, res.body).toBe(200);
    const expected = costUsd("claude-opus-5-5", { input_tokens: 10_000, output_tokens: 2_000 });
    expect(res.json()).toMatchObject({ text: "ok", costUsd: expected });
    const b = await ctx.ownerDb.query("SELECT spent_actual, committed FROM budgets WHERE scope_type = 'provider' AND scope_id = 'anthropic'");
    expect(Number(b.rows[0].spent_actual)).toBeCloseTo(expected, 4);
    expect(Number(b.rows[0].committed)).toBe(0);
    const c = await ctx.ownerDb.query("SELECT kind, source, tokens_out FROM cost_entries WHERE task_id = $1", [taskId]);
    expect(c.rows[0]).toMatchObject({ kind: "actual", source: "anthropic usage, message msg_test", tokens_out: 2000 });
    expect(await lastAudit(ctx.ownerDb)).toMatchObject({ action: "gateway.model.invoke", outcome: "succeeded" });
  });

  it("refuses an agent that is not on the task, without calling the model", async () => {
    const a = await agent("specialist", researcherGrants());
    const b = await agent("specialist", researcherGrants());
    const taskId = await taskFor(a.id);
    const n = seen.length;
    const res = await call(b.token, "/agent/model", { taskId, purpose: "x", system: "s", messages: [{ role: "user", content: "hi" }] });
    expect(res.statusCode).toBe(404);
    expect(seen.length).toBe(n);
  });

  it("stops at the USD 15 monthly cap: the worst case must fit before the call", async () => {
    const r = await agent("specialist", researcherGrants());
    const taskId = await taskFor(r.id);
    await ctx.ownerDb.query("UPDATE budgets SET spent_actual = 14.95 WHERE scope_type = 'provider' AND scope_id = 'anthropic'");
    const n = seen.length;
    const res = await call(r.token, "/agent/model", { taskId, purpose: "write", system: "s", messages: [{ role: "user", content: "hi" }], maxTokens: 16000 });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: "budget_exhausted" });
    expect(seen.length).toBe(n);
    expect(await lastAudit(ctx.ownerDb)).toMatchObject({ action: "gateway.model.invoke", outcome: "refused" });
  });

  it("rolls the monthly budget over at the start of a new month", async () => {
    const r = await agent("specialist", researcherGrants());
    const taskId = await taskFor(r.id);
    await ctx.ownerDb.query("UPDATE budgets SET spent_actual = 15, period_start = date_trunc('month', now() - interval '1 month')::date WHERE scope_type = 'provider'");
    const res = await call(r.token, "/agent/model", { taskId, purpose: "plan", system: "s", messages: [{ role: "user", content: "hi" }], maxTokens: 1000 });
    expect(res.statusCode, res.body).toBe(200);
    const b = await ctx.ownerDb.query("SELECT spent_actual FROM budgets WHERE scope_type = 'provider'");
    expect(Number(b.rows[0].spent_actual)).toBeLessThan(1);
  });

  it("an emergency stop refuses model calls", async () => {
    const r = await agent("specialist", researcherGrants());
    const taskId = await taskFor(r.id);
    await owner("POST", "/api/system/stop", { reason: "gateway test" });
    const res = await call(r.token, "/agent/model", { taskId, purpose: "x", system: "s", messages: [{ role: "user", content: "hi" }] });
    expect(res.json()).toEqual({ error: "emergency_stop" });
    await owner("POST", "/api/system/stop/clear", { reason: "test done" });
  });
});

describe("tool gateway: web and reports", () => {
  it("searches, fetches into the task's sources, and checks the report's citations", async () => {
    const r = await agent("specialist", researcherGrants());
    const taskId = await taskFor(r.id);
    expect((await call(r.token, "/agent/web/search", { taskId, query: "EU AI Act SMEs" })).json().results).toHaveLength(1);
    const f = await call(r.token, "/agent/web/fetch", { taskId, url: "https://example.org/a" });
    expect(f.statusCode, f.body).toBe(200);
    expect(f.json().untrustedText).toContain("EU AI Act");

    const good = "# Brief\n\nThe EU AI Act sets duties that scale with risk, and small firms get lighter paperwork in several places [1].\n\n## Sources\n\n[1] Example - https://example.org/a\n";
    const rep = await call(r.token, `/agent/tasks/${taskId}/report`, { bodyMd: good });
    expect(rep.statusCode, rep.body).toBe(201);
    expect(rep.json().checks.ok).toBe(true);

    const bad = "# Brief\n\nA claim that cites a page nobody fetched, which the checker must catch every time [1].\n\n## Sources\n\n[1] Made up - https://not-fetched.example/x\n";
    const rep2 = await call(r.token, `/agent/tasks/${taskId}/report`, { bodyMd: bad });
    expect(rep2.json()).toMatchObject({ version: 2, checks: { ok: false } });

    const detail = (await owner("GET", `/api/tasks/${taskId}`)).json();
    expect(detail.report.version).toBe(2);
    expect(detail.sources).toHaveLength(1);
  });

  it("an agent without web.fetch is refused", async () => {
    const r = await agent("specialist", [{ capability: "task.update", scopeType: "department", scopeId: dept }]);
    const taskId = await taskFor(r.id);
    const res = await call(r.token, "/agent/web/fetch", { taskId, url: "https://example.org/a" });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual({ error: "not_granted" });
  });

  it("reports this month's costs to the owner", async () => {
    const c = (await owner("GET", "/api/costs")).json();
    expect(c.budgets.find((b: { scope_id: string }) => b.scope_id === "anthropic")).toMatchObject({ currency: "USD", limit_amount: "15.0000" });
    expect(c.topTasks.length).toBeGreaterThan(0);
  });
});

describe("safe fetch", () => {
  it("knows private and reserved addresses", () => {
    for (const ip of ["127.0.0.1", "10.1.2.3", "172.20.0.1", "192.168.1.10", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "fd00::1", "fe80::1", "::ffff:127.0.0.1"]) {
      expect(isPrivateAddress(ip), ip).toBe(true);
    }
    for (const ip of ["93.184.216.34", "1.1.1.1", "2606:4700::1111"]) expect(isPrivateAddress(ip), ip).toBe(false);
  });

  it("refuses local hosts, private DNS answers, odd ports and redirects into the private network", async () => {
    const publicDns = async () => ["93.184.216.34"];
    await expect(safeFetch("http://localhost/x", { resolve: publicDns })).rejects.toMatchObject({ code: "private_address" });
    await expect(safeFetch("http://169.254.169.254/latest", { resolve: publicDns })).rejects.toMatchObject({ code: "private_address" });
    await expect(safeFetch("https://evil.example/", { resolve: async () => ["10.0.0.5"] })).rejects.toMatchObject({ code: "private_address" });
    await expect(safeFetch("https://example.org:8443/", { resolve: publicDns })).rejects.toMatchObject({ code: "bad_url" });
    await expect(safeFetch("file:///etc/passwd", { resolve: publicDns })).rejects.toBeInstanceOf(GatewayError);
    const redirecting = (async () => new Response(null, { status: 302, headers: { location: "http://127.0.0.1:80/admin" } })) as unknown as typeof fetch;
    await expect(safeFetch("https://example.org/", { resolve: publicDns, fetchImpl: redirecting })).rejects.toMatchObject({ code: "private_address" });
  });

  it("turns HTML into readable text without scripts", async () => {
    const page = (async () => new Response("<html><head><title>T &amp; C</title><script>steal()</script></head><body><nav>menu</nav><p>Hello <b>world</b></p><p>Two</p></body></html>", { headers: { "content-type": "text/html" } })) as unknown as typeof fetch;
    const r = await safeFetch("https://example.org/", { resolve: async () => ["93.184.216.34"], fetchImpl: page });
    expect(r.title).toBe("T & C");
    expect(r.text).toBe("Hello world\nTwo");
    expect(htmlToText("<style>x{}</style>a")).toBe("a");
  });
});
