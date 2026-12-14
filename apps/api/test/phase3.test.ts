import http from "node:http";
import type { AddressInfo } from "node:net";
import { rmSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PaperclipRuntime, RuntimeError, type AgentRuntime } from "../src/runtime/index.js";
import { lastAudit, login, setup, type TestCtx } from "./helpers.js";

/** Records every runtime call; `failHalt` makes the emergency stop reach the runtime only partly. */
class FakeRuntime implements AgentRuntime {
  readonly enabled = true;
  calls: string[] = [];
  failHalt = false;
  private n = 0;
  async provisionAgent(i: { name: string; monthlyBudgetCents: number }) {
    this.calls.push(`provision:${i.name}:${i.monthlyBudgetCents}`);
    return { runtimeAgentId: `rt-${++this.n}` };
  }
  async pauseAgent(id: string) { this.calls.push(`pause:${id}`); }
  async resumeAgent(id: string) { this.calls.push(`resume:${id}`); }
  async terminateAgent(id: string) { this.calls.push(`terminate:${id}`); }
  async haltAll(ids: readonly string[]) {
    this.calls.push(`halt:${ids.join(",")}`);
    if (this.failHalt) throw new RuntimeError("Paperclip unreachable");
    return { cancelledRuns: 2, pausedAgents: ids.length };
  }
  async reopenCompany() { this.calls.push("reopen"); }
}

const runtime = new FakeRuntime();
let ctx: TestCtx;
let cookie: string;
let departmentId: string;

beforeAll(async () => {
  ctx = await setup(`/tmp/rowjow-test-stop-p3-${process.pid}`, { runtime });
  cookie = await login(ctx.app);
  const deps = await ctx.app.inject({ method: "GET", url: "/api/departments", headers: { cookie } });
  departmentId = deps.json().find((d: { name: string }) => d.name === "Research and Strategy").id;
});
afterAll(async () => {
  rmSync(ctx.config.STOP_FILE, { force: true });
  await ctx.close();
});

const owner = (method: "GET" | "POST", url: string, payload?: Record<string, unknown>) =>
  ctx.app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });

async function makeAgent(role: string, grants: Array<Record<string, unknown>>) {
  const id = (await owner("POST", "/api/agents", { displayName: `P3 ${role}`, departmentId, role })).json().id as string;
  expect((await owner("POST", `/api/agents/${id}/status`, { status: "active" })).statusCode).toBe(200);
  for (const g of grants) expect((await owner("POST", `/api/agents/${id}/grants`, g)).statusCode).toBe(201);
  const token = (await owner("POST", `/api/agents/${id}/tokens`)).json().token as string;
  return { id, token };
}

const agentMove = (token: string, taskId: string, payload: Record<string, unknown>) =>
  ctx.app.inject({ method: "POST", url: `/agent/tasks/${taskId}/transition`, headers: { authorization: `Bearer ${token}` }, payload });

describe("task state machine", () => {
  it("runs a task from proposal to completed, with the review done by someone else", async () => {
    const worker = await makeAgent("specialist", [{ capability: "task.update", scopeType: "department", scopeId: departmentId }]);
    const auditor = await makeAgent("auditor", [{ capability: "dissent.record", scopeType: "department", scopeId: departmentId }]);
    const t = await owner("POST", "/api/tasks", { title: "Market scan", departmentId });
    expect(t.statusCode).toBe(201);
    const id = t.json().id as string;
    expect(t.json().status).toBe("proposed");

    expect((await owner("POST", `/api/tasks/${id}/transition`, { to: "ready" })).statusCode).toBe(200);
    expect((await owner("POST", `/api/tasks/${id}/assign`, { assignees: [worker.id] })).statusCode).toBe(200);
    expect((await agentMove(worker.token, id, { to: "in_progress" })).statusCode).toBe(200);
    expect((await agentMove(worker.token, id, { to: "review" })).statusCode).toBe(200);

    // The worker cannot mark its own work approved.
    const self = await agentMove(worker.token, id, { to: "approved", reviewerOutcome: { verdict: "accepted" } });
    expect(self.statusCode).toBe(403); // a specialist has no dissent.record, so policy refuses first
    // An auditor must record an accepted verdict to approve.
    expect((await agentMove(auditor.token, id, { to: "approved" })).json()).toEqual({ error: "reviewer_outcome_required" });
    const ok = await agentMove(auditor.token, id, { to: "approved", reviewerOutcome: { verdict: "accepted", notes: "Sources check out" } });
    expect(ok.statusCode, ok.body).toBe(200);
    expect((await owner("POST", `/api/tasks/${id}/transition`, { to: "completed" })).statusCode).toBe(200);
    const row = await ctx.ownerDb.query("SELECT status, reviewer_outcome, reviewed_by FROM tasks WHERE id = $1", [id]);
    expect(row.rows[0]).toMatchObject({ status: "completed", reviewer_outcome: { verdict: "accepted" }, reviewed_by: `agent:${auditor.id}` });
  });

  it("refuses an unknown jump and audits the refusal", async () => {
    const id = (await owner("POST", "/api/tasks", { title: "Jump", departmentId })).json().id;
    const res = await owner("POST", `/api/tasks/${id}/transition`, { to: "completed" });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: "unknown_transition" });
    expect(await lastAudit(ctx.ownerDb)).toMatchObject({ action: "task.transition", outcome: "refused" });
  });

  it("a rejected review verdict cannot approve the task", async () => {
    const worker = await makeAgent("specialist", [{ capability: "task.update", scopeType: "department", scopeId: departmentId }]);
    const id = (await owner("POST", "/api/tasks", { title: "Weak draft", departmentId })).json().id;
    await owner("POST", `/api/tasks/${id}/transition`, { to: "ready" });
    await owner("POST", `/api/tasks/${id}/assign`, { assignees: [worker.id] });
    await agentMove(worker.token, id, { to: "in_progress" });
    await agentMove(worker.token, id, { to: "review" });
    const res = await owner("POST", `/api/tasks/${id}/transition`, { to: "approved", reviewerOutcome: { verdict: "changes_requested" } });
    expect(res.json()).toEqual({ error: "reviewer_outcome_required" });
  });

  it("work cannot start until the task's approval gates are satisfied", async () => {
    const worker = await makeAgent("specialist", [{ capability: "task.update", scopeType: "department", scopeId: departmentId }]);
    const id = (await owner("POST", "/api/tasks", { title: "Send newsletter", departmentId, requiredGates: ["G2"] })).json().id;
    await owner("POST", `/api/tasks/${id}/transition`, { to: "ready" });
    await owner("POST", `/api/tasks/${id}/assign`, { assignees: [worker.id] });
    // Refused, and the owner is asked in the approval inbox instead.
    expect((await agentMove(worker.token, id, { to: "in_progress" })).json()).toEqual({ error: "awaiting_owner_approval" });
    const asked = await ctx.ownerDb.query("SELECT gate, capability, status FROM approval_requests WHERE task_id = $1", [id]);
    expect(asked.rows).toEqual([{ gate: "G2", capability: "task.start", status: "pending" }]);
    await ctx.ownerDb.query(
      `INSERT INTO approval_requests (task_id, requested_by_agent_id, gate, capability, action_payload_hash, exact_action_summary, risk, status)
       VALUES ($1, $2, 'G2', 'email.send', 'h', 'send it', 'medium', 'approved')`,
      [id, worker.id],
    );
    expect((await agentMove(worker.token, id, { to: "in_progress" })).statusCode).toBe(200);
  });

  it("an agent not on the task cannot move it", async () => {
    const a = await makeAgent("specialist", [{ capability: "task.update", scopeType: "department", scopeId: departmentId }]);
    const b = await makeAgent("specialist", [{ capability: "task.update", scopeType: "department", scopeId: departmentId }]);
    const id = (await owner("POST", "/api/tasks", { title: "Mine", departmentId })).json().id;
    await owner("POST", `/api/tasks/${id}/transition`, { to: "ready" });
    await owner("POST", `/api/tasks/${id}/assign`, { assignees: [a.id] });
    expect((await agentMove(b.token, id, { to: "in_progress" })).json()).toEqual({ error: "not_allowed_for_actor" });
  });

  it("a department kill switch stops work from starting", async () => {
    const w = await makeAgent("specialist", [{ capability: "task.update", scopeType: "department", scopeId: departmentId }]);
    const id = (await owner("POST", "/api/tasks", { title: "Halted", departmentId })).json().id;
    await owner("POST", `/api/tasks/${id}/transition`, { to: "ready" });
    await owner("POST", `/api/tasks/${id}/assign`, { assignees: [w.id] });
    const ks = await owner("POST", "/api/kill-switches", { scopeType: "department", scopeId: departmentId, reason: "test halt" });
    expect(ks.statusCode).toBe(201);
    const res = await agentMove(w.token, id, { to: "in_progress" });
    expect(res.statusCode).toBe(403); // the policy check refuses first (kill switch)
    expect((await owner("POST", `/api/kill-switches/${ks.json().id}/clear`, { reason: "done testing" })).statusCode).toBe(200);
    expect((await agentMove(w.token, id, { to: "in_progress" })).statusCode).toBe(200);
  });
});

describe("agent lifecycle and the runtime", () => {
  it("provisions a runtime worker paused, with the USD cap in cents", async () => {
    const a = await makeAgent("specialist", []);
    const res = await owner("POST", `/api/agents/${a.id}/runtime`);
    expect(res.statusCode).toBe(201);
    expect(res.json().runtimeAgentId).toMatch(/^rt-/);
    expect(runtime.calls).toContain("provision:P3 specialist:1500");
    expect((await owner("POST", `/api/agents/${a.id}/runtime`)).statusCode).toBe(409);
  });

  it("clones an agent with its live grants, as a draft with lineage", async () => {
    const parent = await makeAgent("specialist", [
      { capability: "web.search" },
      { capability: "task.update", scopeType: "department", scopeId: departmentId },
    ]);
    const res = await owner("POST", `/api/agents/${parent.id}/clone`, { displayName: "P3 clone" });
    expect(res.statusCode, res.body).toBe(201);
    expect(res.json()).toMatchObject({ status: "draft", parent_agent_id: parent.id, role: "specialist" });
    const g = await ctx.ownerDb.query("SELECT capability FROM permission_grants WHERE agent_id = $1 ORDER BY capability", [res.json().id]);
    expect(g.rows.map((r) => r.capability)).toEqual(["task.update", "web.search"]);
  });

  it("retiring revokes tokens and grants and terminates the runtime worker", async () => {
    const a = await makeAgent("specialist", [{ capability: "web.search" }]);
    const rid = (await owner("POST", `/api/agents/${a.id}/runtime`)).json().runtimeAgentId;
    const res = await owner("POST", `/api/agents/${a.id}/status`, { status: "retired" });
    expect(res.json()).toMatchObject({ status: "retired", runtime: { ok: true } });
    expect(runtime.calls).toContain(`terminate:${rid}`);
    const live = await ctx.ownerDb.query(
      "SELECT (SELECT count(*) FROM agent_tokens WHERE agent_id = $1 AND revoked_at IS NULL) + (SELECT count(*) FROM permission_grants WHERE agent_id = $1 AND revoked_at IS NULL) AS n",
      [a.id],
    );
    expect(Number(live.rows[0].n)).toBe(0);
    expect((await owner("POST", `/api/agents/${a.id}/status`, { status: "active" })).statusCode).toBe(409);
  });

  it("the emergency stop halts the runtime, and a runtime failure never undoes the stop", async () => {
    runtime.failHalt = true;
    const res = await owner("POST", "/api/system/stop", { reason: "testing the big red button" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ globalStop: true, runtime: { ok: false } });
    expect(runtime.calls.some((c) => c.startsWith("halt:rt-"))).toBe(true);
    expect(await lastAudit(ctx.ownerDb)).toMatchObject({ action: "runtime.halt", outcome: "failed" });
    // Agents cannot be activated while stopped.
    const a = await ctx.ownerDb.query("SELECT id FROM agents WHERE status = 'paused' OR status = 'draft' LIMIT 1");
    expect((await owner("POST", `/api/agents/${a.rows[0].id}/status`, { status: "active" })).json()).toEqual({ error: "emergency_stop_active" });
    runtime.failHalt = false;
    const clear = await owner("POST", "/api/system/stop/clear", { reason: "test over" });
    expect(clear.json()).toMatchObject({ globalStop: false, runtime: { ok: true } });
    expect(runtime.calls.at(-1)).toBe("reopen");
  });

  it("an agent kill switch pauses that agent's runtime worker", async () => {
    const a = await makeAgent("specialist", []);
    const rid = (await owner("POST", `/api/agents/${a.id}/runtime`)).json().runtimeAgentId;
    await owner("POST", "/api/kill-switches", { scopeType: "agent", scopeId: a.id, reason: "misbehaving" });
    expect(runtime.calls.at(-1)).toBe(`pause:${rid}`);
  });
});

describe("live event stream", () => {
  it("needs the owner", async () => {
    expect((await ctx.app.inject({ method: "GET", url: "/api/events" })).statusCode).toBe(401);
  });

  it("sends the backlog and then live events over SSE", async () => {
    await ctx.app.listen({ port: 0, host: "127.0.0.1" });
    const port = (ctx.app.server.address() as AddressInfo).port;
    const maxSeq = Number((await ctx.ownerDb.query("SELECT max(seq_no) AS m FROM audit_events")).rows[0].m);
    const received: string[] = [];
    await new Promise<void>((resolve, reject) => {
      const req = http.get({ port, host: "127.0.0.1", path: `/api/events?afterSeq=${maxSeq - 1}`, headers: { cookie } }, (res) => {
        expect(res.statusCode).toBe(200);
        expect(res.headers["content-type"]).toContain("text/event-stream");
        res.setEncoding("utf8");
        let sent = false;
        res.on("data", (chunk: string) => {
          received.push(chunk);
          const all = received.join("");
          if (!sent && all.includes(`"seq_no":"${maxSeq}"`)) {
            sent = true;
            void owner("POST", "/api/tasks", { title: "Live one", departmentId });
          }
          if (all.includes('"action":"task.create"') && all.includes(`"seq_no":"${maxSeq + 1}"`)) {
            req.destroy();
            resolve();
          }
        });
      });
      req.on("error", (e) => (e.message.includes("aborted") || e.message.includes("socket hang up") ? undefined : reject(e)));
      setTimeout(() => reject(new Error(`timed out; got: ${received.join("").slice(0, 500)}`)), 5000);
    });
  });
});

describe("Paperclip client", () => {
  it("creates agents without create powers, through the sandbox, then pauses them", async () => {
    const seen: Array<{ method: string; url: string; body: unknown; auth: string | undefined }> = [];
    const fake = http.createServer((req, res) => {
      let b = "";
      req.on("data", (c) => (b += c));
      req.on("end", () => {
        const body = b ? JSON.parse(b) : null;
        seen.push({ method: req.method!, url: req.url!, body, auth: req.headers.authorization });
        res.setHeader("content-type", "application/json");
        if (req.url === "/api/companies/co1/agents") return res.end(JSON.stringify({ id: "pc-1", permissions: body.permissions }));
        if (req.url === "/api/companies/co1/live-runs") return res.end(JSON.stringify([{ id: "run-1" }, { id: "run-2" }]));
        res.end("{}");
      });
    });
    await new Promise<void>((r) => fake.listen(0, "127.0.0.1", r));
    const url = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`;
    const pc = new PaperclipRuntime({ baseUrl: url, boardKey: "pcp_board_test", companyId: "co1", sandboxCommand: "/opt/rowjow/sandbox/run-in-sandbox.sh" });
    try {
      expect(await pc.provisionAgent({ name: "Scout", role: "specialist", title: "Scout", monthlyBudgetCents: 1500 })).toEqual({ runtimeAgentId: "pc-1" });
      expect(seen[0]).toMatchObject({
        method: "POST",
        auth: "Bearer pcp_board_test",
        body: { role: "researcher", permissions: { canCreateAgents: false, canCreateSkills: false }, adapterType: "process", adapterConfig: { command: "/opt/rowjow/sandbox/run-in-sandbox.sh", graceSec: 10 }, budgetMonthlyCents: 1500 },
      });
      expect(seen[1]).toMatchObject({ method: "POST", url: "/api/agents/pc-1/pause" });

      seen.length = 0;
      expect(await pc.haltAll(["pc-1"])).toEqual({ cancelledRuns: 2, pausedAgents: 1 });
      expect(seen.map((s) => `${s.method} ${s.url}`)).toEqual(expect.arrayContaining([
        "PATCH /api/companies/co1", "POST /api/agents/pc-1/pause", "GET /api/companies/co1/live-runs",
        "POST /api/heartbeat-runs/run-1/cancel", "POST /api/heartbeat-runs/run-2/cancel",
      ]));
      expect(seen[0]).toMatchObject({ method: "PATCH", body: { status: "paused" } });
    } finally {
      fake.close();
    }
  });

  it("terminates an agent if Paperclip ignores the no-create permissions", async () => {
    const urls: string[] = [];
    const fake = http.createServer((req, res) => {
      urls.push(`${req.method} ${req.url}`);
      req.resume();
      req.on("end", () => res.end(req.url?.endsWith("/agents") ? JSON.stringify({ id: "pc-bad", permissions: { canCreateAgents: true } }) : "{}"));
    });
    await new Promise<void>((r) => fake.listen(0, "127.0.0.1", r));
    const pc = new PaperclipRuntime({ baseUrl: `http://127.0.0.1:${(fake.address() as AddressInfo).port}`, boardKey: "k", companyId: "co1", sandboxCommand: "x" });
    try {
      await expect(pc.provisionAgent({ name: "Bad", role: "specialist", title: "Bad", monthlyBudgetCents: 0 })).rejects.toThrow(/terminated/);
      expect(urls).toContain("POST /api/agents/pc-bad/terminate");
    } finally {
      fake.close();
    }
  });

  it("reports an unreachable Paperclip as a runtime error", async () => {
    const pc = new PaperclipRuntime({ baseUrl: "http://127.0.0.1:1", boardKey: "k", companyId: "c", sandboxCommand: "x", timeoutMs: 1000 });
    await expect(pc.pauseAgent("a")).rejects.toBeInstanceOf(RuntimeError);
  });
});

describe("console support routes", () => {
  it("reports the session without auditing a refusal when logged out", async () => {
    const before = Number((await ctx.ownerDb.query("SELECT max(seq_no) AS m FROM audit_events")).rows[0].m);
    expect((await ctx.app.inject({ method: "GET", url: "/auth/session" })).json()).toEqual({ owner: null });
    const after = Number((await ctx.ownerDb.query("SELECT max(seq_no) AS m FROM audit_events")).rows[0].m);
    expect(after).toBe(before);
    expect((await owner("GET", "/auth/session")).json()).toMatchObject({ owner: { username: "joe" } });
  });

  it("returns the latest audit events, oldest first", async () => {
    const rows = (await owner("GET", "/api/audit?tail=3")).json() as Array<{ seq_no: string }>;
    expect(rows).toHaveLength(3);
    const max = Number((await ctx.ownerDb.query("SELECT max(seq_no) AS m FROM audit_events")).rows[0].m);
    expect(rows.map((r) => Number(r.seq_no))).toEqual([max - 2, max - 1, max]);
  });
});
