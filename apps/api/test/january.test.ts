import { rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import Anthropic from "@anthropic-ai/sdk";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { patient } from "../../worker/src/patient.js";
import { lanePass, LANES, type Staff } from "../../worker/src/serve.js";
import { townClient } from "../../worker/src/town.js";
import { autopilotTick, budgetPace } from "../src/autopilot.js";
import { releaseHolds } from "../src/budgets.js";
import type { ModelClient } from "../src/gateway/model.js";
import type { SearchClient, safeFetch } from "../src/gateway/web.js";
import { setupResearchDepartment, type StaffResult } from "../src/setup-research.js";
import { login, setup, type TestCtx } from "./helpers.js";

/**
 * A rehearsal of the first morning of a month: last month's budget is used up, work has piled up, one
 * project is paused, and the account has no credit yet. The real API, autopilot and agents, with
 * answers and token counts from a script.
 */
const STOP = `/tmp/rowjow-test-stop-jan-${process.pid}`;
let noCredit = 0;
let auditorBroken = 0;
const calls: string[] = [];
/** Tokens in and out per step, as measured in December. */
const USED: Record<string, [number, number]> = { plan: [2_000, 700], pick: [6_000, 300], write: [45_000, 6_000], review: [48_000, 2_500], chief: [20_000, 4_000], audit: [22_000, 2_500], finance: [6_000, 2_500] };
const answer = (kind: string, user: string): string => {
  switch (kind) {
    case "plan": return JSON.stringify({ questions: ["What applies?"], queries: ["one", "two"] });
    case "pick": return JSON.stringify({ read: [1, 2, 3] });
    case "write": {
      const urls = [...user.matchAll(/<source n="(\d+)" url="([^"]+)">/g)].slice(0, 2);
      return `# Findings\n\nThe first source gives one clear answer to the question that was asked [1]. The second adds a limit that matters for a small company [2].\n\n## Sources\n\n${urls.map((u) => `[${u[1]}] Source - ${u[2]}`).join("\n")}\n`;
    }
    case "chief": return JSON.stringify({
      summary: "Reports came in.", ideas: [],
      proposals: [...user.matchAll(/<item n="(\d+)" kind="Approved report">/g)].map((m, i) => ({ item: Number(m[1]), department: Number(/^D(\d+)\. Research and Strategy/m.exec(user)![1]), kind: "implement", title: `Follow up on finding ${calls.length}-${i}`, purpose: "Look one step further.", gates: [], measure: "finished" })),
    });
    case "audit": return JSON.stringify({ notes: "Fine.", ideas: [], positions: [...user.matchAll(/^P(\d+)\. /gm)].map((m) => ({ proposal: Number(m[1]), stance: "agree", reason: "Sound." })) });
    case "finance": return "# The Town's money\n\nSpending is within the budget this month, and nothing was earned yet. The largest cost was research.\n";
    default: return JSON.stringify({ verdict: "accepted", notes: "Claims match the sources.", issues: [], lesson: "" });
  }
};
const model: ModelClient = {
  enabled: true, model: "claude-opus-5-5",
  complete: async (r) => {
    if (noCredit > 0) {
      noCredit--;
      throw Anthropic.APIError.generate(402, { type: "error", error: { type: "billing_error", message: "x" } }, undefined, new Headers());
    }
    const s = r.system;
    const kind = s.includes("Plan how to answer") ? "plan" : s.includes("choose which search results") ? "pick" : s.includes("write research reports") ? "write"
      : s.startsWith("You are the Chief of Staff") ? "chief" : s.includes("reviewing the Chief of Staff's proposals") ? "audit" : s.includes("Verdict:") || s.includes("Audit & Review office") ? "review" : "finance";
    calls.push(kind);
    if (kind === "audit" && auditorBroken > 0) { auditorBroken--; return { id: "m", model: r.model || model.model, text: "{", stopReason: "max_tokens", usage: { input_tokens: 1000, output_tokens: 4000 } }; }
    const [input_tokens, output_tokens] = USED[kind]!;
    return { id: `m${calls.length}`, model: r.model || model.model, text: answer(kind, r.messages[0]!.content), stopReason: "end_turn", usage: { input_tokens, output_tokens } };
  },
};
const search: SearchClient = { enabled: true, search: async (q) => [1, 2, 3].map((i) => ({ title: `${q} ${i}`, url: `https://s${i}.example/${q}`, snippet: "" })) };
const fetchPage: typeof safeFetch = async (url) => ({ url, finalUrl: url, title: "Page", text: `Text of ${url}. `.repeat(40), truncated: false });

let ctx: TestCtx;
/** The gateway's clock: the rehearsed morning, not today. */
let gwNow = new Date();
let cookie: string;
let made: StaffResult;
const q = async <T extends Record<string, unknown>>(sql: string, args: unknown[] = []) => (await ctx.ownerDb.query<T>(sql, args)).rows;
const owner = (method: "GET" | "POST", url: string, payload?: object) => ctx.app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });
const assigned = async (title: string, project?: string) => {
  const id = (await owner("POST", "/api/tasks", { title, purpose: "Decide what to do", departmentId: made.departmentId })).json().id as string;
  await owner("POST", `/api/tasks/${id}/transition`, { to: "ready" });
  await owner("POST", `/api/tasks/${id}/assign`, { assignees: [made.agents.researcher.id] });
  if (project) await q("UPDATE tasks SET project_id = $2, priority = 1 WHERE id = $1", [id, project]);
  return id;
};
const status = async (id: string) => (await q<{ status: string }>("SELECT status FROM tasks WHERE id = $1", [id]))[0]!.status;

beforeAll(async () => {
  ctx = await setup(STOP, { model, search, fetchPage, clock: () => gwNow });
  cookie = await login(ctx.app);
  made = await setupResearchDepartment(ctx.ownerDb);
  await ctx.app.listen({ port: 0, host: "127.0.0.1" });
});
afterAll(async () => { rmSync(STOP, { force: true }); await ctx.close(); });

describe("the first morning of a month", () => {
  it("clears the pile by itself, within the day's share of the budget", async () => {
    const api = `http://127.0.0.1:${(ctx.app.server.address() as AddressInfo).port}`;
    // The night before: the budget is used up, one hold was left by a call that the PC's shutdown cut off.
    await q("UPDATE budgets SET spent_actual = 14.96, committed = 0.31, period_start = (date_trunc('month', now()) - interval '1 month')::date WHERE scope_id = 'anthropic'");
    for (const k of ["engineer", "engineer2", "producer", "paperTrader"] as const) await q("UPDATE agents SET status = 'paused' WHERE id = $1", [made.agents[k]!.id]);
    const project = (await q<{ id: string }>("INSERT INTO projects (department_id, name, status, created_by) VALUES ($1, 'Shop', 'paused', 'owner') RETURNING id", [made.departmentId]))[0]!.id;
    await q("INSERT INTO kill_switches (scope_type, scope_id, reason, set_by) VALUES ('project', $1, 'Stop rule', 'stop-rule')", [project]);
    const paused = await assigned("Next step for the shop", project);
    const waiting = [await assigned("Compare two hosting plans"), await assigned("Find a cheaper search service")];

    noCredit = 5;
    auditorBroken = 1;
    await releaseHolds(ctx.db);
    let waits = 0;
    // A wait moves the rehearsed clock on, as the real wait would.
    const town = (key: string) => patient(townClient(api, key), () => {}, async (ms) => { waits++; gwNow = new Date(gwNow.getTime() + ms); });
    const staff: Staff = Object.fromEntries(LANES.map((l) => { const key = made.agents[l as keyof typeof made.agents]?.token; return [l, key ? town(key) : null]; }));
    const first = new Date();
    const morning = Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), 1, 7);
    gwNow = new Date(morning);
    const retries = new Map<string, number>();
    const said: string[] = [];
    let quiet = 0;
    // An hour a round, for up to three days: the pile is paid for out of each day's share as the days go by.
    for (let round = 0; round < 72 && quiet < 30; round++) {
      gwNow = new Date(Math.max(gwNow.getTime(), morning + round * 3_600_000));
      const t = await autopilotTick(ctx.db, STOP, 1.1, gwNow);
      said.push(`# ${round} ${JSON.stringify({ ...t, pace: t.pace?.spent })}`);
      let did = 0;
      for (const lane of LANES) {
        if (lane.startsWith("engineer") || lane === "producer" || lane === "paperTrader") continue;
        const r = await lanePass(lane, staff, (l) => said.push(`${lane}: ${l}`), { retries });
        did += r.did;
        if (r.halted) said.push(`${lane} HALTED ${r.halted}`);
      }
      quiet = did || t.calledMeeting || t.approved.length ? 0 : quiet + 1;
    }
    const log = said.join("\n");
    // Nobody gave up or started over while there was no credit; nothing of the paused project was touched.
    // (5 waits for the credit, the rest for the day's share)
    expect(waits, log).toBeGreaterThan(5);
    const started = new Set(said.filter((l) => l.startsWith("researcher: Researcher: working on")));
    expect(calls.filter((c) => c === "plan"), log).toHaveLength(started.size);
    expect(await status(paused)).toBe("assigned");
    for (const id of waiting) expect(await status(id), log).toBe("completed");
    expect(await q("SELECT title, status_note FROM tasks WHERE status = 'blocked'")).toEqual([]);
    // One Townhall for everything that came in, not an empty weekly one first; its follow-ups wait for the pace.
    expect(await q("SELECT status FROM townhall_meetings")).toEqual([{ status: "closed" }]);
    // Its follow-ups first waited for the pace, then were decided on a later day.
    expect(await q("SELECT DISTINCT waiting_reason FROM townhall_proposals")).toEqual([{ waiting_reason: "the month's model budget is ahead of pace" }]);
    expect(await q("SELECT 1 FROM townhall_proposals WHERE decision = 'pending'")).toEqual([]);
    const b = (await q<{ spent: number; committed: number }>("SELECT spent_actual::float AS spent, committed::float FROM budgets WHERE scope_id = 'anthropic'"))[0]!;
    expect(b.committed).toBe(0);
    // Never ahead of the days that went by, by more than the one call that was let through under the share.
    const pace = await budgetPace(ctx.db, gwNow);
    expect(b.spent, log).toBeLessThanOrEqual(pace.allowedByToday + 0.35);
    expect(gwNow.getTime() - morning, "the pile took more than a day").toBeGreaterThan(86_400_000);
    // The only thing left to tell the owner is the project he has to decide on.
    expect(((await owner("GET", "/api/alerts")).json() as Array<{ title: string }>).map((a) => a.title)).toEqual(["Project paused: Shop"]);
  });
});
