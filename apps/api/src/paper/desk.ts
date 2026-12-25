import type { Playbook, Trade } from "@rowjow/trading-lab";
import { recordAudit } from "../audit.js";
import { withTransaction, type Db, type Queryable } from "../db.js";
import { readStop } from "../stop.js";
import { transitionTask } from "../routes/tasks.js";
import { DESK_RULES, candidateSetups, deskStats, playbookShadow, settle, type Candle } from "./engine.js";
import { PriceError, type PriceSource } from "./prices.js";

/** Database side of the paper desk: positions, closes, and the background settle pass. */

export interface PositionRow {
  id: string; task_id: string; asset: string; symbol: string; direction: "long" | "short"; indicators: string;
  entry: number; stop: number; target: number; risk_usd: number; thesis: string; opened_at: Date; hold_until: Date;
  closed_at: Date | null; exit_price: number | null; reason: string | null; r: number | null; pnl_usd: number | null;
}

const NUM = (x: unknown) => (x === null || x === undefined ? null : Number(x));
function toRow(r: Record<string, unknown>): PositionRow {
  return {
    ...(r as unknown as PositionRow),
    entry: Number(r.entry), stop: Number(r.stop), target: Number(r.target), risk_usd: Number(r.risk_usd),
    exit_price: NUM(r.exit_price), r: NUM(r.r), pnl_usd: NUM(r.pnl_usd),
  };
}

const SELECT = `SELECT p.id, p.task_id, p.asset, p.symbol, p.direction, p.indicators, p.entry, p.stop, p.target, p.risk_usd, p.thesis, p.opened_at, p.hold_until,
                       c.closed_at, c.exit_price, c.reason, c.r, c.pnl_usd
                  FROM paper_positions p LEFT JOIN paper_closes c ON c.position_id = p.id`;

export async function openPositions(db: Queryable): Promise<PositionRow[]> {
  return (await db.query(`${SELECT} WHERE c.position_id IS NULL ORDER BY p.opened_at`)).rows.map(toRow);
}
export async function closedPositions(db: Queryable, limit = 50): Promise<PositionRow[]> {
  return (await db.query(`${SELECT} WHERE c.position_id IS NOT NULL ORDER BY c.closed_at DESC LIMIT $1`, [limit])).rows.map(toRow);
}
export async function taskPositions(db: Queryable, taskId: string): Promise<PositionRow[]> {
  return (await db.query(`${SELECT} WHERE p.task_id = $1 ORDER BY p.opened_at`, [taskId])).rows.map(toRow);
}
export async function allStats(db: Queryable) {
  const r = await db.query<{ r: string }>("SELECT r FROM paper_closes");
  return deskStats(r.rows.map((x) => Number(x.r)));
}

/** The playbook the Lab had at that moment. */
async function playbookAt(db: Queryable, at: Date): Promise<Playbook | null> {
  const r = await db.query<{ playbook: Playbook }>("SELECT playbook FROM trading_lab_playbooks WHERE created_at <= $1 ORDER BY id DESC LIMIT 1", [at]);
  return r.rows[0]?.playbook ?? null;
}

const HOUR = 3_600_000;
/** For the Auditor: the Lab's record of a trade's setup and the 48 hourly candles, as they were when the trade opened. */
export async function tradeEvidence(db: Queryable, prices: PriceSource, p: PositionRow) {
  const s = candidateSetups(await playbookAt(db, p.opened_at)).find((x) => x.asset === p.asset && x.indicators === p.indicators);
  const hour = Math.floor(p.opened_at.getTime() / HOUR) * HOUR;
  // No prices = no evidence: the Auditor then cannot confirm the trade by code.
  const candles = prices.enabled ? await prices.candles(p.symbol, 60, { start: hour - 47 * HOUR, limit: 48 }).catch(() => []) : [];
  return {
    positionId: p.id,
    setup: s ? { asset: s.asset, indicators: s.indicators, verdict: s.verdict, trades: s.trades, winRate: s.winRate, expectancy: s.expectancy, recentExpectancy: s.recentExpectancy, unit: s.unit } : null,
    candles1h: candles.filter((c) => c.t <= hour).map((c): [number, number, number, number, number] => [c.t, c.o, c.h, c.l, c.c]),
  };
}

export async function latestPlaybook(db: Queryable): Promise<Playbook | null> {
  const r = await db.query<{ playbook: Playbook }>("SELECT playbook FROM trading_lab_playbooks ORDER BY id DESC LIMIT 1");
  return r.rows[0]?.playbook ?? null;
}

/** The Lab's playbooks against the trades the bot took after each was published. */
export async function shadow(db: Queryable) {
  const books = await db.query<{ created_at: Date; playbook: Playbook }>("SELECT created_at, playbook FROM trading_lab_playbooks ORDER BY id");
  const trades = await db.query<{ trade: Trade }>("SELECT trade FROM trading_lab_trades");
  return playbookShadow(trades.rows.map((t) => t.trade), books.rows.map((b) => ({ createdAt: b.created_at, playbook: b.playbook })));
}

/** The latest traded price: the close of the newest one-minute candle. */
export async function lastPrice(prices: PriceSource, symbol: string): Promise<number> {
  const k = await prices.candles(symbol, 1, { limit: 2 });
  const last = k[k.length - 1];
  if (!last) throw new PriceError("prices_unavailable", `No recent price for ${symbol}.`);
  return last.c;
}

export async function recordClose(db: Queryable, p: PositionRow, c: { exitPrice: number; reason: "stop" | "target" | "time" | "owner"; closedAt: Date; r: number }, actor: { type: "system" | "owner"; id?: string }) {
  const pnl = Math.round(c.r * p.risk_usd * 100) / 100;
  const ins = await db.query(
    "INSERT INTO paper_closes (position_id, closed_at, exit_price, reason, r, pnl_usd) VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (position_id) DO NOTHING",
    [p.id, c.closedAt, c.exitPrice, c.reason, c.r, pnl],
  );
  if (!ins.rowCount) return false;
  await recordAudit(db, {
    actorType: actor.type, ...(actor.id ? { actorId: actor.id } : {}), action: "paper.close", targetType: "paper_position", targetId: p.id,
    args: { asset: p.asset, direction: p.direction, reason: c.reason, exit: c.exitPrice, r: c.r, pnlUsd: pnl, paper: true }, outcome: "succeeded",
  });
  return true;
}

const STEP_MIN = 5;

/**
 * Closes open paper trades that hit their stop or target, or ran out of
 * time. Runs every minute on the owner's PC. Paused while the emergency stop
 * is on; it catches up afterwards from the candle history, so no result is lost.
 */
export async function settleOpen(db: Db, prices: PriceSource, stopFile: string, now = new Date()): Promise<{ checked: number; closed: number; errors: string[] }> {
  const out = { checked: 0, closed: 0, errors: [] as string[] };
  if (!prices.enabled) return out;
  const stop = await readStop(db, stopFile);
  if (stop.globalStop || stop.stopFile) return out;
  for (const p of await openPositions(db)) {
    out.checked++;
    let candles: Candle[];
    try {
      candles = await prices.candles(p.symbol, STEP_MIN, { start: p.opened_at.getTime(), limit: 1000 });
    } catch (e) {
      out.errors.push(`${p.symbol}: ${(e as Error).message}`);
      continue;
    }
    const c = settle({ direction: p.direction, entry: p.entry, stop: p.stop, target: p.target, openedAt: p.opened_at, holdUntil: p.hold_until }, candles, STEP_MIN * 60_000, now);
    if (c && (await recordClose(db, p, c, { type: "system" }))) out.closed++;
  }
  if (out.closed) await withTransaction(db, (tx) => requestDeskLook(tx, stopFile, "system", "A paper trade closed: look for the next one.")).catch((e) => out.errors.push(`desk task: ${(e as Error).message}`));
  return out;
}

export const DESK_TITLE = "Paper desk: look for paper trades on the Lab's best setups";

/**
 * Creates a desk task for the Paper Trader, unless one is already waiting or
 * being worked. Used after a trade closes, so the desk looks again only then.
 */
export async function requestDeskLook(db: import("pg").PoolClient, stopFile: string, by: "system" | `owner:${string}`, why: string): Promise<{ taskId: string; assigned: boolean; existing: boolean } | null> {
  const d = await db.query<{ id: string }>("SELECT id FROM departments WHERE name = 'Trading OS'");
  if (!d.rows[0]) return null;
  const busy = await db.query<{ id: string }>(
    "SELECT id FROM tasks WHERE department_id = $1 AND title = $2 AND status IN ('proposed', 'ready', 'assigned', 'in_progress') ORDER BY created_at DESC LIMIT 1",
    [d.rows[0].id, DESK_TITLE],
  );
  if (busy.rows[0]) return { taskId: busy.rows[0].id, assigned: true, existing: true };
  const t = await db.query<{ id: string }>(
    "INSERT INTO tasks (title, purpose, acceptance_criteria, requested_by, department_id) VALUES ($1, $2, $3, $4, $5) RETURNING id",
    [DESK_TITLE, DESK_PURPOSE, DESK_ACCEPTANCE, by, d.rows[0].id],
  );
  const id = t.rows[0]!.id;
  const actor = by === "system" ? { kind: "system" as const } : { kind: "owner" as const };
  const auditActor = by === "system" ? { actorType: "system" as const, actorId: null } : { actorType: "owner" as const, actorId: by.slice(6) };
  await recordAudit(db, { ...auditActor, action: "task.create", targetType: "task", targetId: id, args: { title: DESK_TITLE, via: "paper.desk", why }, outcome: "succeeded" });
  const ready = await transitionTask(db, stopFile, id, "ready", actor, auditActor);
  const worker = await db.query<{ id: string }>("SELECT id FROM agents WHERE department_id = $1 AND status = 'active' AND role = 'specialist' ORDER BY created_at LIMIT 1", [d.rows[0].id]);
  let assigned = false;
  if (ready.ok && worker.rows[0]) {
    await db.query("UPDATE tasks SET assignees = $2 WHERE id = $1", [id, [worker.rows[0].id]]);
    assigned = (await transitionTask(db, stopFile, id, "assigned", actor, auditActor)).ok;
  }
  return { taskId: id, assigned, existing: false };
}

export const DESK_PURPOSE = "Test the Trading Lab's kept and promising setups with paper trades on live public prices, so we learn whether they hold up before the bot relies on them. Paper only.";
export const DESK_ACCEPTANCE = [
  "Look at each candidate setup and its recent price action.",
  "Open up to 3 paper trades where the setup and the chart agree, each with a stop, a target and a short reason.",
  "Opening none is fine when nothing fits; say why.",
  "Hand in a short note on what was opened and why.",
].join("\n");

/** Closes since the desk last handed in, so the Paper Trader only looks again after a stop or target is hit. */
export async function closesSinceLastLook(db: Queryable, taskId: string): Promise<number> {
  const r = await db.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM paper_closes
      WHERE recorded_at > COALESCE((SELECT max(r.created_at) FROM task_reports r JOIN tasks t ON t.id = r.task_id
                                   WHERE r.checks->>'kind' = 'paper' AND t.id <> $1), 'epoch')`,
    [taskId],
  );
  return r.rows[0]?.n ?? 0;
}

export const holdUntil = (from: Date) => new Date(from.getTime() + DESK_RULES.maxHoldHours * 3_600_000);
