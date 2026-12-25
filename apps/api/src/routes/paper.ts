import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import type { AppDeps } from "../app.js";
import { recordAudit } from "../audit.js";
import { requireAgent, requireOwner } from "../auth.js";
import { withTransaction } from "../db.js";
import { DESK_RULES, candidateSetups, checkIdea, resultR, symbolFor } from "../paper/engine.js";
import { allStats, closedPositions, closesSinceLastLook, holdUntil, lastPrice, latestPlaybook, openPositions, recordClose, requestDeskLook, settleOpen, shadow, taskPositions, tradeEvidence, type PositionRow } from "../paper/desk.js";
import { PriceError } from "../paper/prices.js";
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
      const requested = await db.query<{ requested_by: string }>("SELECT requested_by FROM tasks WHERE id = $1", [id]);
      // Credits are only spent on a fresh look: when the owner asks, when nothing is open, or after a trade closed.
      const closedSince = await closesSinceLastLook(db, id);
      const look = requested.rows[0]?.requested_by.startsWith("owner:") || open.length === 0 || closedSince > 0;
      // The Paper Trader skips coins it already holds; the Auditor sees every setup.
      const busy = on.reviewing ? new Set<string>() : new Set(open.map((p) => p.asset.toUpperCase()));
      const setups = candidateSetups(playbook).filter((s) => !busy.has(s.asset)).slice(0, 8);
      const markets: Array<{ asset: string; symbol: string; price: number; candles1h: Array<[number, number, number, number, number]> }> = [];
      const unavailable: string[] = [];
      if (prices.enabled && (look || on.reviewing)) {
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
      const mine = await taskPositions(db, id);
      return {
        enabled: prices.enabled,
        look,
        closedSinceLastLook: closedSince,
        rules: DESK_RULES,
        playbookAt: playbook?.generatedAt ?? null,
        setups: setups.map((s) => ({ asset: s.asset, indicators: s.indicators, verdict: s.verdict, trades: s.trades, winRate: s.winRate, expectancy: s.expectancy, recentExpectancy: s.recentExpectancy, unit: s.unit })),
        avoid: (playbook?.avoid ?? []).slice(0, 30).map((p) => ({ asset: p.asset, indicators: p.indicators, direction: p.direction, losses: p.losses, trades: p.trades })),
        markets,
        unavailable,
        open: open.map(view),
        recent: (await closedPositions(db, 20)).map(view),
        stats: await allStats(db),
        mine: mine.map(view),
        ...(on.reviewing ? { evidence: await Promise.all(mine.map((p) => tradeEvidence(db, prices, p))) } : {}),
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
      const out = await withTransaction(db, (tx) => requestDeskLook(tx, config.STOP_FILE, `owner:${owner(req)}`, "The owner asked."));
      if (!out) return reply.code(404).send({ error: "no_trading_os_department" });
      return reply.code(out.existing ? 200 : 201).send(out);
    });

    // Recent five-minute candles for an open or closed paper trade, so the owner can watch it live.
    app.get("/paper/positions/:id/candles", async (req, reply) => {
      const { id } = Uuid.parse(req.params);
      const p = (await db.query<{ symbol: string; opened_at: Date }>("SELECT symbol, opened_at FROM paper_positions WHERE id = $1", [id])).rows[0];
      if (!p) return reply.code(404).send({ error: "no_position" });
      if (!prices.enabled) return reply.code(424).send({ error: "paper_off" });
      try {
        // About 2 hours before the entry, up to now.
        const k = await prices.candles(p.symbol, 5, { start: p.opened_at.getTime() - 2 * 3_600_000, limit: 600 });
        return { symbol: p.symbol, candles: k.slice(-300).map((c) => [c.t, c.o, c.h, c.l, c.c]) };
      } catch (e) {
        return reply.code(424).send({ error: e instanceof PriceError ? e.code : "prices_unavailable", detail: (e as Error).message });
      }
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
