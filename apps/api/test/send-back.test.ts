import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { SEND_BACKS } from "../src/routes/tasks.js";
import { setupResearchDepartment, type StaffResult } from "../src/setup-research.js";
import { login, setup, type TestCtx } from "./helpers.js";

/**
 * The Auditor can't send work back for ever. On 29 December the paper desk handed in the same text again
 * and again, 15 seconds apart, and every review was paid.
 */
const STOP = `/tmp/rowjow-send-back-stop-${process.pid}`;
let ctx: TestCtx;
let cookie: string;
let staff: StaffResult;
let id: string;
let version: number;
const q = async <T>(sql: string, p: unknown[] = []): Promise<T[]> => (await ctx.ownerDb.query(sql, p)).rows as T[];
const get = async () => (await q<{ status: string; reviewer_outcome: { verdict: string; notes: string } | null }>("SELECT status, reviewer_outcome FROM tasks WHERE id = $1", [id]))[0]!;
const move = (who: "researcher" | "auditor", to: string, body: object = {}) => ctx.app.inject({
  method: "POST", url: `/agent/tasks/${id}/transition`, headers: { authorization: `Bearer ${staff.agents[who].token}` }, payload: { to, ...body } });
const handIn = async (text: string) => {
  await q("INSERT INTO task_reports (task_id, version, author_id, body_md) VALUES ($1, $2, $3, $4)", [id, ++version, staff.agents.researcher.id, text]);
  expect((await move("researcher", "review")).statusCode).toBe(200);
};
const sendBack = async () => {
  const r = await move("auditor", "in_progress", { reviewerOutcome: { verdict: "changes_requested", notes: "Fix the numbers." } });
  expect(r.statusCode).toBe(200);
  return get();
};

beforeAll(async () => {
  ctx = await setup(STOP);
  cookie = await login(ctx.app);
  staff = await setupResearchDepartment(ctx.ownerDb);
});
afterAll(async () => ctx.close());
beforeEach(async () => {
  version = 0;
  id = (await q<{ id: string }>("INSERT INTO tasks (title, requested_by, department_id, status, assignees) VALUES ('Compare', 'system:test', $1, 'in_progress', $2) RETURNING id", [staff.departmentId, [staff.agents.researcher.id]]))[0]!.id;
});

describe("work that is sent back", () => {
  it("ends when the same text comes in again", async () => {
    await handIn("Same text");
    expect((await sendBack()).status).toBe("in_progress");
    await handIn("Same text ");
    const t = await sendBack();
    expect(t.status).toBe("rejected");
    expect(t.reviewer_outcome).toMatchObject({ verdict: "rejected", notes: expect.stringMatching(/same text again.*Fix the numbers\./s) });
  });

  it("ends after a few rounds that don't pass, and the owner can start it fresh", async () => {
    for (let i = 0; i < SEND_BACKS; i++) {
      await handIn(`Text ${i}`);
      expect((await sendBack()).status).toBe("in_progress");
    }
    await handIn("Last text");
    const t = await sendBack();
    expect(t.status).toBe("rejected");
    expect(t.reviewer_outcome!.notes).toMatch(new RegExp(`sent back ${SEND_BACKS} times.*Fix the numbers\\.`, "s"));
  });

  it("counts from the owner's last word", async () => {
    for (let i = 0; i < SEND_BACKS; i++) { await handIn(`Text ${i}`); await sendBack(); }
    await handIn("Another");
    const redo = await ctx.app.inject({ method: "POST", url: `/api/tasks/${id}/transition`, headers: { cookie }, payload: { to: "in_progress", note: "Add fees." } });
    expect(redo.statusCode).toBe(200);
    await handIn("With fees");
    expect((await sendBack()).status).toBe("in_progress");
  });

  it("isn't offered for a paid review while its department is stopped", async () => {
    await handIn("Text");
    const offered = async () => ((await ctx.app.inject({ method: "GET", url: "/agent/tasks", headers: { authorization: `Bearer ${staff.agents.auditor.token}` } })).json() as Array<{ id: string }>).some((t) => t.id === id);
    expect(await offered()).toBe(true);
    await q("INSERT INTO kill_switches (scope_type, scope_id, active, reason, set_by) VALUES ('department', $1, true, 'test', 'test')", [staff.departmentId]);
    expect(await offered()).toBe(false);
    await q("DELETE FROM kill_switches WHERE reason = 'test'");
  });
});
