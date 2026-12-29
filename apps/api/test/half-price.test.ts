import { createServer, type Server } from "node:http";
import { rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import Anthropic from "@anthropic-ai/sdk";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { patient } from "../../worker/src/patient.js";
import { runResearch } from "../../worker/src/research.js";
import { townClient, type Town } from "../../worker/src/town.js";
import { releaseHolds } from "../src/budgets.js";
import { AnthropicModel, type BatchAnswer, type ModelClient, type ModelRequest } from "../src/gateway/model.js";
import { AUTOPILOT } from "../src/routes/townhall.js";
import { setupResearchDepartment, type StaffResult } from "../src/setup-research.js";
import { login, setup, type TestCtx } from "./helpers.js";

/** Calls that can wait go out at half price, and their answers survive a restart. */
const STOP = `/tmp/rowjow-test-stop-half-${process.pid}`;
const usage = { input_tokens: 10_000, output_tokens: 2_000 };
const FULL = (10_000 * 4 + 2_000 * 20) / 1e6;
const result = (text: string) => ({ id: `msg_${text}`, model: "claude-opus-5-5", text, stopReason: "end_turn", usage });
const direct: ModelRequest[] = [];
const batched: ModelRequest[] = [];
let answer: BatchAnswer | null | Error = null;
let refuseBatch: Error | null = null;
const model: ModelClient = {
  enabled: true, model: "claude-opus-5-5",
  complete: async (r) => {
    direct.push(r);
    return result(r.system.includes("Plan how to answer") ? JSON.stringify({ questions: ["What applies?"], queries: ["one", "two"] }) : r.system.includes("choose which search results") ? JSON.stringify({ read: [1, 2, 3] }) : "direct");
  },
  batch: {
    submit: async (r) => { if (refuseBatch) throw refuseBatch; batched.push(r); return `msgbatch_${batched.length}`; },
    collect: async () => { if (answer instanceof Error) throw answer; return answer; },
  },
};

let ctx: TestCtx;
let cookie: string;
let staff: StaffResult;
let town: Town;
const q = async <T extends Record<string, unknown>>(sql: string, args: unknown[] = []) => (await ctx.ownerDb.query<T>(sql, args)).rows;
const owner = (method: "GET" | "POST", url: string, payload?: object) => ctx.app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });
const budget = async () => (await q<{ held: number; spent: number }>("SELECT committed::float AS held, spent_actual::float AS spent FROM budgets WHERE scope_id = 'anthropic'"))[0]!;
let n = 0;
const task = async (by = "system:test") => (await q<{ id: string }>("INSERT INTO tasks (title, requested_by, department_id, status, assignees) VALUES ($1, $2, $3, 'in_progress', $4) RETURNING id", [`Task ${++n}`, by, staff.departmentId, [staff.agents.researcher.id]]))[0]!.id;
const ask = (taskId: string, purpose = "write report", user = "Go") => town.model({ taskId, purpose, system: "Write.", user, maxTokens: 4000, effort: "medium" });
const pending = { status: 202, code: "answer_pending" };

beforeAll(async () => {
  ctx = await setup(STOP, {
    model,
    search: { enabled: true, search: async (query) => [1, 2, 3].map((i) => ({ title: `${query} ${i}`, url: `https://s${i}.example/${query}`, snippet: "" })) },
    fetchPage: async (url) => ({ url, finalUrl: url, title: "Page", text: `Text of ${url}. `.repeat(40), truncated: false }),
  });
  cookie = await login(ctx.app);
  staff = await setupResearchDepartment(ctx.ownerDb);
  await ctx.app.listen({ port: 0, host: "127.0.0.1" });
  town = townClient(`http://127.0.0.1:${(ctx.app.server.address() as AddressInfo).port}`, staff.agents.researcher.token);
});
afterAll(async () => { rmSync(STOP, { force: true }); await ctx.close(); });
beforeEach(async () => {
  direct.length = batched.length = 0; answer = null; refuseBatch = null;
  await q("DELETE FROM model_batches"); await q("UPDATE budgets SET committed = 0, spent_actual = 0"); await q("UPDATE townhall_settings SET half_price = 'town'");
});

describe("work that can wait", () => {
  it("is sent once, held for, booked at half price when it is in, and handed out once", async () => {
    const id = await task();
    await expect(ask(id)).rejects.toMatchObject(pending);
    const held = (await budget()).held;
    expect(held).toBeGreaterThan(0);
    await expect(ask(id)).rejects.toMatchObject(pending);
    expect(await ctx.app.settleBatches()).toEqual({ ready: 0, failed: 0 });
    expect(batched).toHaveLength(1);
    expect((await budget()).held).toBeCloseTo(held);

    answer = { result: result("later"), refused: false };
    expect(await ctx.app.settleBatches()).toEqual({ ready: 1, failed: 0 });
    expect(await ctx.app.settleBatches()).toEqual({ ready: 0, failed: 0 });
    expect(await budget()).toEqual({ held: 0, spent: FULL / 2 });
    expect(await ask(id)).toEqual({ text: "later", model: "claude-opus-5-5", stopReason: "end_turn", costUsd: FULL / 2 });
    expect(await q("SELECT amount::float, model FROM cost_entries WHERE task_id = $1", [id])).toEqual([{ amount: FULL / 2, model: "claude-opus-5-5" }]);
    expect((await owner("GET", "/api/settings")).json().halfPrice).toMatchObject({ mode: "town", available: true, calls: 1, savedUsd: FULL / 2 });

    // The same question after that is a new one.
    await expect(ask(id)).rejects.toMatchObject(pending);
    expect(batched).toHaveLength(2);
    expect(direct).toHaveLength(0);
  });

  it("the owner's own tasks and small steps are answered at once", async () => {
    expect((await ask(await task("owner:joe"))).text).toBe("direct");
    expect((await ask(await task(), "plan")).text).toBe("direct");
    const redo = await task();
    await q(`UPDATE tasks SET reviewer_outcome = '{"verdict":"changes_requested","notes":"From the owner: shorter"}' WHERE id = $1`, [redo]);
    expect((await ask(redo)).text).toBe("direct");
    expect(batched).toHaveLength(0);
  });

  it("follows the owner's choice", async () => {
    expect((await owner("POST", "/api/settings/half-price", { mode: "all" })).statusCode).toBe(200);
    await expect(ask(await task("owner:joe"))).rejects.toMatchObject(pending);
    await owner("POST", "/api/settings/half-price", { mode: "off" });
    expect((await ask(await task())).text).toBe("direct");
    expect((await owner("POST", "/api/settings/half-price", { mode: "x" })).statusCode).toBe(400);
  });

  it("survives a restart: the hold stays, and the answer is there when the agent asks again", async () => {
    const id = await task();
    await expect(ask(id)).rejects.toMatchObject(pending);
    const { held } = await budget();
    // Another call was cut off half way; only its money comes free.
    await q("UPDATE budgets SET committed = committed + 0.3 WHERE scope_id = 'anthropic'");
    await releaseHolds(ctx.db);
    expect((await budget()).held).toBeCloseTo(held, 6);
    answer = new Error("no internet");
    expect(await ctx.app.settleBatches()).toEqual({ ready: 0, failed: 0 });
    answer = { result: result("overnight"), refused: false };
    await ctx.app.settleBatches();
    expect((await ask(id)).text).toBe("overnight");
  });

  it("asks at once, at full price, when half price gave no answer", async () => {
    for (const [got, cost] of [[{ error: "The call was expired before it was answered." }, 0], [{ result: result("no"), refused: true }, FULL / 2]] as Array<[BatchAnswer, number]>) {
      const id = await task();
      await expect(ask(id)).rejects.toMatchObject(pending);
      answer = got;
      const before = (await budget()).spent;
      expect(await ctx.app.settleBatches()).toEqual({ ready: 0, failed: 1 });
      expect((await budget()).spent - before).toBeCloseTo(cost, 6);
      expect((await budget()).held).toBe(0);
      expect((await ask(id)).text).toBe("direct");
    }
  });

  it("frees the money when the call can't be sent", async () => {
    const id = await task();
    refuseBatch = Anthropic.APIError.generate(402, { type: "error", error: { type: "billing_error", message: "x" } }, undefined, new Headers());
    await expect(ask(id)).rejects.toMatchObject({ code: "model_unavailable" });
    refuseBatch = new Error("odd");
    await expect(ask(id)).rejects.toMatchObject({ code: "model_failed" });
    expect((await budget()).held).toBe(0);
    expect(await q("SELECT 1 FROM model_batches")).toEqual([]);
  });

  it("gives no answer during an emergency stop or for somebody else's task, and never goes past the budget", async () => {
    const id = await task();
    await expect(ask(id)).rejects.toMatchObject(pending);
    await q("UPDATE tasks SET assignees = '{}' WHERE id = $1", [id]);
    await expect(ask(id)).rejects.toMatchObject({ status: 404 });
    await q("UPDATE tasks SET assignees = $2 WHERE id = $1", [id, [staff.agents.researcher.id]]);
    answer = { result: result("later"), refused: false };
    await ctx.app.settleBatches();
    writeFileSync(STOP, "x");
    await expect(ask(id)).rejects.toMatchObject({ code: "emergency_stop" });
    rmSync(STOP);
    expect((await ask(id)).text).toBe("later");
    await q("UPDATE budgets SET spent_actual = limit_amount WHERE scope_id = 'anthropic'");
    await expect(ask(await task())).rejects.toMatchObject({ code: "budget_exhausted" });
  });
});

describe("a whole task", () => {
  it("goes on after the PC was off, with the answer that came in meanwhile, and pays for it once", async () => {
    const id = await task();
    const said: string[] = [];
    // The PC goes off while the report is on its way.
    await expect(runResearch(patient(town, (l) => said.push(l), async () => { throw new Error("power cut"); }), id)).rejects.toThrow("power cut");
    expect(batched).toHaveLength(1);
    expect(said).toEqual([expect.stringMatching(/half price/)]);
    await releaseHolds(ctx.db);
    const urls = [...batched[0]!.messages[0]!.content.matchAll(/<source n="(\d+)" url="([^"]+)">/g)].slice(0, 2);
    const report = `# Findings\n\nThe first source gives one clear answer to the question that was asked [1]. The second adds a limit that matters for a small company [2].\n\n## Sources\n\n${urls.map((u) => `[${u[1]}] Source - ${u[2]}`).join("\n")}\n`;
    answer = { result: result(report), refused: false };
    await ctx.app.settleBatches();
    const small = direct.length;
    expect((await runResearch(patient(town, () => {}, async () => { throw new Error("no waiting now"); }), id)).outcome).toContain("Report v1");
    expect([batched.length, direct.length]).toEqual([1, small]);
    expect((await q("SELECT count(*)::int AS n FROM cost_entries WHERE task_id = $1 AND source LIKE 'anthropic batch%'", [id]))[0]).toEqual({ n: 1 });
    expect((await budget()).held).toBe(0);
  });

  it("a meeting says since when it waits for an answer", async () => {
    const [m] = await q<{ id: string }>("INSERT INTO townhall_meetings (title, status, called_by, period_start, period_end) VALUES ('W', 'auditing', $1, now(), now()) RETURNING id", [AUTOPILOT]);
    const since = async () => [(await owner("GET", `/api/townhall/${m!.id}`)).json().waitingSince, (await owner("GET", "/api/townhall")).json().find((x: { id: string }) => x.id === m!.id).waiting_since];
    expect(await since()).toEqual([null, null]);
    const [b] = await q<{ id: string; sent_at: Date }>(
      "INSERT INTO model_batches (batch_id, agent_id, meeting_id, purpose, request_hash, args, holds, status) VALUES ('b', $1, $2, 'townhall audit', 'h-wait', '{}', '[]', 'waiting') RETURNING id, sent_at", [staff.agents.researcher.id, m!.id]);
    expect(await since()).toEqual([b!.sent_at.toISOString(), b!.sent_at.toISOString()]);
    await q("UPDATE model_batches SET status = 'ready' WHERE id = $1", [b!.id]);
    expect(await since()).toEqual([null, null]);
    await q("DELETE FROM model_batches WHERE id = $1", [b!.id]);
    await q("UPDATE townhall_meetings SET status = 'cancelled' WHERE id = $1", [m!.id]);
  });
  it("the Town's own meetings wait, the owner's don't", async () => {
    const chief = townClient(`http://127.0.0.1:${(ctx.app.server.address() as AddressInfo).port}`, staff.agents.chief.token);
    for (const [by, waits] of [[AUTOPILOT, true], ["owner", false]] as const) {
      const m = (await q<{ id: string }>("INSERT INTO townhall_meetings (title, status, called_by, period_start, period_end) VALUES ('T', 'preparing', $1, now(), now()) RETURNING id", [by]))[0]!.id;
      const asked = chief.model({ meetingId: m, purpose: "townhall proposals", system: "S", user: "Go", maxTokens: 2000, effort: "low" });
      if (waits) await expect(asked).rejects.toMatchObject(pending);
      else expect((await asked).text).toBe("direct");
      await q("UPDATE townhall_meetings SET status = 'cancelled' WHERE id = $1", [m]);
    }
  });
});

describe("Anthropic's batch service", () => {
  let server: Server;
  let sent: { requests: Array<{ params: Record<string, unknown> }> } | null = null;
  let state = "in_progress";
  let line: unknown = null;
  beforeAll(async () => {
    server = createServer((req, res) => {
      let body = "";
      req.on("data", (d) => (body += d)).on("end", () => {
        const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
        if (req.url!.endsWith("/results")) { res.setHeader("content-type", "application/binary"); return res.end(`${JSON.stringify({ custom_id: "call", result: line })}\n`); }
        if (req.url!.includes("gone")) { res.statusCode = 404; res.setHeader("content-type", "application/json"); return res.end(JSON.stringify({ type: "error", error: { type: "not_found_error", message: "x" } })); }
        if (req.method === "POST") sent = JSON.parse(body);
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ id: "msgbatch_1", type: "message_batch", processing_status: state, results_url: state === "ended" ? `${base}/v1/messages/batches/msgbatch_1/results` : null }));
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => { delete process.env.ANTHROPIC_BASE_URL; server.close(); });

  it("sends the call without what a batch refuses, and reads every kind of ending", async () => {
    const m = new AnthropicModel("claude-opus-5-5", "test-key").batch;
    expect(await m.submit({ system: "S", messages: [{ role: "user", content: "x".repeat(9000) }], maxTokens: 500, effort: "low", jsonSchema: { type: "object" }, cacheChars: 8500 })).toBe("msgbatch_1");
    expect(sent!.requests[0]!.params).toEqual({ model: "claude-opus-5-5", max_tokens: 500, system: "S", messages: [{ role: "user", content: "x".repeat(9000) }], output_config: { effort: "low", format: { type: "json_schema", schema: { type: "object" } } } });
    expect(await m.collect("msgbatch_1")).toBeNull();
    state = "ended";
    const message = { id: "msg_1", model: "claude-opus-5-5", content: [{ type: "thinking", thinking: "" }, { type: "text", text: "Hi" }], stop_reason: "end_turn", usage };
    line = { type: "succeeded", message };
    expect(await m.collect("msgbatch_1")).toMatchObject({ result: { id: "msg_1", text: "Hi", usage }, refused: false });
    line = { type: "succeeded", message: { ...message, stop_reason: "refusal" } };
    expect(await m.collect("msgbatch_1")).toMatchObject({ refused: true });
    line = { type: "errored", error: { type: "error", error: { type: "invalid_request_error", message: "too long" } } };
    expect(await m.collect("msgbatch_1")).toEqual({ error: "invalid_request_error: too long" });
    line = { type: "expired" };
    expect(await m.collect("msgbatch_1")).toEqual({ error: "The call was expired before it was answered." });
    expect(await m.collect("gone")).toEqual({ error: "Anthropic no longer has this call." });
  });
});
