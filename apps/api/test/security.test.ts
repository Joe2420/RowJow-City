import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { rmSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { isPrivateAddress, publicFetch, safeFetch } from "../src/gateway/web.js";
import type { Workspaces } from "../src/engineering/workspace.js";
import { setupResearchDepartment } from "../src/setup-research.js";
import { login, OWNER, setup, type TestCtx } from "./helpers.js";

/**
 * Sweeps over every route the API really has, so a new route without a login check fails here.
 * A new agent route also needs a valid example body below.
 */
let ctx: TestCtx;
let cookie: string;
let outsider: string;
let taskId: string;
let app: TestCtx["app"];
const routes: Array<{ method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE"; url: string }> = [];
const NOBODY = "00000000-0000-4000-8000-000000000000";
const fill = (url: string, id: string) => url.replace(":id", id).replace(":pid", NOBODY).replace(":noteId", NOBODY).replace(":version", "1");
const must = <T>(what: string): T => new Proxy({}, { get: (_t, k) => { if (k === "then") return undefined; if (k === "enabled") return true; throw new Error(`${what}.${String(k)} was reached`); } }) as T;

beforeAll(async () => {
  ctx = await setup(`/tmp/rowjow-test-stop-sec-${process.pid}`);
  // Working-looking services, so a call is refused because of who asks and not because something is switched off.
  app = await buildApp({
    config: ctx.config, db: ctx.db, onRoute: (r) => routes.push(r as (typeof routes)[number]),
    model: { enabled: true, model: "claude-opus-5-5", complete: async () => { throw new Error("model was reached"); } }, search: must("search"), prices: must("prices"), workspaces: must<Workspaces>("workspaces"), sandbox: must("sandbox"), voice: must("voice"), renderer: must("renderer"),
    fetchPage: async () => { throw new Error("fetchPage was reached"); },
  });
  cookie = await login(app);
  const made = await setupResearchDepartment(ctx.ownerDb);
  outsider = made.agents.researcher!.token;
  const other = (await ctx.ownerDb.query<{ id: string; department_id: string }>("SELECT id, department_id FROM agents WHERE id = $1", [made.agents.engineer!.id])).rows[0]!;
  taskId = (await ctx.ownerDb.query<{ id: string }>(
    "INSERT INTO tasks (title, department_id, requested_by, status, lead_agent_id, assignees) VALUES ('Private work', $1, 'owner:test', 'in_progress', $2, ARRAY[$2]::uuid[]) RETURNING id", [other.department_id, other.id])).rows[0]!.id;
});
afterAll(async () => {
  rmSync(ctx.config.STOP_FILE, { force: true });
  await app.close();
  await ctx.close();
});

const OPEN = new Set(["GET /health", "POST /auth/login", "GET /auth/session", "POST /auth/logout"]);
const list = () => routes.filter((r) => !OPEN.has(`${r.method} ${r.url}`) && (r.method as string) !== "HEAD");

describe("who may call what", () => {
  it("has only the known routes open to everyone", () => {
    expect(list().length).toBeGreaterThan(90);
    expect(list().filter((r) => !/^\/(api|agent)\//.test(r.url))).toEqual([]);
  });
  it("refuses every other route without a login", async () => {
    const open: string[] = [];
    for (const r of list()) {
      const res = await app.inject({ method: r.method, url: fill(r.url, taskId), ...(r.method === "GET" ? {} : { payload: {} }) });
      if (res.statusCode !== 401) open.push(`${r.method} ${r.url} ${res.statusCode}`);
    }
    expect(open).toEqual([]);
  });
  it("refuses an agent on every owner route, and the owner's cookie on every agent route", async () => {
    const open: string[] = [];
    for (const r of list()) {
      const agentRoute = r.url.startsWith("/agent/");
      const res = await app.inject({ method: r.method, url: fill(r.url, taskId), headers: agentRoute ? { cookie } : { authorization: `Bearer ${outsider}` }, ...(r.method === "GET" ? {} : { payload: {} }) });
      if (res.statusCode !== (agentRoute ? 401 : 403)) open.push(`${r.method} ${r.url} ${res.statusCode}`);
    }
    expect(open).toEqual([]);
  });
  it("refuses an agent on another agent's task, on every agent route", async () => {
    const summaryMd = "A summary that is long enough.";
    const bodies: Record<string, unknown> = {
      "POST /agent/actions": null, // no task: judged on capability and scope (phase3.test.ts)
      "POST /agent/tasks/:id/transition": { to: "review" },
      "POST /agent/model": { taskId, system: "s", messages: [{ role: "user", content: "x" }], maxTokens: 300, purpose: "x" },
      "POST /agent/web/search": { taskId, query: "town" },
      "POST /agent/web/fetch": { taskId, url: "https://example.org/" },
      "PUT /agent/tasks/:id/saved": { step: "Writing", state: { kind: "x" } },
      "POST /agent/tasks/:id/report": { bodyMd: "x".repeat(60) },
      "POST /agent/townhall/:id/proposals": { summary: "A summary that is long enough.", proposals: [{ departmentId: NOBODY, kind: "implement", title: "A title", purpose: "A purpose that is long enough", gates: [] }] },
      "POST /agent/townhall/:id/audit": { notes: "Notes that are long enough.", positions: [] },
      "POST /agent/code/:id/workspace": {},
      "POST /agent/code/:id/progress": { step: "x" },
      "POST /agent/code/:id/read": { path: "a.ts" },
      "POST /agent/code/:id/write": { path: "a.ts", content: "x" },
      "POST /agent/code/:id/check": { check: "typecheck" },
      "POST /agent/code/:id/submit": { summaryMd },
      "POST /agent/media/:id/render": { title: "A title", voice: "af_heart", scenes: [{ heading: "Hi", bullets: [], narration: "Some words to say in the video." }] },
      "POST /agent/media/:id/submit": { summaryMd },
      "POST /agent/paper/:id/open": { ideas: [{ asset: "BTCUSDT", direction: "long", indicators: "RSI", stop: 1, target: 3, thesis: "A thesis that is long enough"}] },
      "POST /agent/paper/:id/submit": { summaryMd },
      "POST /agent/finance/:id/submit": { summaryMd },
    };
    const wrong: string[] = [];
    for (const r of list().filter((x) => x.url.startsWith("/agent/"))) {
      const key = `${r.method} ${r.url}`;
      if (r.method !== "GET" && !(key in bodies)) { wrong.push(`${key}: add an example body to this test`); continue; }
      if (bodies[key] === null || (r.method === "GET" && !r.url.includes(":"))) continue;
      const res = await app.inject({ method: r.method, url: fill(r.url, taskId), headers: { authorization: `Bearer ${outsider}` }, ...(r.method === "GET" ? {} : { payload: bodies[key] as object }) });
      if (![403, 404].includes(res.statusCode)) wrong.push(`${key} ${res.statusCode} ${res.body.slice(0, 300)}`);
    }
    expect(wrong).toEqual([]);
  });
  it("answers a broken or unknown id with a plain error, never a crash", async () => {
    const broken: string[] = [];
    for (const r of list().filter((x) => x.url.includes(":id") && x.url.startsWith("/api/"))) {
      for (const id of ["not-an-id", NOBODY, "%27%20OR%201=1"]) {
        const res = await app.inject({ method: r.method, url: fill(r.url, id), headers: { cookie }, ...(r.method === "GET" ? {} : { payload: {} }) });
        if (res.statusCode >= 500 && res.statusCode !== 503) broken.push(`${r.method} ${r.url} ${id} ${res.statusCode}`);
      }
    }
    expect(broken).toEqual([]);
  });
});

describe("password guessing", () => {
  it("counts tries sent at the same moment too", async () => {
    const tries = await Promise.all(Array.from({ length: 20 }, () => app.inject({ method: "POST", url: "/auth/login", payload: { username: OWNER.username, password: "wrong" } })));
    expect(tries.filter((r) => r.statusCode === 401)).toHaveLength(5);
    expect(tries.filter((r) => r.statusCode === 429)).toHaveLength(15);
  });
});

describe("agents reading the web can't reach this PC or the home network", () => {
  it("refuses every way of writing a private address in IPv6", async () => {
    for (const ip of ["::ffff:7f00:1", "::ffff:c0a8:1", "::7f00:1", "::ffff:0:7f00:1", "64:ff9b::7f00:1", "2002:7f00:1::", "2001:0:1::1", "fec0::1", "100::1", "2001:db8::1", "::1%lo"]) expect(isPrivateAddress(ip), ip).toBe(true);
    for (const ip of ["2606:4700::1111", "2a00:1450:4001:80b::200e"]) expect(isPrivateAddress(ip), ip).toBe(false);
    for (const url of ["http://[::ffff:127.0.0.1]/", "http://[::127.0.0.1]/", "http://[64:ff9b::c0a8:1]/"]) {
      await expect(safeFetch(url, { fetchImpl: (async () => { throw new Error("reached"); }) as unknown as typeof fetch }), url).rejects.toMatchObject({ code: "private_address" });
    }
  });
  it("checks the address it really connects to, so a name can't change its answer in between", async () => {
    let hits = 0;
    const server = createServer((_req, res) => { hits++; res.setHeader("content-type", "text/plain"); res.end("secret"); });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const url = `http://rebind.example:${(server.address() as AddressInfo).port}/`;
    try {
      await expect(publicFetch(async () => ["127.0.0.1"])(url)).rejects.toMatchObject({ cause: { code: "private_address" } });
      expect(hits).toBe(0);
      // The same path works when the address is allowed.
      const ok = await publicFetch(async () => ["127.0.0.1"], () => false)(url);
      expect(await ok.text()).toBe("secret");
      // First answer public, second one private: refused with the usual reason.
      let n = 0;
      await expect(safeFetch("http://rebind.example/", { resolve: async () => (n++ ? ["127.0.0.1"] : ["93.184.216.34"]) })).rejects.toMatchObject({ code: "private_address" });
      expect(n).toBe(2);
    } finally {
      server.close();
    }
  });
});
