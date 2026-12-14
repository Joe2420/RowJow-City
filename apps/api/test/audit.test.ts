import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { recordAudit } from "../src/audit.js";
import { APP_URL, login, setup, type TestCtx } from "./helpers.js";

let ctx: TestCtx;
beforeAll(async () => {
  ctx = await setup();
});
afterAll(async () => ctx.close());

describe("audit log", () => {
  it("chains every event to the previous one and verifies clean", async () => {
    for (let i = 0; i < 5; i++) await recordAudit(ctx.db, { actorType: "system", action: "test.event", args: { i }, outcome: "succeeded" });
    const rows = (await ctx.ownerDb.query("SELECT seq_no, prev_hash, hash FROM audit_events ORDER BY seq_no")).rows;
    for (let i = 1; i < rows.length; i++) {
      expect(Number(rows[i].seq_no)).toBe(Number(rows[i - 1].seq_no) + 1);
      expect(rows[i].prev_hash).toBe(rows[i - 1].hash);
    }
    const cookie = await login(ctx.app);
    const res = await ctx.app.inject({ method: "GET", url: "/api/audit/verify", headers: { cookie } });
    expect(res.json()).toEqual({ intact: true });
  });

  it("keeps the chain intact under concurrent writers", async () => {
    await Promise.all(Array.from({ length: 30 }, (_, i) => recordAudit(ctx.db, { actorType: "system", action: "test.concurrent", args: { i }, outcome: "succeeded" })));
    expect((await ctx.ownerDb.query("SELECT * FROM audit_verify()")).rowCount).toBe(0);
  });

  it("refuses UPDATE, DELETE and TRUNCATE, even for the database owner", async () => {
    await expect(ctx.ownerDb.query("UPDATE audit_events SET outcome = 'succeeded'")).rejects.toThrow(/append-only/);
    await expect(ctx.ownerDb.query("DELETE FROM audit_events")).rejects.toThrow(/append-only/);
    await expect(ctx.ownerDb.query("TRUNCATE audit_events")).rejects.toThrow(/append-only/);
  });

  it("the app role has no UPDATE or DELETE privilege on the audit log at all", async () => {
    const app = new pg.Client({ connectionString: APP_URL });
    await app.connect();
    try {
      await expect(app.query("UPDATE audit_events SET outcome = 'succeeded'")).rejects.toThrow(/permission denied/);
      await expect(app.query("DELETE FROM audit_events")).rejects.toThrow(/permission denied/);
      await expect(app.query("DROP TABLE audit_events")).rejects.toThrow(/must be owner/);
    } finally {
      await app.end();
    }
  });

  it("detects tampering if someone bypasses the triggers", async () => {
    await ctx.ownerDb.query("ALTER TABLE audit_events DISABLE TRIGGER audit_events_no_update");
    await ctx.ownerDb.query("UPDATE audit_events SET outcome = 'failed' WHERE seq_no = 2");
    await ctx.ownerDb.query("ALTER TABLE audit_events ENABLE TRIGGER audit_events_no_update");
    const broken = await ctx.ownerDb.query("SELECT * FROM audit_verify()");
    expect(broken.rows[0]).toMatchObject({ seq_no: "2", problem: "hash does not match contents" });
  });

  it("redacts secrets from audit arguments", async () => {
    await recordAudit(ctx.db, { actorType: "system", action: "test.redact", args: { apiKey: "abc", note: "key sk-ant-REDACTMEREDACTMEREDACTME here" }, outcome: "succeeded" });
    const row = (await ctx.ownerDb.query("SELECT args_summary FROM audit_events ORDER BY seq_no DESC LIMIT 1")).rows[0];
    expect(row.args_summary).toEqual({ apiKey: "[redacted]", note: "key [redacted] here" });
  });
});
