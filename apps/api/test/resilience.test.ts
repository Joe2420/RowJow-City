import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { recordAudit } from "../src/audit.js";
import { autoBackup, type Dump } from "../src/auto-backup.js";
import { withTransaction } from "../src/db.js";
import { setupResearchDepartment } from "../src/setup-research.js";
import { login, setup, type TestCtx } from "./helpers.js";

/** Failure drills (Phase 9): the database goes away and comes back, a year of work, and backups that make themselves. */
let ctx: TestCtx;
let cookie: string;
beforeAll(async () => {
  ctx = await setup(`/tmp/rowjow-test-stop-res-${process.pid}`);
  cookie = await login(ctx.app);
  await ctx.app.listen({ port: 0, host: "127.0.0.1" });
});
afterAll(async () => {
  rmSync(ctx.config.STOP_FILE, { force: true });
  await ctx.close();
});

/** What a database restart does to the API: every connection it has is cut. */
const cutConnections = () => ctx.ownerDb.query("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid()");
const until = async (ok: () => boolean, ms = 8000) => { const end = Date.now() + ms; while (!ok() && Date.now() < end) await new Promise((r) => setTimeout(r, 25)); };

describe("the database restarts while the Town runs", () => {
  it("the API survives, idle or in the middle of a change, and answers again", async () => {
    await ctx.db.query("SELECT 1");
    await expect(withTransaction(ctx.db, async (tx) => {
      await cutConnections();
      await new Promise((r) => setTimeout(r, 100));
      await tx.query("SELECT 1");
    })).rejects.toThrow();
    for (let i = 0; i < 12; i++) expect((await ctx.db.query("SELECT 1 AS one")).rows[0]).toEqual({ one: 1 });
    expect((await ctx.app.inject({ method: "GET", url: "/api/me", headers: { cookie } })).statusCode).toBe(200);
  });

  it("the console's live view goes on by itself, with nothing missed", async () => {
    const port = (ctx.app.server.address() as AddressInfo).port;
    let seen = "";
    const req = http.get({ port, host: "127.0.0.1", path: "/api/events", headers: { cookie } }, (res) => { res.on("data", (d: Buffer) => { seen += d.toString(); }); });
    try {
      await until(() => seen.includes(": ready"));
      await cutConnections();
      // Written while nobody is listening.
      await ctx.ownerDb.query("INSERT INTO audit_events (actor_type, action, outcome) VALUES ('system', 'drill.while_away', 'succeeded')");
      await until(() => seen.includes("drill.while_away"));
      expect(seen).toContain("drill.while_away");
      await recordAudit(ctx.db, { actorType: "system", action: "drill.after", outcome: "succeeded" });
      await until(() => seen.includes("drill.after"));
      expect(seen.match(/"drill\.after"/g)).toHaveLength(1);
      expect(seen.match(/"drill\.while_away"/g)).toHaveLength(1);
    } finally {
      req.destroy();
    }
  });
});

describe("a year of tasks", () => {
  it("sends the console every open task but only the latest finished ones", async () => {
    await setupResearchDepartment(ctx.ownerDb);
    await ctx.ownerDb.query(`INSERT INTO tasks (title, requested_by, department_id, status, reviewer_outcome, created_at, updated_at)
      SELECT 'Old ' || g, 'owner:x', (SELECT id FROM departments LIMIT 1), CASE WHEN g = 1 THEN 'blocked' ELSE 'completed' END, '{}', now() - interval '1 year', now() - g * interval '1 hour' FROM generate_series(1, 620) g`);
    const get = async (url: string) => (await ctx.app.inject({ method: "GET", url, headers: { cookie } })).json() as Array<{ title: string; status: string }>;
    const some = await get("/api/tasks");
    expect(some).toHaveLength(501);
    expect(some.map((t) => t.title)).toEqual(expect.arrayContaining(["Old 1", "Old 2", "Old 501"]));
    expect(some.some((t) => t.title === "Old 502")).toBe(false);
    expect(await get("/api/tasks?all=true")).toHaveLength(620);
    expect(await get("/api/tasks?status=completed")).toHaveLength(619);
  });
});

describe("automatic backups", () => {
  const write: Dump = async (file) => writeFileSync(file, "dump");
  const HOUR = 3_600_000;
  it("makes one a day, keeps the newest 14, and never touches backups made by hand", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "rowjow-auto-"));
    try {
      writeFileSync(path.join(dir, "rowjow-by-hand.dump"), "mine");
      const start = Date.parse("2027-01-01T03:00:00Z");
      expect((await autoBackup({ dir, dump: write, everyHours: 24, now: new Date(start) })).file).toMatch(/rowjow-auto-2027-01-01T03-00-00-000Z\.dump$/);
      expect((await autoBackup({ dir, dump: write, everyHours: 24, now: new Date(start + 23 * HOUR) })).file).toBeNull();
      for (let d = 1; d < 20; d++) await autoBackup({ dir, dump: write, everyHours: 24, now: new Date(start + d * 24 * HOUR) });
      const files = readdirSync(dir).sort();
      expect(files.filter((f) => f.startsWith("rowjow-auto-"))).toHaveLength(14);
      expect(files).toContain("rowjow-auto-2027-01-20T03-00-00-000Z.dump");
      expect(readFileSync(path.join(dir, "rowjow-by-hand.dump"), "utf8")).toBe("mine");
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  it("a failed or empty backup leaves no file that looks good, and removes no older one", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "rowjow-auto-"));
    try {
      for (let d = 1; d <= 14; d++) writeFileSync(path.join(dir, `rowjow-auto-2027-01-${String(d).padStart(2, "0")}T03-00-00-000Z.dump`), "ok");
      const at = { dir, everyHours: 24, now: new Date("2027-02-01T03:00:00Z") };
      await expect(autoBackup({ ...at, dump: async (f) => { writeFileSync(f, "half"); throw new Error("disk full"); } })).rejects.toThrow("disk full");
      await expect(autoBackup({ ...at, dump: async (f) => writeFileSync(f, "") })).rejects.toThrow("empty");
      expect(readdirSync(dir)).toHaveLength(14);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
