import type { Trade } from "@rowjow/trading-lab";
import type { Queryable } from "./db.js";
import { closedPositions, openPositions } from "./paper/desk.js";

/**
 * The Trading village's live desk (joe, 30 Dec 2026): one screen with what each
 * agent is doing next to the trade log, like a trading floor. Read only. It
 * gathers what is already recorded: the audit log, the Lab's playbooks, the
 * backtest agent's passes, the paper desk and the bots' real trades.
 */

export type DeskStatus = "working" | "watching" | "waiting" | "idle" | "off";
export interface DeskAgent {
  key: string; name: string; house: string; kind: "code" | "agent";
  status: DeskStatus;
  /** One line: what it is doing right now. */
  doing: string;
  last: { at: string; text: string } | null;
  /** When it runs next, as an ISO time, or null when it runs on demand. */
  next: string | null;
}
export interface DeskEvent { at: string; agent: string; text: string; tone: "good" | "bad" | "info" }
export interface DeskTrade {
  at: string; source: "paper" | "bot"; asset: string; side: "long" | "short"; open: boolean;
  /** R result when closed (null while open, or when the trade has none). */
  r: number | null;
  by: string; detail: string;
}
export interface TradingDesk { agents: DeskAgent[]; activity: DeskEvent[]; trades: DeskTrade[]; generatedAt: string }

const ACTIONS = ["trading_lab.playbook_published", "trading_lab.playbook_push", "backtest.batch_completed", "backtest.library_pass", "paper.open", "paper.close"];
const signed = (x: number, d = 2) => `${x >= 0 ? "+" : ""}${x.toFixed(d)}`;
/** ISO time, or "" when the stored time can't be read (such rows are left out). */
const iso = (d: Date | string | null | undefined) => { const t = d ? new Date(d).getTime() : NaN; return Number.isFinite(t) ? new Date(t).toISOString() : ""; };
const arr = (x: unknown): string[] => (Array.isArray(x) ? x.filter((v): v is string => typeof v === "string") : []);

/** One audit row as a line on the activity feed. */
export function describeEvent(action: string, outcome: string, a: Record<string, unknown>, agentName: string | null): { agent: string; text: string; tone: DeskEvent["tone"] } | null {
  const n = (k: string) => (typeof a[k] === "number" ? (a[k] as number) : 0);
  switch (action) {
    case "trading_lab.playbook_published": {
      const changes = arr(a.changes);
      return { agent: "Trading Lab", tone: "info", text: `Read ${n("newTrades")} new trade${n("newTrades") === 1 ? "" : "s"} and rebuilt the playbook: keep ${n("keep")}, testing ${n("testing")}, dump ${n("dump")}${changes.length ? `. ${changes.length} change${changes.length === 1 ? "" : "s"}, e.g. ${changes[0]}` : ""}` };
    }
    case "trading_lab.playbook_push":
      return { agent: "Trading Lab", tone: outcome === "succeeded" ? "good" : "bad", text: outcome === "succeeded" ? "Sent the new playbook to your bot app" : "Could not send the playbook to your bot app" };
    case "backtest.batch_completed": {
      const best = a.best && typeof a.best === "object" ? (a.best as { strategy?: string; verdict?: string; outOfSampleR?: number }) : null;
      return { agent: "Backtest agent", tone: best?.verdict === "promising" ? "good" : "info", text: `Tested ${a.symbol} ${a.intervalMin}m on ${n("bars")} candles${best ? `: best ${best.strategy} ${signed(best.outOfSampleR ?? 0)}R unseen (${String(best.verdict ?? "").replace(/_/g, " ")})` : ""}` };
    }
    case "backtest.library_pass": {
      const changes = arr(a.changes), failed = arr(a.failed);
      const approved = changes.filter((c) => /-> approved$/.test(c)).length;
      return { agent: "Backtest agent", tone: approved ? "good" : failed.length ? "bad" : "info", text: `Checked ${n("tested")} strategies on ${arr(a.markets).length} markets: ${changes.length} changed status${approved ? `, ${approved} approved` : ""}${failed.length ? `, ${failed.length} market${failed.length === 1 ? "" : "s"} failed` : ""}` };
    }
    case "paper.open": {
      const who = agentName ?? "Paper Trader";
      if (outcome !== "succeeded") return { agent: who, tone: "bad", text: `Idea on ${a.asset} ${a.direction} refused: ${arr(a.problems)[0] ?? "against the playbook"}` };
      return { agent: who, tone: "info", text: `Opened a paper ${a.direction} on ${a.asset} at ${a.entry} (stop ${a.stop}, target ${a.target})` };
    }
    case "paper.close": {
      const r = typeof a.r === "number" ? a.r : null;
      return { agent: "Paper desk", tone: r === null ? "info" : r > 0 ? "good" : "bad", text: `Closed the paper ${a.direction} on ${a.asset}: ${String(a.reason ?? "closed")}${r !== null ? `, ${signed(r)}R` : ""}` };
    }
    default: return null;
  }
}

export async function tradingDesk(db: Queryable, opts: { backtestBusy: boolean; backtestEveryHours: number; pricesOn: boolean; now?: number; labEveryMinutes?: number; feedOn?: boolean }): Promise<TradingDesk> {
  const now = opts.now ?? Date.now();
  const labEvery = opts.labEveryMinutes ?? Number(process.env.LAB_EVERY_MINUTES ?? "60");
  const feedOn = opts.feedOn ?? !!(process.env.TRADES_FEED_URL && process.env.TRADES_FEED_TOKEN);

  const events = (await db.query<{ occurred_at: Date; actor_id: string | null; action: string; outcome: string; args_summary: Record<string, unknown>; name: string | null }>(
    `SELECT e.occurred_at, e.actor_id, e.action, e.outcome, e.args_summary, a.display_name AS name
       FROM audit_events e LEFT JOIN agents a ON e.actor_type = 'agent' AND a.id::text = e.actor_id
      WHERE e.action = ANY($1) ORDER BY e.seq_no DESC LIMIT 60`, [ACTIONS])).rows;
  const activity: DeskEvent[] = events.flatMap((e) => {
    const d = describeEvent(e.action, e.outcome, e.args_summary ?? {}, e.name);
    return d && iso(e.occurred_at) ? [{ at: iso(e.occurred_at), ...d }] : [];
  });
  const lastOf = (agent: string) => activity.find((x) => x.agent === agent) ?? null;

  // The code agents: they run on timers, so "next" is when the timer comes round.
  const pb = (await db.query<{ created_at: Date }>("SELECT created_at FROM trading_lab_playbooks ORDER BY id DESC LIMIT 1")).rows[0];
  const labLast = lastOf("Trading Lab");
  const lab: DeskAgent = {
    key: "lab", name: "Trading Lab", house: "Trading Lab", kind: "code",
    status: feedOn && labEvery > 0 ? "waiting" : "off",
    doing: feedOn && labEvery > 0 ? `Reads your bots' trades every ${labEvery} min and keeps the playbook up to date` : "Off: the trades feed is not set",
    last: labLast ? { at: labLast.at, text: labLast.text } : pb ? { at: iso(pb.created_at), text: "Rebuilt the playbook" } : null,
    next: null,
  };
  const btLast = (await db.query<{ at: Date | null }>("SELECT max(created_at) AS at FROM backtest_batches WHERE source = 'agent'")).rows[0]?.at ?? null;
  const btEvent = lastOf("Backtest agent");
  const btOn = opts.pricesOn && opts.backtestEveryHours > 0;
  const btNext = btOn ? new Date(Math.max(now, (btLast ? new Date(btLast).getTime() : now) + opts.backtestEveryHours * 3_600_000)) : null;
  const backtest: DeskAgent = {
    key: "backtest", name: "Backtest agent", house: "Backtesting", kind: "code",
    status: opts.backtestBusy ? "working" : btOn ? "waiting" : "off",
    doing: opts.backtestBusy ? "Testing strategies and your indicators on fresh candles" : btOn ? `Tests the library and your indicators every ${opts.backtestEveryHours} h` : "Off: market data is switched off",
    last: btEvent ? { at: btEvent.at, text: btEvent.text } : btLast ? { at: iso(btLast), text: "Finished a pass" } : null,
    next: !opts.backtestBusy && btNext ? btNext.toISOString() : null,
  };
  const open = await openPositions(db);
  const closed = await closedPositions(db, 30);
  const deskLast = lastOf("Paper desk");
  const desk: DeskAgent = {
    key: "desk", name: "Paper desk", house: "Trade Journal", kind: "code",
    status: !opts.pricesOn ? "off" : open.length ? "watching" : "idle",
    doing: !opts.pricesOn ? "Off: market data is switched off" : open.length ? `Watching ${open.length} open paper trade${open.length === 1 ? "" : "s"}: ${open.slice(0, 3).map((p) => `${p.asset} ${p.direction}`).join(", ")}` : "No open paper trades; checks prices every minute when there are",
    last: deskLast ? { at: deskLast.at, text: deskLast.text } : null,
    next: null,
  };

  // Hired agents in the village (Trading OS and its houses), with the task they are on.
  const hired = (await db.query<{ id: string; name: string; house: string; status: string; title: string | null; task_status: string | null; note: string | null; updated: Date | null }>(
    `WITH village AS (SELECT id, name FROM departments WHERE name = 'Trading OS' OR parent_id = (SELECT id FROM departments WHERE name = 'Trading OS'))
     SELECT a.id, a.display_name AS name, v.name AS house, a.status, t.title, t.status AS task_status, t.status_note AS note, t.updated_at AS updated
       FROM agents a JOIN village v ON v.id = a.department_id
       LEFT JOIN LATERAL (
         SELECT title, status, status_note, updated_at FROM tasks
          WHERE (lead_agent_id = a.id OR a.id = ANY(assignees)) AND status IN ('assigned','in_progress','blocked','review')
          ORDER BY updated_at DESC LIMIT 1) t ON true
      WHERE a.status IN ('active','paused')
      ORDER BY a.role, a.display_name`)).rows;
  const agents: DeskAgent[] = [lab, backtest, desk, ...hired.map((h): DeskAgent => {
    const ev = activity.find((x) => x.agent === h.name);
    return {
      key: h.id, name: h.name, house: h.house, kind: "agent",
      status: h.status === "paused" ? "off" : h.task_status === "in_progress" ? "working" : h.task_status ? "waiting" : "idle",
      doing: h.status === "paused" ? "Paused" : h.title ? `${h.task_status === "in_progress" ? "Working on" : h.task_status === "review" ? "Waiting for review of" : h.task_status === "blocked" ? "Blocked on" : "Next up"}: ${h.title}${h.note ? `. ${h.note}` : ""}` : "No task right now",
      last: ev ? { at: ev.at, text: ev.text } : h.updated ? { at: iso(h.updated), text: "Updated its task" } : null,
      next: null,
    };
  })];

  // One trade log: the paper desk's simulated trades and your bots' real ones, newest first.
  const bot = (await db.query<{ trade: Partial<Trade>; closed_at: Date }>("SELECT trade, closed_at FROM trading_lab_trades WHERE trade ? 'asset' ORDER BY closed_at DESC LIMIT 40")).rows
    .map((r) => ({ ...r.trade, closedAt: r.trade.closedAt ?? iso(r.closed_at) }))
    .filter((t): t is Trade => typeof t.asset === "string" && (t.direction === "long" || t.direction === "short"));
  const trades: DeskTrade[] = [
    ...open.map((p): DeskTrade => ({ at: iso(p.opened_at), source: "paper", asset: p.asset, side: p.direction, open: true, r: null, by: "Paper desk", detail: `entry ${p.entry}, stop ${p.stop}, target ${p.target}` })),
    ...closed.map((p): DeskTrade => ({ at: iso(p.closed_at ?? p.opened_at), source: "paper", asset: p.asset, side: p.direction, open: false, r: p.r, by: "Paper desk", detail: p.reason ?? "closed" })),
    ...bot.map((t): DeskTrade => ({ at: iso(t.closedAt), source: "bot", asset: t.asset, side: t.direction, open: false, r: typeof t.r === "number" ? t.r : null, by: t.source === "bot" ? (t.indicators?.[0] ?? "your bot") : "by hand", detail: t.account ?? "" })),
  ].filter((t) => t.at).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 60);

  return { agents, activity: activity.slice(0, 40), trades, generatedAt: new Date(now).toISOString() };
}
