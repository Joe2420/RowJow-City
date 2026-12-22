import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { renewStaffKeys } from "../src/departments.js";
import type { ModelClient } from "../src/gateway/model.js";
import type { SearchClient, safeFetch } from "../src/gateway/web.js";
import { setupResearchDepartment } from "../src/setup-research.js";
import { runResearch } from "../../worker/src/research.js";
import { townClient } from "../../worker/src/town.js";
import { login, setup, type TestCtx } from "./helpers.js";

/** The owner adds, changes, staffs and closes departments from the console. Scripted model; nothing is paid. */
const asked: string[] = [];
const model: ModelClient = {
  enabled: true, model: "claude-opus-5-5",
  complete: async (r) => {
    const user = r.messages[0]!.content;
    asked.push(user);
    const text = r.system.includes("Plan how to answer") ? JSON.stringify({ questions: ["Q?"], queries: ["town partners"] })
      : r.system.includes("choose which search results") ? JSON.stringify({ read: [1, 2] })
      : "# Answer\n\nThe first source says one thing about the question at length here [1]. The second source adds more [2].\n\n## Sources\n\n[1] One - https://s1.example/\n[2] Two - https://s2.example/\n";
    return { id: "m", model: "claude-opus-5-5", text, stopReason: "end_turn", usage: { input_tokens: 10, output_tokens: 10 } };
  },
};
const search: SearchClient = { enabled: true, search: async () => [1, 2].map((i) => ({ title: `T${i}`, url: `https://s${i}.example/`, snippet: "" })) };
const fetchPage: typeof safeFetch = async (url) => ({ url, finalUrl: url, title: "x", text: "Some text. ".repeat(60), truncated: false });

let ctx: TestCtx;
let cookie: string;
let dir: string;
const q = async <T extends Record<string, unknown>>(sql: string, args: unknown[] = []) => (await ctx.ownerDb.query<T>(sql, args)).rows;
const owner = (method: "GET" | "POST" | "PATCH", url: string, payload?: Record<string, unknown>) => ctx.app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });
interface Dept { id: string; name: string; status: string; parent_id: string | null; purpose: string }
const list = async () => (await owner("GET", "/api/departments")).json() as Dept[];
const add = async (name: string, extra: Record<string, unknown> = {}) => (await owner("POST", "/api/departments", { name, purpose: "Answers customers.", ...extra })).json().id as string;
const keys = () => JSON.parse(readFileSync(ctx.config.STAFF_KEYS_FILE!, "utf8")) as Record<string, { name: string; token: string }>;

beforeAll(async () => {
  ctx = await setup(`/tmp/rowjow-test-stop-depts-${process.pid}`, { model, search, fetchPage });
  dir = mkdtempSync(path.join(tmpdir(), "rowjow-keys-"));
  ctx.config.STAFF_KEYS_FILE = path.join(dir, "sub", "department-agents.json");
  cookie = await login(ctx.app);
  await ctx.app.listen({ port: 0, host: "127.0.0.1" });
  await setupResearchDepartment(ctx.ownerDb);
  await q("UPDATE budgets SET limit_amount = 1000 WHERE scope_type = 'provider' AND scope_id = 'anthropic'");
});
afterAll(async () => {
  rmSync(ctx.config.STOP_FILE, { force: true });
  rmSync(dir, { recursive: true, force: true });
  await ctx.close();
});

describe("adding and changing", () => {
  it("adds a department, or a house in another one's village", async () => {
    const id = await add("Customer Care");
    const house = await add("Refunds", { parentId: id });
    expect(await list()).toEqual(expect.arrayContaining([expect.objectContaining({ id, name: "Customer Care", status: "active", parent_id: null }), expect.objectContaining({ id: house, parent_id: id })]));
  });
  it("refuses a name that is taken, a house inside a house, and visitors", async () => {
    expect((await owner("POST", "/api/departments", { name: "customer care" })).json()).toEqual({ error: "name_is_taken" });
    const house = (await list()).find((d) => d.name === "Refunds")!.id;
    expect((await owner("POST", "/api/departments", { name: "Deeper", parentId: house })).statusCode).toBe(409);
    expect((await ctx.app.inject({ method: "POST", url: "/api/departments", payload: { name: "Sneaky" } })).statusCode).toBe(401);
  });
  it("stops at the number of plots the town has", async () => {
    const top = (await list()).filter((d) => !d.parent_id).length;
    for (let i = top; i < 10; i++) await add(`Filler ${i}`);
    expect((await owner("POST", "/api/departments", { name: "One too many" })).json()).toEqual({ error: "town_is_full" });
    await q("DELETE FROM departments WHERE name LIKE 'Filler%'");
  });
  it("renames one, but not those the Town's code works for by name; their purpose can change", async () => {
    const all = await list();
    const id = all.find((d) => d.name === "Customer Care")!.id;
    const media = all.find((d) => d.name === "Video and Media")!.id;
    expect((await owner("PATCH", `/api/departments/${id}`, { name: "Customer Support", purpose: "Answers customers fast." })).statusCode).toBe(200);
    expect((await owner("PATCH", `/api/departments/${media}`, { name: "Films" })).json()).toEqual({ error: "name_is_fixed" });
    expect((await owner("PATCH", `/api/departments/${media}`, { purpose: "Short videos." })).statusCode).toBe(200);
    expect(await list()).toEqual(expect.arrayContaining([expect.objectContaining({ id, name: "Customer Support" }), expect.objectContaining({ id: media, name: "Video and Media", purpose: "Short videos.", built_in: true })]));
  });
});

describe("hiring", () => {
  it("gives a department an agent that does its tasks and knows what the department is for", async () => {
    const id = await add("Partnerships", { purpose: "Finds partners for the Town." });
    const hired = (await owner("POST", `/api/departments/${id}/hire`, { name: "Scout" })).json() as { id: string };
    expect(JSON.stringify(hired)).not.toContain("rja_");
    const key = keys()[hired.id]!;
    expect(key.name).toBe("Scout");
    expect(statSync(ctx.config.STAFF_KEYS_FILE!).mode & 0o077).toBe(0);
    const task = (await owner("POST", "/api/tasks", { title: "Who could we work with?", departmentId: id })).json().id;
    await owner("POST", `/api/tasks/${task}/transition`, { to: "ready" });
    await owner("POST", `/api/tasks/${task}/assign`, { assignees: [hired.id] });
    const api = `http://127.0.0.1:${(ctx.app.server.address() as AddressInfo).port}`;
    await runResearch(townClient(api, key.token), task);
    expect((await q("SELECT status FROM tasks WHERE id = $1", [task]))[0]).toEqual({ status: "review" });
    expect(asked[0]).toContain("Department: Partnerships. Finds partners for the Town.");
  });
  it("refuses a second one, and departments that already have their own kind of agent", async () => {
    const all = await list();
    const id = all.find((d) => d.name === "Partnerships")!.id;
    expect((await owner("POST", `/api/departments/${id}/hire`, {})).json()).toEqual({ error: "already_staffed" });
    expect((await owner("POST", `/api/departments/${all.find((d) => d.name === "Trading Lab")!.id}/hire`, {})).json()).toEqual({ error: "has_its_own_staff" });
  });
  it("renews the keys of hired agents, and leaves out retired ones", async () => {
    const before = keys();
    const [id] = Object.keys(before) as [string];
    await renewStaffKeys(ctx.ownerDb, ctx.config.STAFF_KEYS_FILE!);
    expect(keys()[id]!.token).not.toBe(before[id]!.token);
    await owner("POST", `/api/agents/${id}/status`, { status: "retired" });
    await renewStaffKeys(ctx.ownerDb, ctx.config.STAFF_KEYS_FILE!);
    expect(keys()).toEqual({});
  });
});

describe("closing", () => {
  it("waits for open work, houses and projects, and never closes a built-in department", async () => {
    const all = await list();
    const care = all.find((d) => d.name === "Customer Support")!.id;
    expect((await owner("POST", `/api/departments/${care}/close`, { reason: "Not needed" })).json()).toMatchObject({ error: "still_in_use", detail: expect.stringContaining("1 house") });
    const id = await add("Events");
    await owner("POST", "/api/tasks", { title: "Plan a meetup", departmentId: id });
    await owner("POST", "/api/projects", { name: "Meetup", departmentId: id });
    expect((await owner("POST", `/api/departments/${id}/close`, { reason: "Not needed" })).json().detail).toMatch(/1 open task.*1 project/);
    expect((await owner("POST", `/api/departments/${all.find((d) => d.name === "Trading OS")!.id}/close`, { reason: "Not needed" })).json()).toEqual({ error: "department_is_built_in" });
  });
  it("takes it off the map, pauses its agent, refuses new work, and can be undone", async () => {
    const id = await add("Newsletter");
    const agent = (await owner("POST", `/api/departments/${id}/hire`, {})).json().id;
    await q(`WITH m AS (INSERT INTO townhall_meetings (title, called_by, status, period_start) VALUES ('T', 'owner', 'open', now()) RETURNING id)
             INSERT INTO townhall_proposals (meeting_id, proposed_by, department_id, kind, title) SELECT m.id, $1, $2, 'implement', 'Write a letter' FROM m`, [agent, id]);
    expect((await owner("POST", `/api/departments/${id}/close`, { reason: "Not needed" })).statusCode).toBe(200);
    expect((await q("SELECT decision FROM townhall_proposals WHERE department_id = $1", [id]))[0]).toEqual({ decision: "rejected" });
    expect((await list()).map((d) => d.id)).not.toContain(id);
    expect((await q("SELECT status FROM agents WHERE id = $1", [agent]))[0]).toEqual({ status: "paused" });
    expect((await owner("POST", "/api/tasks", { title: "Write one", departmentId: id })).statusCode).toBe(409);
    expect((await owner("POST", "/api/projects", { name: "Weekly letter", departmentId: id })).statusCode).toBe(404);
    expect(((await owner("GET", "/api/departments?closed=true")).json() as Dept[]).map((d) => d.id)).toEqual([id]);
    expect((await owner("POST", `/api/departments/${id}/reopen`, {})).statusCode).toBe(200);
    expect((await list()).map((d) => d.id)).toContain(id);
    expect((await q("SELECT action FROM audit_events WHERE target_id = $1 ORDER BY seq_no", [id])).map((a) => a.action)).toEqual(["department.create", "department.hire", "department.close", "department.reopen"]);
  });
});
