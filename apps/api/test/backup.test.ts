import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { recordAudit } from "../src/audit.js";
import { APP_URL, OWNER_URL, setup, type TestCtx } from "./helpers.js";

// Needs local Postgres client tools (PG_BIN_DIR), as in CI. On joe's PC the
// same scripts run through Docker instead.
const run = process.env.PG_BIN_DIR ? describe : describe.skip;

let ctx: TestCtx;
beforeAll(async () => {
  if (process.env.PG_BIN_DIR) ctx = await setup();
});
afterAll(async () => ctx?.close());

run("backup and restore (Phase 2 acceptance: backup restored once)", () => {
  it("backs up, restores into a separate database, and the restored audit chain verifies", async () => {
    for (let i = 0; i < 10; i++) await recordAudit(ctx.db, { actorType: "system", action: "test.backup", args: { i }, outcome: "succeeded" });
    const dir = mkdtempSync(path.join(tmpdir(), "rowjow-backup-"));
    const env = { ...process.env, DATABASE_URL: OWNER_URL, APP_DATABASE_URL: APP_URL, BACKUP_DIR: dir };
    const tsx = path.resolve("node_modules/.bin/tsx");
    execFileSync(tsx, ["src/cli/backup.ts"], { env, stdio: "pipe" });
    const file = path.join(dir, readdirSync(dir)[0]!);
    const out = execFileSync(tsx, ["src/cli/restore.ts", file, "rowjow_restore_check"], { env, encoding: "utf8" });
    // Every migration file is applied (counted, so new migrations from any thread do not break this test).
    const migrations = readdirSync(path.join(import.meta.dirname, "..", "migrations")).filter((f) => f.endsWith(".sql")).length;
    expect(out).toMatch(new RegExp(`${migrations} migrations, \\d+ audit events`));
    expect(out).toContain("Audit chain check passed.");
  });

  it("refuses to restore over the live database", () => {
    const env = { ...process.env, DATABASE_URL: OWNER_URL, APP_DATABASE_URL: APP_URL };
    const live = new URL(OWNER_URL).pathname.slice(1);
    expect(() => execFileSync(path.resolve("node_modules/.bin/tsx"), ["src/cli/restore.ts", "package.json", live], { env, stdio: "pipe" })).toThrow();
  });
});
