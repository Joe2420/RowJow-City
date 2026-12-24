import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fitDraft, ollamaDrafter, plainDraft, TOWN_GOAL, type DepartmentDrafter } from "../src/department-draft.js";
import { login, setup, type TestCtx } from "./helpers.js";

/** A department drafted from a plain sentence. The local model is scripted; nothing is paid. */
const good = {
  name: "Newsletter", purpose: "Writes a weekly trading letter.", agentName: "Letter writer", place: "Video and Media", overlaps: "Research and Strategy",
  successMetrics: ["One letter a week", "Joe accepts 8 of 10"], operatingRules: ["Never promise profit", "Cite every number"], risks: ["Readers may take it as advice"],
};
let answer: () => Promise<unknown> = async () => good;
const wishes: string[] = [];
const drafter: DepartmentDrafter = { enabled: true, draft: async (wish) => { wishes.push(wish); return answer(); } };

const WISH = "I want a department that writes a weekly letter about trading discipline";
let ctx: TestCtx;
let cookie: string;
let dir: string;
const post = (url: string, payload: Record<string, unknown>) => ctx.app.inject({ method: "POST", url, headers: { cookie }, payload });
const draft = async (wish = WISH) => (await post("/api/departments/draft", { wish })).json();
const list = async () => (await ctx.app.inject({ method: "GET", url: "/api/departments", headers: { cookie } })).json() as Array<Record<string, unknown> & { id: string; name: string }>;

beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "rowjow-draft-"));
  ctx = await setup(path.join(dir, "STOP"), { drafter });
  ctx.config.STAFF_KEYS_FILE = path.join(dir, "keys.json");
  cookie = await login(ctx.app);
});
afterAll(async () => { await ctx.close(); rmSync(dir, { recursive: true, force: true }); });

describe("drafting", () => {
  it("turns a sentence into a whole department and saves nothing but the audit entry", async () => {
    const before = await list();
    const media = before.find((d) => d.name === "Video and Media")!.id;
    const r = await draft();
    expect(r).toEqual({
      by: "model", note: null,
      overlaps: { id: before.find((d) => d.name === "Research and Strategy")!.id, name: "Research and Strategy" },
      draft: { name: "Newsletter", purpose: "Writes a weekly trading letter.", agentName: "Letter writer", parentId: media, successMetrics: good.successMetrics, operatingRules: "Never promise profit\nCite every number", riskNotes: "Readers may take it as advice" },
    });
    expect(await list()).toEqual(before);
    expect((await ctx.ownerDb.query("SELECT args_summary FROM audit_events WHERE action = 'department.draft'")).rows).toHaveLength(1);
  });
  it("falls back to a simple draft of the same sentence when the local model is missing or answers nonsense", async () => {
    for (const bad of [async () => { throw new Error("connect ECONNREFUSED"); }, async () => ({ name: "" })]) {
      answer = bad;
      const r = await draft();
      expect(r.by).toBe("plain");
      expect(r.note).toMatch(/local model/);
      expect(r.draft).toMatchObject({ purpose: WISH, parentId: null, successMetrics: [] });
      expect(r.draft.name.length).toBeGreaterThanOrEqual(3);
    }
    answer = async () => good;
  });
  it("never proposes a name in use, also by a closed department", async () => {
    const id = (await post("/api/departments", { name: "Newsletter" })).json().id;
    expect((await draft()).draft.name).toBe("Newsletter 2");
    await post(`/api/departments/${id}/close`, { reason: "Not needed" });
    expect((await draft()).draft.name).toBe("Newsletter 2");
  });
  it("is for joe only, wants a real sentence, and stays off during an emergency stop", async () => {
    const n = wishes.length;
    expect((await ctx.app.inject({ method: "POST", url: "/api/departments/draft", payload: { wish: WISH } })).statusCode).toBe(401);
    expect((await post("/api/departments/draft", { wish: "hm" })).statusCode).toBe(400);
    writeFileSync(ctx.config.STOP_FILE, "");
    expect((await post("/api/departments/draft", { wish: WISH })).json()).toEqual({ error: "emergency_stop_active" });
    rmSync(ctx.config.STOP_FILE);
    expect(wishes).toHaveLength(n);
  });
  it("makes one draft at a time, so the PC is not overloaded", async () => {
    let done!: (v: unknown) => void;
    answer = () => new Promise((r) => { done = r; });
    const n = wishes.length;
    const first = draft();
    await expect.poll(() => wishes.length).toBe(n + 1);
    expect((await post("/api/departments/draft", { wish: WISH })).json()).toEqual({ error: "draft_already_running" });
    done(good);
    expect((await first).by).toBe("model");
    answer = async () => good;
  });
});

describe("keeping the plan", () => {
  it("stores the goals, rules and risks, lets joe change them, and gives the rules to the department's agent", async () => {
    const id = (await post("/api/departments", { name: "Letters", purpose: "Writes letters.", successMetrics: ["One a week"], operatingRules: "Cite every number", riskNotes: "Advice" })).json().id as string;
    expect((await list()).find((d) => d.id === id)).toMatchObject({ success_metrics: ["One a week"], operating_rules: "Cite every number", risk_notes: "Advice" });
    const patch = await ctx.app.inject({ method: "PATCH", url: `/api/departments/${id}`, headers: { cookie }, payload: { operatingRules: "Cite everything", successMetrics: ["Two a week"] } });
    expect(patch.statusCode).toBe(200);
    expect((await list()).find((d) => d.id === id)).toMatchObject({ purpose: "Writes letters.", success_metrics: ["Two a week"], operating_rules: "Cite everything", risk_notes: "Advice" });

    const agent = (await post(`/api/departments/${id}/hire`, { name: "Writer" })).json().id as string;
    const task = (await post("/api/tasks", { title: "Write the first letter", departmentId: id })).json().id as string;
    await post(`/api/tasks/${task}/transition`, { to: "ready" });
    await post(`/api/tasks/${task}/assign`, { assignees: [agent] });
    const { readFileSync } = await import("node:fs");
    const token = JSON.parse(readFileSync(ctx.config.STAFF_KEYS_FILE!, "utf8"))[agent].token as string;
    const seen = (await ctx.app.inject({ method: "GET", url: `/agent/tasks/${task}`, headers: { authorization: `Bearer ${token}` } })).json();
    expect(seen.department).toEqual({ name: "Letters", purpose: "Writes letters.\nIts goals: Two a week.\nRules it always follows:\nCite everything" });
  });
});

describe("reading the model's answer", () => {
  const depts = [{ id: "a", name: "Trading OS", purpose: "", parent_id: null, status: "active" }, { id: "b", name: "Trading Lab", purpose: "", parent_id: "a", status: "active" }];
  it("cuts what is too long and drops places that can't hold a house", () => {
    const d = fitDraft({ ...good, name: "N".repeat(90), purpose: "p".repeat(2000), place: "Trading Lab", overlaps: "Nowhere", successMetrics: Array(20).fill("x".repeat(500)) }, depts);
    expect(d.draft.name).toHaveLength(60);
    expect(d.draft.purpose).toHaveLength(1000);
    expect(d.draft.parentId).toBeNull();
    expect(d.overlaps).toBeNull();
    expect(d.draft.successMetrics).toHaveLength(6);
    expect(d.draft.successMetrics[0]).toHaveLength(200);
  });
  it("drops goals that only count things, and adds one the Town can check when too few are left", () => {
    const goals = (successMetrics: string[]) => fitDraft({ ...good, successMetrics }, depts).draft.successMetrics;
    expect(goals(["Number of tools found per month", "Frequency of updates", "Every tool was tried by someone in a review", "Each one names its price"]))
      .toEqual(["Every tool was tried by someone in a review", "Each one names its price"]);
    expect(goals(["Number of tools found", "Total amount of reports", "Each one names its price"])).toEqual(["Each one names its price", TOWN_GOAL]);
    expect(goals([])).toEqual([TOWN_GOAL]);
  });
  it("makes a short name out of a sentence", () => {
    expect(plainDraft("I want a department that finds cheap flights for me", []).draft.name).toBe("Finds cheap flights");
    expect(plainDraft("Customer care", []).draft.name).toBe("Customer care");
    expect(plainDraft("a an the of", []).draft.name).toBe("New department");
  });
  it("asks only the free local model, with the departments that exist", async () => {
    let url = ""; let body: { model: string; messages: Array<{ content: string }> } | null = null;
    const f = (async (u: string, init: RequestInit) => { url = u; body = JSON.parse(init.body as string); return new Response(JSON.stringify({ message: { content: JSON.stringify(good) } })); }) as unknown as typeof fetch;
    expect(await ollamaDrafter("http://127.0.0.1:11434", "qwen3:8b", { fetchImpl: f }).draft(WISH, depts)).toEqual(good);
    expect(url).toBe("http://127.0.0.1:11434/api/chat");
    expect(body!.model).toBe("qwen3:8b");
    expect(body!.messages[1]!.content).toContain("Trading Lab");
    expect(body!.messages[1]!.content).toContain(WISH);
  });
});
