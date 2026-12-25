import type { AddressInfo } from "node:net";
import { rmSync, writeFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Playbook, SetupScore, Trade } from "@rowjow/trading-lab";
import type { ModelClient } from "../src/gateway/model.js";
import { checkIdea, playbookShadow, settle, symbolFor, type Candle } from "../src/paper/engine.js";
import { settleOpen, taskPositions, tradeEvidence } from "../src/paper/desk.js";
import type { PriceSource } from "../src/paper/prices.js";
import { setupResearchDepartment } from "../src/setup-research.js";
import { townClient } from "../../worker/src/town.js";
import { workPass } from "../../worker/src/work.js";
import { login, setup, type TestCtx } from "./helpers.js";

/**
 * Phase 7, Trading OS paper desk. Prices are scripted here (the real public
 * Bybit market data is checked by hand on the owner's PC); everything else is real.
 */

const H = 3_600_000;
const score = (asset: string, indicators: string, verdict: SetupScore["verdict"], expectancy: number): SetupScore =>
  ({ asset, indicators, verdict, expectancy, trades: 30, wins: 18, losses: 12, winRate: 0.6, recentExpectancy: expectancy, unit: "R", reason: "" });
const PLAYBOOK: Playbook = {
  generatedAt: "2026-12-14T00:00:00.000Z", tradesSeen: 90,
  keep: [score("BTCUSDT", "ROWJOW 30min", "keep", 0.4)],
  testing: [score("SOLUSDT", "AI 15min", "testing", 0.1), score("XRPUSDT", "AI 15min", "testing", -0.3)],
  dump: [score("ETHUSDT", "ROWJOW 30min", "dump", -0.5)],
  avoid: [{ asset: "SOLUSDT", indicators: "AI 15min", direction: "short", timeframe: null, session: null, trades: 5, losses: 5, lastLossAt: "2026-12-10T00:00:00Z" }],
};

/** Scripted market: a flat price per symbol, and candles that can be replaced to move the market. */
const price: Record<string, number> = { BTCUSDT: 100, SOLUSDT: 50, ETHUSDT: 10 };
/** How far each coin moved over the last 48 hours, as a fraction (0.1 = rose 10% into today's price). The desk's rule follows it; flat = no trade. */
const trend: Record<string, number> = {};
let later: Candle[] = [];
let pricesUp = true;
const prices: PriceSource = {
  enabled: true,
  candles: async (symbol, interval, opts) => {
    if (!pricesUp) throw new Error("market data down");
    const p = price[symbol];
    if (!p) throw new Error(`${symbol} is not listed`);
    if (interval === 5 && opts.start !== undefined) return later.filter((k) => k.t >= opts.start!);
    const now = Date.now();
    const n = Math.min(opts.limit, 48);
    const d = interval === 60 ? (trend[symbol] ?? 0) : 0;
    return Array.from({ length: n }, (_, i) => {
      const c = p * (1 - (d * (n - 1 - i)) / Math.max(1, n - 1));
      // Like the exchange: the last candle is the one still running.
      const step = interval * 60_000;
      return { t: (Math.floor(now / step) - (n - 1 - i)) * step, o: c, h: c * 1.01, l: c * 0.99, c };
    });
  },
};

let ideas: unknown[] = [];
let auditorSaw = "";
const model: ModelClient = {
  enabled: true,
  model: "claude-opus-5-5",
  complete: async (r) => {
    let text: string;
    if (r.system.includes("You are the Paper Trader")) text = JSON.stringify({ ideas, summary: "# Paper desk\n\nOne paper long on BTC from the range low. Paper trades only." });
    else if (r.system.includes("paper desk")) { auditorSaw = r.messages[0]!.content; text = JSON.stringify({ verdict: "accepted", notes: "Honest paper note.", issues: [] }); }
    else throw new Error(`unexpected prompt: ${r.system.slice(0, 50)}`);
    return { id: `msg_${Math.random().toString(36).slice(2)}`, model: "claude-opus-5-5", text, stopReason: "end_turn", usage: { input_tokens: 2000, output_tokens: 300 } };
  },
};

let ctx: TestCtx;
let cookie: string;
let api: string;
let staff: Awaited<ReturnType<typeof setupResearchDepartment>>;

beforeAll(async () => {
  ctx = await setup(`/tmp/rowjow-test-stop-paper-${process.pid}`, { model, prices });
  cookie = await login(ctx.app);
  await ctx.app.listen({ port: 0, host: "127.0.0.1" });
  api = `http://127.0.0.1:${(ctx.app.server.address() as AddressInfo).port}`;
  staff = await setupResearchDepartment(ctx.ownerDb);
  await ctx.ownerDb.query("INSERT INTO trading_lab_playbooks (trades_seen, playbook) VALUES (90, $1)", [JSON.stringify(PLAYBOOK)]);
});
afterAll(async () => {
  rmSync(ctx.config.STOP_FILE, { force: true });
  await ctx.close();
});

const owner = (method: "GET" | "POST", url: string, payload?: Record<string, unknown>) =>
  ctx.app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });
const trader = () => townClient(api, staff.agents.paperTrader.token);
const auditor = () => townClient(api, staff.agents.auditor.token);
const researcher = () => townClient(api, staff.agents.researcher.token);
const status = async (p: Promise<unknown>) => p.then(() => 200, (e: { status: number }) => e.status);
const idea = (asset: string, direction: "long" | "short", stop: number, target: number, indicators = "ROWJOW 30min") =>
  ({ asset, direction, indicators, stop, target, thesis: "Price held the range low twice on the hourly chart." });

async function deskTask(): Promise<string> {
  const r = await owner("POST", "/api/paper/desk/run");
  expect([200, 201]).toContain(r.statusCode);
  expect(r.json().assigned).toBe(true);
  return r.json().taskId as string;
}

describe("paper desk rules", () => {
  it("maps journal assets to exchange symbols", () => {
    expect(symbolFor("btc/usdt")).toBe("BTCUSDT");
    expect(symbolFor("MSTRUSDT")).toBe("MSTRUSDT");
    expect(symbolFor("EURUSD")).toBeNull();
  });

  it("checks sides, stop distance, reward to risk, the playbook and the desk's limits", () => {
    const none = { assets: new Set<string>(), count: 0 };
    expect(checkIdea(idea("BTCUSDT", "long", 98, 104), 100, PLAYBOOK, none)).toEqual([]);
    expect(checkIdea(idea("BTCUSDT", "long", 102, 104), 100, PLAYBOOK, none).join()).toMatch(/stop must be below/);
    expect(checkIdea(idea("BTCUSDT", "long", 99.9, 100.2), 100, PLAYBOOK, none).join()).toMatch(/between 0.2% and 10%/);
    expect(checkIdea(idea("BTCUSDT", "long", 99, 110), 100, PLAYBOOK, none).join()).toMatch(/Reward to risk is 10/);
    expect(checkIdea(idea("ETHUSDT", "long", 9.8, 10.4), 10, PLAYBOOK, none).join()).toMatch(/not a kept or promising setup/);
    expect(checkIdea(idea("XRPUSDT", "long", 0.98, 1.04, "AI 15min"), 1, PLAYBOOK, none).join()).toMatch(/not a kept or promising/);
    expect(checkIdea(idea("SOLUSDT", "short", 51, 48, "AI 15min"), 50, PLAYBOOK, none).join()).toMatch(/remembered losing pattern/);
    expect(checkIdea(idea("BTCUSDT", "long", 98, 104), 100, PLAYBOOK, { assets: new Set(["BTCUSDT"]), count: 5 })).toHaveLength(2);
  });

  it("closes at the stop when one candle touches both, at the target, or on time", () => {
    const t0 = Date.UTC(2026, 11, 14, 12);
    const pos = { direction: "long" as const, entry: 100, stop: 98, target: 104, openedAt: new Date(t0), holdUntil: new Date(t0 + 48 * H) };
    const k = (i: number, l: number, h: number, c = 100): Candle => ({ t: t0 + i * 300_000, o: 100, h, l, c });
    const now = new Date(t0 + 10 * H);
    expect(settle(pos, [k(0, 99, 101), k(1, 97, 105)], 300_000, now)).toMatchObject({ reason: "stop", r: -1, exitPrice: 98 });
    expect(settle(pos, [k(0, 99, 101), k(1, 99, 105)], 300_000, now)).toMatchObject({ reason: "target", r: 2 });
    // A candle from before the trade opened does not count.
    expect(settle(pos, [{ ...k(0, 90, 101), t: t0 - 300_000 }], 300_000, now)).toBeNull();
    // A candle still forming does not count.
    expect(settle(pos, [k(0, 97, 101)], 300_000, new Date(t0 + 60_000))).toBeNull();
    expect(settle(pos, [k(0, 99, 101, 101)], 300_000, new Date(t0 + 49 * H))).toMatchObject({ reason: "time", r: 0.5 });
    const short = { ...pos, direction: "short" as const, stop: 102, target: 96 };
    expect(settle(short, [k(0, 95, 101)], 300_000, now)).toMatchObject({ reason: "target", r: 2 });
  });

  it("forward-tests the playbook against the bot's later trades", () => {
    const t = (id: string, asset: string, r: number, at: string): Trade => ({ id, asset, direction: "long", openedAt: at, closedAt: at, pnl: r * 10, r, outcome: r > 0 ? "win" : "loss", indicators: ["ROWJOW 30min"], timeframe: null, session: null, account: null, source: "bot" });
    const s = playbookShadow(
      [t("a", "BTCUSDT", 1, "2026-12-13T00:00:00Z"), t("b", "BTCUSDT", 2, "2026-12-15T00:00:00Z"), t("c", "ETHUSDT", -1, "2026-12-15T00:00:00Z")],
      [{ createdAt: new Date("2026-12-14T00:00:00Z"), playbook: PLAYBOOK }],
    );
    expect(s).toMatchObject({ trades: 2, followed: 1, skipped: 1, unit: "R", allResult: 1, followedResult: 2, skippedResult: -1 });
  });
});

describe("Phase 7: Trading OS paper desk", () => {
  it("staffs Trading OS with a Desk Lead and a Paper Trader who cannot place real trades", async () => {
    const a = await ctx.ownerDb.query("SELECT display_name, role FROM agents WHERE department_id = $1 ORDER BY display_name", [staff.tradingId]);
    expect(a.rows).toEqual([{ display_name: "Desk Lead", role: "department_head" }, { display_name: "Paper Trader", role: "specialist" }]);
    const g = await ctx.ownerDb.query("SELECT capability FROM permission_grants WHERE agent_id = $1 AND revoked_at IS NULL ORDER BY capability", [staff.agents.paperTrader.id]);
    expect(g.rows.map((x) => x.capability)).toEqual(["doc.draft", "model.invoke", "paper.trade", "task.update"]);
    const live = await ctx.ownerDb.query("SELECT 1 FROM permission_grants WHERE capability IN ('trade.place', 'funds.transfer', 'broker.settings.change')");
    expect(live.rowCount).toBe(0);
  });

  it("opens paper trades by the desk's rule, gets reviewed, and the Town closes them at the target", async () => {
    trend.BTCUSDT = 0.1;
    trend.SOLUSDT = -0.1;
    const id = await deskTask();
    const r = await workPass(researcher(), auditor(), () => {}, { paperTrader: trader() });
    expect(r.halted).toBeNull();
    trend.BTCUSDT = 0;
    trend.SOLUSDT = 0;

    const d = (await owner("GET", `/api/tasks/${id}`)).json();
    expect(d.task.status).toBe("approved");
    expect(d.report.checks.kind).toBe("paper");
    expect(d.report.body_md).toMatch(/- \*\*BTCUSDT long\*\* on ROWJOW 30min: entry 100, stop [\d.]+, target [\d.]+ \(reward to risk 2.00\)/);
    expect(d.report.body_md).toMatch(/Paper only/);
    // SOL is falling, but a short there is a losing pattern the Lab remembers: the rule never proposes it.
    expect(d.report.body_md).toMatch(/SOLUSDT short: the Lab remembers this as a losing pattern/);
    // The desk's trades follow its fixed rule, so the Auditor approves them in code, for free.
    expect(auditorSaw).toBe("");
    expect(JSON.stringify(d)).toContain("Checked by fixed rules, without a model: BTCUSDT long");
    const paid = await ctx.ownerDb.query("SELECT 1 FROM audit_events WHERE action = 'model.invoke' AND target_id = $1", [id]);
    expect(paid.rowCount).toBe(0);

    // The evidence is the Lab's record from when the trade opened: a playbook written later changes nothing.
    const newer = await ctx.ownerDb.query<{ id: string }>("INSERT INTO trading_lab_playbooks (trades_seen, playbook, created_at) VALUES (99, $1, now() + interval '1 hour') RETURNING id", [JSON.stringify({ ...PLAYBOOK, keep: [] })]);
    const [mine] = await taskPositions(ctx.ownerDb, id);
    const seen = await tradeEvidence(ctx.ownerDb, prices, mine!);
    await ctx.ownerDb.query("DELETE FROM trading_lab_playbooks WHERE id = $1", [newer.rows[0]!.id]);
    expect(seen.setup).toMatchObject({ asset: "BTCUSDT", indicators: "ROWJOW 30min", trades: 30 });
    expect(seen.candles1h.at(-1)![0]).toBeLessThanOrEqual(mine!.opened_at.getTime());

    let desk = (await owner("GET", "/api/paper/desk")).json();
    expect(desk.open).toHaveLength(1);
    expect(desk.open[0]).toMatchObject({ asset: "BTCUSDT", direction: "long", entry: 100, mark: 100, openR: 0 });
    const target = desk.open[0].target as number;

    // The market reaches the target in a finished five-minute candle.
    const opened = new Date(desk.open[0].openedAt).getTime();
    later = [{ t: opened + 1, o: 100, h: 101, l: 99, c: 100 }, { t: opened + 300_001, o: 100, h: target + 0.5, l: 99.5, c: target }];
    const s = await settleOpen(ctx.db, prices, ctx.config.STOP_FILE, new Date(opened + 3_600_000));
    expect(s).toMatchObject({ checked: 1, closed: 1 });
    desk = (await owner("GET", "/api/paper/desk")).json();
    expect(desk.open).toHaveLength(0);
    expect(desk.closed[0]).toMatchObject({ asset: "BTCUSDT", reason: "target" });
    expect(desk.closed[0].r).toBeCloseTo(2, 1);
    expect(desk.stats).toMatchObject({ trades: 1, wins: 1 });

    const acts = (await ctx.ownerDb.query("SELECT action, outcome FROM audit_events WHERE action LIKE 'paper.%' ORDER BY seq_no")).rows;
    expect(acts).toEqual([{ action: "paper.open", outcome: "succeeded" }, { action: "paper.close", outcome: "succeeded" }]);
    expect((await ctx.ownerDb.query("SELECT * FROM audit_verify()")).rowCount).toBe(0);
    // Positions and closes are append-only.
    await expect(ctx.ownerDb.query("UPDATE paper_closes SET r = 5")).rejects.toThrow();
    await expect(ctx.ownerDb.query("DELETE FROM paper_positions")).rejects.toThrow();
  });

  it("lets the owner close a paper trade at the live price", async () => {
    trend.SOLUSDT = 0.05; // rising: the rule goes long
    await deskTask();
    await workPass(researcher(), auditor(), () => {}, { paperTrader: trader() });
    const open = (await owner("GET", "/api/paper/desk")).json().open;
    expect(open).toHaveLength(1);
    price.SOLUSDT = 50.5;
    const c = await owner("POST", `/api/paper/positions/${open[0].id}/close`);
    expect(c.json()).toMatchObject({ ok: true, exitPrice: 50.5 });
    expect(c.json().r).toBeGreaterThan(0);
    expect((await owner("POST", `/api/paper/positions/${open[0].id}/close`)).statusCode).toBe(404);
    price.SOLUSDT = 50;
    trend.SOLUSDT = 0;
  });

  it("only the Paper Trader on its own task may open paper trades, within the limits", async () => {
    ideas = [];
    const id = await deskTask();
    await ctx.ownerDb.query("UPDATE tasks SET status = 'in_progress' WHERE id = $1", [id]);
    expect(await status(townClient(api, staff.agents.producer.token).openPaper(id, [idea("BTCUSDT", "long", 98, 104)]))).toBe(404);
    expect(await status(researcher().openPaper(id, [idea("BTCUSDT", "long", 98, 104)]))).toBe(404);
    const four = Array.from({ length: 4 }, () => idea("BTCUSDT", "long", 98, 104));
    expect(await status(trader().openPaper(id, four))).toBe(400);
    // Agents cannot use the owner's desk routes.
    const asAgent = await ctx.app.inject({ method: "POST", url: "/api/paper/desk/run", headers: { authorization: `Bearer ${staff.agents.paperTrader.token}` } });
    expect([401, 403]).toContain(asAgent.statusCode);
  });

  it("stops with the emergency stop, and catches up afterwards", async () => {
    ideas = [];
    const id = await deskTask();
    await ctx.ownerDb.query("UPDATE tasks SET status = 'in_progress' WHERE id = $1", [id]);
    writeFileSync(ctx.config.STOP_FILE, "stop");
    expect(await status(trader().openPaper(id, [idea("BTCUSDT", "long", 98, 104)]))).toBe(409);
    expect(await settleOpen(ctx.db, prices, ctx.config.STOP_FILE)).toMatchObject({ checked: 0 });
    rmSync(ctx.config.STOP_FILE, { force: true });
    const out = await trader().openPaper(id, [idea("BTCUSDT", "long", 98, 104)]);
    expect(out.opened).toHaveLength(1);
    // Market data down: the desk keeps the trade open and says so, no crash.
    pricesUp = false;
    const s = await settleOpen(ctx.db, prices, ctx.config.STOP_FILE);
    expect(s.closed).toBe(0);
    expect(s.errors[0]).toMatch(/market data down/);
    pricesUp = true;
  });

  it("waits for free while trades are open, and looks again only after one closes", async () => {
    const open = (await owner("GET", "/api/paper/desk")).json().open;
    expect(open).toHaveLength(1);
    // The desk's last look, after every close so far.
    const first = await deskTask();
    await ctx.ownerDb.query("UPDATE tasks SET status = 'in_progress' WHERE id = $1", [first]);
    await trader().submitPaper(first, "# Paper desk\n\nLooked; nothing new.");
    await ctx.ownerDb.query("UPDATE tasks SET status = 'completed', reviewer_outcome = '{\"verdict\":\"accepted\",\"notes\":\"\"}' WHERE id = $1", [first]);
    // A desk task the Town made by itself (not the owner) while a trade is open: no fresh look, no prices fetched.
    const id = await deskTask();
    await ctx.ownerDb.query("UPDATE tasks SET requested_by = 'system', status = 'in_progress' WHERE id = $1", [id]);
    const b = await trader().paperBrief(id);
    expect(b).toMatchObject({ look: false, closedSinceLastLook: 0, markets: [] });
    await trader().submitPaper(id, "# Waiting on open paper trades\n\nNothing new.");
    await ctx.ownerDb.query("UPDATE tasks SET status = 'completed', reviewer_outcome = '{\"verdict\":\"accepted\",\"notes\":\"\"}' WHERE id = $1", [id]);

    // The stop is hit: the Town closes it and asks the desk to look again.
    const opened = new Date(open[0].openedAt).getTime();
    later = [{ t: opened + 1, o: 100, h: 100.5, l: 97, c: 97.5 }];
    const s = await settleOpen(ctx.db, prices, ctx.config.STOP_FILE, new Date(opened + 3_600_000));
    expect(s).toMatchObject({ closed: 1 });
    const next = await ctx.ownerDb.query("SELECT id, requested_by, status, assignees FROM tasks WHERE title LIKE 'Paper desk:%' ORDER BY created_at DESC LIMIT 1");
    expect(next.rows[0]).toMatchObject({ requested_by: "system", status: "assigned", assignees: [staff.agents.paperTrader.id] });
    const again = await trader().paperBrief(next.rows[0].id);
    expect(again).toMatchObject({ look: true, closedSinceLastLook: 1 });
    // Never two desk tasks waiting at once.
    const dup = await owner("POST", "/api/paper/desk/run");
    expect(dup.statusCode).toBe(200);
    expect(dup.json()).toMatchObject({ taskId: next.rows[0].id, existing: true });
  });

  it("serves candles so the owner can watch a paper trade live", async () => {
    const p = (await owner("GET", "/api/paper/desk")).json().closed[0];
    const c = await owner("GET", `/api/paper/positions/${p.id}/candles`);
    expect(c.statusCode).toBe(200);
    expect(c.json().symbol).toBe("BTCUSDT");
    expect(Array.isArray(c.json().candles)).toBe(true);
    const asAgent = await ctx.app.inject({ method: "GET", url: `/api/paper/positions/${p.id}/candles`, headers: { authorization: `Bearer ${staff.agents.paperTrader.token}` } });
    expect([401, 403]).toContain(asAgent.statusCode);
  });

  it("is switched off cleanly without market data", async () => {
    const off = await setup(`/tmp/rowjow-test-stop-paper-off-${process.pid}`);
    try {
      const c = await login(off.app);
      const d = await off.app.inject({ method: "GET", url: "/api/paper/desk", headers: { cookie: c } });
      expect(d.json()).toMatchObject({ enabled: false, open: [], stats: { trades: 0 } });
    } finally {
      await off.close();
    }
  });
});
