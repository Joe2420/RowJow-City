import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import type { AppDeps } from "../app.js";
import { recordAudit } from "../audit.js";
import { requireAgent, requireOwner } from "../auth.js";
import { withTransaction } from "../db.js";
import { DESK_RULES, candidateSetups, checkIdea, resultR, symbolFor } from "../paper/engine.js";
import { allStats, closedPositions, holdUntil, lastPrice, latestPlaybook, openPositions, recordClose, settleOpen, shadow, taskPositions, type PositionRow } from "../paper/desk.js";
import { PriceError } from "../paper/prices.js";
import { transitionTask } from "./tasks.js";
import { authorise, refuse, taskFor, taskTarget } from "./gateway.js";

/**
 * Trading OS paper desk (Phase 7). The Paper Trader reads the Lab's setups
 * and public market prices, proposes paper trades, and the Town checks each
 * one against fixed rules before opening it. The Town closes them later.
 * Paper only: no broker, no key, no order. trade.place stays blocked (G6).
 */

const Uuid = z.object({ id: z.string().uuid() });
const IdeaBody = z.object({
  asset: z.string().trim().min(2).max(40),
  direction: z.enum(["long", "short"]),
  indicators: z.string().trim().min(1).max(400),
  stop: z.number().positive().finite(),
  target: z.number().positive().finite(),
  thesis: z.string().trim().min(10).max(1000),
});
const OpenBody = z.object({ ideas: z.array(IdeaBody).min(1).max(DESK_RULES.perTask) });
const SubmitBody = z.object({ summaryMd: z.string().min(20).max(20_000) });

export const DESK_TASK = {
  title: "Paper desk: look for paper trades on the Lab's best setups",
  purpose: "Test the Trading Lab's kept and promising setups with paper trades on live public prices, so we learn whether they hold up before the bot relies on them. Paper only.",
  acceptance: [
    "Look at each candidate setup and its recent price action.",
    "Open up to 3 paper trades where the setup and the chart agree, each with a stop, a target and a short reason.",
    "Opening none is fine when nothing fits; say why.",
    "Hand in a short note on what was opened and why.",
  ].join("\n"),
};

const view = (p: PositionRow) => ({
  id: p.id, taskId: p.task_id, asset: p.asset, symbol: p.symbol, direction: p.direction, indicators: p.indicators,
  entry: p.entry, stop: p.stop, target: p.target, riskUsd: p.risk_usd, thesis: p.thesis, openedAt: p.opened_at, holdUntil: p.hold_until,
  closedAt: p.closed_at, exitPrice: p.exit_price, reason: p.reason, r: p.r, pnlUsd: p.pnl_usd,
});

export function agentPaperRoutes({ config, db, prices }: AppDeps): FastifyPluginAsync {
  const usdPerEur = config.USD_PER_EUR;
  return async (app) => {
    app.addHook("preHandler", requireAgent(db));
    const me = (req: { principal: { id: string } | null }) => req.principal!.id;
    async function progress(agentId: string, taskId: string, step: string) {
      const r = await db.query("UPDATE tasks SET status_note = $2, updated_at = now() WHERE id = $1 AND status = 'in_progress'", [taskId, step.slice(0, 200)]);
      if (r.rowCount) await recordAudit(db, { actorType: "agent", actorId: agentId, action: "task.progress", targetType: "task", targetId: taskId, args: { step: step.slice(0, 200) }, outcome: "succeeded" });
    }

    // The brief: the setups worth testing, recent prices for each, and the desk's book.
    app.get("/paper/:id/brief", async (req, reply) => {
      const agentId = me(req);
      const { id } = Uuid.parse(req.params);
      const on = await taskFor(db, agentId, id);
      if (!on) return refuse(reply, "task_not_found_or_not_yours");
      await progress(agentId, id, "Reading the Lab's setups and market prices");
      const playbook = await latestPlaybook(db);
      const open = await openPositions(db);
      // The Paper Trader skips coins it already holds; the Auditor sees every setup.
      const busy = on.reviewing ? new Set<string>() : new Set(open.map((p) => p.asset.toUpperCase()));
      const setups = candidateSetups(playbook).filter((s) => !busy.has(s.asset)).slice(0, 8);
      const markets: Array<{ asset: string; symbol: string; price: number; candles1h: Array<[number, number, number, number, number]> }> = [];
      const unavailable: string[] = [];
      if (prices.enabled) {
        for (const sym of [...new Set(setups.map((s) => s.asset))]) {
          const symbol = symbolFor(sym)!;
          try {
            const k = await prices.candles(symbol, 60, { limit: 48 });
            const price = await lastPrice(prices, symbol);
            markets.push({ asset: sym, symbol, price, candles1h: k.map((c) => [c.t, c.o, c.h, c.l, c.c]) });
          } catch (e) {
            unavailable.push(`${sym}: ${(e as Error).message}`);
          }
        }
      }
      return {
        enabled: prices.enabled,
        rules: DESK_RULES,
        playbookAt: playbook?.generatedAt ?? null,
        setups: setups.map((s) => ({ asset: s.asset, indicators: s.indicators, verdict: s.verdict, trades: s.trades, winRate: s.winRate, expectancy: s.expectancy, recentExpectancy: s.recentExpectancy, unit: s.unit })),
        avoid: (playbook?.avoid ?? []).slice(0, 30).map((p) => ({ asset: p.asset, indicators: p.indicators, direction: p.direction, losses: p.losses, trades: p.trades })),
        markets,
        unavailable,
        open: open.map(view),
        recent: (await closedPositions(db, 20)).map(view),
        stats: await allStats(db),
        mine: (await taskPositions(db, id)).map(view),
      };
    });

    // Open paper trades. Each idea is checked by the Town at the live price; only valid ones open.
    app.post("/paper/:id/open", async (req, reply) => {
      const agentId = me(req);
      const { id } = Uuid.parse(req.params);
      const b = OpenBody.parse(req.body);
      if (!prices.enabled) return reply.code(424).send({ error: "paper_off", detail: "The paper desk is switched off (PAPER=off)." });
      const auth = await withTransaction(db, async (tx) => {
        const on = await taskFor(tx, agentId, id);
        if (!on || on.reviewing || !["assigned", "in_progress"].includes(on.task.status)) return { ok: false as const, reason: "task_not_found_or_not_yours" };
        const a = await authorise(tx, agentId, config.STOP_FILE, usdPerEur, { capability: "paper.trade", scope: { type: "department", id: on.task.department_id }, payload: { taskId: id, ideas: b.ideas.length }, target: taskTarget(on.task) });
        return a.ok ? { ok: true as const } : a;
      });
      if (!auth.ok) return refuse(reply, auth.reason);
      const already = (await taskPositions(db, id)).length;
      if (already + b.ideas.length > DESK_RULES.perTask) return reply.code(409).send({ error: "too_many_ideas", detail: `A task may open at most ${DESK_RULES.perTask} paper trades.` });

      const playbook = await latestPlaybook(db);
      const opened: ReturnType<typeof view>[] = [];
      const refused: Array<{ asset: string; direction: string; problems: string[] }> = [];
      for (const idea of b.ideas) {
        const asset = idea.asset.toUpperCase();
        const symbol = symbolFor(asset);
        let price = 0;
        if (symbol) {
          try { price = await lastPrice(prices, symbol); } catch (e) { refused.push({ asset, direction: idea.direction, problems: [(e as Error).message] }); continue; }
        }
        const open = await openPositions(db);
        const problems = symbol ? checkIdea({ ...idea, asset }, price, playbook, { assets: new Set(open.map((p) => p.asset.toUpperCase())), count: open.length }) : [`${asset} is not a USDT or USDC pair the desk can price.`];
        if (problems.length) {
          refused.push({ asset, direction: idea.direction, problems });
          await recordAudit(db, { actorType: "agent", actorId: agentId, action: "paper.open", targetType: "task", targetId: id, args: { asset, direction: idea.direction, problems, paper: true }, outcome: "refused" });
          continue;
        }
        const now = new Date();
        const r = await db.query(
          `INSERT INTO paper_positions (task_id, agent_id, asset, symbol, direction, indicators, entry, stop, target, risk_usd, thesis, opened_at, hold_until)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
          [id, agentId, asset, symbol, idea.direction, idea.indicators, price, idea.stop, idea.target, DESK_RULES.riskUsd, idea.thesis, now, holdUntil(now)],
        );
        const pid = (r.rows[0] as { id: string }).id;
        await recordAudit(db, {
          actorType: "agent", actorId: agentId, action: "paper.open", targetType: "paper_position", targetId: pid,
          args: { taskId: id, asset, direction: idea.direction, entry: price, stop: idea.stop, target: idea.target, paper: true }, outcome: "succeeded",
        });
        const row = (await taskPositions(db, id)).find((p) => p.id === pid)!;
        opened.push(view(row));
      }
      return { opened, refused };
    });

    // Hand in: the Paper Trader's note plus the trades the Town actually opened.
    app.post("/paper/:id/submit", async (req, reply) => {
      const agentId = me(req);
      const { id } = Uuid.parse(req.params);
      const b = SubmitBody.parse(req.body);
      const on = await withTransaction(db, async (tx) => {
        const t = await taskFor(tx, agentId, id);
        if (!t || t.reviewing || !["assigned", "in_progress"].includes(t.task.status)) return { ok: false as const, reason: "task_not_found_or_not_yours" };
        const a = await authorise(tx, agentId, config.STOP_FILE, usdPerEur, { capability: "doc.draft", scope: { type: "department", id: t.task.department_id }, payload: { taskId: id, op: "submit" }, target: taskTarget(t.task) });
        return a.ok ? { ok: true as const } : a;
      });
      if (!on.ok) return refuse(reply, on.reason);
      const mine = await taskPositions(db, id);
      const rows = mine.map((p) => `- **${p.asset} ${p.direction}** on ${p.indicators}: entry ${p.entry}, stop ${p.stop}, target ${p.target} (reward to risk ${(Math.abs(p.target - p.entry) / Math.abs(p.entry - p.stop)).toFixed(2)})`);
      const body = [
        b.summaryMd.trim(),
        "",
        "## Paper trades opened by the Town",
        mine.length ? rows.join("\n") : "None. The desk opened no paper trades for this task.",
        "",
        `Paper only: each trade risks a notional $${DESK_RULES.riskUsd} (1R), entries are the live public price when opened, and the Town closes them at the stop, the target, or after ${DESK_RULES.maxHoldHours} hours. No order is sent anywhere.`,
        "",
        ...mine.flatMap((p) => [`**${p.asset} ${p.direction}**: ${p.thesis}`, ""]),
      ].join("\n");
      const checks = { kind: "paper" as const, ok: true, problems: [] as string[], positions: mine.map((p) => p.id) };
      const row = await withTransaction(db, async (tx) => {
        const v = await tx.query<{ n: number }>("SELECT COALESCE(max(version), 0) + 1 AS n FROM task_reports WHERE task_id = $1", [id]);
        const r = await tx.query("INSERT INTO task_reports (task_id, version, author_id, body_md, checks) VALUES ($1, $2, $3, $4, $5) RETURNING id, version, checks", [id, v.rows[0]!.n, agentId, body, JSON.stringify(checks)]);
        await recordAudit(tx, { actorType: "agent", actorId: agentId, action: "report.submit", targetType: "task", targetId: id, args: { version: v.rows[0]!.n, kind: "paper", positions: mine.length }, outcome: "succeeded" });
        return r.rows[0];
      });
      return reply.code(201).send(row);
    });
  };
}

export function ownerPaperRoutes({ config, db, prices }: AppDeps): FastifyPluginAsync {
  return async (app) => {
    app.addHook("preHandler", requireOwner(db));
    const owner = (req: { principal: { id: string } | null }) => req.principal!.id;

    // The desk: open trades with their live result, closed trades, totals, and the playbook's forward test.
    app.get("/paper/desk", async () => {
      await settleOpen(db, prices, config.STOP_FILE).catch(() => undefined);
      const open = await openPositions(db);
      const marks = new Map<string, number>();
      if (prices.enabled) {
        for (const s of new Set(open.map((p) => p.symbol))) {
          try { marks.set(s, await lastPrice(prices, s)); } catch { /* shown without a live result */ }
        }
      }
      return {
        enabled: prices.enabled,
        rules: DESK_RULES,
        open: open.map((p) => {
          const m = marks.get(p.symbol);
          return { ...view(p), mark: m ?? null, openR: m ? resultR(p, m) : null };
        }),
        closed: (await closedPositions(db, 50)).map(view),
        stats: await allStats(db),
        shadow: await shadow(db),
      };
    });

    // Ask the Paper Trader to look for paper trades now.
    app.post("/paper/desk/run", async (req, reply) => {
      const out = await withTransaction(db, async (tx) => {
        const d = await tx.query<{ id: string }>("SELECT id FROM departments WHERE name = 'Trading OS'");
        if (!d.rows[0]) return null;
        const t = await tx.query<{ id: string }>(
          "INSERT INTO tasks (title, purpose, acceptance_criteria, requested_by, department_id) VALUES ($1, $2, $3, $4, $5) RETURNING id",
          [DESK_TASK.title, DESK_TASK.purpose, DESK_TASK.acceptance, `owner:${owner(req)}`, d.rows[0].id],
        );
        const id = t.rows[0]!.id;
        await recordAudit(tx, { actorType: "owner", actorId: owner(req), action: "task.create", targetType: "task", targetId: id, args: { title: DESK_TASK.title, via: "paper.desk" }, outcome: "succeeded" });
        const ready = await transitionTask(tx, config.STOP_FILE, id, "ready", { kind: "owner" }, { actorType: "owner", actorId: owner(req) });
        const worker = await tx.query<{ id: string }>("SELECT id FROM agents WHERE department_id = $1 AND status = 'active' AND role = 'specialist' ORDER BY created_at LIMIT 1", [d.rows[0].id]);
        let assigned = false;
        if (ready.ok && worker.rows[0]) {
          await tx.query("UPDATE tasks SET assignees = $2 WHERE id = $1", [id, [worker.rows[0].id]]);
          assigned = (await transitionTask(tx, config.STOP_FILE, id, "assigned", { kind: "owner" }, { actorType: "owner", actorId: owner(req) })).ok;
        }
        return { taskId: id, assigned };
      });
      if (!out) return reply.code(404).send({ error: "no_trading_os_department" });
      return reply.code(201).send(out);
    });

    // Close a paper trade now, at the live price.
    app.post("/paper/positions/:id/close", async (req, reply) => {
      const { id } = Uuid.parse(req.params);
      const p = (await openPositions(db)).find((x) => x.id === id);
      if (!p) return reply.code(404).send({ error: "no_open_position" });
      let price: number;
      try { price = await lastPrice(prices, p.symbol); } catch (e) {
        return reply.code(424).send({ error: e instanceof PriceError ? e.code : "prices_unavailable", detail: (e as Error).message });
      }
      const r = resultR(p, price);
      await recordClose(db, p, { exitPrice: price, reason: "owner", closedAt: new Date(), r }, { type: "owner", id: owner(req) });
      return { ok: true, exitPrice: price, r };
    });
  };
}
