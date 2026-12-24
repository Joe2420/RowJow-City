import { buildPlaybook, diffPlaybooks, mergeTrades, readinessChanges, readTradesFeed, type Playbook, type Trade } from "@rowjow/trading-lab";
import { recordAudit } from "./audit.js";
import type { Db } from "./db.js";
import { withTransaction } from "./db.js";
import { readStop } from "./stop.js";

export interface LabRunConfig {
  feedUrl: string;
  feedToken: string;
  stopFile: string;
  fetchImpl?: typeof fetch;
  now?: Date;
  /** Optional: joe's app endpoint that receives each new playbook for the bot (https only). */
  push?: { url: string; token: string };
  /**
   * Re-read the whole feed instead of only the last few days, so older trades
   * the app corrected later (e.g. an account label added) replace what is stored.
   */
  full?: boolean;
}

export type LabRunResult =
  | { ran: false; reason: string }
  | {
    ran: true; newTrades: number; skipped: number; skippedFields: string[]; tradesSeen: number; playbook: Playbook; changes: ReturnType<typeof diffPlaybooks>;
    /** No new or changed trades: the last playbook still stands and nothing was stored. */
    unchanged?: boolean;
    /** Plain-language readiness changes ("... ready for a tiny real account"). */
    readiness?: string[];
    pushed?: "sent" | "failed" | "off";
  };

/**
 * One pass of the Trading Lab: read new trades, rebuild the playbook, store it
 * and log what changed. Obeys the emergency stop and a kill switch on the
 * Trading Lab department. Never trades.
 */
export async function runLab(db: Db, cfg: LabRunConfig): Promise<LabRunResult> {
  const stop = await readStop(db, cfg.stopFile);
  if (stop.globalStop || stop.stopFile) return { ran: false, reason: "emergency stop is on" };
  const killed = await db.query(
    `SELECT 1 FROM kill_switches k JOIN departments d ON k.scope_type = 'department' AND k.scope_id = d.id::text
      WHERE k.active AND d.name = 'Trading Lab' LIMIT 1`,
  );
  if (killed.rowCount) return { ran: false, reason: "Trading Lab kill switch is on" };

  const last = await db.query<{ since: Date | null }>("SELECT max(closed_at) - interval '3 days' AS since FROM trading_lab_trades");
  const since = !cfg.full && last.rows[0]?.since ? last.rows[0].since.toISOString() : null;
  const feed = await readTradesFeed({ url: cfg.feedUrl, token: cfg.feedToken, ...(cfg.fetchImpl ? { fetchImpl: cfg.fetchImpl } : {}) }, since);

  const result = await withTransaction(db, async (tx): Promise<LabRunResult & { ran: true }> => {
    let inserted = 0;
    let edited = 0;
    for (const t of feed.trades) {
      // xmax = 0 only for a freshly inserted row, so re-read trades are not counted as new.
      // A re-read trade that has not changed is left alone, so an hourly run can tell nothing happened.
      const res = await tx.query<{ inserted: boolean }>(
        `INSERT INTO trading_lab_trades (id, closed_at, trade) VALUES ($1, $2, $3)
         ON CONFLICT (id) DO UPDATE SET closed_at = EXCLUDED.closed_at, trade = EXCLUDED.trade, seen_at = now()
           WHERE trading_lab_trades.trade IS DISTINCT FROM EXCLUDED.trade
         RETURNING (xmax = 0) AS inserted`,
        [t.id, t.closedAt, JSON.stringify(t)],
      );
      if (res.rows[0]?.inserted) inserted++;
      else if (res.rowCount) edited++;
    }
    // The rules behind each indicator, so the backtest agent can replay joe's own indicators.
    for (const ir of feed.indicatorRules) {
      await tx.query(
        `INSERT INTO trading_lab_indicators (name, rules, timeframe) VALUES ($1, $2, $3)
         ON CONFLICT (name) DO UPDATE SET rules = EXCLUDED.rules, timeframe = EXCLUDED.timeframe, updated_at = now()
           WHERE trading_lab_indicators.rules IS DISTINCT FROM EXCLUDED.rules OR trading_lab_indicators.timeframe IS DISTINCT FROM EXCLUDED.timeframe`,
        [ir.name, JSON.stringify(ir.rules), ir.timeframe],
      );
    }
    const all = mergeTrades((await tx.query<{ trade: Trade }>("SELECT trade FROM trading_lab_trades")).rows.map((r) => r.trade), []);
    const prevRow = await tx.query<{ playbook: Playbook }>("SELECT playbook FROM trading_lab_playbooks ORDER BY id DESC LIMIT 1");
    const prev = prevRow.rows[0]?.playbook ?? null;
    if (prev && !inserted && !edited && prev.research) {
      return { ran: true, unchanged: true, newTrades: 0, skipped: feed.skipped, skippedFields: feed.skippedFields, tradesSeen: all.length, playbook: prev, changes: [], readiness: [] };
    }
    const playbook = buildPlaybook(all, cfg.now ?? new Date());
    const changes = diffPlaybooks(prev, playbook);
    const ready = readinessChanges(prev, playbook);
    await tx.query("INSERT INTO trading_lab_playbooks (trades_seen, playbook, changes) VALUES ($1, $2, $3)", [all.length, JSON.stringify(playbook), JSON.stringify(changes)]);
    await recordAudit(tx, {
      actorType: "system", action: "trading_lab.playbook_published", targetType: "department", targetId: null, outcome: "succeeded",
      args: {
        newTrades: inserted, reread: feed.trades.length - inserted, skipped: feed.skipped, tradesSeen: all.length,
        keep: playbook.keep.length, testing: playbook.testing.length, dump: playbook.dump.length, avoid: playbook.avoid.length,
        changes: changes.slice(0, 50).map((c) => `${c.asset} ${c.indicators}: ${c.from} -> ${c.to}`),
        readiness: ready.slice(0, 30),
        readyNow: (playbook.research?.readiness ?? []).filter((r) => r.status === "ready").length,
        filtersThatHelp: (playbook.research?.filters ?? []).filter((f) => f.result === "helps").length,
      },
    });
    return { ran: true, newTrades: inserted, skipped: feed.skipped, skippedFields: feed.skippedFields, tradesSeen: all.length, playbook, changes, readiness: ready };
  });
  if (result.unchanged || !cfg.push?.url) return { ...result, pushed: "off" };
  return { ...result, pushed: await pushPlaybook(db, cfg.push, result.playbook, cfg.fetchImpl) };
}

/**
 * What the bot gets: only the decisions, never the trades. joe chose fully
 * automatic delivery (14 Dec 2026), with every send in the audit log. The bot
 * still decides and trades inside joe's app; "ready" is advice to joe, not an
 * order, and switching a bot to real money stays his decision there.
 */
export function botPayload(p: Playbook) {
  const set = (xs: Playbook["keep"]) => xs.map((s) => ({ asset: s.asset, indicators: s.indicators, trades: s.trades, expectancy: s.expectancy, unit: s.unit }));
  return {
    generatedAt: p.generatedAt,
    keep: set(p.keep),
    dump: set(p.dump),
    avoid: p.avoid.map((a) => ({ asset: a.asset, indicators: a.indicators, direction: a.direction, timeframe: a.timeframe, session: a.session })),
    dumpVersions: (p.versions ?? []).filter((v) => v.verdict === "dump").map((v) => v.indicators),
    filters: (p.research?.filters ?? []).filter((f) => f.result === "helps").map((f) => ({ family: f.family, filter: f.filter, kind: f.kind, value: f.value })),
    readyForRealMoney: (p.research?.readiness ?? []).filter((r) => r.status === "ready").map((r) => ({ bot: r.bot, asset: r.asset, reasons: r.reasons })),
    note: "Advice from Rowjow City's Trading Lab. Nothing here places or changes a trade; real-money use is the owner's decision.",
  };
}

async function pushPlaybook(db: Db, push: { url: string; token: string }, playbook: Playbook, fetchImpl?: typeof fetch): Promise<"sent" | "failed"> {
  let outcome: "sent" | "failed" = "failed";
  let detail = "";
  try {
    const url = new URL(push.url);
    if (url.protocol !== "https:" && url.hostname !== "localhost" && url.hostname !== "127.0.0.1") throw new Error("playbook push must use https");
    const res = await (fetchImpl ?? fetch)(url, {
      method: "POST", headers: { "content-type": "application/json", "x-playbook-token": push.token },
      body: JSON.stringify(botPayload(playbook)), signal: AbortSignal.timeout(20_000),
    });
    outcome = res.ok ? "sent" : "failed";
    detail = `answered ${res.status}`;
  } catch (e) {
    detail = (e as Error).message.slice(0, 200);
  }
  // The target's answer decides "sent"; the URL host is logged, the token never.
  await recordAudit(db, {
    actorType: "system", action: "trading_lab.playbook_push", targetType: "department", targetId: null,
    outcome: outcome === "sent" ? "succeeded" : "failed", confirmedByTarget: outcome === "sent", args: { host: safeHost(push.url), detail },
  });
  return outcome;
}
const safeHost = (u: string) => { try { return new URL(u).host; } catch { return "invalid url"; } };
