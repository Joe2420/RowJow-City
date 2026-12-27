import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { strFromU8, unzipSync } from "fflate";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { recordAudit } from "../src/audit.js";
import { csv } from "../src/export.js";
import { checkServices } from "../src/services.js";
import { setupResearchDepartment, type StaffResult } from "../src/setup-research.js";
import { lastAudit, login, setup, type TestCtx } from "./helpers.js";

/** Alerts, the settings page's routes, and the data export. No model call. */
const STOP = `/tmp/rowjow-test-stop-overview-${process.pid}`;
const dir = mkdtempSync(path.join(tmpdir(), "rowjow-ov-"));
let ctx: TestCtx;
let cookie: string;
let staff: StaffResult;
let dumpFails = false;
const q = async <T extends Record<string, unknown>>(sql: string, args: unknown[] = []) => (await ctx.ownerDb.query<T>(sql, args)).rows;
const owner = (method: "GET" | "POST", url: string, payload?: object) => ctx.app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });
interface Alert { id: string; level: string; title: string; detail: string; open: { kind: string; id?: string } }
const alerts = async () => (await owner("GET", "/api/alerts")).json() as Alert[];
const titles = async () => (await alerts()).map((a) => a.title);

beforeAll(async () => {
  ctx = await setup(STOP, { backups: { dir, everyHours: 24, dump: async (f) => { if (dumpFails) throw new Error("disk full"); writeFileSync(f, "dump"); } } });
  cookie = await login(ctx.app);
  staff = await setupResearchDepartment(ctx.ownerDb);
});
afterAll(async () => { rmSync(dir, { recursive: true, force: true }); rmSync(STOP, { force: true }); await ctx.close(); });

describe("alerts", () => {
  it("is quiet when nothing needs the owner", async () => expect(await alerts()).toEqual([]));

  it("tells what is blocked, waiting, paused or stopped, and goes quiet again when it is solved", async () => {
    const t = (await q<{ id: string }>("INSERT INTO tasks (title, requested_by, department_id, status, status_note, inputs) VALUES ('Compare fees', 'owner', $1, 'blocked', 'No search results', '{\"secondTry\":{}}') RETURNING id", [staff.departmentId]))[0]!.id;
    await q("INSERT INTO projects (department_id, name, status, status_note, created_by) VALUES ($1, 'Shop', 'paused', 'Stop rule: too expensive.', 'owner'), ($1, 'Blog', 'proposed', '', 'owner')", [staff.departmentId]);
    writeFileSync(STOP, "x");
    const list = await alerts();
    expect(list[0]).toMatchObject({ level: "urgent", title: "The emergency stop is on" });
    expect(list.find((a) => a.title.includes("Compare fees"))).toMatchObject({ level: "warn", detail: "No search results", open: { kind: "task", id: t } });
    expect(list.find((a) => a.title.includes("Shop"))).toMatchObject({ detail: "Stop rule: too expensive.", open: { kind: "projects" } });
    expect(list.find((a) => a.title.includes("Blog"))).toMatchObject({ level: "info" });
    rmSync(STOP);
    await q("UPDATE tasks SET status = 'cancelled' WHERE id = $1", [t]);
    await q("UPDATE projects SET status = 'archived'");
    expect(await alerts()).toEqual([]);
  });

  it("groups many blocked tasks into one line", async () => {
    await q("INSERT INTO tasks (title, requested_by, department_id, status, inputs) SELECT 'T' || n, 'owner', $1, 'blocked', '{\"secondTry\":{}}' FROM generate_series(1, 5) n", [staff.departmentId]);
    expect(await titles()).toEqual(["5 tasks are blocked"]);
    await q("UPDATE tasks SET status = 'cancelled'");
  });

  it("warns once spending passes the budget's own mark, and again when it is used up", async () => {
    const spend = (n: number) => q("UPDATE budgets SET spent_actual = $1 WHERE scope_type = 'provider' AND scope_id = 'anthropic'", [n]);
    await spend(12.5);
    const [a] = await alerts();
    expect(a).toMatchObject({ level: "warn", title: "83% of the model budget is used" });
    await spend(14.96);
    const [b] = await alerts();
    expect(b).toMatchObject({ level: "warn", title: "The model budget is used up" });
    expect(b!.detail).toContain("$14.96 of $15.00");
    expect(b!.id).not.toBe(a!.id);
    await spend(0);
  });

  it("says in plain words why the models don't answer, until one does", async () => {
    const asked = (outcome: "failed" | "succeeded", args: Record<string, unknown>) => recordAudit(ctx.db, { actorType: "agent", action: "gateway.model.invoke", args, outcome });
    await asked("failed", { model: "claude-opus-5-5", provider: "credit" });
    expect(await alerts()).toMatchObject([{ level: "urgent", title: "The agents wait: no model credit left", detail: expect.stringContaining("Anthropic Console"), open: { kind: "settings" } }]);
    await asked("succeeded", { model: "claude-opus-5-5" });
    expect(await alerts()).toEqual([]);
    // Busy or offline for a moment is normal; only a long one is worth telling.
    await asked("failed", { model: "claude-opus-5-5", provider: "busy" });
    expect(await alerts()).toEqual([]);
    await asked("succeeded", { model: "claude-opus-5-5" });
    // A failure of one single call is no trouble with the provider.
    await asked("failed", { model: "claude-opus-5-5", error: "The model declined." });
    expect(await alerts()).toEqual([]);
  });

  it("tells when a Townhall or a review got stuck for more than a day", async () => {
    const id = (await q<{ id: string }>("INSERT INTO townhall_meetings (title, status, called_by, period_start, created_at) VALUES ('Weekly', 'preparing', 'owner', now() - interval '9 days', now() - interval '2 days') RETURNING id"))[0]!.id;
    const t = (await q<{ id: string }>("INSERT INTO tasks (title, requested_by, department_id, status, updated_at) VALUES ('Old report', 'owner', $1, 'review', now() - interval '2 days') RETURNING id", [staff.departmentId]))[0]!.id;
    expect(await titles()).toEqual(expect.arrayContaining(["The Townhall has been stuck for over a day", "A report has waited over a day for the Auditor"]));
    await q("UPDATE budgets SET spent_actual = 14.96 WHERE scope_id = 'anthropic'");
    expect(await titles()).toEqual(["The model budget is used up"]); // that is the reason, and enough to say
    await q("UPDATE budgets SET spent_actual = 0 WHERE scope_id = 'anthropic'");
    await q("DELETE FROM townhall_meetings WHERE id = $1", [id]);
    await q("UPDATE tasks SET status = 'cancelled' WHERE id = $1", [t]);
    expect(await alerts()).toEqual([]);
  });

  it("warns when the latest backup failed, until one succeeds", async () => {
    const run = (outcome: "failed" | "succeeded") => recordAudit(ctx.db, { actorType: "system", action: "backup.run", args: { error: "disk full" }, outcome });
    await run("failed");
    expect(await alerts()).toMatchObject([{ level: "urgent", title: "The last backup failed", open: { kind: "settings" } }]);
    await run("succeeded");
    expect(await alerts()).toEqual([]);
  });

  it("is only for the owner", async () => {
    for (const url of ["/api/alerts", "/api/settings", "/api/services", "/api/export"]) expect((await ctx.app.inject({ method: "GET", url })).statusCode, url).toBe(401);
  });
});

describe("settings", () => {
  it("changes a budget's limit and warning mark, and logs what it was", async () => {
    const res = await owner("POST", "/api/budgets/limit", { scopeType: "provider", scopeId: "anthropic", limit: 20, warnAtPct: 70 });
    expect(res.statusCode, res.body).toBe(200);
    expect((await q("SELECT limit_amount::float AS l, warn_at_pct AS w FROM budgets WHERE scope_type = 'provider' AND scope_id = 'anthropic'"))[0]).toEqual({ l: 20, w: 70 });
    expect(await lastAudit(ctx.ownerDb)).toMatchObject({ action: "budget.limit", actor_type: "owner", args_summary: { from: 15, to: 20 } });
    for (const bad of [{ limit: -1 }, { limit: 5000 }, { warnAtPct: 0 }]) expect((await owner("POST", "/api/budgets/limit", { scopeType: "provider", scopeId: "anthropic", limit: 20, warnAtPct: 70, ...bad })).statusCode).toBe(400);
    expect((await owner("POST", "/api/budgets/limit", { scopeType: "provider", scopeId: "nobody", limit: 5, warnAtPct: 70 })).statusCode).toBe(404);
  });

  it("shows models and backups without giving away a key", async () => {
    const s = (await owner("GET", "/api/settings")).json();
    expect(s.models.map((m: { use: string }) => m.use)).toHaveLength(3);
    expect(s.backups).toMatchObject({ everyHours: 24, files: [] });
    expect(JSON.stringify(s)).not.toMatch(/password|sk-|postgres:/i);
  });

  it("makes a backup now, and says so when it fails", async () => {
    expect((await owner("POST", "/api/backups", {})).statusCode).toBe(201);
    const { backups } = (await owner("GET", "/api/settings")).json();
    expect(backups.files).toMatchObject([{ bytes: 4, automatic: false }]);
    dumpFails = true;
    const bad = await owner("POST", "/api/backups", {});
    expect(bad.statusCode).toBe(502);
    expect(bad.json().detail).toContain("disk full");
    expect(readdirSync(dir).filter((f) => f.endsWith(".part"))).toEqual([]);
    expect(await titles()).toEqual(["The last backup failed"]);
    dumpFails = false;
    await owner("POST", "/api/backups", {});
  });

  it("checks which local services answer", async () => {
    const up = http.createServer((_q2, r) => r.writeHead(404).end()).listen(0, "127.0.0.1");
    await new Promise((r) => up.once("listening", r));
    const url = `http://127.0.0.1:${(up.address() as AddressInfo).port}`;
    const list = await checkServices([{ name: "A", for: "x", url }, { name: "B", for: "y", url: "http://127.0.0.1:1" }, { name: "C", for: "z", url: null }, { name: "D", for: "key", set: true }], 1000);
    up.close();
    expect(list.map((s) => [s.name, s.state])).toEqual([["A", "running"], ["B", "not running"], ["C", "off"], ["D", "set"]]);
  });
});

describe("export", () => {
  it("packs the Town's work in one ZIP that a spreadsheet can open, without logins or keys", async () => {
    const t = (await q<{ id: string }>("INSERT INTO tasks (title, requested_by, department_id, status) VALUES ('=HYPERLINK(\"http://evil\")', 'owner', $1, 'review') RETURNING id", [staff.departmentId]))[0]!.id;
    await q("INSERT INTO task_reports (task_id, version, author_id, body_md) VALUES ($1, 1, $2, 'Old'), ($1, 2, $2, '# Fées\n\nNew text')", [t, staff.agents.researcher.id]);
    await q("INSERT INTO task_comments (task_id, body) VALUES ($1, 'Only spot, \"please\"')", [t]);
    await q("INSERT INTO task_files (task_id, name, content) VALUES ($1, '../a.txt', 'hello')", [t]);
    const res = await owner("GET", "/api/export");
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toBe("application/zip");
    expect(res.headers["content-disposition"]).toMatch(/^attachment; filename="rowjow-export-\d{4}-\d\d-\d\d\.zip"$/);
    const zip = unzipSync(new Uint8Array(res.rawPayload));
    const names = Object.keys(zip);
    for (const f of ["README.txt", "tasks.csv", "repeats.csv", "comments.csv", "projects.csv", "ideas.csv", "decisions.csv", "lessons.csv", "memories.csv", "knowledge.csv", "instructions.csv", "costs.csv", "money.csv", "bot-trades.csv", "activity.csv"]) expect(names).toContain(f);
    expect(names.every((n) => !n.includes("..") && !n.startsWith("/"))).toBe(true);
    expect(strFromU8(zip["tasks.csv"]!)).toContain(`"'=HYPERLINK(""http://evil"")"`);
    expect(strFromU8(zip["comments.csv"]!)).toContain('"Only spot, ""please"""');
    const report = names.filter((n) => n.startsWith("reports/"));
    expect(report).toHaveLength(1);
    expect(strFromU8(zip[report[0]!]!)).toContain("New text");
    expect(strFromU8(zip[names.find((n) => n.startsWith("files/"))!]!)).toBe("hello");
    const all = names.map((n) => strFromU8(zip[n]!)).join("\n");
    expect(all).not.toMatch(/argon2|token_hash|password_hash/);
    expect(all).not.toContain(staff.agents.researcher.token);
    expect(await lastAudit(ctx.ownerDb)).toMatchObject({ action: "data.export", actor_type: "owner" });
  });

  it("writes numbers as numbers and dates readably", () => {
    expect(csv([{ n: -1.5, s: "-1.5", t: "-x", d: new Date(0), j: { a: 1 }, z: null }])).toBe('\ufeffn,s,t,d,j,z\r\n-1.5,-1.5,\'-x,1970-01-01T00:00:00.000Z,"{""a"":1}",\r\n');
    expect(csv([])).toBe("\ufeff");
  });
});
