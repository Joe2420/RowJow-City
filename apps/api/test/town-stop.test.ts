import { afterAll, beforeAll, expect, it } from "vitest";
import { lastAudit, login, setup, type TestCtx } from "./helpers.js";

/** The owner stops the Town from Settings, for a game for example. */
let ctx: TestCtx;
let cookie: string;
let kept = true;
const asked: Array<number | null> = [];
const stop = (hours: unknown, headers: Record<string, string> = { cookie }) => ctx.app.inject({ method: "POST", url: "/api/town/stop", headers, payload: { hours } });

beforeAll(async () => {
  ctx = await setup(undefined, { keeper: { running: async () => kept, stop: async (hours) => { asked.push(hours); } } });
  cookie = await login(ctx.app);
});
afterAll(() => ctx.close());

it("answers first and stops after that, with a line in the audit log", async () => {
  expect((await ctx.app.inject({ method: "GET", url: "/api/town", headers: { cookie } })).json()).toEqual({ kept: true });
  const r = await stop(3);
  expect(r.statusCode).toBe(202);
  expect(Math.abs(Date.parse(r.json().until) - Date.now() - 3 * 3_600_000)).toBeLessThan(60_000);
  expect(asked).toEqual([]);
  expect(await lastAudit(ctx.ownerDb)).toMatchObject({ action: "town.stop", actor_type: "owner" });
  await expect.poll(() => asked, { timeout: 3000 }).toEqual([3]);
  expect((await stop(null)).json().until).toBeNull();
  await expect.poll(() => asked, { timeout: 3000 }).toEqual([3, null]);
});

it("refuses without a login, with a strange length, and when nobody could start it again", async () => {
  expect((await stop(3, {})).statusCode).toBe(401);
  expect((await stop(0)).statusCode).toBe(400);
  expect((await stop(100)).statusCode).toBe(400);
  kept = false;
  expect((await stop(3)).statusCode).toBe(409);
});
