import { buildPlaybook, diffPlaybooks, mergeTrades, readTradesFeed, type Playbook, type Trade } from "@rowjow/trading-lab";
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
}

export type LabRunResult =
  | { ran: false; reason: string }
  | { ran: true; newTrades: number; skipped: number; skippedFields: string[]; tradesSeen: number; playbook: Playbook; changes: ReturnType<typeof diffPlaybooks> };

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
  const since = last.rows[0]?.since ? last.rows[0].since.toISOString() : null;
  const feed = await readTradesFeed({ url: cfg.feedUrl, token: cfg.feedToken, ...(cfg.fetchImpl ? { fetchImpl: cfg.fetchImpl } : {}) }, since);

  return withTransaction(db, async (tx) => {
    let inserted = 0;
    for (const t of feed.trades) {
      // xmax = 0 only for a freshly inserted row, so re-read trades are not counted as new.
      const res = await tx.query<{ inserted: boolean }>(
        `INSERT INTO trading_lab_trades (id, closed_at, trade) VALUES ($1, $2, $3)
         ON CONFLICT (id) DO UPDATE SET closed_at = EXCLUDED.closed_at, trade = EXCLUDED.trade, seen_at = now()
         RETURNING (xmax = 0) AS inserted`,
        [t.id, t.closedAt, JSON.stringify(t)],
      );
      if (res.rows[0]?.inserted) inserted++;
    }
    const all = mergeTrades((await tx.query<{ trade: Trade }>("SELECT trade FROM trading_lab_trades")).rows.map((r) => r.trade), []);
    const prevRow = await tx.query<{ playbook: Playbook }>("SELECT playbook FROM trading_lab_playbooks ORDER BY id DESC LIMIT 1");
    const playbook = buildPlaybook(all, cfg.now ?? new Date());
    const changes = diffPlaybooks(prevRow.rows[0]?.playbook ?? null, playbook);
    await tx.query("INSERT INTO trading_lab_playbooks (trades_seen, playbook, changes) VALUES ($1, $2, $3)", [all.length, JSON.stringify(playbook), JSON.stringify(changes)]);
    await recordAudit(tx, {
      actorType: "system", action: "trading_lab.playbook_published", targetType: "department", targetId: null, outcome: "succeeded",
      args: {
        newTrades: inserted, reread: feed.trades.length - inserted, skipped: feed.skipped, tradesSeen: all.length,
        keep: playbook.keep.length, testing: playbook.testing.length, dump: playbook.dump.length, avoid: playbook.avoid.length,
        changes: changes.slice(0, 50).map((c) => `${c.asset} ${c.indicators}: ${c.from} -> ${c.to}`),
      },
    });
    return { ran: true, newTrades: inserted, skipped: feed.skipped, skippedFields: feed.skippedFields, tradesSeen: all.length, playbook, changes };
  });
}
