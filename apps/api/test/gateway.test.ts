import type { ModelSpan, Tracer } from "../src/gateway/trace.js";
import { rmSync } from "node:fs";
import { releaseHolds } from "../src/budgets.js";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import Anthropic from "@anthropic-ai/sdk";
import { ModelUnavailable, providerProblem, withCacheBreak, type ModelClient, type ModelRequest } from "../src/gateway/model.js";
import { GatewayError, htmlToText, isPrivateAddress, readableText, safeFetch, type SearchClient } from "../src/gateway/web.js";
import { doclingReader } from "../src/gateway/pdf.js";
import { costUsd } from "../src/pricing.js";
import { modelFor, paceRefusal, redoRoom, routeFor } from "../src/routes/gateway.js";
import { LocalDown, LocalFailed, contextFor, ollamaModel, type LocalModel } from "../src/gateway/local.js";
import { makePdf } from "./pdf-fixture.js";
import { lastAudit, login, setup, type TestCtx } from "./helpers.js";

const seen: ModelRequest[] = [];
/** When set, calls on this model are declined (and billed), like a safety decline. */
let declineOn: string | null = null;
/** When set, the provider answers every call with this error. */
let providerError: Error | null = null;
const model: ModelClient = {
  enabled: true,
  model: "claude-opus-5-5",
  complete: async (r) => {
    seen.push(r);
    if (providerError) throw providerError;
    const m = r.model || "claude-opus-5-5";
    if (declineOn === m) throw new ModelUnavailable("The model declined (cyber).", { model: m, usage: { input_tokens: 1_000, output_tokens: 10 } }, true);
    return { id: "msg_test", model: m, text: "ok", stopReason: "end_turn", usage: { input_tokens: 10_000, output_tokens: 2_000 } };
  },
};
const search: SearchClient = { enabled: true, search: async (q) => [{ title: `About ${q}`, url: "https://example.org/a", snippet: "…" }] };
const fetchPage: typeof safeFetch = async (url) => ({ url, finalUrl: url, title: "Example", text: "Example page text about the EU AI Act.", truncated: false });

/** A stand-in for Ollama on the owner's PC: off unless a test turns it on. */
const localSeen: ModelRequest[] = [];
const localState: { on: boolean; busy: boolean; fail: Error | null } = { on: false, busy: false, fail: null };
const local: LocalModel = {
  get enabled() { return localState.on; },
  model: "ollama/qwen3:8b",
  busy: async () => localState.busy,
  complete: async (r) => {
    localSeen.push(r);
    if (localState.fail) throw localState.fail;
    return { id: "local-1", model: "ollama/qwen3:8b", text: "local answer", stopReason: "stop", usage: { input_tokens: 3_000, output_tokens: 800 } };
  },
};

// A stand-in for Langfuse: what the gateway would send.
const traced: ModelSpan[] = [];
const tracer: Tracer = { enabled: true, record: (x) => { traced.push(x); }, flush: async () => {} };

let ctx: TestCtx;
let cookie: string;
let dept: string;
/** The gateway's clock for the daily pace; null = the month's last hour, when all of the cap is the day's share (tests about other things). */
let gwNow: Date | null = null;
const monthsLastHour = () => { const n = new Date(); return new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth() + 1, 0, 23)); };
const owner = (method: "GET" | "POST", url: string, payload?: Record<string, unknown>) => ctx.app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });

beforeAll(async () => {
  ctx = await setup(`/tmp/rowjow-test-stop-gw-${process.pid}`, { model, local, search, fetchPage, tracer, clock: () => gwNow ?? monthsLastHour() });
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
    const res = await call(r.token, "/agent/model", { taskId, purpose: "write report", system: "You write research.", messages: [{ role: "user", content: "Write it." }], maxTokens: 2000 });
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

  it("agents calling at the same moment cannot slip past the cap together", async () => {
    const jobs: Array<{ token: string; taskId: string }> = [];
    for (let i = 0; i < 6; i++) {
      const r = await agent("specialist", researcherGrants());
      jobs.push({ token: r.token, taskId: await taskFor(r.id) });
    }
    // Room for one worst case (about USD 0.32), not for two. The month's last hour, so the whole cap is today's share.
    const now = new Date();
    gwNow = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0, 23));
    await ctx.ownerDb.query("UPDATE budgets SET spent_actual = 14.6, committed = 0 WHERE scope_type = 'provider' AND scope_id = 'anthropic'");
    // Project work, so the room kept for starting new work doesn't come into it: this is about the cap.
    const project = (await ctx.ownerDb.query<{ id: string }>("INSERT INTO projects (department_id, name, status, created_by) VALUES ($1, 'Cap', 'active', 'owner') RETURNING id", [dept])).rows[0]!.id;
    await ctx.ownerDb.query("UPDATE tasks SET project_id = $2 WHERE id = ANY($1)", [jobs.map((j) => j.taskId), project]);
    // Open the API's database connections first, so the calls really overlap.
    await Promise.all(jobs.map(() => ctx.db.query("SELECT pg_sleep(0.2)")));
    const all = await Promise.all(jobs.map((j) => call(j.token, "/agent/model", { taskId: j.taskId, purpose: "write", system: "s", messages: [{ role: "user", content: "hi" }], maxTokens: 16000 })));
    expect(all.map((x) => x.statusCode).sort()).toEqual([200, 409, 409, 409, 409, 409]);
    gwNow = null;
    const b = await ctx.ownerDb.query("SELECT spent_actual, committed FROM budgets WHERE scope_type = 'provider' AND scope_id = 'anthropic'");
    expect(Number(b.rows[0].spent_actual)).toBeLessThanOrEqual(15);
    expect(Number(b.rows[0].committed)).toBe(0);
  });

  it("tells an agent apart that the provider is down for everyone from a call that failed", async () => {
    const apiError = (status: number, type: string, code?: string) =>
      Anthropic.APIError.generate(status, { type: "error", error: { type, message: "x", ...(code ? { details: { error_code: code } } : {}) } }, undefined, new Headers());
    expect(providerProblem(apiError(401, "authentication_error"))?.cause).toBe("key");
    expect(providerProblem(apiError(403, "permission_error"))?.cause).toBe("key");
    expect(providerProblem(apiError(402, "billing_error"))?.cause).toBe("credit");
    expect(providerProblem(apiError(429, "rate_limit_error", "enforced_spend_limit_reached"))?.cause).toBe("credit");
    expect(providerProblem(apiError(429, "rate_limit_error"))?.cause).toBe("busy");
    expect(providerProblem(apiError(529, "overloaded_error"))?.cause).toBe("busy");
    expect(providerProblem(apiError(404, "not_found_error"))?.cause).toBe("model");
    expect(providerProblem(new Anthropic.APIConnectionError({ message: "no internet" }))?.cause).toBe("offline");
    // These may be about this one request, so the task is tried again and then parked as before.
    expect(providerProblem(apiError(400, "invalid_request_error"))).toBeNull();
    expect(providerProblem(apiError(500, "api_error"))).toBeNull();
    expect(providerProblem(new Anthropic.APIConnectionTimeoutError())).toBeNull();
    expect(providerProblem(new Error("x"))).toBeNull();
  });

  it("answers model_unavailable when the provider refuses, and doesn't count that against the task", async () => {
    const r = await agent("specialist", researcherGrants());
    const taskId = await taskFor(r.id);
    await ctx.ownerDb.query("UPDATE budgets SET spent_actual = 0, committed = 0");
    const ask = () => call(r.token, "/agent/model", { taskId, purpose: "write report", system: "s", messages: [{ role: "user", content: "hi" }], maxTokens: 1000 });
    providerError = Anthropic.APIError.generate(402, { type: "error", error: { type: "billing_error", message: "secret wording" } }, undefined, new Headers());
    try {
      const res = await ask();
      expect(res.statusCode).toBe(503);
      expect(res.json()).toMatchObject({ error: "model_unavailable", detail: expect.stringMatching(/credit/) });
      expect(await lastAudit(ctx.ownerDb)).toMatchObject({ action: "gateway.model.invoke", outcome: "failed", args_summary: { provider: "credit" } });
      for (let i = 0; i < ctx.config.TASK_MAX_CALLS; i++) await ask();
    } finally { providerError = null; }
    expect((await ask()).statusCode).toBe(200);
    expect(Number((await ctx.ownerDb.query("SELECT committed FROM budgets WHERE scope_id = 'anthropic'")).rows[0].committed)).toBe(0);
  });

  it("a project that is paused or out of money keeps its own work back, not the agent's other work", async () => {
    const r = await agent("specialist", researcherGrants());
    const [held, other] = [await taskFor(r.id), await taskFor(r.id)];
    const q = async (sql: string, args: unknown[] = []) => (await ctx.ownerDb.query(sql, args)).rows;
    await q("UPDATE budgets SET spent_actual = 0, committed = 0");
    const project = (await q("INSERT INTO projects (department_id, name, status, created_by) VALUES ($1, 'Shop', 'active', 'owner') RETURNING id", [dept]))[0].id as string;
    await q("UPDATE tasks SET project_id = $2 WHERE id = $1", [held, project]);
    const mine = async () => ((await ctx.app.inject({ method: "GET", url: "/agent/tasks", headers: { authorization: `Bearer ${r.token}` } })).json() as Array<{ id: string }>).map((t) => t.id).sort();
    expect(await mine()).toEqual([held, other].sort());

    const kill = (await q("INSERT INTO kill_switches (scope_type, scope_id, reason, set_by) VALUES ('project', $1, 'Stop rule', 'test') RETURNING id", [project]))[0].id;
    expect(await mine()).toEqual([other]);
    await q("UPDATE kill_switches SET active = false WHERE id = $1", [kill]);

    // Almost out: this call no longer fits in the project's budget, though the Town has money.
    await q("INSERT INTO budgets (scope_type, scope_id, period, currency, limit_amount, spent_actual) VALUES ('project', $1, 'monthly', 'USD', 1, 0.95)", [project]);
    const ask = (taskId: string) => call(r.token, "/agent/model", { taskId, purpose: "write report", system: "s", messages: [{ role: "user", content: "hi" }], maxTokens: 8000 });
    const no = await ask(held);
    expect([no.statusCode, no.json()]).toEqual([409, { error: "project_budget_used_up" }]);
    expect((await ask(other)).statusCode).toBe(200);
    await q("UPDATE budgets SET spent_actual = 1 WHERE scope_type = 'project'");
    expect(await mine()).toEqual([other]);
    await q("DELETE FROM budgets WHERE scope_type = 'project'");
  });

  it("gives back what was held for calls the Town was making when it stopped", async () => {
    await ctx.ownerDb.query("UPDATE budgets SET committed = 0.8, spent_actual = 3 WHERE scope_id = 'anthropic'");
    expect(await releaseHolds(ctx.db)).toBe(1);
    expect((await ctx.ownerDb.query("SELECT committed::float, spent_actual::float FROM budgets WHERE scope_id = 'anthropic'")).rows[0]).toEqual({ committed: 0, spent_actual: 3 });
    expect(await releaseHolds(ctx.db)).toBe(0);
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

  it("lets only the owner start the cap again after a top-up, and keeps the cost records", async () => {
    const r = await agent("specialist", researcherGrants());
    const taskId = await taskFor(r.id);
    const ask = () => call(r.token, "/agent/model", { taskId, purpose: "write", system: "s", messages: [{ role: "user", content: "hi" }], maxTokens: 2000 });
    const entries = async () => Number((await ctx.ownerDb.query("SELECT count(*) AS n FROM cost_entries")).rows[0].n);
    await ctx.ownerDb.query("UPDATE budgets SET spent_actual = 15, committed = 0.2 WHERE scope_type = 'provider' AND scope_id = 'anthropic'");
    expect((await ask()).json()).toEqual({ error: "budget_exhausted" });

    const byAgent = await ctx.app.inject({ method: "POST", url: "/api/costs/reset", headers: { authorization: `Bearer ${r.token}` }, payload: {} });
    expect([401, 403]).toContain(byAgent.statusCode);
    expect((await ask()).json()).toEqual({ error: "budget_exhausted" });

    const n = await entries();
    const res = await owner("POST", "/api/costs/reset", {});
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toMatchObject({ ok: true, spentBefore: 15, limit: 15 });
    expect(await lastAudit(ctx.ownerDb)).toMatchObject({ action: "budget.reset", outcome: "succeeded" });
    expect(await entries()).toBe(n);
    const b = (await owner("GET", "/api/costs")).json();
    const cap = b.budgets.find((x: { scope_id: string }) => x.scope_id === "anthropic");
    expect(Number(cap.spent_actual)).toBe(0);
    expect(Number(cap.committed)).toBeCloseTo(0.2, 4); // a running call keeps its hold
    expect(cap.reset_at).toBeTruthy();
    expect(b.modelUsdThisMonth).toBeGreaterThan(0);
    expect((await ask()).statusCode).toBe(200);
    await ctx.ownerDb.query("UPDATE budgets SET committed = 0, reset_at = NULL WHERE scope_type = 'provider' AND scope_id = 'anthropic'");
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

describe("tool gateway: the cheap model for simple steps", () => {
  it("runs a plan on the light model and a report on the main model; the agent cannot choose", async () => {
    const r = await agent("specialist", researcherGrants());
    const taskId = await taskFor(r.id);
    const plan = await call(r.token, "/agent/model", { taskId, purpose: "plan", system: "s", messages: [{ role: "user", content: "hi" }], maxTokens: 1000 });
    expect(plan.statusCode, plan.body).toBe(200);
    expect(plan.json()).toMatchObject({ model: "claude-haiku-5-5", costUsd: costUsd("claude-haiku-5-5", { input_tokens: 10_000, output_tokens: 2_000 }) });
    expect(seen.at(-1)!.model).toBe("claude-haiku-5-5");
    const write = await call(r.token, "/agent/model", { taskId, purpose: "write report", model: "claude-haiku-5-5", system: "s", messages: [{ role: "user", content: "hi" }], maxTokens: 1000 });
    expect(write.json()).toMatchObject({ model: "claude-opus-5-5" });
    expect(seen.at(-1)!.model).toBeUndefined();
    const c = await ctx.ownerDb.query("SELECT model FROM cost_entries WHERE task_id = $1 ORDER BY occurred_at", [taskId]);
    expect(c.rows.map((x) => x.model)).toEqual(["claude-haiku-5-5", "claude-opus-5-5"]);
  });

  it("caches the part of a prompt that stays the same on the next draft, only when it is big enough", () => {
    const content = `${"s".repeat(10_000)}notes`;
    const out = withCacheBreak([{ role: "user", content }], 10_000);
    expect(out[0]!.content).toEqual([
      { type: "text", text: "s".repeat(10_000), cache_control: { type: "ephemeral" } },
      { type: "text", text: "notes" },
    ]);
    expect(withCacheBreak([{ role: "user", content: "short" }], 3)).toEqual([{ role: "user", content: "short" }]);
    expect(withCacheBreak([{ role: "user", content }], undefined)[0]!.content).toBe(content);
  });

  it("runs reviews on the review model (joe's smart split); writing stays on the main model", async () => {
    expect(modelFor("audit review", { AGENT_MODEL_LIGHT: "claude-haiku-5-5", AGENT_MODEL_REVIEW: "claude-sonnet-5-5" })).toBe("claude-sonnet-5-5");
    expect(modelFor("townhall audit", { AGENT_MODEL_REVIEW: "claude-sonnet-5-5" })).toBe("claude-sonnet-5-5");
    expect(modelFor("townhall proposals", { AGENT_MODEL_REVIEW: "claude-sonnet-5-5" })).toBeUndefined();
    expect(modelFor("write code change", { AGENT_MODEL_REVIEW: "claude-sonnet-5-5" })).toBeUndefined();
    expect(modelFor("audit review", { AGENT_MODEL_REVIEW: "" })).toBeUndefined();
    const r = await agent("specialist", researcherGrants());
    const taskId = await taskFor(r.id);
    const review = await call(r.token, "/agent/model", { taskId, purpose: "audit review", system: "s", messages: [{ role: "user", content: "hi" }], maxTokens: 1000 });
    expect(review.statusCode, review.body).toBe(200);
    expect(review.json()).toMatchObject({ model: "claude-sonnet-5-5", costUsd: costUsd("claude-sonnet-5-5", { input_tokens: 10_000, output_tokens: 2_000 }) });
    expect(seen.at(-1)!.model).toBe("claude-sonnet-5-5");
  });

  it("a decline on the light model is done again on the main model, and both calls are booked", async () => {
    const r = await agent("specialist", researcherGrants());
    const taskId = await taskFor(r.id);
    declineOn = "claude-haiku-5-5";
    try {
      const res = await call(r.token, "/agent/model", { taskId, purpose: "pick sources", system: "s", messages: [{ role: "user", content: "hi" }], maxTokens: 1000 });
      expect(res.statusCode, res.body).toBe(200);
      const declined = costUsd("claude-haiku-5-5", { input_tokens: 1_000, output_tokens: 10 });
      const answered = costUsd("claude-opus-5-5", { input_tokens: 10_000, output_tokens: 2_000 });
      expect(res.json().model).toBe("claude-opus-5-5");
      expect(res.json().costUsd).toBeCloseTo(declined + answered, 6);
      const c = await ctx.ownerDb.query("SELECT model, source FROM cost_entries WHERE task_id = $1 ORDER BY model DESC", [taskId]);
      expect(c.rows).toEqual([
        { model: "claude-opus-5-5", source: "anthropic usage, message msg_test" },
        { model: "claude-haiku-5-5", source: "anthropic usage, declined call" },
      ]);
      expect((await lastAudit(ctx.ownerDb)).args_summary).toMatchObject({ model: "claude-opus-5-5", declinedOn: ["claude-haiku-5-5"] });
      // Tracing sees both calls under the task's trace, the decline marked.
      const mine = traced.filter((x) => x.taskId === taskId);
      expect(mine.map((x) => [x.model, x.declined ?? false, x.purpose])).toEqual([["claude-haiku-5-5", true, "pick sources"], ["claude-opus-5-5", false, "pick sources"]]);
      expect(mine[1]).toMatchObject({ agentId: r.id, output: "ok", usage: { input: 10_000, output: 2_000 } });
      expect(mine[1]!.costUsd).toBeCloseTo(answered, 6);
    } finally {
      declineOn = null;
    }
  });

  it("a decline on the main model is not retried", async () => {
    const r = await agent("specialist", researcherGrants());
    const taskId = await taskFor(r.id);
    declineOn = "claude-opus-5-5";
    try {
      const n = seen.length;
      const res = await call(r.token, "/agent/model", { taskId, purpose: "write report", system: "s", messages: [{ role: "user", content: "hi" }], maxTokens: 1000 });
      expect(res.statusCode).toBe(502);
      expect(seen.length).toBe(n + 1);
      const c = await ctx.ownerDb.query("SELECT source FROM cost_entries WHERE task_id = $1", [taskId]);
      expect(c.rows).toEqual([{ source: "anthropic usage, declined call" }]);
    } finally {
      declineOn = null;
    }
  });
});

describe("page reading (Readability)", () => {
  const para = (n: number) => `<p>Paragraph ${n}: the EU AI Act sets duties for providers and deployers of high-risk systems, including risk management, data governance, logging and human oversight.</p>`;
  const page = `<html><head><title>T</title></head><body>
    <nav><a href="/">Home</a><a href="/pricing">Pricing</a></nav>
    <div class="cookie-banner">We use cookies. Accept all cookies?</div>
    <aside class="sidebar"><h3>Related posts</h3><ul><li><a href="/1">Ten tips</a></li></ul></aside>
    <main><article><h1>The EU AI Act</h1>${[1, 2, 3, 4].map(para).join("")}<h2>What changes in 2026</h2>${[5, 6].map(para).join("")}</article></main>
    <div class="share">Share on X</div><footer>(c) 2026 Example</footer></body></html>`;

  it("keeps the article and its headings, and drops menus, cookie banners and sidebars", () => {
    const t = readableText(page, "https://example.org/a");
    expect(t).toContain("Paragraph 1:");
    expect(t).toContain("Paragraph 6:");
    expect(t).toContain("## What changes in 2026");
    for (const junk of ["cookies", "Related posts", "Ten tips", "Pricing", "Share on X"]) expect(t).not.toContain(junk);
    expect(htmlToText(page)).toContain("cookies"); // the old strip kept them
  });

  it("falls back to the plain strip for pages without an article", () => {
    expect(readableText("<html><body><p>Short note.</p></body></html>")).toBe("Short note.");
    expect(readableText("not html at all")).toBe("not html at all");
  });
});

describe("PDF reading", () => {
  const publicDns = async () => ["93.184.216.34"];
  const pdf = makePdf("EU AI Act guide", ["High-risk systems need logging.", "Fines reach 7 percent of turnover."]);
  const serve = (body: Uint8Array | string, type: string) => (async () => new Response(body, { status: 200, headers: { "content-type": type } })) as unknown as typeof fetch;

  it("reads a PDF with the built-in reader, page by page, with its title", async () => {
    const page = await safeFetch("https://example.org/guide.pdf", { resolve: publicDns, fetchImpl: serve(pdf, "application/pdf") });
    expect(page).toMatchObject({ title: "EU AI Act guide", reader: "pdf.js", truncated: false });
    expect(page.text).toBe("[page 1]\nHigh-risk systems need logging.\n\n[page 2]\nFines reach 7 percent of turnover.");
    // A .pdf link served as a generic download is read too.
    expect((await safeFetch("https://example.org/guide.pdf", { resolve: publicDns, fetchImpl: serve(pdf, "application/octet-stream") })).reader).toBe("pdf.js");
  });

  it("refuses files that only claim to be PDFs", async () => {
    await expect(safeFetch("https://example.org/x.pdf", { resolve: publicDns, fetchImpl: serve("<html>not a pdf</html>", "application/pdf") })).rejects.toMatchObject({ code: "unsupported_type" });
    await expect(safeFetch("https://example.org/x.zip", { resolve: publicDns, fetchImpl: serve(pdf, "application/zip") })).rejects.toMatchObject({ code: "unsupported_type" });
  });

  it("uses Docling when it runs, and falls back to the built-in reader when it fails", async () => {
    const calls: Array<{ url: string; form: FormData }> = [];
    const docling = (async (url: URL, init: { body: FormData }) => {
      calls.push({ url: String(url), form: init.body });
      return Response.json({ status: "success", document: { md_content: "## EU AI Act guide\n\n| Tier | Fine |\n| --- | --- |\n| Banned | 7% |\n\n<!-- image -->" } });
    }) as unknown as typeof fetch;
    const read = doclingReader("http://127.0.0.1:5001", { fetchImpl: docling });
    const page = await safeFetch("https://example.org/guide.pdf", { resolve: publicDns, fetchImpl: serve(pdf, "application/pdf"), readPdf: read });
    expect(page).toMatchObject({ title: "EU AI Act guide", reader: "docling" });
    expect(page.text).toContain("| Banned | 7% |");
    expect(page.text).not.toContain("<!-- image -->");
    expect(calls[0]!.url).toBe("http://127.0.0.1:5001/v1/convert/file");
    expect(calls[0]!.form.get("to_formats")).toBe("md");
    expect(calls[0]!.form.get("do_ocr")).toBe("false");
    expect((calls[0]!.form.get("files") as File).name).toBe("guide.pdf");

    const down = doclingReader("http://127.0.0.1:5001", { fetchImpl: (async () => { throw new Error("ECONNREFUSED"); }) as unknown as typeof fetch });
    const fallback = await safeFetch("https://example.org/guide.pdf", { resolve: publicDns, fetchImpl: serve(pdf, "application/pdf"), readPdf: down });
    expect(fallback.reader).toBe("pdf.js");
    expect(fallback.text).toContain("Fines reach 7 percent");
  });
});

describe("tool gateway: the day's share of the monthly budget", () => {
  const setSpent = (usd: number) => ctx.ownerDb.query("UPDATE budgets SET spent_actual = $1, committed = 0 WHERE scope_type = 'provider' AND scope_id = 'anthropic'", [usd]);
  it("finishes work under way first, starts project work next and other new work only with room, and never stops free local work", async () => {
    const now = new Date();
    gwNow = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 7)); // the 1st, 07:00 UTC: about $0.66 of $15
    localState.on = true;
    try {
      const r = await agent("specialist", researcherGrants());
      const ask = (taskId: string, purpose = "write report") => call(r.token, "/agent/model", { taskId, purpose, system: "s", messages: [{ role: "user", content: "hi" }], maxTokens: 8000 });
      const started = await taskFor(r.id);
      // Room for a whole small task: new work starts, though this call's own worst case is more than the room.
      await setSpent(0.1);
      expect((await ask(started)).statusCode).toBe(200);
      // Past the share, but the task has been paid for: it may go on to its hand-in, up to the slack.
      await setSpent(0.9);
      expect((await ask(started)).statusCode).toBe(200);
      await setSpent(1.5);
      const waits = await ask(started);
      expect(waits.statusCode, waits.body).toBe(409);
      expect(waits.json()).toEqual({ error: "daily_pace_reached" });
      expect((await lastAudit(ctx.ownerDb)).args_summary).toMatchObject({ reason: "daily_pace_reached", why: "work under way waits for the next share", spent: 1.5 });
      // Under the share but with too little room left for a whole task: new work waits, so it doesn't stop half way.
      await setSpent(0.3);
      const fresh = await taskFor(r.id);
      expect((await ask(fresh)).statusCode).toBe(409);
      expect((await lastAudit(ctx.ownerDb)).args_summary).toMatchObject({ why: "new work waits until the share has room to finish it" });
      // Work for a project joe approved starts as soon as the share allows.
      const project = (await ctx.ownerDb.query<{ id: string }>("INSERT INTO projects (department_id, name, status, created_by) VALUES ($1, 'Earn', 'active', 'owner') RETURNING id", [dept])).rows[0]!.id;
      await ctx.ownerDb.query("UPDATE tasks SET project_id = $2 WHERE id = $1", [fresh, project]);
      expect((await ask(fresh)).statusCode).toBe(200);
      // So does a Video and Media task: the channel is joe's route to earn.
      const video = (await owner("GET", "/api/departments")).json().find((d: { name: string }) => d.name === "Video and Media").id as string;
      const script = await taskFor(r.id);
      await ctx.ownerDb.query("UPDATE tasks SET department_id = $2 WHERE id = $1", [script, video]);
      await setSpent(0.3);
      expect((await ask(script)).statusCode).toBe(200);
      // Free work goes on whatever the share.
      await setSpent(5);
      expect((await ask(fresh, "plan")).json()).toMatchObject({ local: true, costUsd: 0 });
      // Later in the month the share has grown.
      gwNow = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 12, 7));
      expect((await ask(await taskFor(r.id))).statusCode).toBe(200);
    } finally {
      gwNow = null;
      localState.on = false;
      await setSpent(0);
    }
  });

  it("knows the order: under way, then project work, then other new work", () => {
    const pace = { spent: 0.6, allowedByToday: 1, cap: 15 };
    expect(paceRefusal(pace, "under way")).toBeNull();
    expect(paceRefusal(pace, "project")).toBeNull();
    expect(paceRefusal(pace, "new")).toMatch(/room/);
    expect(paceRefusal({ ...pace, spent: 1.2 }, "project")).toMatch(/next share/);
    expect(paceRefusal({ ...pace, spent: 1.8 }, "under way")).toMatch(/next share/);
    expect(paceRefusal({ ...pace, cap: null }, "new")).toBeNull();
  });
});

describe("tool gateway: redoing code within the task's own limit", () => {
  it("takes the stronger model only when a whole redo on it fits, and starts none that can't be finished", () => {
    const room = (left: number, strong: string | undefined = "claude-fable-5-2") => redoRoom(30_000, left, "claude-opus-5-5", strong);
    expect(room(2)).toEqual({ strong: true, start: true });
    expect(room(0.75)).toEqual({ strong: false, start: true }); // the limit on joe's PC
    expect(room(0.3)).toEqual({ strong: false, start: false });
    expect(room(2, "")).toEqual({ strong: false, start: true });
  });

  it("goes by what the task has left: strong, then the main model, then no new plan", async () => {
    const r = await agent("specialist", researcherGrants());
    const taskId = await taskFor(r.id);
    await ctx.ownerDb.query("UPDATE budgets SET spent_actual = 0, committed = 0");
    const ask = (purpose: string) => call(r.token, "/agent/model", { taskId, purpose, system: "s", messages: [{ role: "user", content: `${purpose} ${seen.length}` }], maxTokens: 3000 });
    const spend = (usd: number) => ctx.ownerDb.query("INSERT INTO cost_entries (kind, task_id, provider, amount, currency, source) VALUES ('actual', $1, 'anthropic', $2, 'USD', 'test')", [taskId, usd]);
    const max = ctx.config.TASK_MAX_USD;
    await ctx.ownerDb.query("INSERT INTO task_reports (task_id, version, author_id, body_md) VALUES ($1, 1, $2, 'sent back')", [taskId, r.id]);
    expect((await ask("plan code change")).statusCode).toBe(200);
    expect(seen.at(-1)!.model).toBe("claude-fable-5-2");
    await spend(max - 0.75);
    expect((await ask("write code change")).statusCode).toBe(200);
    expect(seen.at(-1)!.model).toBeUndefined();
    await spend(0.35);
    const n = seen.length;
    const res = await ask("plan code change");
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: "task_limit_reached" });
    expect(seen.length).toBe(n);
    expect((await lastAudit(ctx.ownerDb)).args_summary).toMatchObject({ reason: "task_limit_reached", short: true });
    // Code already planned is still written.
    expect((await ask("write code change")).statusCode).toBe(200);
  });
});

describe("tool gateway: the free local model for basic work", () => {
  const cfg = { AGENT_MODEL_LIGHT: "claude-haiku-5-5", AGENT_MODEL_REVIEW: "claude-sonnet-5-5", AGENT_MODEL_STRONG: "claude-fable-5-2", localEnabled: true };
  it("routes first tries of basic work locally, redos and reviews to Claude, and code redos to the stronger model", () => {
    expect(routeFor("write report", 0, cfg)).toMatchObject({ local: false, claude: undefined });
    expect(routeFor("write report", 0, { ...cfg, AGENT_LOCAL_WRITING: "on" })).toMatchObject({ local: true });
    expect(routeFor("plan", 0, cfg)).toMatchObject({ local: true, claude: "claude-haiku-5-5" });
    expect(routeFor("pick sources", 0, cfg)).toMatchObject({ local: true });
    expect(routeFor("write finance report", 0, { ...cfg, AGENT_LOCAL_WRITING: "on" })).toMatchObject({ local: true, claude: undefined });
    expect(routeFor("revise report", 1, cfg)).toMatchObject({ local: false, claude: undefined });
    expect(routeFor("plan", 0, { ...cfg, localEnabled: false })).toMatchObject({ local: false });
    expect(routeFor("audit review", 0, cfg)).toMatchObject({ local: false, claude: "claude-sonnet-5-5" });
    expect(routeFor("townhall proposals", 0, cfg)).toMatchObject({ local: false, claude: undefined });
    expect(routeFor("write code change", 0, cfg)).toMatchObject({ local: false, claude: undefined });
    expect(routeFor("write code change", 1, cfg)).toMatchObject({ local: false, claude: "claude-fable-5-2" });
    expect(routeFor("fix code change", 2, { ...cfg, AGENT_MODEL_STRONG: "" })).toMatchObject({ claude: undefined });
    expect(contextFor(30_000, 8000)).toBe(19_456);
    expect(contextFor(300_000, 8000)).toBe(32_768);
  });

  it("writes a first draft for free on the local model, even with the Claude budget used up", async () => {
    localState.on = true;
    try {
      const r = await agent("specialist", researcherGrants());
      const taskId = await taskFor(r.id);
      await ctx.ownerDb.query("UPDATE budgets SET spent_actual = limit_amount WHERE scope_type = 'provider' AND scope_id = 'anthropic'");
      const before = seen.length;
      const res = await call(r.token, "/agent/model", { taskId, purpose: "plan", system: "s", messages: [{ role: "user", content: "hi" }], maxTokens: 1000 });
      expect(res.statusCode, res.body).toBe(200);
      expect(res.json()).toMatchObject({ text: "local answer", model: "ollama/qwen3:8b", costUsd: 0 });
      expect(seen.length).toBe(before);
      const c = await ctx.ownerDb.query("SELECT provider, model, amount FROM cost_entries WHERE task_id = $1", [taskId]);
      expect(c.rows).toEqual([{ provider: "ollama", model: "ollama/qwen3:8b", amount: "0.000000" }]);
      expect((await lastAudit(ctx.ownerDb)).args_summary).toMatchObject({ purpose: "plan", local: true, costUsd: 0 });
      // Code is not basic work: it still needs Claude, and the budget says no.
      expect((await call(r.token, "/agent/model", { taskId, purpose: "write code change", system: "s", messages: [{ role: "user", content: "hi" }], maxTokens: 1000 })).statusCode).toBe(409);
    } finally {
      localState.on = false;
      await ctx.ownerDb.query("UPDATE budgets SET spent_actual = 0, committed = 0");
    }
  });

  it("waits while a video renders, falls back to Claude when the local model is down or answers badly, and redoes sent-back work on Claude", async () => {
    localState.on = true;
    try {
      const r = await agent("specialist", researcherGrants());
      const taskId = await taskFor(r.id);
      const body = { taskId, purpose: "plan", system: "s", messages: [{ role: "user", content: "hi" }], maxTokens: 1000 };
      localState.busy = true;
      const wait = await call(r.token, "/agent/model", body);
      expect([wait.statusCode, wait.json().error]).toEqual([503, "model_unavailable"]);
      localState.busy = false;

      for (const fail of [new LocalDown("not reachable"), new LocalFailed("not valid JSON")]) {
        localState.fail = fail;
        const res = await call(r.token, "/agent/model", body);
        expect(res.statusCode, res.body).toBe(200);
        expect(res.json()).toMatchObject({ model: "claude-haiku-5-5" });
      }
      localState.fail = null;
      const failed = await ctx.ownerDb.query("SELECT args_summary FROM audit_events WHERE target_id = $1 AND action = 'gateway.model.invoke' AND outcome = 'failed'", [taskId]);
      expect(failed.rows.map((x) => x.args_summary.fallback)).toEqual(["claude-haiku-5-5", "claude-haiku-5-5"]);

      // Once a hand-in exists (the Auditor sent it back), the redo is written on Claude.
      await ctx.ownerDb.query("INSERT INTO task_reports (task_id, version, author_id, body_md) VALUES ($1, 1, $2, 'old draft')", [taskId, r.id]);
      const n = localSeen.length;
      const redo = await call(r.token, "/agent/model", { ...body, purpose: "revise report" });
      expect(redo.json()).toMatchObject({ model: "claude-opus-5-5" });
      expect(localSeen.length).toBe(n);
    } finally {
      localState.on = false;
      localState.busy = false;
      localState.fail = null;
    }
  });

  it("talks to Ollama: schema answers, a missing model, an unreachable server, and a busy graphics card", async () => {
    const calls: Array<{ url: string; body: Record<string, unknown> | null }> = [];
    const answer = (status: number, json: unknown) => new Response(JSON.stringify(json), { status, headers: { "content-type": "application/json" } });
    const fake = (fn: (url: string) => Response) => (async (u: string | URL, init?: RequestInit) => {
      calls.push({ url: String(u), body: init?.body ? JSON.parse(String(init.body)) : null });
      return fn(String(u));
    }) as typeof fetch;
    const ok = ollamaModel("http://ollama", "qwen3:8b", { comfyUrl: "http://comfy", fetchImpl: fake((u) => (u.includes("/queue") ? answer(200, { queue_running: [["x"]], queue_pending: [] }) : answer(200, { message: { content: "{\"a\":1}" }, prompt_eval_count: 50, eval_count: 7, done_reason: "stop" }))) });
    expect(await ok.busy()).toBe(true);
    const r = await ok.complete({ system: "sys", messages: [{ role: "user", content: "hi" }], maxTokens: 500, effort: "low", jsonSchema: { type: "object" } });
    expect(r).toMatchObject({ model: "ollama/qwen3:8b", text: "{\"a\":1}", usage: { input_tokens: 50, output_tokens: 7 } });
    const sent = calls.at(-1)!.body!;
    expect(sent).toMatchObject({ model: "qwen3:8b", stream: false, think: false, format: { type: "object" }, options: { num_predict: 500 } });
    expect(sent.messages).toEqual([{ role: "system", content: "sys" }, { role: "user", content: "hi" }]);

    const broken = ollamaModel("http://ollama", "qwen3:8b", { fetchImpl: fake(() => answer(200, { message: { content: "not json" } })) });
    await expect(broken.complete({ system: "s", messages: [{ role: "user", content: "hi" }], maxTokens: 500, effort: "low", jsonSchema: { type: "object" } })).rejects.toBeInstanceOf(LocalFailed);
    const missing = ollamaModel("http://ollama", "qwen3:8b", { fetchImpl: fake(() => answer(404, { error: "model not found" })) });
    await expect(missing.complete({ system: "s", messages: [{ role: "user", content: "hi" }], maxTokens: 500, effort: "low" })).rejects.toBeInstanceOf(LocalDown);
    const down = ollamaModel("http://127.0.0.1:1", "qwen3:8b");
    await expect(down.complete({ system: "s", messages: [{ role: "user", content: "hi" }], maxTokens: 500, effort: "low" })).rejects.toBeInstanceOf(LocalDown);
    expect(await down.busy()).toBe(false);
  });

  it("while the card makes a video, thinks on the processor instead of waiting, if there is memory for it", async () => {
    const sent: Array<Record<string, unknown>> = [];
    let rendering = true, free = 20;
    const fetchImpl = (async (u: string | URL, init?: RequestInit) => {
      if (String(u).includes("/queue")) return new Response(JSON.stringify({ queue_running: rendering ? [["x"]] : [], queue_pending: [] }));
      sent.push(JSON.parse(String(init!.body)));
      return new Response(JSON.stringify({ message: { content: "hi" }, done_reason: "stop" }));
    }) as typeof fetch;
    const m = ollamaModel("http://ollama", "qwen3:8b", { comfyUrl: "http://comfy", fetchImpl, processor: { minFreeGb: 9, threads: 8 }, freeGb: () => free });
    const ask = () => m.complete({ system: "s", messages: [{ role: "user", content: "hi" }], maxTokens: 50, effort: "low" });
    expect(await m.busy()).toBe(false);
    await ask();
    expect(sent.at(-1)!.options).toMatchObject({ num_gpu: 0, num_thread: 8 });
    // Not enough memory left: wait for the card, as before.
    free = 6;
    expect(await m.busy()).toBe(true);
    // The card is free: use it.
    rendering = false;
    expect(await m.busy()).toBe(false);
    await ask();
    expect(sent.at(-1)!.options).not.toHaveProperty("num_gpu");
  });

  it("keeps a second free answer from asking for the processor's memory again", async () => {
    let free = 10, finish = () => {};
    const fetchImpl = (async (u: string | URL) => {
      if (String(u).includes("/queue")) return new Response(JSON.stringify({ queue_running: [["x"]], queue_pending: [] }));
      free = 4; // the model is loaded now
      await new Promise<void>((ok) => { finish = ok; });
      return new Response(JSON.stringify({ message: { content: "hi" }, done_reason: "stop" }));
    }) as typeof fetch;
    const m = ollamaModel("http://ollama", "qwen3:8b", { comfyUrl: "http://comfy", fetchImpl, processor: { minFreeGb: 9, threads: 8 }, freeGb: () => free });
    const first = m.complete({ system: "s", messages: [{ role: "user", content: "hi" }], maxTokens: 50, effort: "low" });
    await vi.waitFor(() => expect(free).toBe(4));
    expect(await m.busy()).toBe(false); // it lines up behind the first, with the same loaded model
    finish();
    await first;
  });

  it("waits for a slow local answer on its own connection (Node's fetch gives up after 5 minutes without headers)", async () => {
    const { createServer } = await import("node:http");
    const server = createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => setTimeout(() => {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ message: { content: `echo ${JSON.parse(body).model}` }, eval_count: 3, done_reason: "stop" }));
      }, 300));
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const port = (server.address() as { port: number }).port;
    try {
      const slow = ollamaModel(`http://127.0.0.1:${port}`, "qwen3:8b");
      const r = await slow.complete({ system: "s", messages: [{ role: "user", content: "hi" }], maxTokens: 50, effort: "low" });
      expect(r).toMatchObject({ text: "echo qwen3:8b", usage: { output_tokens: 3 } });
      const impatient = ollamaModel(`http://127.0.0.1:${port}`, "qwen3:8b", { timeoutMs: 50 });
      await expect(impatient.complete({ system: "s", messages: [{ role: "user", content: "hi" }], maxTokens: 50, effort: "low" })).rejects.toBeInstanceOf(LocalFailed);
    } finally {
      server.close();
    }
  });
});
