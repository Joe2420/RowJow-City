import { rmSync, writeFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { lastAudit, login, setup, type TestCtx } from "./helpers.js";

let ctx: TestCtx;
let cookie: string;
let departmentId: string;

beforeAll(async () => {
  ctx = await setup();
  cookie = await login(ctx.app);
  const deps = await ctx.app.inject({ method: "GET", url: "/api/departments", headers: { cookie } });
  departmentId = deps.json().find((d: { name: string }) => d.name === "Research and Strategy").id;
});
afterAll(async () => {
  rmSync(ctx.config.STOP_FILE, { force: true });
  await ctx.close();
});

async function makeAgent(role = "specialist", grants: Array<Record<string, unknown>> = []): Promise<{ id: string; token: string }> {
  const created = await ctx.app.inject({
    method: "POST", url: "/api/agents", headers: { cookie },
    payload: { displayName: `Test ${role}`, departmentId, role },
  });
  expect(created.statusCode).toBe(201);
  const id = created.json().id as string;
  expect((await ctx.app.inject({ method: "POST", url: `/api/agents/${id}/status`, headers: { cookie }, payload: { status: "active" } })).statusCode).toBe(200);
  for (const g of grants) {
    const r = await ctx.app.inject({ method: "POST", url: `/api/agents/${id}/grants`, headers: { cookie }, payload: g });
    expect(r.statusCode, r.body).toBe(201);
  }
  const tok = await ctx.app.inject({ method: "POST", url: `/api/agents/${id}/tokens`, headers: { cookie } });
  return { id, token: tok.json().token as string };
}

function act(token: string, payload: Record<string, unknown>) {
  return ctx.app.inject({ method: "POST", url: "/agent/actions", headers: { authorization: `Bearer ${token}` }, payload });
}

describe("owner login", () => {
  it("refuses a wrong password and logs it", async () => {
    const res = await ctx.app.inject({ method: "POST", url: "/auth/login", payload: { username: "joe", password: "wrong" } });
    expect(res.statusCode).toBe(401);
    expect(await lastAudit(ctx.ownerDb)).toMatchObject({ action: "owner.login", outcome: "refused", actor_type: "anonymous" });
  });

  it("sets an httpOnly, SameSite=Strict session cookie", async () => {
    const res = await ctx.app.inject({ method: "POST", url: "/auth/login", payload: { username: "joe", password: "correct horse battery staple" } });
    const c = res.cookies.find((x) => x.name === "rj_session")!;
    expect(c.httpOnly).toBe(true);
    expect(c.sameSite).toBe("Strict");
    expect(res.body).not.toContain(c.value);
  });

  it("keeps the password out of the audit log", async () => {
    const rows = await ctx.ownerDb.query("SELECT args_summary::text AS a FROM audit_events");
    for (const r of rows.rows) expect(r.a).not.toContain("correct horse");
  });
});

describe("direct API calls without permission are refused and logged (Phase 2 acceptance)", () => {
  it("anonymous call to an owner route", async () => {
    const res = await ctx.app.inject({ method: "POST", url: "/api/system/stop", payload: { reason: "attack" } });
    expect(res.statusCode).toBe(401);
    expect(await lastAudit(ctx.ownerDb)).toMatchObject({ actor_type: "anonymous", action: "api.owner_route", outcome: "refused", target_id: "POST /api/system/stop" });
    const stop = await ctx.ownerDb.query("SELECT global_stop FROM system_control");
    expect(stop.rows[0].global_stop).toBe(false);
  });

  it("an agent token cannot call owner routes (approve, grant, clear stop)", async () => {
    const agent = await makeAgent();
    for (const url of ["/api/approvals/00000000-0000-0000-0000-000000000000/decide", `/api/agents/${agent.id}/grants`, "/api/system/stop/clear"]) {
      const res = await ctx.app.inject({ method: "POST", url, headers: { authorization: `Bearer ${agent.token}` }, payload: { decision: "approve", capability: "email.send", reason: "let me" } });
      expect(res.statusCode).toBe(403);
      expect(await lastAudit(ctx.ownerDb)).toMatchObject({ actor_type: "agent", actor_id: agent.id, outcome: "refused" });
    }
  });

  it("a forged or missing agent token cannot act", async () => {
    const res = await act("rja_notarealtokennotarealtoken123", { capability: "web.fetch", scope: { type: "global", id: "*" } });
    expect(res.statusCode).toBe(401);
    expect(await lastAudit(ctx.ownerDb)).toMatchObject({ actor_type: "anonymous", action: "api.agent_route", outcome: "refused" });
  });

  it("an agent cannot use a capability it was not granted", async () => {
    const agent = await makeAgent("specialist", [{ capability: "web.fetch" }]);
    const res = await act(agent.token, { capability: "repo.branch.push", scope: { type: "repo", id: "rowjow-city" } });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ outcome: "refused", reason: "not_granted" });
    expect(await lastAudit(ctx.ownerDb)).toMatchObject({ actor_id: agent.id, action: "action.repo.branch.push", outcome: "refused" });
  });

  it("a cross-site browser request is refused and logged", async () => {
    const res = await ctx.app.inject({ method: "POST", url: "/api/system/stop", headers: { cookie, origin: "https://evil.example" }, payload: { reason: "csrf" } });
    expect(res.statusCode).toBe(403);
    expect(await lastAudit(ctx.ownerDb)).toMatchObject({ action: "api.cross_origin", outcome: "refused" });
  });
});

describe("roles and grants", () => {
  it("the owner cannot grant above a role ceiling, nor any G6 trading capability", async () => {
    const auditor = await makeAgent("auditor");
    let res = await ctx.app.inject({ method: "POST", url: `/api/agents/${auditor.id}/grants`, headers: { cookie }, payload: { capability: "web.fetch" } });
    expect(res.json()).toEqual({ error: "outside_role_ceiling" });
    res = await ctx.app.inject({ method: "POST", url: `/api/agents/${auditor.id}/grants`, headers: { cookie }, payload: { capability: "trade.place" } });
    expect(res.json()).toEqual({ error: "blocked_in_v1" });
    expect(await lastAudit(ctx.ownerDb)).toMatchObject({ action: "permission.grant", outcome: "refused" });
  });

  it("a granted capability is allowed and logged; a paused agent is refused", async () => {
    const agent = await makeAgent("specialist", [{ capability: "web.fetch" }]);
    const ok = await act(agent.token, { capability: "web.fetch", scope: { type: "domain", id: "example.com" }, payload: { url: "https://example.com" } });
    expect(ok.statusCode).toBe(200);
    expect(await lastAudit(ctx.ownerDb)).toMatchObject({ actor_id: agent.id, outcome: "allowed" });

    await ctx.app.inject({ method: "POST", url: `/api/agents/${agent.id}/status`, headers: { cookie }, payload: { status: "paused" } });
    const paused = await act(agent.token, { capability: "web.fetch", scope: { type: "domain", id: "example.com" } });
    expect(paused.json()).toMatchObject({ reason: "agent_not_active" });
  });

  it("trading is blocked even for a granted-looking request", async () => {
    const agent = await makeAgent("specialist", [{ capability: "paper.trade" }]);
    const res = await act(agent.token, { capability: "trade.place", scope: { type: "global", id: "*" }, payload: { symbol: "X", qty: 1 } });
    expect(res.json()).toMatchObject({ outcome: "refused", reason: "blocked_in_v1", gate: "G6" });
  });
});

describe("approval gates", () => {
  it("parks a gated action, then allows exactly the approved payload exactly once", async () => {
    const agent = await makeAgent("specialist", [{ capability: "email.send" }]);
    const payload = { to: "someone@example.com", subject: "Hi", body: "Draft" };

    const parked = await act(agent.token, { capability: "email.send", scope: { type: "global", id: "*" }, payload, summary: "Send hello email" });
    expect(parked.statusCode).toBe(202);
    const { approvalId, gate } = parked.json();
    expect(gate).toBe("G2");

    // Not yet approved.
    expect((await act(agent.token, { capability: "email.send", scope: { type: "global", id: "*" }, payload, approvalId })).json()).toMatchObject({ reason: "approval_mismatch" });

    const decided = await ctx.app.inject({ method: "POST", url: `/api/approvals/${approvalId}/decide`, headers: { cookie }, payload: { decision: "approve" } });
    expect(decided.statusCode).toBe(200);
    const row = await ctx.ownerDb.query("SELECT extract(epoch FROM expires_at - created_at)::int AS ttl FROM approval_requests WHERE id = $1", [approvalId]);
    expect(row.rows[0].ttl).toBe(72 * 3600);

    // A swapped payload does not match the hash.
    const swapped = await act(agent.token, { capability: "email.send", scope: { type: "global", id: "*" }, payload: { ...payload, to: "attacker@example.com" }, approvalId });
    expect(swapped.json()).toMatchObject({ reason: "approval_mismatch" });

    const used = await act(agent.token, { capability: "email.send", scope: { type: "global", id: "*" }, payload, approvalId });
    expect(used.statusCode).toBe(200);
    const again = await act(agent.token, { capability: "email.send", scope: { type: "global", id: "*" }, payload, approvalId });
    expect(again.json()).toMatchObject({ reason: "approval_mismatch" });
  });
});

describe("emergency stop", () => {
  it("the owner's stop refuses every agent action and freezes approvals until cleared with a reason", async () => {
    const agent = await makeAgent("specialist", [{ capability: "web.fetch" }]);
    expect((await ctx.app.inject({ method: "POST", url: "/api/system/stop", headers: { cookie }, payload: { reason: "drill" } })).statusCode).toBe(200);
    expect((await act(agent.token, { capability: "web.fetch", scope: { type: "global", id: "*" } })).json()).toMatchObject({ reason: "emergency_stop" });
    const frozen = await ctx.app.inject({ method: "POST", url: "/api/approvals/00000000-0000-0000-0000-000000000000/decide", headers: { cookie }, payload: { decision: "approve" } });
    expect(frozen.statusCode).toBe(409);

    expect((await ctx.app.inject({ method: "POST", url: "/api/system/stop/clear", headers: { cookie }, payload: {} })).statusCode).toBe(400);
    expect((await ctx.app.inject({ method: "POST", url: "/api/system/stop/clear", headers: { cookie }, payload: { reason: "drill over" } })).statusCode).toBe(200);
    expect((await act(agent.token, { capability: "web.fetch", scope: { type: "global", id: "*" } })).statusCode).toBe(200);
  });

  it("the out-of-band stop file refuses actions without touching the database flag", async () => {
    const agent = await makeAgent("specialist", [{ capability: "web.fetch" }]);
    writeFileSync(ctx.config.STOP_FILE, "test\n");
    try {
      expect((await act(agent.token, { capability: "web.fetch", scope: { type: "global", id: "*" } })).json()).toMatchObject({ reason: "emergency_stop" });
    } finally {
      rmSync(ctx.config.STOP_FILE, { force: true });
    }
  });
});

describe("budgets", () => {
  it("the USD 15 monthly model cap is seeded as a hard stop and blocks over-budget calls", async () => {
    const agent = await makeAgent("specialist", [{ capability: "model.invoke" }]);
    const call = (cost: number) => act(agent.token, { capability: "model.invoke", scope: { type: "provider", id: "anthropic" }, provider: "anthropic", costEstimate: cost });
    expect((await call(0.5)).statusCode).toBe(200);
    await ctx.ownerDb.query("UPDATE budgets SET spent_actual = 14.9 WHERE scope_type = 'provider' AND scope_id = 'anthropic'");
    expect((await call(0.5)).json()).toMatchObject({ reason: "budget_exhausted" });
  });
});
