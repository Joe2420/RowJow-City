import type { AddressInfo } from "node:net";
import { rmSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ModelClient } from "../src/gateway/model.js";
import type { SearchClient, safeFetch } from "../src/gateway/web.js";
import { setupResearchDepartment } from "../src/setup-research.js";
import { runResearch } from "../../worker/src/research.js";
import { runReview } from "../../worker/src/review.js";
import { townClient } from "../../worker/src/town.js";
import { login, setup, type TestCtx } from "./helpers.js";

/**
 * Work that was cut off (the PC went off, the Town was stopped) goes on from the last saved step,
 * so what a task already paid for is not paid twice.
 */
let reviewVerdict: "accepted" | "changes_requested" = "accepted";
let failAt = "";
const asked: string[] = [];
const model: ModelClient = {
  enabled: true,
  model: "claude-opus-5-5",
  complete: async (r) => {
    const user = r.messages[0]!.content;
    let text: string;
    if (r.system.includes("Plan how to answer")) text = JSON.stringify({ questions: ["What applies?", "What does it cost?"], queries: user.includes("NOTHING") ? ["NOTHING"] : ["eu ai act sme", "ai act obligations small business"] });
    else if (r.system.includes("choose which search results")) text = JSON.stringify({ read: [1, 2, 3] });
    else if (r.system.includes("write research reports")) {
      const urls = [...user.matchAll(/<source n="(\d+)" url="([^"]+)">/g)].map((m) => ({ n: m[1], url: m[2] }));
      text = `# EU AI Act for small firms\n\nMost small firms using AI face light duties, mainly transparency, unless their system is high risk [1].\n\n## What applies\n\nObligations scale with the risk of the use case, and most office uses are minimal risk with no new duties [1]. Providers of high-risk systems carry the heavier load, including documentation and conformity checks [2].\n\n## Costs\n\nThe sources give no reliable figure for compliance costs for a firm this size, so none is given here [2].\n\n## Sources\n\n${urls.map((u) => `[${u.n}] Source ${u.n} - ${u.url}`).filter((_, i) => i < 2).join("\n")}\n`;
    } else if (r.system.includes("Audit & Review office")) text = JSON.stringify({ verdict: reviewVerdict, notes: reviewVerdict === "accepted" ? "Claims match the sources." : "Claim in Costs is not in source 2.", issues: reviewVerdict === "accepted" ? [] : ["[2] does not discuss costs."] });
    else throw new Error(`unexpected prompt: ${r.system.slice(0, 40)}`);
    const kind = r.system.includes("Plan how") ? "plan" : r.system.includes("choose which") ? "pick" : r.system.includes("write research") ? "write" : "review";
    if (kind === failAt) throw new Error("overloaded");
    asked.push(kind);
    return { id: `msg_${Math.random().toString(36).slice(2)}`, model: "claude-opus-5-5", text, stopReason: "end_turn", usage: { input_tokens: 3000, output_tokens: 500 } };
  },
};
const search: SearchClient = {
  enabled: true,
  search: async (q) => q === "NOTHING" ? [] : [1, 2, 3].map((i) => ({ title: `${q} ${i}`, url: `https://source${i}.example/${encodeURIComponent(q)}`, snippet: "…" })),
};
const fetchPage: typeof safeFetch = async (url) => ({ url, finalUrl: url, title: `Page ${url}`, text: `Text of ${url}. `.repeat(40), truncated: false });

let ctx: TestCtx;
let cookie: string;
let api: string;

beforeAll(async () => {
  ctx = await setup(`/tmp/rowjow-test-stop-saved-${process.pid}`, { model, search, fetchPage });
  cookie = await login(ctx.app);
  await ctx.app.listen({ port: 0, host: "127.0.0.1" });
  api = `http://127.0.0.1:${(ctx.app.server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  rmSync(ctx.config.STOP_FILE, { force: true });
  await ctx.close();
});
const owner = (method: "GET" | "POST", url: string, payload?: Record<string, unknown>) => ctx.app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });


let staff: Awaited<ReturnType<typeof setupResearchDepartment>>;
const newTask = async (title: string) => {
  const id = (await owner("POST", "/api/tasks", { title, purpose: "To decide", departmentId: staff.departmentId })).json().id as string;
  await owner("POST", `/api/tasks/${id}/transition`, { to: "ready" });
  expect((await owner("POST", `/api/tasks/${id}/assign`, { assignees: [staff.agents.researcher.id] })).statusCode).toBe(200);
  return id;
};
const cut = async (id: string) => {
  failAt = "write";
  await expect(runResearch(townClient(api, staff.agents.researcher.token), id)).rejects.toThrow();
  failAt = "";
  asked.length = 0;
};

describe("saved steps", () => {
  beforeAll(async () => { staff = await setupResearchDepartment(ctx.ownerDb); });

  it("a new run goes on from the saved step, and the owner sees it", async () => {
    const id = await newTask("Which free charts are good?");
    const researcher = townClient(api, staff.agents.researcher.token);
    await cut(id);
    expect((await owner("GET", `/api/tasks/${id}`)).json().savedStep).toMatchObject({ step: "3 pages read" });
    await runResearch(researcher, id);
    expect(asked).toEqual(["write"]);
    // Handed in: the saved step has done its job.
    expect((await owner("GET", `/api/tasks/${id}`)).json().savedStep).toBeNull();
    expect((await ctx.ownerDb.query("SELECT 1 FROM task_saved_steps")).rowCount).toBe(0);

    // A redo is new work with the Auditor's notes, not the old draft again.
    reviewVerdict = "changes_requested";
    await runReview(townClient(api, staff.agents.auditor.token), id);
    reviewVerdict = "accepted";
    asked.length = 0;
    await runResearch(researcher, id);
    expect(asked).toEqual(["write"]);
  });

  it("starts over when the owner changed what is asked, and stays when a blocked task is sent back as it was", async () => {
    const id = await newTask("Which free news sources are good?");
    const researcher = townClient(api, staff.agents.researcher.token);
    await cut(id);
    await researcher.block(id, "Its allowance is used up.");
    await owner("POST", `/api/tasks/${id}/transition`, { to: "ready" });
    await owner("POST", `/api/tasks/${id}/assign`, { assignees: [staff.agents.researcher.id] });
    expect(await researcher.saved(id)).toMatchObject({ kind: "research" });
    expect((await owner("POST", `/api/tasks/${id}/comments`, { body: "Only sources in German." })).statusCode).toBeLessThan(300);
    expect(await researcher.saved(id)).toBeNull();
    expect((await owner("GET", `/api/tasks/${id}`)).json().savedStep).toBeNull();
    await runResearch(researcher, id);
    expect(asked).toEqual(["plan", "pick", "write"]);
  });

  it("belongs to the agent that saved it, and goes with a cancelled task", async () => {
    const id = await newTask("Which free calendars are good?");
    await cut(id);
    await ctx.ownerDb.query("UPDATE task_saved_steps SET agent_id = $2 WHERE task_id = $1", [id, staff.agents.auditor.id]);
    expect(await townClient(api, staff.agents.researcher.token).saved(id)).toBeNull();
    await expect(townClient(api, staff.agents.auditor.token).save(id, "x", { kind: "x" })).rejects.toMatchObject({ status: 404 });
    await owner("POST", `/api/tasks/${id}/transition`, { to: "cancelled" });
    expect((await ctx.ownerDb.query("SELECT 1 FROM task_saved_steps WHERE task_id = $1", [id])).rowCount).toBe(0);
  });
});
